#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
mod checkpoint;
#[cfg(feature = "web-companion")]
mod companion;
mod db;
#[cfg(target_os = "macos")]
mod dock_icon;
mod model;
mod photos;
mod privacy;
mod publication;
mod scan;
mod sync;
#[cfg(test)]
mod tests;
mod updates;
mod worker;
use anyhow::Result;
use db::*;
use model::*;
use std::{
    path::{Path, PathBuf},
    sync::Arc,
};
use tauri::{Emitter, Manager, State};
use worker::{Phase, Status, Worker};

struct App {
    path: PathBuf,
    worker: Arc<Worker>,
    #[cfg(feature = "web-companion")]
    host: companion::Host,
}

impl App {
    fn start(path: PathBuf, notify: impl Fn() + Send + Sync + 'static) -> Result<Self> {
        let notify = Arc::new(notify);
        let progress = notify.clone();
        let worker = Arc::new(Worker::start(open(&path)?, move || progress())?);
        #[cfg(feature = "web-companion")]
        let host = {
            // The worker owns the notifier. A stopped host or delayed response
            // must not keep either the worker or its event sink alive.
            let edits = Arc::downgrade(&worker);
            let notify = Arc::downgrade(&notify);
            companion::Host::new(
                worker.status.clone(),
                Arc::new(move |sync_now| {
                    if let (Some(worker), Some(emit)) = (edits.upgrade(), notify.upgrade()) {
                        if sync_now {
                            worker.request()
                        } else {
                            worker.changed()
                        }
                        emit();
                    }
                }),
            )
        };
        Ok(Self {
            path,
            #[cfg(feature = "web-companion")]
            host,
            worker,
        })
    }
}

