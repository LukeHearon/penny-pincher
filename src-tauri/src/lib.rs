// The desktop app: the same web UI as `npm start`, with the file API of server/api.mjs done here
// in Rust, plus native dialogs and the updater. All budget logic stays in TypeScript
// (src/lib/storage.ts); these commands only move text files in and out of the data folder.

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use std::fs;
use std::path::{Component, Path, PathBuf};
use std::time::UNIX_EPOCH;
use tauri::{AppHandle, Manager};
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

fn default_data_dir(app: &AppHandle) -> Res<PathBuf> {
    Ok(app.path().app_data_dir().map_err(err)?.join("data"))
}

fn data_dir(app: &AppHandle) -> Res<PathBuf> {
    match read_config(app).get("dataDir").and_then(|v| v.as_str()) {
        Some(d) if Path::new(d).is_absolute() => Ok(PathBuf::from(d)),
        _ => default_data_dir(app),
    }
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
    for key in ["device", "lastOpened", "dataDir"] {
        match patch.get(key) {
            Some(Value::Null) => {
                config.remove(key);
            }
            Some(Value::String(s)) => {
                if key == "dataDir" {
                    if !Path::new(s).is_absolute() {
                        return Err("The folder must be a full path".into());
                    }
                    fs::create_dir_all(s).map_err(err)?;
                }
                config.insert(key.into(), Value::String(s.clone()));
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
// Files in the data folder (or another folder given as `root`, to copy data there).
// ---------------------------------------------------------------------------

/// A path inside the root, or an error for anything that would leave it.
fn inside(app: &AppHandle, root: &Option<String>, rel: &str) -> Res<PathBuf> {
    let base = match root {
        Some(r) if Path::new(r).is_absolute() => PathBuf::from(r),
        Some(_) => return Err("root must be an absolute path".into()),
        None => data_dir(app)?,
    };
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
async fn fs_list(app: AppHandle, root: Option<String>, path: String) -> Res<Vec<Entry>> {
    let dir = inside(&app, &root, &path)?;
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
async fn fs_read(app: AppHandle, root: Option<String>, path: String) -> Res<Option<String>> {
    let p = inside(&app, &root, &path)?;
    match fs::read_to_string(&p) {
        Ok(t) => Ok(Some(t)),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound || p.is_dir() => Ok(None),
        Err(e) => Err(err(e)),
    }
}

#[tauri::command]
async fn fs_write(app: AppHandle, root: Option<String>, path: String, text: String) -> Res<()> {
    write_atomic(&inside(&app, &root, &path)?, &text)
}

#[tauri::command]
async fn fs_move(app: AppHandle, root: Option<String>, from: String, to: String) -> Res<()> {
    let to = inside(&app, &root, &to)?;
    if let Some(dir) = to.parent() {
        fs::create_dir_all(dir).map_err(err)?;
    }
    fs::rename(inside(&app, &root, &from)?, to).map_err(err)
}

#[tauri::command]
async fn fs_remove(app: AppHandle, root: Option<String>, path: String) -> Res<()> {
    match fs::remove_file(inside(&app, &root, &path)?) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(err(e)),
        _ => Ok(()),
    }
}

// ---------------------------------------------------------------------------
// Dialogs. Async commands run off the main thread, so the blocking dialog calls are safe here.
// ---------------------------------------------------------------------------

#[tauri::command]
async fn pick_folder(app: AppHandle) -> Option<String> {
    app.dialog().file().set_title("Choose the data folder").blocking_pick_folder().map(|p| p.to_string())
}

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
            pick_folder,
            ask_dialog,
            message_dialog,
            save_file,
            update_check,
            update_install
        ])
        .run(tauri::generate_context!())
        .expect("error while running Penny Pincher");
}
