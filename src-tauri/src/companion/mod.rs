mod http;
#[cfg(test)]
mod tests;

use crate::{db, App, DEVELOPMENT};
use std::{io::ErrorKind, net::Ipv4Addr, path::PathBuf, sync::Arc};
use tauri::State;
use tokio::{
    net::TcpListener,
    sync::{oneshot, Mutex, OwnedRwLockReadGuard, RwLock},
    task::JoinHandle,
};

const DEFAULT_PORT: u16 = if DEVELOPMENT { 49381 } else { 49380 };

#[derive(Clone, Copy, Debug, PartialEq, serde::Serialize)]
pub struct Status {
    port: u16,
    listening: bool,
    error: Option<&'static str>,
}

struct Server {
    stop: oneshot::Sender<()>,
    task: JoinHandle<()>,
}

struct Slot {
    port: u16,
    server: Option<Server>,
    error: Option<&'static str>,
    exiting: bool,
}

impl Default for Slot {
    fn default() -> Self {
        Self {
            port: DEFAULT_PORT,
            server: None,
            error: None,
            exiting: false,
        }
    }
}

impl Slot {
    fn status(&mut self) -> Status {
        if self.server.as_ref().is_some_and(|s| s.task.is_finished()) {
            self.server = None;
            self.error = Some("The listener stopped unexpectedly. Try starting it again.");
        }
        Status {
            port: self.port,
            listening: self.server.is_some(),
            error: self.error,
        }
    }
}

#[derive(Default)]
pub struct Host {
    slot: Mutex<Slot>,
    // A workspace operation can outlive the IPC call. Keep starts disabled
    // through the blocking operation. Shared guards let workspace actions
    // retain their existing concurrency and never block exit on provider I/O.
    workspace: Arc<RwLock<()>>,
}

impl Host {
    pub async fn start(&self, path: PathBuf, port: u16) -> Result<Status, &'static str> {
        let _workspace = self
            .workspace
            .try_write()
            .map_err(|_| "Wait for the workspace change to finish.")?;
        let mut slot = self.slot.try_lock().map_err(|_| "The companion is busy.")?;
        if slot.exiting || slot.status().listening {
            return Err("The companion cannot start again.");
        }
        if port < 1024 {
            return Err("Choose a port between 1024 and 65535.");
        }
        let ready = tauri::async_runtime::spawn_blocking(move || {
            db::connect(&path).and_then(|c| db::get(&c, "ready"))
        })
        .await;
        if !matches!(ready, Ok(Ok(value)) if value == "yes") {
            return Err("Open a planner before starting the companion.");
        }
        slot.port = port;
        slot.error = None;
        match TcpListener::bind((Ipv4Addr::LOCALHOST, port)).await {
            Ok(listener) => {
                let (stop, receiver) = oneshot::channel();
                slot.server = Some(Server {
                    stop,
                    task: tokio::spawn(http::serve(listener, receiver)),
                });
            }
            Err(err) => {
                slot.error = Some(if err.kind() == ErrorKind::AddrInUse {
                    "This port is in use. Choose a different port."
                } else {
                    "Could not listen on this port. Try a different port."
                });
            }
        }
        Ok(slot.status())
    }

    pub async fn stop(&self, exiting: bool) -> Status {
        let mut slot = self.slot.lock().await;
        slot.exiting |= exiting;
        if let Some(server) = slot.server.take() {
            let _ = server.stop.send(());
            let _ = server.task.await;
        }
        slot.error = None;
        slot.status()
    }

    pub async fn before_workspace_change(&self) -> OwnedRwLockReadGuard<()> {
        let guard = self.workspace.clone().read_owned().await;
        self.stop(false).await;
        guard
    }
}

#[tauri::command]
pub async fn companion_start(app: State<'_, App>, port: u16) -> Result<Status, &'static str> {
    app.host.start(app.path.clone(), port).await
}

#[tauri::command]
pub async fn companion_stop(app: State<'_, App>) -> Result<Status, ()> {
    Ok(app.host.stop(false).await)
}

#[tauri::command]
pub async fn companion_status(app: State<'_, App>) -> Result<Status, ()> {
    Ok(app.host.slot.lock().await.status())
}
