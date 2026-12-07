// penny-voice: a long-running helper that hears one short utterance at a time and says how likely
// each of a list of phrases is to be what was said.
//
// It reads one JSON request per line on stdin and writes one JSON reply per line on stdout:
//
//   request: {"id":1, "pcm":"<base64 16 kHz mono int16 LE>", "phrases":["Groceries","Fun Jane"],
//             "audioCtx":0, "maxTokens":48}
//   optional: "reuse":true scores against the last utterance again (no pcm), "lead":"words said
//             before the phrase", "noEnd":true for a phrase that is followed by more speech,
//             "textOnly":true for the transcript alone (no scoring).
//   reply:   {"id":1, "text":" Fun Becky.", "textLogprob":-3.1, "noSpeech":0.01,
//             "scores":[-14.2, -2.7], "ms":{"full":120,"score":40}}
//
// Every score is log p(phrase, then the end of speech | audio): the decoder is forced through the
// phrase's tokens and the log probability of each one is added up. Nothing has to be transcribed
// right for this to work: a bin called "Fun · Jane" is scored against the audio directly, even
// when the free transcript would spell it "Becky". The free transcript is scored the same way, so
// the caller can compare a phrase with the best thing the model could hear (to reject chatter).
//
// Phrases are put in a token trie, so shared beginnings ("Sort to …", "Car …") are decoded once.

#include "whisper.h"
#include "json.hpp"

#include <algorithm>
#include <chrono>
#include <cmath>
#include <cstdio>
#include <iostream>
#include <map>
#include <memory>
#include <string>
#include <vector>

using json = nlohmann::json;

static std::vector<uint8_t> b64decode(const std::string & in) {
    static int T[256];
    static bool init = false;
    if (!init) {
        for (int & t : T) t = -1;
        const char * a = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
        for (int i = 0; i < 64; i++) T[(unsigned char) a[i]] = i;
        init = true;
    }
    std::vector<uint8_t> out;
    out.reserve(in.size() * 3 / 4);
    int val = 0, bits = -8;
    for (unsigned char c : in) {
        if (T[c] < 0) continue;
        val = (val << 6) + T[c];
        bits += 6;
        if (bits >= 0) {
            out.push_back((uint8_t) ((val >> bits) & 0xFF));
            bits -= 8;
        }
    }
    return out;
}

struct Node {
    whisper_token tok = -1;
    std::map<whisper_token, std::unique_ptr<Node>> kids;
    std::vector<int> ends; // phrases that end here
};

struct Scorer {
    whisper_context * ctx;
    whisper_state * st;
    int n_threads;
    int n_vocab;
    std::vector<whisper_token> enders; // tokens that may follow a whole utterance
    std::vector<double> scores;
    int decodes = 0;
    double best = -INFINITY; // best finished phrase so far
    double prune = 12.0;     // skip branches this many nats behind the best (0 = never)
    bool no_end = false;     // phrases are mid-utterance: don't add the end-of-speech term

    // log-softmax value of `tok` in the state's current logits, plus the end-of-utterance mass.
    void logprobs(std::vector<float> & out) {
        const float * lg = whisper_get_logits_from_state(st);
        float mx = -INFINITY;
        for (int i = 0; i < n_vocab; i++) mx = std::max(mx, lg[i]);
        double sum = 0;
        for (int i = 0; i < n_vocab; i++) sum += std::exp((double) lg[i] - mx);
        const double lse = mx + std::log(sum);
        out.resize(n_vocab);
        for (int i = 0; i < n_vocab; i++) out[i] = (float) (lg[i] - lse);
    }

    double end_mass(const std::vector<float> & lp) {
        double s = 0;
        for (auto t : enders) s += std::exp((double) lp[t]);
        return std::log(std::max(s, 1e-30));
    }

    bool decode(const whisper_token * toks, int n, int n_past) {
        decodes++;
        return whisper_decode_with_state(ctx, st, toks, n, n_past, n_threads) == 0;
    }

    // `lp` holds the log probabilities after this node's token was decoded at position n_past-1.
    // Every phrase below `node` gets `s`: used for pruned branches (an upper bound, far below the best).
    void fill(const Node & node, double s) {
        for (int p : node.ends) scores[p] = s;
        for (auto & kv : node.kids) fill(*kv.second, s);
    }

