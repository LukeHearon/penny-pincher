import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { HotkeyInput } from './BudgetView';
import { toast, useStore } from '../store';
import { setSettings } from '../actions';
import { cancelDownload, chooseVoice, downloadModel, level, pushEnd, pushStart, startVoice, stopVoice, useVoice, voiceStatus, type VoiceModelInfo, type VoiceStatusInfo } from '../voice';
import { isTypingTarget, keyFromEvent, keyLabel } from '../lib/keys';
import { commandOf, tagWords } from '../lib/voice';

/** How long the live words stay up after the last change. */
const LIVE_HOLD_MS = 6000;

/** Small icons that float over command words in the live strip. */
const WORD_ICONS: Record<'undo' | 'skip' | 'trash', JSX.Element> = {
  undo: <path d="M9 14 4 9l5-5M4 9h10.5a5.5 5.5 0 0 1 0 11H11" />,
  skip: <path d="M5 5l7 7-7 7M13 5l7 7-7 7" />,
  trash: <path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" />,
};

/** The last few words the app thinks it heard, as a strip above the hand. Older words are dimmer; keywords are colored. */
export function VoiceTicker() {
  const live = useVoice((s) => s.live);
  const v = useStore((s) => s.state.settings.voice);
  const [, tick] = useState(0);
  useEffect(() => {
    if (!live) return;
    const t = window.setTimeout(() => tick((n) => n + 1), Math.max(0, live.at + LIVE_HOLD_MS - Date.now()) + 30);
    return () => window.clearTimeout(t);
  }, [live]);
  if (!v.enabled || !live || Date.now() - live.at > LIVE_HOLD_MS) return null;
  const n = live.words.length;
  const tags = tagWords(live.words, v);
  return (
    <div className="voice-ticker" aria-hidden>
      {live.words.map((w, i) => {
        const tag = tags[i];
        return (
          <span key={live.base + i} className={`vt-word ${tag ? `kw kw-${tag}` : ''}`} style={{ opacity: tag ? 1 : 0.35 + (0.65 * (i + 1)) / n }}>
            {w}
            {(tag === 'undo' || tag === 'skip' || tag === 'trash') && (
              <svg className="vt-icon" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
                {WORD_ICONS[tag]}
              </svg>
            )}
          </span>
        );
      })}
    </div>
  );
}

/**
 * What to say, chalked on a small board on the wall while the mic is on. It follows the settings:
 * the keyword (listening all the time), the commands, and the colors of the live strip.
 */
export function VoiceSign() {
  const v = useStore((s) => s.state.settings.voice);
  const status = useVoice((s) => s.status);
  if (!v.enabled || status === 'error') return null;
  const key = v.mode === 'continuous' && v.wake ? v.wakePhrase.trim() : '';
  return (
    <div className="voice-sign" aria-label="What to say" data-help-target="voice-sign">
      <div className="vs-line">
        {key && <span className="kw-wake">{key} </span>}
        <em>&lt;bin&gt;</em>
      </div>
      {v.commands && (
        <div className="vs-line">
          <span className="kw-skip">skip</span>
          <span className="vs-dot">·</span>
          <span className="kw-undo">undo</span>
        </div>
      )}
      {v.mode === 'push' && <div className="vs-note">hold {keyLabel(v.pushKey)}</div>}
    </div>
  );
}

