// The desktop app: the same web UI as `npm start`, with the file API of server/api.mjs done here
// in Rust, plus native dialogs, the updater and voice (voice.rs). All budget logic stays in TypeScript
// (src/lib/storage.ts); these commands only move text files in and out of the data folder.

mod voice;

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use std::fs;
use std::path::{Component, Path, PathBuf};
use std::time::UNIX_EPOCH;
use std::sync::mpsc;
use std::time::Duration;
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};
use tauri_plugin_updater::UpdaterExt;

type Res<T> = Result<T, String>;

fn err<E: std::fmt::Display>(e: E) -> String {
    e.to_string()
}

// ---------------------------------------------------------------------------
// This computer's settings: config.json in the app's config folder.
// ---------------------------------------------------------------------------

fn config_file(app: &AppHandle) -> Res<PathBuf> {
    Ok(app.path().app_config_dir().map_err(err)?.join("config.json"))
}

fn read_config(app: &AppHandle) -> Map<String, Value> {
    config_file(app)
        .ok()
        .and_then(|p| fs::read_to_string(p).ok())
        .and_then(|t| serde_json::from_str::<Value>(&t).ok())
        .and_then(|v| v.as_object().cloned())
        .unwrap_or_default()
}

fn data_dir(app: &AppHandle) -> Res<PathBuf> {
    Ok(app.path().app_data_dir().map_err(err)?.join("data"))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct AppInfo {
    config: Map<String, Value>,
    host: String,
    data_dir: String,
    version: String,
}

#[tauri::command]
fn app_info(app: AppHandle) -> Res<AppInfo> {
    let dir = data_dir(&app)?;
    fs::create_dir_all(&dir).map_err(err)?;
    Ok(AppInfo {
        config: read_config(&app),
        host: gethostname::gethostname().to_string_lossy().into_owned(),
        data_dir: dir.to_string_lossy().into_owned(),
        version: app.package_info().version.to_string(),
    })
}

/// Merges a patch into the settings. A null value removes the key.
#[tauri::command]
fn local_set(app: AppHandle, patch: Map<String, Value>) -> Res<Map<String, Value>> {
    let mut config = read_config(&app);
    for key in ["device", "lastOpened", "sync", "amazon"] {
        match patch.get(key) {
            Some(Value::Null) => {
                config.remove(key);
            }
            Some(v @ (Value::String(_) | Value::Object(_))) => {
                config.insert(key.into(), v.clone());
            }
            _ => {}
        }
    }
    let file = config_file(&app)?;
    fs::create_dir_all(file.parent().unwrap()).map_err(err)?;
    write_atomic(&file, &serde_json::to_string_pretty(&config).map_err(err)?)?;
    Ok(config)
}

// ---------------------------------------------------------------------------
// Files in the data folder.
// ---------------------------------------------------------------------------

/// A path inside the data folder, or an error for anything that would leave it.
fn inside(app: &AppHandle, rel: &str) -> Res<PathBuf> {
    let base = data_dir(app)?;
    let rel = rel.replace('\\', "/");
    let rel_path = Path::new(&rel);
    if rel_path.components().any(|c| !matches!(c, Component::Normal(_) | Component::CurDir)) {
        return Err("Bad path".into());
    }
    Ok(base.join(rel_path))
}

fn write_atomic(path: &Path, text: &str) -> Res<()> {
    let dir = path.parent().ok_or("Bad path")?;
    fs::create_dir_all(dir).map_err(err)?;
    let name = path.file_name().ok_or("Bad path")?.to_string_lossy();
    let tmp = dir.join(format!(".{}.{}.tmp", name, std::process::id()));
    fs::write(&tmp, text).map_err(err)?;
    fs::rename(&tmp, path).map_err(err)
}

#[derive(Serialize)]
struct Entry {
    name: String,
    dir: bool,
    size: u64,
    mtime: f64,
}

#[tauri::command]
async fn fs_list(app: AppHandle, path: String) -> Res<Vec<Entry>> {
    let dir = inside(&app, &path)?;
    let Ok(read) = fs::read_dir(&dir) else { return Ok(vec![]) };
    let mut out = vec![];
    for e in read.flatten() {
        let name = e.file_name().to_string_lossy().into_owned();
        if name.ends_with(".tmp") {
            continue;
        }
        let Ok(meta) = fs::metadata(e.path()) else { continue };
        let mtime = meta
            .modified()
            .ok()
            .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
            .map(|d| d.as_millis() as f64)
            .unwrap_or(0.0);
        out.push(Entry { name, dir: meta.is_dir(), size: meta.len(), mtime });
    }
    Ok(out)
}

#[tauri::command]
async fn fs_read(app: AppHandle, path: String) -> Res<Option<String>> {
    let p = inside(&app, &path)?;
    match fs::read_to_string(&p) {
        Ok(t) => Ok(Some(t)),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound || p.is_dir() => Ok(None),
        Err(e) => Err(err(e)),
    }
}

#[tauri::command]
async fn fs_write(app: AppHandle, path: String, text: String) -> Res<()> {
    write_atomic(&inside(&app, &path)?, &text)
}

#[tauri::command]
async fn fs_move(app: AppHandle, from: String, to: String) -> Res<()> {
    let to = inside(&app, &to)?;
    if let Some(dir) = to.parent() {
        fs::create_dir_all(dir).map_err(err)?;
    }
    fs::rename(inside(&app, &from)?, to).map_err(err)
}

#[tauri::command]
async fn fs_remove(app: AppHandle, path: String) -> Res<()> {
    match fs::remove_file(inside(&app, &path)?) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(err(e)),
        _ => Ok(()),
    }
}