#[derive(serde::Serialize)]
struct Snapshot {
    #[cfg(feature = "web-companion")]
    companion: bool,
    development: bool,
    ready: bool,
    encrypted: bool,
    compact: String,
    folder: String,
    last: String,
    error: String,
    phase: Phase,
    pending: i64,
    cursor: i64,
    reset: bool,
    rows: Vec<Row>,
}
fn snapshot(path: &Path, status: &Status, since: Option<i64>) -> Result<Snapshot> {
    let mut conn = connect(path)?;
    let c = conn.transaction()?;
    let (snapshot, checkpoint_needed) = read_snapshot(&c, status, since)?;
    drop(c);
    if checkpoint_needed {
        // Failure to populate a cache must never prevent opening a planner.
        let _ = checkpoint::store(&conn, snapshot.cursor, &snapshot.rows);
    }
    Ok(snapshot)
}
fn read_snapshot(
    c: &rusqlite::Connection,
    status: &Status,
    since: Option<i64>,
) -> Result<(Snapshot, bool)> {
    let cursor = cursor(c)?;
    let reset = since.is_none_or(|n| n < 0 || n > cursor);
    let (rows, checkpoint_needed) = match since {
        Some(n) if n == cursor => (Vec::new(), false),
        Some(n) if !reset => {
            let history = changed_events(c, n)?;
            let mut rows: Vec<_> = groups(&history)
                .into_values()
                .filter_map(|g| view(g).0)
                .collect();
            rows.sort_by_key(|r| (r.created, r.id));
            (rows, false)
        }
        _ => checkpoint::read(c, cursor)?,
    };
    let folder = get(c, "folder")?;
    let last = get(c, "last")?;
    let pending = c.query_row("SELECT count(*) FROM events WHERE sent=0", [], |r| r.get(0))?;
    let (phase, error) = status.read(c, &folder, &last, pending)?;
    let snapshot = Snapshot {
        #[cfg(feature = "web-companion")]
        companion: true,
        development: DEVELOPMENT,
        ready: get(c, "ready")? == "yes",
        encrypted: get(c, "encrypted")? == "yes",
        compact: sync::compact_status(c)?,
        folder,
        last,
        error,
        phase,
        pending,
        cursor,
        reset,
        rows,
    };
    Ok((snapshot, checkpoint_needed))
}
#[tauri::command]
async fn state(app: State<'_, App>, since: Option<i64>) -> Result<Snapshot, String> {
    let path = app.path.clone();
    let status = Arc::clone(&app.worker.status);
    tauri::async_runtime::spawn_blocking(move || snapshot(&path, &status, since))
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| e.to_string())
}
#[tauri::command]
async fn save(
    app: State<'_, App>,
    input: Edit,
    photos: Option<photos::PhotoChange>,
) -> Result<uuid::Uuid, String> {
    let path = app.path.clone();
    let id = tauri::async_runtime::spawn_blocking(move || {
        edit_with_photos(&mut connect(&path)?, input, photos)
    })
    .await
    .map_err(|e| e.to_string())?
    .map_err(|e| e.to_string())?;
    app.worker.changed();
    Ok(id)
}
#[tauri::command]
fn journal_photos(app: State<'_, App>, journal: uuid::Uuid) -> Result<Vec<photos::Photo>, String> {
    connect(&app.path)
        .and_then(|c| photos::list(&c, journal))
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn journal_photo_counts(
    app: State<'_, App>,
) -> Result<std::collections::HashMap<String, usize>, String> {
    connect(&app.path)
        .and_then(|c| photos::counts(&c))
        .map_err(|e| e.to_string())
}
fn operate(db: &Path, mode: &str, path: &Path) -> Result<()> {
    let mut c = connect(db)?;
    match mode {
        "local" | "new" | "connect" => sync::configure(&mut c, mode, path),
        "backup" | "export" | "restore" => sync::archive(&mut c, mode, path),
        _ => anyhow::bail!("Unknown operation"),
    }
}
#[tauri::command]
fn recovery_key() -> Result<String, String> {
    privacy::generate().map_err(|e| e.to_string())
}

#[tauri::command]
async fn action(
    app: State<'_, App>,
    mode: String,
    recovery: Option<String>,
) -> Result<bool, String> {
    let recovery = zeroize::Zeroizing::new(recovery.unwrap_or_default());
    let dialog = rfd::AsyncFileDialog::new();
    let selected = match mode.as_str() {
        "sync" => {
            app.worker.request();
            return Ok(true);
        }
        "compact" | "skip_compact" => {
            let path = app.path.clone();
            let upgrade = mode == "compact";
            tauri::async_runtime::spawn_blocking(move || {
                sync::choose_compaction(&mut connect(&path)?, upgrade)
            })
            .await
            .map_err(|e| e.to_string())?
            .map_err(|e| e.to_string())?;
            if upgrade {
                app.worker.request();
            }
            return Ok(true);
        }
        "local" => None,
        "new" | "connect" | "secure" | "unlock" => dialog.pick_folder().await,
        "restore" | "recover" => {
            dialog
                .add_filter("ByteDay backup", &["sqlite", "json"])
                .pick_file()
                .await
        }
        "backup" | "export" | "seal" => {
            dialog
                .set_file_name(if mode == "backup" {
                    "ByteDay.sqlite"
                } else if mode == "seal" {
                    "ByteDay.encrypted.json"
                } else {
                    "ByteDay.json"
                })
                .save_file()
                .await
        }
        _ => return Err("Unknown operation".into()),
    };
    if selected.is_none() && mode != "local" {
        return Ok(false);
    }
    let path = selected.map(|f| f.path().to_owned()).unwrap_or_default();
    let sync_needed = matches!(
        mode.as_str(),
        "local" | "new" | "connect" | "secure" | "unlock" | "restore" | "recover"
    );
    // Compaction changes the folder protocol, not the active planner.
    // The early sync/compact branches above leave the isolated listener alone.
    #[cfg(feature = "web-companion")]
    let transition = if sync_needed {
        Some(app.host.before_workspace_change().await)
    } else {
        None
    };
    let db = app.path.clone();
    tauri::async_runtime::spawn_blocking(move || -> Result<()> {
        #[cfg(feature = "web-companion")]
        let _transition = transition;
        match mode.as_str() {
            "secure" | "unlock" => sync::setup_folder(&mut connect(&db)?, &mode, &path, &recovery),
            "restore" | "recover" => {
                sync::restore_on_desktop(&mut connect(&db)?, &mode, &path, &recovery)
            }
            "seal" => sync::archive_with_key(&mut connect(&db)?, &mode, &path, &recovery),
            _ => operate(&db, &mode, &path),
        }
    })
    .await
    .map_err(|e| e.to_string())?
    .map_err(|e| format!("{e:#}"))?;
    if sync_needed {
        app.worker.request();
    }
    Ok(true)
}
// Also isolate debug bundles and optimized builds launched by tauri dev.
const DEVELOPMENT: bool = cfg!(debug_assertions) || tauri::is_dev();

fn configure_profile(config: &mut tauri::Config, development: bool) {
    if development {
        config.identifier.push_str(".dev");
        for window in &mut config.app.windows {
            window.title.push_str(" (Development)");
        }
    }
}

fn main() {
    let mut context = tauri::generate_context!();
    configure_profile(context.config_mut(), DEVELOPMENT);
    #[cfg(target_os = "windows")]
    for window in &mut context.config_mut().app.windows {
        if window.label == "main" {
            window.decorations = false;
        }
    }
    tauri::Builder::default()
        .plugin(tauri_plugin_updater::Builder::new().build())
        .setup(|app| {
            let dir = app.path().app_local_data_dir()?;
            std::fs::create_dir_all(&dir)?;
            let handle = app.handle().clone();
            app.manage(App::start(dir.join("byteday.sqlite"), move || {
                let _ = handle.emit("planner-changed", ());
            })?);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            #[cfg(target_os = "macos")]
            dock_icon::set_dock_icon,
            #[cfg(feature = "web-companion")]
            companion::companion_start,
            #[cfg(feature = "web-companion")]
            companion::companion_login,
            #[cfg(feature = "web-companion")]
            companion::companion_stop,
            #[cfg(feature = "web-companion")]
            companion::companion_status,
            #[cfg(feature = "web-companion")]
            companion::companion_decide,
            state,
            journal_photos,
            journal_photo_counts,
            save,
            action,
            recovery_key,
            updates::check_update,
            updates::install_update
        ])
        .build(context)
        .expect("Unable to launch ByteDay")
        .run(|app, event| {
            if matches!(event, tauri::RunEvent::Exit) {
                let state = app.state::<App>();
                #[cfg(feature = "web-companion")]
                tauri::async_runtime::block_on(state.host.stop(true));
                state.worker.shutdown();
            }
        })
}