/** Mic toggle in the bottom bar. While on, the microphone is open and the ring follows its level. */
export function VoiceControl() {
  const v = useStore((s) => s.state.settings.voice);
  const status = useVoice((s) => s.status);
  const error = useVoice((s) => s.error);
  const ring = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!v.enabled) return;
    void startVoice();
    return () => stopVoice();
  }, [v.enabled]);

  useEffect(() => {
    const f = (x: number) => ring.current?.style.setProperty('--lvl', x.toFixed(3));
    level.listeners.add(f);
    return () => void level.listeners.delete(f);
  }, []);

  // Hold the push key to talk. Capture phase, so a bin with the same key doesn't also fire.
  useEffect(() => {
    if (!v.enabled || v.mode !== 'push') return;
    const down = (e: KeyboardEvent) => {
      if (keyFromEvent(e) !== v.pushKey || isTypingTarget(e.target) || e.metaKey || e.ctrlKey) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (!e.repeat && !useStore.getState().ui.modal) pushStart();
    };
    const up = (e: KeyboardEvent) => {
      if (keyFromEvent(e) !== v.pushKey) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      pushEnd();
    };
    window.addEventListener('keydown', down, true);
    window.addEventListener('keyup', up, true);
    window.addEventListener('blur', pushEnd);
    return () => {
      window.removeEventListener('keydown', down, true);
      window.removeEventListener('keyup', up, true);
      window.removeEventListener('blur', pushEnd);
    };
  }, [v.enabled, v.mode, v.pushKey]);

  const on = v.enabled && status !== 'error';
  const hint = !v.enabled
    ? 'Voice: say a bin name to sort the selected card'
    : status === 'error'
      ? `Voice: ${error}`
      : v.mode === 'push'
        ? `Hold ${keyLabel(v.pushKey)} (or this button) and say a bin name`
        : v.wake
          ? `Listening for “${v.wakePhrase} …”`
          : 'Listening for bin names';
  const caption = status === 'error' ? 'error' : status === 'starting' ? '…' : null;

  return (
    <div className="voice-box">
      <button
        ref={ring}
        className={`voice-toggle ${on ? 'on' : ''} s-${status}`}
        data-help-target="mic"
        data-tip={`${hint}\nClick to turn voice ${v.enabled ? 'off' : 'on'}${v.enabled && v.mode === 'push' ? '; hold to talk' : ''}`}
        onClick={(e) => {
          // A hold on the button talks; a click toggles.
          if ((e.currentTarget as HTMLElement).dataset.held === '1') return;
          if (!v.enabled) useVoice.setState({ error: null, status: 'off' });
          setSettings({ voice: { ...v, enabled: !v.enabled } });
        }}
        onPointerDown={(e) => {
          if (!v.enabled || v.mode !== 'push' || status === 'error') return;
          const el = e.currentTarget;
          el.dataset.held = '0';
          const t = window.setTimeout(() => {
            el.dataset.held = '1';
            pushStart();
          }, 220);
          const up = () => {
            window.clearTimeout(t);
            if (el.dataset.held === '1') pushEnd();
            window.setTimeout(() => (el.dataset.held = '0'), 0);
            window.removeEventListener('pointerup', up);
          };
          window.addEventListener('pointerup', up);
        }}
      >
        <MicIcon />
      </button>
      {v.enabled && (
        <button
          className={`voice-mode ${v.mode === 'continuous' ? 'on' : ''}`}
          role="switch"
          aria-checked={v.mode === 'continuous'}
          aria-label="Listen all the time"
          data-tip={v.mode === 'continuous' ? `Listening all the time. Click to hold ${keyLabel(v.pushKey)} to talk instead` : `Hold ${keyLabel(v.pushKey)} to talk. Click to listen all the time`}
          onClick={() => setSettings({ voice: { ...v, mode: v.mode === 'continuous' ? 'push' : 'continuous' } })}
        />
      )}
      {v.enabled && caption && <small className="voice-caption">{caption}</small>}
    </div>
  );
}

function MicIcon() {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden>
      <rect x="8.5" y="3" width="7" height="12" rx="3.5" fill="currentColor" />
      <path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3" stroke="currentColor" strokeWidth="1.8" fill="none" strokeLinecap="round" />
    </svg>
  );
}

