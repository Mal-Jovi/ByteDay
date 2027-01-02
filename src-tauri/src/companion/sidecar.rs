//! One child per explicitly started host. Never invoke the system tailscale CLI.
use super::{http, reader::Reader, writes::Changed, Pairing, Server};
use std::{
    io::{self, BufRead, BufReader, Read, Write},
    net::Ipv4Addr,
    process::{Child, Command, Stdio},
    sync::Arc,
    time::Duration,
};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::{TcpListener, TcpStream},
    sync::{mpsc, oneshot, watch},
};
use uuid::Uuid;

const FAILED: &str = "The private companion stopped. Try starting it again.";
const START: &str = "Could not start the bundled Tailscale helper. Check your installation.";

#[derive(Clone)]
pub(super) enum Phase {
    Starting,
    Login(String),
    Ready(Arc<Pairing>),
    Failed(&'static str),
}

// Private, per-start pipe credentials. Neither value is part of the HTTP protocol.
#[derive(Clone, Copy)]
pub(super) struct Bridge {
    client: [u8; 32],
    server: [u8; 32],
}

impl Bridge {
    fn new() -> Self {
        fn key() -> [u8; 32] {
            let mut bytes = [0; 32];
            Uuid::new_v4().simple().encode_lower(&mut bytes);
            bytes
        }
        Self {
            client: key(),
            server: key(),
        }
    }

    pub(super) async fn verify(self, socket: &mut TcpStream) -> io::Result<()> {
        use subtle::ConstantTimeEq;
        let mut request = [0; 32];
        socket.read_exact(&mut request).await?;
        if !bool::from(request.ct_eq(&self.client)) {
            return Err(io::ErrorKind::PermissionDenied.into());
        }
        socket.write_all(&self.server).await
    }
}

fn trusted_login(url: &str) -> bool {
    url.strip_prefix("https://login.tailscale.com/a/")
        .is_some_and(|code| {
            (8..=256).contains(&code.len())
                && code
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b"-_".contains(&b))
        })
}

pub(super) fn login(url: &str) -> Result<(), &'static str> {
    if !trusted_login(url) {
        return Err("Invalid Tailscale login address.");
    }
    #[cfg(target_os = "macos")]
    let mut open = Command::new("/usr/bin/open");
    #[cfg(windows)]
    let mut open = Command::new(
        std::path::PathBuf::from(
            std::env::var_os("SystemRoot").ok_or("Missing Windows system path.")?,
        )
        .join("explorer.exe"),
    );
    #[cfg(not(any(windows, target_os = "macos")))]
    let mut open = Command::new("xdg-open");
    // No shell or renderer-supplied URL. Reap the opener outside the IPC call.
    let mut process = open
        .arg(url)
        .spawn()
        .map_err(|_| "Could not open your browser.")?;
    std::thread::spawn(move || {
        let _ = process.wait();
    });
    Ok(())
}

#[derive(serde::Deserialize)]
struct Message {
    kind: String,
    value: String,
}

struct OwnedChild(Child);

impl Drop for OwnedChild {
    fn drop(&mut self) {
        // Also covers cancellation, malformed protocol and panics.
        self.0.stdin.take();
        if !matches!(self.0.try_wait(), Ok(Some(_))) {
            let _ = self.0.kill();
            let _ = self.0.wait();
        }
    }
}

impl OwnedChild {
    async fn shutdown(mut self) {
        self.0.stdin.take();
        for _ in 0..50 {
            if matches!(self.0.try_wait(), Ok(Some(_))) {
                return;
            }
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
        // Drop forcibly reaps a helper which didn't acknowledge EOF.
    }

    fn spawn(
        mut cmd: Command,
        reader: &Reader,
        port: u16,
        bridge: Bridge,
    ) -> io::Result<(Self, mpsc::Receiver<Message>)> {
        let dir = reader.path.with_file_name("tsnet");
        // Do not pick up ambient Tailscale account keys, control URLs or debug knobs.
        for (name, _) in std::env::vars_os() {
            let key = name.to_string_lossy().to_ascii_uppercase();
            if key.starts_with("TS_") || key.starts_with("TSNET_") {
                cmd.env_remove(name);
            }
        }
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x08000000); // CREATE_NO_WINDOW
        }
        let mut child = Self(
            cmd.env("TS_NO_LOGS_NO_SUPPORT", "true")
                .stdin(Stdio::piped())
                .stdout(Stdio::piped())
                .stderr(Stdio::null())
                .spawn()?,
        );
        let setup = serde_json::json!({
            "Dir":dir, "Port":port,
            "Client":std::str::from_utf8(&bridge.client).unwrap(),
            "Server":std::str::from_utf8(&bridge.server).unwrap(),
        });
        writeln!(child.0.stdin.as_mut().unwrap(), "{setup}")?;
        let mut out = BufReader::new(child.0.stdout.take().unwrap());
        let (tx, rx) = mpsc::channel(8);
        std::thread::Builder::new()
            .name("companion-status".into())
            .spawn(move || loop {
                let mut line = String::new();
                if out.by_ref().take(4096).read_line(&mut line).is_err() || !line.ends_with('\n') {
                    break;
                }
                let Ok(msg) = serde_json::from_str(&line) else {
                    break;
                };
                if tx.blocking_send(msg).is_err() {
                    break;
                }
            })?;
        Ok((child, rx))
    }
}