    // `lp` holds the log probabilities after this node's token was decoded at position n_past-1.
    // Children are visited most likely first, so the best path is found early and the rest pruned.
    void walk(const Node & node, const std::vector<float> & lp, int n_past, double acc) {
        if (!node.ends.empty()) {
            const double s = acc + (no_end ? 0.0 : end_mass(lp));
            for (int p : node.ends) scores[p] = s;
            best = std::max(best, s);
        }
        std::vector<const Node *> order;
        for (auto & kv : node.kids) order.push_back(kv.second.get());
        std::sort(order.begin(), order.end(), [&](const Node * a, const Node * b) { return lp[a->tok] > lp[b->tok]; });
        for (const Node * kid : order) {
            const double a = acc + lp[kid->tok];
            if (prune > 0 && a < best - prune) {
                fill(*kid, a);
                continue;
            }
            std::vector<float> next;
            if (!decode(&kid->tok, 1, n_past)) continue;
            logprobs(next);
            walk(*kid, next, n_past + 1, a);
        }
    }
};

int main(int argc, char ** argv) {
    if (argc < 2) {
        fprintf(stderr, "usage: penny-voice <model.bin> [threads]\n");
        return 2;
    }
    whisper_log_set([](enum ggml_log_level, const char *, void *) {}, nullptr);
    auto cparams = whisper_context_default_params();
    cparams.use_gpu = !getenv("PENNY_VOICE_CPU");
    cparams.flash_attn = true;
    whisper_context * ctx = whisper_init_from_file_with_params(argv[1], cparams);
    if (!ctx) {
        printf("{\"ready\":false,\"error\":\"could not load model\"}\n");
        fflush(stdout);
        return 1;
    }
    whisper_state * st = whisper_init_state(ctx);
    const int n_threads = argc > 2 ? atoi(argv[2]) : 4;

    Scorer sc{ctx, st, n_threads, whisper_n_vocab(ctx)};
    sc.enders.push_back(whisper_token_eot(ctx));
    for (const char * p : {".", "!", "?"}) {
        whisper_token t[4];
        if (whisper_tokenize(ctx, p, t, 4) == 1) sc.enders.push_back(t[0]);
    }

    std::vector<whisper_token> prefix = {whisper_token_sot(ctx)};
    if (whisper_is_multilingual(ctx)) {
        prefix.push_back(whisper_token_lang(ctx, whisper_lang_id("en")));
        prefix.push_back(whisper_token_transcribe(ctx));
    }
    prefix.push_back(whisper_token_not(ctx));

    printf("{\"ready\":true,\"multilingual\":%s}\n", whisper_is_multilingual(ctx) ? "true" : "false");
    fflush(stdout);

    // The last utterance's transcript; its encoding stays in the state for "reuse".
    std::string text;
    std::vector<whisper_token> text_toks;
    float no_speech = 0;
    bool have_last = false;

    std::string line;
    while (std::getline(std::cin, line)) {
        json rep;
        try {
            const json req = json::parse(line);
            rep["id"] = req.value("id", 0);
            // "reuse": score new phrases against the last utterance (no new audio, no new transcript).
            const bool reuse = req.value("reuse", false) && have_last;
            const auto t0 = std::chrono::steady_clock::now();
            if (!reuse) {
                const auto bytes = b64decode(req.value("pcm", std::string()));
                std::vector<float> pcm(bytes.size() / 2);
                for (size_t i = 0; i < pcm.size(); i++) {
                    const int16_t v = (int16_t) (bytes[2 * i] | (bytes[2 * i + 1] << 8));
                    pcm[i] = v / 32768.0f;
                }
                // Whisper wants at least a second of audio; pad short clips with silence.
                if (pcm.size() < 16000 + 1600) pcm.resize(16000 + 1600, 0.0f);

                auto wp = whisper_full_default_params(WHISPER_SAMPLING_GREEDY);
                wp.n_threads = n_threads;
                wp.language = "en";
                wp.no_context = true;
                wp.no_timestamps = true;
                wp.single_segment = true;
                wp.print_progress = false;
                wp.print_realtime = false;
                wp.print_special = false;
                wp.print_timestamps = false;
                wp.temperature_inc = 0.0f; // one pass, no fallback: keeps one decoder in the state
                wp.greedy.best_of = 1;
                wp.max_tokens = req.value("maxTokens", 48);
                wp.audio_ctx = req.value("audioCtx", 0);
                // No text context at all (like whisper-cli -mc 0): no carried text and no prompt,
                // which avoids whisper's repetition loops and made-up words on short clips.
                wp.n_max_text_ctx = 0;
                if (whisper_full_with_state(ctx, st, wp, pcm.data(), (int) pcm.size()) != 0) throw std::runtime_error("whisper_full failed");

                text.clear();
                text_toks.clear();
                no_speech = 0;
                const int nseg = whisper_full_n_segments_from_state(st);
                for (int s = 0; s < nseg; s++) {
                    text += whisper_full_get_segment_text_from_state(st, s);
                    no_speech = std::max(no_speech, whisper_full_get_segment_no_speech_prob_from_state(st, s));
                    const int nt = whisper_full_n_tokens_from_state(st, s);
                    for (int i = 0; i < nt; i++) {
                        const whisper_token t = whisper_full_get_token_id_from_state(st, s, i);
                        if (t < whisper_token_eot(ctx)) text_toks.push_back(t);
                    }
                }
                have_last = true;
            }
            const auto t1 = std::chrono::steady_clock::now();

            // "textOnly": the live transcript while someone is still talking. No scoring.
            if (req.value("textOnly", false)) {
                rep["text"] = text;
                rep["textLogprob"] = nullptr;
                rep["noSpeech"] = no_speech;
                rep["scores"] = json::array();
                rep["decodes"] = 0;
                rep["reused"] = reuse;
                rep["ms"] = {{"full", std::chrono::duration_cast<std::chrono::milliseconds>(t1 - t0).count()}, {"score", 0}};
                std::cout << rep.dump() << "\n";
                std::cout.flush();
                continue;
            }

            // Score: the phrases plus the free transcript (last), all from the same forced prefix.
            const auto phrases = req.value("phrases", std::vector<std::string>());
            Node root;
            auto add = [&](const std::vector<whisper_token> & toks, int idx) {
                Node * n = &root;
                for (auto t : toks) {
                    auto & k = n->kids[t];
                    if (!k) {
                        k = std::make_unique<Node>();
                        k->tok = t;
                    }
                    n = k.get();
                }
                n->ends.push_back(idx);
            };
            // "lead": words heard before the phrase ("okay so"), forced before every phrase, so a
            // keyword in the middle of an utterance is scored where it was said.
            std::string lead = req.value("lead", std::string());
            if (!lead.empty() && lead[0] != ' ') lead = " " + lead;
            for (size_t i = 0; i < phrases.size(); i++) {
                std::vector<whisper_token> toks(512);
                const int n = whisper_tokenize(ctx, (lead + " " + phrases[i]).c_str(), toks.data(), (int) toks.size());
                toks.resize(std::max(n, 0));
                add(toks, (int) i);
            }
            // The transcript usually ends in its own "." which the end term already covers.
            std::vector<whisper_token> tt = text_toks;
            while (!tt.empty()) {
                const std::string s = whisper_token_to_str(ctx, tt.back());
                if (s == "." || s == "!" || s == "?") tt.pop_back();
                else break;
            }
            const bool has_text = !tt.empty();
            if (has_text) add(tt, (int) phrases.size());

            sc.scores.assign(phrases.size() + 1, -1e9);
            sc.decodes = 0;
            sc.best = -INFINITY;
            sc.prune = req.value("prune", 12.0);
            sc.no_end = req.value("noEnd", false);
            if (!sc.decode(prefix.data(), (int) prefix.size(), 0)) throw std::runtime_error("decode failed");
            std::vector<float> lp;
            sc.logprobs(lp);
            sc.walk(root, lp, (int) prefix.size(), 0.0);
            const auto t2 = std::chrono::steady_clock::now();

            rep["text"] = text;
            rep["textLogprob"] = has_text ? json(sc.scores.back()) : json(nullptr);
            rep["noSpeech"] = no_speech;
            sc.scores.pop_back();
            rep["scores"] = sc.scores;
            rep["decodes"] = sc.decodes;
            rep["reused"] = reuse;
            rep["ms"] = {
                {"full", std::chrono::duration_cast<std::chrono::milliseconds>(t1 - t0).count()},
                {"score", std::chrono::duration_cast<std::chrono::milliseconds>(t2 - t1).count()},
            };
        } catch (const std::exception & e) {
            rep["error"] = e.what();
        }
        std::cout << rep.dump() << "\n";
        std::cout.flush();
    }
    whisper_free_state(st);
    whisper_free(ctx);
    return 0;
}
