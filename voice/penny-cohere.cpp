// penny-cohere: the voice helper on Cohere Transcribe 2 (through transcribe.cpp). It speaks the same
// protocol as penny-voice (the whisper.cpp helper), so server/voice.mjs and the app don't care which
// one runs. It needs a transcribe.cpp with transcribe_score_phrases (voice/transcribe-scoring.patch).
//
// It reads one JSON request per line on stdin and writes one JSON reply per line on stdout:
//
//   request: {"id":1, "pcm":"<base64 16 kHz mono int16 LE>", "phrases":["Groceries","Fun Jane"]}
//   optional: "reuse":true scores against the last utterance again (no pcm), "lead":"words said
//             before the phrase", "noEnd":true for a phrase that is followed by more speech,
//             "textOnly":true for the transcript alone (no scoring).
//   reply:   {"id":1, "text":"Fun Jane.", "textLogprob":-0.6, "noSpeech":0,
//             "scores":[-14.2, -0.7], "ms":{"full":120,"score":0}}
//
// A score is log P(phrase, then the end of the utterance | audio). The decoder is forced through
// the phrase's tokens, so nothing has to be transcribed right: "Fun · Jane" is scored against the
// audio directly, even when the free transcript would spell it "Becky". The free transcript is scored
// the same way, so the caller can compare a phrase with the best thing the model could hear.
// Cohere has no no-speech probability: noSpeech is 1 when the transcript is empty and 0 otherwise.
//
// Calibration. The app decides by comparing a phrase's score with the free transcript's score (the
// "something else" hypothesis). Cohere is far more confident than whisper: when it mishears a name it
// still gives the wrong transcript a log probability near 0, so the right bin (a few nats lower) loses
// even though it is by far the best bin. So the log probabilities are divided by a temperature
// (PENNY_COHERE_TEMP, default 3) and phrase scores get a small bonus (PENNY_COHERE_BIAS, default 1).
// Tuned on 45 recorded clips (bin names, keyword phrases, commands, conversation, room noise): at these
// values Cohere sorts 27 of 29 and never sorts conversation or noise; with no calibration it sorts 20.

#include "transcribe.h"
#include "third_party/json.hpp"

#include <chrono>
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <iostream>
#include <string>
#include <vector>

using json = nlohmann::json;

static std::vector<float> pcm_from_base64(const std::string & in) {
    static int  T[256];
    static bool init = false;
    if (!init) {
        for (int & t : T) t = -1;
        const char * a = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
        for (int i = 0; i < 64; i++) T[(unsigned char) a[i]] = i;
        init = true;
    }
    std::vector<uint8_t> bytes;
    bytes.reserve(in.size() * 3 / 4);
    int val = 0, bits = -8;
    for (unsigned char c : in) {
        if (T[c] < 0) continue;
        val = (val << 6) + T[c];
        bits += 6;
        if (bits >= 0) {
            bytes.push_back((uint8_t) ((val >> bits) & 0xFF));
            bits -= 8;
        }
    }
    std::vector<float> pcm(bytes.size() / 2);
    for (size_t i = 0; i < pcm.size(); i++) {
        const int16_t s = (int16_t) (bytes[2 * i] | (bytes[2 * i + 1] << 8));
        pcm[i]          = (float) s / 32768.0f;
    }
    return pcm;
}

static std::string trim(const std::string & s) {
    size_t a = 0, b = s.size();
    while (a < b && (s[a] == ' ' || s[a] == '\n' || s[a] == '\t')) a++;
    while (b > a && (s[b - 1] == ' ' || s[b - 1] == '\n' || s[b - 1] == '\t')) b--;
    return s.substr(a, b - a);
}

int main(int argc, char ** argv) {
    if (argc < 2) {
        fprintf(stderr, "usage: penny-cohere <model.gguf>\n");
        return 2;
    }
    struct transcribe_session * session = nullptr;
    const transcribe_status     st      = transcribe_open(argv[1], nullptr, nullptr, &session);
    if (st != TRANSCRIBE_OK) {
        printf("{\"ready\":false,\"error\":%s}\n", json(std::string("could not load model: ") + transcribe_status_string(st)).dump().c_str());
        fflush(stdout);
        return 1;
    }
    struct transcribe_run_params rp;
    transcribe_run_params_init(&rp);
    const char * lang = getenv("PENNY_VOICE_LANG");
    rp.language       = lang && *lang ? lang : "en";

    const char * te   = getenv("PENNY_COHERE_TEMP");
    const char * be   = getenv("PENNY_COHERE_BIAS");
    const double temp = te && atof(te) > 0 ? atof(te) : 3.0;
    const double bias = be ? atof(be) : 1.0;

    printf("{\"ready\":true,\"engine\":\"cohere\"}\n");
    fflush(stdout);

    std::vector<float> last;  // the last utterance, for "reuse"
    std::string        line;
    while (std::getline(std::cin, line)) {
        if (line.empty()) continue;
        json rep;
        try {
            const json req = json::parse(line);
            rep["id"]      = req.value("id", 0);
            const auto t0  = std::chrono::steady_clock::now();
            if (req.value("reuse", false) && !last.empty()) {
                rep["reused"] = true;
            } else {
                last          = pcm_from_base64(req.value("pcm", std::string()));
                rep["reused"] = false;
            }
            if (last.size() < 640) throw std::runtime_error("audio too short");

            const bool text_only = req.value("textOnly", false);
            std::vector<std::string> phrases;
            if (!text_only) phrases = req.value("phrases", std::vector<std::string>());
            // "lead": words heard before the phrase ("okay so"), scored together with it.
            std::string lead = trim(req.value("lead", std::string()));
            if (!lead.empty())
                for (auto & p : phrases) p = lead + " " + p;
            std::vector<const char *> ptrs;
            for (const auto & p : phrases) ptrs.push_back(p.c_str());
            std::vector<float> lp(phrases.size() + 1, 0.0f);
            char               text[4096];
            float              tlp   = 0.0f;
            const unsigned     flags = req.value("noEnd", false) ? TRANSCRIBE_SCORE_NO_END : 0u;
            const auto         s2    = transcribe_score_phrases(session, last.data(), (int) last.size(), &rp, ptrs.data(), (int) ptrs.size(), flags,
                                                                lp.data(), nullptr, text, sizeof(text), text_only ? nullptr : &tlp);
            if (s2 != TRANSCRIBE_OK) throw std::runtime_error(std::string("score failed: ") + transcribe_status_string(s2));

            const std::string t = trim(text);
            rep["text"]         = t;
            rep["noSpeech"]     = t.empty() ? 1.0 : 0.0;
            if (text_only || t.empty()) {
                rep["textLogprob"] = nullptr;
            } else {
                rep["textLogprob"] = std::isfinite(tlp) ? json(tlp / temp) : json(nullptr);
            }
            json scores = json::array();
            for (size_t i = 0; i < phrases.size(); i++) scores.push_back(std::isfinite(lp[i]) ? lp[i] / temp + bias : -1e9);
            rep["scores"]  = scores;
            rep["decodes"] = 0;
            const auto ms  = std::chrono::duration_cast<std::chrono::milliseconds>(std::chrono::steady_clock::now() - t0).count();
            rep["ms"]      = {{"full", ms}, {"score", 0}};
        } catch (const std::exception & e) {
            rep["error"] = e.what();
        }
        std::cout << rep.dump() << "\n";
        std::cout.flush();
    }
    transcribe_close(session);
    return 0;
}
