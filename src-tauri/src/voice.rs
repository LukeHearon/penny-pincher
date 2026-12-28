// Voice sorting in the Mac app: server/voice.mjs, done here with one engine. The helper (penny-cohere,
// built by voice/bundle.sh) ships inside the app; its speech model is downloaded once, when the user asks,
// into the app's data folder. The helper reads one JSON request per line and answers with one line.

use serde_json::{json, Value};
use std::fs;
use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::mpsc::{channel, Receiver};
use std::sync::{Arc, Mutex, MutexGuard};
use std::thread;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager, State};

use crate::{err, Res};

const MODEL: &str = "cohere-transcribe-2.0-nano-Q8_0.gguf";
/// A fixed revision, so the file always matches the checksum.
const MODEL_URL: &str = "https://huggingface.co/handy-computer/cohere-transcribe-2.0-nano-gguf/resolve/e964315c3683c5c767418452ccce0819f455ac11/cohere-transcribe-2.0-nano-Q8_0.gguf";
const MODEL_SHA256: &str = "2afb16bce03e75f2c25aefc3dbc0eaba8734a98a6ddb3bba50147d6b6fcbcd89";
const MODEL_BYTES: u64 = 527_797_280;

const START_LIMIT: Duration = Duration::from_secs(180);
const ANSWER_LIMIT: Duration = Duration::from_secs(60);
/// Loading takes several seconds, so the helper stays for a long quiet spell.
const IDLE: Duration = Duration::from_secs(60 * 60);

struct Helper {
    model: String,
    child: Child,
    stdin: ChildStdin,
    lines: Receiver<String>,
    used: Instant,
}

impl Drop for Helper {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

#[derive(Default)]
struct Download {
    child: Option<Child>,
    running: bool,
    error: Option<String>,
}

#[derive(Default)]
pub struct Voice {
    helper: Arc<Mutex<Option<Helper>>>,
    download: Arc<Mutex<Download>>,
    next_id: AtomicU64,
}

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

/// The helper sits beside the app's own executable. None where voice can't run.
fn helper_path() -> Option<PathBuf> {
    if !cfg!(all(target_os = "macos", target_arch = "aarch64")) {
        return None;
    }
    let p = std::env::current_exe().ok()?.parent()?.join("penny-cohere");
    p.is_file().then_some(p)
}

fn model_dir(app: &AppHandle) -> Res<PathBuf> {
    Ok(app.path().app_data_dir().map_err(err)?.join("voice"))
}

/// Speech models in the folder, smallest first: the downloaded one, and any other Cohere Transcribe 2 put there by hand.
fn models(dir: &Path) -> Vec<(String, u64)> {
    let mut out: Vec<(String, u64)> = fs::read_dir(dir)
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|e| {
            let name = e.file_name().to_string_lossy().into_owned();
            let size = fs::metadata(e.path()).ok()?.len();
            (name.starts_with("cohere-transcribe-2") && name.ends_with(".gguf") && size > 50_000_000).then_some((name, size))
        })
        .collect();
    out.sort_by_key(|m| m.1);
    out
}

/// The model asked for if it exists, else the first.
fn pick(models: &[(String, u64)], wanted: Option<&str>) -> Option<String> {
    models.iter().find(|m| Some(m.0.as_str()) == wanted).or(models.first()).map(|m| m.0.clone())
}

fn start(program: &Path, dir: &Path, model: &str) -> Res<Helper> {
    let mut child = Command::new(program)
        .arg(dir.join(model))
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| format!("Couldn't start the voice helper: {e}"))?;
    let stdin = child.stdin.take().ok_or("No stdin")?;
    let stdout = child.stdout.take().ok_or("No stdout")?;
    let (tx, lines) = channel();
    thread::spawn(move || {
        for line in BufReader::new(stdout).lines().map_while(Result::ok) {
            if tx.send(line).is_err() {
                break;
            }
        }
    });
    let helper = Helper { model: model.into(), child, stdin, lines, used: Instant::now() };
    let first = helper.lines.recv_timeout(START_LIMIT).map_err(|_| "The voice helper did not start")?;
    let msg: Value = serde_json::from_str(&first).map_err(err)?;
    if msg["ready"] != true {
        return Err(msg["error"].as_str().unwrap_or("The voice helper did not start").into());
    }
    Ok(helper)
}

