mod http;
mod pairing;
mod reader;
mod sidecar;
mod writes;
use pairing::{Decision, Overview, Pairing};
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

#[derive(serde::Serialize)]
pub struct Status {
    builtin: bool,
    connecting: bool,
    login: bool,
    port: u16,
    listening: bool,
    access: Option<Overview>,
    error: Option<&'static str>,
}

struct Server {
    stop: oneshot::Sender<()>,
    task: JoinHandle<()>,
    pairing: Option<Arc<Pairing>>,
    node: Option<tokio::sync::watch::Receiver<sidecar::Phase>>,
}

impl Server {
    fn phase(&self) -> Option<sidecar::Phase> {
        self.node.as_ref().map(|rx| rx.borrow().clone())
    }

    fn active(&self) -> Option<Arc<Pairing>> {
        match self.phase() {
            Some(sidecar::Phase::Ready(pairing)) => Some(pairing),
            _ => self.pairing.clone(),
        }
    }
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
            self.error = Some(match self.server.as_ref().and_then(Server::phase) {
                Some(sidecar::Phase::Failed(message)) => message,
                _ => "The listener stopped unexpectedly. Try starting it again.",
            });
            self.server = None;
        }
        let phase = self.server.as_ref().and_then(Server::phase);
        Status {
            builtin: cfg!(feature = "tsnet"),
            login: matches!(phase, Some(sidecar::Phase::Login(_))),
            connecting: matches!(
                phase,
                Some(sidecar::Phase::Starting | sidecar::Phase::Login(_))
            ),
            port: self.port,
            access: self
                .server
                .as_ref()
                .and_then(Server::active)
                .map(|p| p.overview()),
            listening: self.server.is_some(),
            error: self.error,
        }
    }
}

#[derive(Default)]
pub struct Host {
    slot: Mutex<Slot>,
    status: Arc<crate::worker::Status>,
    changed: Option<writes::Changed>,
    // A workspace operation can outlive the IPC call. Keep starts disabled
    // through the blocking operation. Shared guards let workspace actions
    // retain their existing concurrency and never block exit on provider I/O.
    workspace: Arc<RwLock<()>>,
}

impl Host {
    pub fn new(status: Arc<crate::worker::Status>, changed: writes::Changed) -> Self {
        Self {
            status,
            changed: Some(changed),
            ..Self::default()
        }
    }

    pub async fn start(
        &self,
        path: PathBuf,
        port: u16,
        origin: Option<String>,
    ) -> Result<Status, &'static str> {
        self.launch(path, port, origin, false).await
    }

    async fn launch(
        &self,
        path: PathBuf,
        port: u16,
        origin: Option<String>,
        managed: bool,
    ) -> Result<Status, &'static str> {
        let _workspace = self
            .workspace
            .try_write()
            .map_err(|_| "Wait for the workspace change to finish.")?;
        let mut slot = self.slot.try_lock().map_err(|_| "The companion is busy.")?;
        if slot.exiting || slot.status().listening {
            return Err("The companion cannot start again.");
        }
        if !managed && port < 1024 {
            return Err("Choose a port between 1024 and 65535.");
        }
        let planner = path.clone();
        let generation = tauri::async_runtime::spawn_blocking(move || -> anyhow::Result<_> {
            let mut conn = db::connect(&path)?;
            let tx = conn.transaction()?;
            anyhow::ensure!(db::get(&tx, "ready")? == "yes", "Planner unavailable");
            db::get(&tx, "generation")
        })
        .await
        .ok()
        .and_then(Result::ok)
        .ok_or("Open a planner before starting the companion.")?;
        let reader = reader::Reader {
            path: planner,
            generation: generation.clone(),
            status: self.status.clone(),
        };
        if managed {
            slot.error = None;
            slot.server = Some(sidecar::start(reader, self.changed.clone()).await?);
            return Ok(slot.status());
        }
        let pairing = origin
            .map(|s| Pairing::new(&s, generation).map(Arc::new))
            .transpose()?;
        slot.port = port;
        slot.error = None;
        match TcpListener::bind((Ipv4Addr::LOCALHOST, port)).await {
            Ok(listener) => {
                let (stop, receiver) = oneshot::channel();
                slot.server = Some(Server {
                    stop,
                    task: tokio::spawn(http::serve(
                        listener,
                        receiver,
                        pairing.clone(),
                        reader,
                        self.changed.clone(),
                        None,
                    )),
                    pairing,
                    node: None,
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
            if let Some(pairing) = server.active() {
                pairing.close();
            }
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
pub async fn companion_start(
    app: State<'_, App>,
    port: u16,
    origin: Option<String>,
) -> Result<Status, &'static str> {
    if cfg!(feature = "tsnet") {
        app.host.launch(app.path.clone(), 0, None, true).await
    } else {
        app.host.start(app.path.clone(), port, origin).await
    }
}

#[tauri::command]
pub async fn companion_login(app: State<'_, App>) -> Result<(), &'static str> {
    let phase = app
        .host
        .slot
        .lock()
        .await
        .server
        .as_ref()
        .and_then(Server::phase);
    let Some(sidecar::Phase::Login(url)) = phase else {
        return Err("There is no pending Tailscale sign-in.");
    };
    tauri::async_runtime::spawn_blocking(move || sidecar::login(&url))
        .await
        .map_err(|_| "Could not open Tailscale.")?
}

#[tauri::command]
pub async fn companion_stop(app: State<'_, App>) -> Result<Status, ()> {
    Ok(app.host.stop(false).await)
}

#[tauri::command]
pub async fn companion_status(app: State<'_, App>) -> Result<Status, ()> {
    Ok(app.host.slot.lock().await.status())
}

#[tauri::command]
pub async fn companion_decide(
    app: State<'_, App>,
    decision: Decision,
) -> Result<Status, &'static str> {
    let mut slot = app.host.slot.lock().await;
    let pairing = slot
        .server
        .as_ref()
        .and_then(Server::active)
        .ok_or("Pairing is off.")?;
    pairing.decide(decision)?;
    Ok(slot.status())
}
