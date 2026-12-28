# Voice

Voice sorting is described for users in the in-app guide (*Voice sorting*). This page covers setting
up the speech engines when running from source, and how recognition works.

Voice runs on this computer only. Two speech engines sit behind the same helper protocol; the app uses
the one that owns the model chosen in Settings → Voice → *Model*. *Automatic* prefers Cohere.

**In the Mac app**, `src-tauri/src/voice.rs` does the work of `server/voice.mjs`, with Cohere only. The helper
ships inside the app: `voice/bundle.sh` builds it from a pinned transcribe.cpp plus our patch (`npm run app`,
`npm run app:build` and the release workflow run it; the first time takes a few minutes and needs cmake). The nano
model is downloaded when the user asks, into `voice/` in the app's data folder, and checked against a fixed
checksum. Any other `cohere-transcribe-2*.gguf` put in that folder is listed too. Apple silicon only; elsewhere the
settings say so. The rest of this page is about running from source in a browser (`npm run dev`).

**Cohere Transcribe 2** (preferred) runs through [transcribe.cpp](https://github.com/handy-computer/transcribe.cpp).
It hears bin names and rejects conversation better than whisper `small.en`, and it is faster
(about 0.1–0.2 s per utterance against 0.4–0.5 s on an M1, with Metal). Setup (macOS):

```sh
git clone https://github.com/handy-computer/transcribe.cpp ../transcribe.cpp
git -C ../transcribe.cpp apply "$PWD/voice/transcribe-scoring.patch"
```

The patch adds `transcribe_score_phrases`, which scores phrases against the audio. Then put a Cohere
Transcribe 2 GGUF in `../transcribe.cpp/models/` (pre-built ones are under
[`handy-computer` on Hugging Face](https://huggingface.co/handy-computer); the nano `Q8_0` is 528 MB), for example
`models/cohere-transcribe-2.0-nano/cohere-transcribe-2.0-nano-Q8_0.gguf`. The first use builds the library
and the helper `voice/build/penny-cohere` from `voice/penny-cohere.cpp` (a few minutes; it needs cmake and
the Xcode command line tools). Environment: `PENNY_TRANSCRIBE_DIR` (the checkout), `PENNY_COHERE_MODELS`
(folders with GGUFs, `:`-separated). If the Cohere helper can't start, the app falls back to whisper.

**whisper.cpp** is the other engine, found at `../whisper.cpp` next to this folder (or `PENNY_WHISPER_DIR`).
It must be built (`cmake -B build && cmake --build build -j --config Release`) and have a model in `models/`
(`sh models/download-ggml-model.sh small.en`). The first use builds `voice/build/penny-voice` from
`voice/penny-voice.cpp`.

Neither helper depends on the transcript being spelled right. The model hears the clip once, then rates
how likely each bin name (and nickname) is to be what was said, by forcing its decoder through each
name. So "Tithe" can win even when the transcript says "tight". It also makes a free transcript and
rates it the same way. When the transcript is not like any bin name, it stands for "something else",
which is how conversation is rejected. Settings → Voice → *Match by* picks how the two are combined:

- **Both** (default): a transcript that clearly spells a bin name picks it; otherwise the name
  scores decide.
- **Sound of each bin name**: only the name scores.
- **Transcribed text**: transcribe, then pick the closest name (by spelling or sound).

Cohere is much more sure of itself than whisper: a wrong transcript gets a log probability near 0, so
the right bin could not beat it. The Cohere helper therefore divides its log probabilities by 3
(`PENNY_COHERE_TEMP`) and adds 1 to every bin score (`PENNY_COHERE_BIAS`). These were tuned on 45 recorded
clips; on them the app sorts 27 of 29 commands and never sorts conversation or room noise (whisper
`small.en`: 21 of 29, and one wrong bin). To check or retune on your own voice, record clips with
`npm run recorder` (it cues phrases and saves 16 kHz clips and a manifest in `voice/recordings/`, which
git ignores) and run `npm run voice-eval -- voice/recordings/<session>`. It runs the app's real decision
code on each engine's replies and prints a grid of settings.

Whisper gets no text context (the same as `whisper-cli -mc 0`): no earlier text and no prompt.
Priming it with the bin names made it repeat the list back on short clips. Whisper writes sound notes
such as `[typing]`; the app drops anything in `[]` or `()`.

Below the *Sure enough* level the app shows what it heard and does nothing. whisper `small.en` takes
about 0.4–0.5 s per utterance on an M1; `base.en` is faster and less accurate.