// ---------------------------------------------------------------------------
// Dialogs. Async commands run off the main thread, so the blocking dialog calls are safe here.
// ---------------------------------------------------------------------------

#[tauri::command]
async fn ask_dialog(app: AppHandle, message: String) -> bool {
    app.dialog()
        .message(message)
        .title("Penny Pincher")
        .kind(MessageDialogKind::Warning)
        .buttons(MessageDialogButtons::OkCancel)
        .blocking_show()
}

#[tauri::command]
async fn message_dialog(app: AppHandle, message: String) {
    app.dialog().message(message).title("Penny Pincher").blocking_show();
}

/// The window can't download files: ask where to save instead.
#[tauri::command]
async fn save_file(app: AppHandle, name: String, text: String) -> Res<bool> {
    let Some(path) = app.dialog().file().set_file_name(&name).blocking_save_file() else { return Ok(false) };
    let path = path.into_path().map_err(err)?;
    fs::write(path, text).map_err(err)?;
    Ok(true)
}

// ---------------------------------------------------------------------------
// Updates from GitHub Releases (.github/workflows/release.yml builds and signs them).
// ---------------------------------------------------------------------------

#[derive(Serialize, Deserialize)]
struct UpdateInfo {
    version: String,
    notes: Option<String>,
}

#[tauri::command]
async fn update_check(app: AppHandle) -> Res<Option<UpdateInfo>> {
    let update = app.updater().map_err(err)?.check().await.map_err(err)?;
    Ok(update.map(|u| UpdateInfo { version: u.version.clone(), notes: u.body.clone() }))
}

/// Checks again (an update can't be kept between calls), installs it and restarts.
#[tauri::command]
async fn update_install(app: AppHandle) -> Res<()> {
    let Some(update) = app.updater().map_err(err)?.check().await.map_err(err)? else {
        return Err("No update available".into());
    };
    update.download_and_install(|_, _| {}, || {}).await.map_err(err)?;
    app.restart();
}

// ---------------------------------------------------------------------------
// The Amazon window (src/amazon/window.ts). It shows Amazon's own site and has no capability, so
// Amazon's pages can't call any command here. The main window reads it by running scripts in it.
// ---------------------------------------------------------------------------

const AMAZON: &str = "amazon";
const AMAZON_URL: &str = "https://www.amazon.com/cpe/yourpayments/transactions";

/// An account's own browser storage: 32 hex digits, or None for "default", the storage the main
/// window also uses (src/lib/amazonAccounts.ts).
fn amazon_profile(account: &str) -> Res<Option<[u8; 16]>> {
    if account == "default" {
        return Ok(None);
    }
    if account.len() != 32 || !account.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err("Bad Amazon account".into());
    }
    u128::from_str_radix(account, 16).map(|n| Some(n.to_be_bytes())).map_err(err)
}