/** What was heard and where it went: pops up above the hand and fades. "Which one?" chips are clickable. */
export function VoiceBubble({ colorOf }: { colorOf: (id: string | null) => string }) {
  const heard = useVoice((s) => s.heard);
  const choice = useVoice((s) => s.choice);
  const enabled = useStore((s) => s.state.settings.voice.enabled);
  const status = useVoice((s) => s.status);
  if (!enabled) return null;
  if (!heard)
    return status === 'recording' || status === 'hearing' ? (
      <div className="voice-bubble live" key="live">
        <span className="vb-dots" />
      </div>
    ) : null;
  const r = heard.result;
  const name = (id: string) => heard.labels[id] ?? id;
  const chip = (id: string, onClick?: () => void) => (
    <span
      key={id}
      className={`vb-bin ${onClick ? 'pick' : ''}`}
      style={{ '--c': commandOf(id) ? '#77738a' : colorOf(id) } as CSSProperties}
      onClick={onClick}
    >
      {name(id)}
    </span>
  );
  const asking = r.type === 'ask' && !!choice;
  let body;
  if (r.type === 'armed') body = <span className="vb-note">…which bin?</span>;
  else if (r.type === 'sorted')
    body = (
      <>
        <span className="vb-arrow">→</span>
        {chip(r.id)}
        <span className="vb-conf" data-tip={(r.via === 'text' ? 'Matched the transcript' : 'Likelihood of the bin name given the audio') + ` · ${heard.ms} ms to recognize`}>
          {Math.round(r.confidence * 100)}%
        </span>
      </>
    );
  else if (r.type === 'split')
    body = r.parts.map((p, i) => (
      <span key={i} className="vb-or">
        {i > 0 && <span className="vb-note">·</span>}
        <span className="vb-amt">{p.amount}</span>
        {chip(p.id)}
      </span>
    ));
  else if (r.type === 'ask')
    body = (
      <>
        <span className="vb-note">{r.what ? `${r.what}: which one?` : 'which one?'}</span>
        {r.ids.map((id, i) => (
          <span key={id} className="vb-or">
            {i > 0 && <span className="vb-note">or</span>}
            {chip(id, asking ? () => chooseVoice(id) : undefined)}
          </span>
        ))}
      </>
    );
  else if (r.type === 'error') body = <span className="vb-note vb-err">{r.message}</span>;
  else
    body = r.best ? (
      <>
        <span className="vb-note">not sure: {name(r.best)}?</span>
        <span className="vb-conf">{Math.round(r.confidence * 100)}%</span>
      </>
    ) : (
      <span className="vb-note">no bin heard</span>
    );
  const ok = r.type === 'sorted' || r.type === 'split';
  return (
    <div key={heard.id} className={`voice-bubble ${ok ? 'ok' : r.type === 'ask' ? 'ask' : 'miss'} ${asking ? 'waiting' : ''} ${status === 'recording' || status === 'hearing' ? 'listening' : ''}`}>
      {heard.text && <span className="vb-text">“{heard.text}”</span>}
      {body}
    </div>
  );
}

const ENGINE_NAMES = { cohere: 'Cohere Transcribe 2', whisper: 'whisper.cpp' };

/** "Cohere nano · 528 MB", "whisper small.en · 488 MB". */
function modelLabel(m: VoiceModelInfo) {
  if (m.engine === 'cohere') {
    const kind = m.file.includes('nano') ? 'Cohere nano' : 'Cohere 2B';
    return `${kind} · ${m.file.match(/-(Q\d\w*)\.gguf$/)?.[1] ?? 'GGUF'} · ${m.mb} MB`;
  }
  return `whisper ${m.file.replace(/^ggml-|\.bin$/g, '')} · ${m.mb} MB`;
}

/** The desktop app gets its speech model once, when asked. */
function ModelDownload({ setup, refresh }: { setup: NonNullable<VoiceStatusInfo['setup']>; refresh: () => Promise<void> }) {
  const mb = (n: number) => Math.round(n / 1e6);
  const run = (f: () => Promise<void>) => () => void f().then(refresh, (e) => toast({ tone: 'warn', message: String(e) }));
  if (setup.downloading) {
    return (
      <div className="row-gap">
        <progress value={setup.got} max={setup.total} aria-label="Speech model download" />
        <span className="muted">{setup.got >= setup.total ? 'Checking…' : `${mb(setup.got)} of ${mb(setup.total)} MB`}</span>
        <button className="btn small" onClick={run(cancelDownload)}>
          Cancel
        </button>
      </div>
    );
  }
  return (
    <div className="row-gap">
      <button className="btn small" onClick={run(downloadModel)}>
        {setup.got ? 'Continue the download' : `Download the speech model (${mb(setup.total)} MB)`}
      </button>
      {setup.error && <span className="warn">{setup.error}</span>}
    </div>
  );
}