pub(super) async fn start(
    reader: Reader,
    changed: Option<Changed>,
) -> Result<Server, &'static str> {
    let bin = std::env::current_exe()
        .map_err(|_| START)?
        .with_file_name(format!("byteday-tsnet{}", std::env::consts::EXE_SUFFIX));
    launch(Command::new(bin), reader, changed).await
}

async fn launch(
    cmd: Command,
    reader: Reader,
    changed: Option<Changed>,
) -> Result<Server, &'static str> {
    let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0))
        .await
        .map_err(|_| START)?;
    let port = listener.local_addr().map_err(|_| START)?.port();
    let bridge = Bridge::new();
    let (child, mut events) = OwnedChild::spawn(cmd, &reader, port, bridge).map_err(|_| START)?;
    let (stop, mut stopping) = oneshot::channel();
    let (state, node) = watch::channel(Phase::Starting);
    let task = tokio::spawn(async move {
        let result = tokio::select! {
            biased;
            _ = &mut stopping => None,
            result = ready(&mut events, &state,reader.generation.clone()) => Some(result),
        };
        match result {
            Some(Ok(pairing)) => {
                let (close, closed) = oneshot::channel();
                let service = http::serve(
                    listener,
                    closed,
                    Some(pairing.clone()),
                    reader,
                    changed,
                    Some(bridge),
                );
                tokio::pin!(service);
                state.send_replace(Phase::Ready(pairing.clone()));
                let finished = tokio::select! {
                    biased;
                    _ = &mut stopping => false,
                    _ = events.recv() => false,
                    _ = &mut service => true,
                };
                pairing.close();
                if !finished {
                    let _ = close.send(());
                    service.await;
                }
                state.send_replace(Phase::Failed(FAILED));
            }
            Some(Err(message)) => {
                state.send_replace(Phase::Failed(message));
            }
            None => {}
        }
        child.shutdown().await;
    });
    Ok(Server {
        stop,
        task,
        pairing: None,
        node: Some(node),
    })
}

async fn ready(
    events: &mut mpsc::Receiver<Message>,
    state: &watch::Sender<Phase>,
    generation: String,
) -> Result<Arc<Pairing>, &'static str> {
    let limit = tokio::time::sleep(Duration::from_secs(13 * 60));
    tokio::pin!(limit);
    loop {
        let msg = tokio::select! {
            _ = &mut limit => return Err("Tailscale sign-in timed out. Start hosting again."),
            msg = events.recv() => msg.ok_or(FAILED)?,
        };
        match msg.kind.as_str() {
            "login" if trusted_login(&msg.value) => { state.send_replace(Phase::Login(msg.value)); }
            "certificate" => { state.send_replace(Phase::Starting); }
            "ready" if msg.value.starts_with("https://") && msg.value.ends_with(".ts.net") => {
                return Pairing::new(&msg.value,generation).map(Arc::new);
            }
            "error" => return Err(match msg.value.as_str() {
                "https" => "Enable MagicDNS and HTTPS certificates in your Tailscale network.",
                "certificate" => "Could not obtain a Tailscale HTTPS certificate. Check your network and try again.",
                "connect" => "Could not join Tailscale. Check your connection and device approval.",
                "state" => "Could not open this planner profile's Tailscale device state.",
                _ => FAILED,
            }),
            _ => return Err(FAILED),
        }
    }
}

#[cfg(test)]
mod tests;