/// Closes the Amazon window and waits until it is gone: its name and its storage are in use until then.
fn amazon_shut(app: &AppHandle) -> Res<()> {
    let Some(w) = app.get_webview_window(AMAZON) else { return Ok(()) };
    w.destroy().map_err(err)?;
    for _ in 0..40 {
        if app.get_webview_window(AMAZON).is_none() {
            return Ok(());
        }
        std::thread::sleep(Duration::from_millis(50));
    }
    Err("The Amazon window did not close. Try again.".into())
}

#[tauri::command]
async fn amazon_open(app: AppHandle, account: String) -> Res<()> {
    let url: tauri::Url = AMAZON_URL.parse().map_err(err)?;
    let profile = amazon_profile(&account)?;
    // An open window may belong to another account.
    amazon_shut(&app)?;
    let mut window = WebviewWindowBuilder::new(&app, AMAZON, WebviewUrl::External(url))
        .title("Amazon")
        .inner_size(1000.0, 800.0);
    if let Some(id) = profile {
        window = window.profile_identifier(id);
    }
    window.build().map_err(err)?;
    Ok(())
}

/// Signs an account out on this computer by deleting its cookies.
#[tauri::command]
async fn amazon_forget(app: AppHandle, account: String) -> Res<()> {
    let profile = amazon_profile(&account)?;
    amazon_shut(&app)?;
    if let Some(id) = profile {
        // Never opened: there is nothing to delete.
        if !app.fetch_profile_identifiers().await.map_err(err)?.contains(&id) {
            return Ok(());
        }
        // The storage stays in use for a moment after its window closes.
        let mut last = Ok(());
        for _ in 0..10 {
            last = app.remove_profile(id).await.map_err(err);
            if last.is_ok() {
                break;
            }
            std::thread::sleep(Duration::from_millis(300));
        }
        return last;
    }
    // The main window's storage also holds the app's own data, so only Amazon's cookies go.
    let main = app.get_webview_window("main").ok_or("The main window is closed")?;
    for cookie in main.cookies().map_err(err)? {
        let domain = cookie.domain().unwrap_or("").trim_start_matches('.').to_string();
        if domain == "amazon.com" || domain.ends_with(".amazon.com") {
            main.delete_cookie(cookie).map_err(err)?;
        }
    }
    Ok(())
}

/// Runs a script in the Amazon window and returns its value as JSON. None while the window shows
/// another site or is between pages; an error once it is closed.
#[tauri::command]
async fn amazon_eval(app: AppHandle, script: String) -> Res<Option<String>> {
    let w = app.get_webview_window(AMAZON).ok_or("The Amazon window was closed")?;
    let url = w.url().map_err(err)?;
    if url.scheme() != "https" || url.host_str() != Some("www.amazon.com") {
        return Ok(None);
    }
    let (tx, rx) = mpsc::channel();
    w.eval_with_callback(script, move |v| {
        let _ = tx.send(v);
    })
    .map_err(err)?;
    Ok(rx.recv_timeout(Duration::from_secs(10)).ok())
}

#[tauri::command]
async fn amazon_close(app: AppHandle) -> Res<()> {
    match app.get_webview_window(AMAZON) {
        Some(w) => w.destroy().map_err(err),
        None => Ok(()),
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .invoke_handler(tauri::generate_handler![
            app_info,
            local_set,
            fs_list,
            fs_read,
            fs_write,
            fs_move,
            fs_remove,
            ask_dialog,
            message_dialog,
            save_file,
            update_check,
            update_install,
            amazon_open,
            amazon_eval,
            amazon_close,
            amazon_forget,
            voice::voice_status,
            voice::voice_recognize,
            voice::voice_download,
            voice::voice_download_cancel
        ])
        .setup(|app| {
            let voice = voice::Voice::default();
            voice::watch_idle(&voice);
            app.manage(voice);
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while running Penny Pincher")
        .run(|app, event| {
            if let tauri::RunEvent::Exit = event {
                voice::shutdown(&app.state::<voice::Voice>());
            }
        });
}