/// Starts the helper on this model unless it's already running on it, and keeps it from going idle.
fn ensure<'a>(slot: &'a mut Option<Helper>, program: &Path, dir: &Path, model: &str) -> Res<&'a mut Helper> {
    let alive = slot.as_mut().is_some_and(|h| h.model == model && matches!(h.child.try_wait(), Ok(None)));
    if !alive {
        *slot = None;
        *slot = Some(start(program, dir, model)?);
    }
    let h = slot.as_mut().unwrap();
    h.used = Instant::now();
    Ok(h)
}

fn ask(slot: &mut Option<Helper>, program: &Path, dir: &Path, model: &str, req: &Value) -> Res<Value> {
    let h = ensure(slot, program, dir, model)?;
    let answer = writeln!(h.stdin, "{req}")
        .and_then(|_| h.stdin.flush())
        .map_err(err)
        .and_then(|_| h.lines.recv_timeout(ANSWER_LIMIT).map_err(|_| "The voice helper stopped".to_string()));
    let line = match answer {
        Ok(l) => l,
        Err(e) => {
            // A late answer would be taken for the next one's: start over.
            *slot = None;
            return Err(e);
        }
    };
    let reply: Value = serde_json::from_str(&line).map_err(err)?;
    match reply["error"].as_str() {
        Some(e) => Err(e.into()),
        None => Ok(reply),
    }
}

/// Stops helpers that nobody has used for a while. Runs for as long as the app does.
pub fn watch_idle(voice: &Voice) {
    let slot = voice.helper.clone();
    thread::spawn(move || loop {
        thread::sleep(Duration::from_secs(60));
        let mut h = lock(&slot);
        if h.as_ref().is_some_and(|h| h.used.elapsed() > IDLE) {
            *h = None;
        }
    });
}

/// Ends the helper and any download with the app.
pub fn shutdown(voice: &Voice) {
    if let Ok(mut h) = voice.helper.try_lock() {
        *h = None;
    }
    if let Some(c) = lock(&voice.download).child.as_mut() {
        let _ = c.kill();
    }
}

/// The same reply as GET /api/voice/status, plus `setup`: the model download.
#[tauri::command]
pub async fn voice_status(app: AppHandle, voice: State<'_, Voice>, warm: bool, model: Option<String>) -> Res<Value> {
    let dir = model_dir(&app)?;
    let program = helper_path();
    let found = if program.is_some() { models(&dir) } else { vec![] };
    let chosen = pick(&found, model.as_deref());
    if let (true, Some(program), Some(m)) = (warm, program.clone(), chosen.clone()) {
        let slot = voice.helper.clone();
        let dir = dir.clone();
        thread::spawn(move || {
            let _ = ensure(&mut lock(&slot), &program, &dir, &m).map(|_| ());
        });
    }
    let reason = match (&program, &chosen) {
        (None, _) => Some("Voice sorting needs a Mac with Apple silicon."),
        (_, None) => Some("Voice needs a speech model. Download it in Settings → Voice."),
        _ => None,
    };
    let d = lock(&voice.download);
    let got = fs::metadata(dir.join(format!("{MODEL}.part"))).map(|m| m.len()).unwrap_or(0);
    let list: Vec<Value> = found.iter().map(|(f, size)| json!({ "file": f, "mb": size / 1_000_000, "engine": "cohere" })).collect();
    Ok(json!({
        "available": chosen.is_some(),
        "reason": reason,
        "models": list,
        "engine": chosen.as_ref().map(|_| "cohere"),
        "setup": program.map(|_| json!({ "downloading": d.running, "got": got, "total": MODEL_BYTES, "error": d.error })),
    }))
}

#[tauri::command]
pub async fn voice_recognize(app: AppHandle, voice: State<'_, Voice>, mut body: Value) -> Res<Value> {
    let program = helper_path().ok_or("Voice sorting needs a Mac with Apple silicon.")?;
    let dir = model_dir(&app)?;
    let model = pick(&models(&dir), body["model"].as_str()).ok_or("No speech model available")?;
    let req = body.as_object_mut().ok_or("Bad request")?;
    req.remove("model");
    req.insert("id".into(), voice.next_id.fetch_add(1, Ordering::Relaxed).into());
    let slot = voice.helper.clone();
    tauri::async_runtime::spawn_blocking(move || ask(&mut lock(&slot), &program, &dir, &model, &body))
        .await
        .map_err(err)?
}