/** Voice section of the settings dialog. */
export function VoiceSettingsPanel() {
  const v = useStore((s) => s.state.settings.voice);
  const set = (patch: Partial<typeof v>) => setSettings({ voice: { ...v, ...patch } });
  const [info, setInfo] = useState<VoiceStatusInfo | null>(null);
  const refresh = () => voiceStatus().then((st) => setInfo({ models: [], whisperDir: '', ...st }));
  useEffect(() => void refresh(), []);
  const downloading = !!info?.setup?.downloading;
  useEffect(() => {
    if (!downloading) return;
    const t = window.setInterval(() => void refresh(), 700);
    return () => window.clearInterval(t);
  }, [downloading]);
  const bad = info && !info.available;
  return (
    <section className="voice-settings">
      <h3>Voice</h3>
      <label className="check">
        <input type="checkbox" checked={v.enabled} onChange={(e) => set({ enabled: e.target.checked })} />
        Sort the selected card by saying a bin's name (the mic button by the hand does the same)
      </label>
      {info && (
        <div className={`voice-status muted ${bad ? 'bad' : ''}`}>
          {bad ? info.reason : `Local ${ENGINE_NAMES[info.engine ?? 'whisper']}, on this computer only. Audio never leaves it.`}
        </div>
      )}
      {info?.setup && !info.available && <ModelDownload setup={info.setup} refresh={refresh} />}
      {info?.cohereNote && <div className="voice-status muted">{info.cohereNote}</div>}
      <div className="row-gap">
        <label>
          Listen{' '}
          <select value={v.mode} onChange={(e) => set({ mode: e.target.value as typeof v.mode })}>
            <option value="push">While a key is held (push to talk)</option>
            <option value="continuous">All the time</option>
          </select>
        </label>
        {v.mode === 'push' ? (
          <label>
            Key <HotkeyInput value={v.pushKey} onChange={(k) => k && set({ pushKey: k })} />
          </label>
        ) : (
          <label className="check" data-tip="Only phrases that start with the keyword count, so conversation doesn't sort cards. The keyword can come mid-sentence or just before a pause.">
            <input type="checkbox" checked={v.wake} onChange={(e) => set({ wake: e.target.checked })} />
            Need keyword
            <input type="text" value={v.wakePhrase} disabled={!v.wake} onChange={(e) => set({ wakePhrase: e.target.value })} style={{ width: 90 }} />
          </label>
        )}
      </div>
      <div className="row-gap">
        <label data-tip={METHOD_TIPS[v.method]}>
          Match by{' '}
          <select value={v.method} onChange={(e) => set({ method: e.target.value as typeof v.method })}>
            <option value="hybrid">Both (recommended)</option>
            <option value="score">Sound of each bin name</option>
            <option value="transcript">Transcribed text</option>
          </select>
        </label>
        <label data-tip="Cohere hears bin names and rejects chatter better, and is faster. Bigger models take longer.">
          Model{' '}
          <select value={v.model} onChange={(e) => set({ model: e.target.value })}>
            <option value="">Automatic{info?.models?.[0] ? ` (${modelLabel(info.models[0])})` : ''}</option>
            {info?.models?.map((m) => (
              <option key={m.file} value={m.file}>
                {modelLabel(m)}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="row-gap">
        <label data-tip="Below this, the app shows what it heard and does nothing">
          Sure enough at {Math.round(v.minConfidence * 100)}%{' '}
          <input type="range" min={0.3} max={0.95} step={0.05} value={v.minConfidence} onChange={(e) => set({ minConfidence: Number(e.target.value) })} />
        </label>
        <label className="check">
          <input type="checkbox" checked={v.commands} onChange={(e) => set({ commands: e.target.checked })} />
          Also “trash”, “skip” and “undo” (the last two without the keyword)
        </label>
      </div>
      <div className="muted voice-status">
        Give a bin other names to say in the Budget tab (Voice nicknames). Split by saying “half to groceries and half to rent”
        {v.mode === 'continuous' && v.wake ? ', starting with “split”' : ''}.
      </div>
    </section>
  );
}

const METHOD_TIPS: Record<string, string> = {
  hybrid: 'Uses the transcript when it clearly spells a bin name, and otherwise how well each bin name fits the sound. Handles names that transcribe badly.',
  score: 'Asks the model how likely each bin name is, given the sound. Spelling never matters.',
  transcript: 'Transcribes, then picks the bin whose name is closest to the text.',
};