/// Downloads the model in the background; voice_status reports how far it is. An interrupted download goes on where it stopped.
#[tauri::command]
pub async fn voice_download(app: AppHandle, voice: State<'_, Voice>) -> Res<()> {
    helper_path().ok_or("Voice sorting needs a Mac with Apple silicon.")?;
    let dir = model_dir(&app)?;
    fs::create_dir_all(&dir).map_err(err)?;
    let state = voice.download.clone();
    {
        let mut d = lock(&state);
        if d.running {
            return Ok(());
        }
        *d = Download { running: true, ..Default::default() };
    }
    thread::spawn(move || {
        let result = fetch(&dir, &state);
        let mut d = lock(&state);
        *d = Download { error: result.err(), ..Default::default() };
    });
    Ok(())
}

/// Stops the download and deletes what it has. The download's own thread then finishes with no error to show.
#[tauri::command]
pub async fn voice_download_cancel(app: AppHandle, voice: State<'_, Voice>) -> Res<()> {
    let mut d = lock(&voice.download);
    if let Some(c) = d.child.as_mut() {
        let _ = c.kill();
    }
    let _ = fs::remove_file(model_dir(&app)?.join(format!("{MODEL}.part")));
    Ok(())
}

/// curl and shasum come with macOS, so the app needs no code of its own for a big, resumable download.
fn fetch(dir: &Path, state: &Mutex<Download>) -> Res<()> {
    let part = dir.join(format!("{MODEL}.part"));
    if fs::metadata(&part).map(|m| m.len()).unwrap_or(0) < MODEL_BYTES {
        let child = Command::new("/usr/bin/curl")
            .args(["-fsSL", "--proto", "=https", "--proto-redir", "=https", "--retry", "5", "--connect-timeout", "20", "-C", "-", "-o"])
            .arg(&part)
            .arg(MODEL_URL)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .map_err(err)?;
        lock(state).child = Some(child);
        let ok = loop {
            thread::sleep(Duration::from_millis(200));
            if let Some(status) = lock(state).child.as_mut().ok_or("Download lost")?.try_wait().map_err(err)? {
                break status.success();
            }
        };
        lock(state).child = None;
        if !ok {
            // Cancelled: the partial file is gone, and that's no error.
            return if part.exists() { Err("The download stopped. Check your connection and try again: it goes on where it was.".into()) } else { Ok(()) };
        }
    }
    let sum = Command::new("/usr/bin/shasum").args(["-a", "256"]).arg(&part).output().map_err(err)?;
    if !String::from_utf8_lossy(&sum.stdout).starts_with(MODEL_SHA256) {
        let _ = fs::remove_file(&part);
        return Err("The downloaded model was damaged. Try again.".into());
    }
    fs::rename(&part, dir.join(MODEL)).map_err(err)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn picks_the_model_asked_for_or_the_first() {
        let list = vec![("a".to_string(), 1), ("b".to_string(), 2)];
        assert_eq!(pick(&list, Some("b")).as_deref(), Some("b"));
        assert_eq!(pick(&list, Some("gone")).as_deref(), Some("a"));
        assert_eq!(pick(&[], None), None);
    }

    /// The real helper on synthesized speech:
    /// PENNY_TEST_HELPER=<penny-cohere> PENNY_TEST_MODELS=<folder> PENNY_TEST_PCM=<file with base64 pcm> cargo test -- --ignored
    #[test]
    #[ignore]
    fn hears_a_bin_name() {
        let var = |k: &str| PathBuf::from(std::env::var(k).unwrap());
        let (program, dir) = (var("PENNY_TEST_HELPER"), var("PENNY_TEST_MODELS"));
        let pcm = fs::read_to_string(var("PENNY_TEST_PCM")).unwrap();
        let model = pick(&models(&dir), None).unwrap();
        let mut slot = None;
        let req = json!({ "id": 1, "pcm": pcm.trim(), "phrases": ["Rent", "Groceries", "Tithe"] });
        for _ in 0..2 {
            let r = ask(&mut slot, &program, &dir, &model, &req).unwrap();
            let s: Vec<f64> = r["scores"].as_array().unwrap().iter().map(|v| v.as_f64().unwrap()).collect();
            println!("{r}");
            assert!(s[1] > s[0] && s[1] > s[2]);
        }
        // A refused request keeps the helper; a dead helper is started again.
        assert!(ask(&mut slot, &program, &dir, &model, &json!({ "id": 2, "pcm": "" })).is_err());
        assert!(slot.is_some());
        slot.as_mut().unwrap().child.kill().unwrap();
        thread::sleep(Duration::from_millis(200));
        assert!(ask(&mut slot, &program, &dir, &model, &req).is_ok());
    }
}
