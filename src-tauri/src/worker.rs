use crate::{
    db::get,
    sync::{Binding, Reconciler, Scan},
};
use anyhow::Result;
use notify::{RecommendedWatcher, Watcher};
use rusqlite::Connection;
use std::{
    io,
    path::Path,
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc, Arc, Mutex,
    },
    thread::{self, JoinHandle},
    time::{Duration, Instant},
};

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Phase {
    Local,
    #[default]
    Queued,
    Checking,
    Importing,
    Publishing,
    Offline,
    Failed,
    Pending,
    Synced,
}

#[derive(Default)]
pub struct Status(Mutex<(String, Phase, String)>);

impl Status {
    fn set(&self, generation: &str, phase: Phase, error: String) {
        *self.0.lock().unwrap() = (generation.into(), phase, error);
    }

    pub fn read(
        &self,
        c: &Connection,
        folder: &str,
        last: &str,
        pending: i64,
    ) -> Result<(Phase, String)> {
        if folder.is_empty() {
            return Ok((Phase::Local, String::new()));
        }
        let generation = get(c, "generation")?;
        let status = self.0.lock().unwrap();
        if generation != status.0 {
            return Ok((Phase::Queued, String::new()));
        }
        let phase = match status.1 {
            Phase::Synced if last.is_empty() => Phase::Queued,
            Phase::Synced if pending > 0 => Phase::Pending,
            phase => phase,
        };
        Ok((phase, status.2.clone()))
    }
}

// Notifications only add work. No callback or command takes a lock held
// across a provider call, SQLite transaction, or thread join.
struct Signals {
    wake: mpsc::SyncSender<()>,
    pending: Mutex<Scan>,
    stopped: AtomicBool,
    rewatch: AtomicBool,
    edits: AtomicBool,
}
impl Signals {
    fn signal(&self) {
        let _ = self.wake.try_send(());
    }
    fn watch(self: &Arc<Self>, path: &Path) -> notify::Result<RecommendedWatcher> {
        let signals = self.clone();
        let mut watcher =
            notify::recommended_watcher(move |event: notify::Result<notify::Event>| {
                let mut work = signals.pending.lock().unwrap();
                match event {
                    Ok(e) if e.kind.is_access() => return,
                    Ok(e) => {
                        if e.need_rescan() || e.paths.is_empty() {
                            work.check = true
                        }
                        for p in e.paths {
                            if p.file_name()
                                .is_some_and(|s| s.to_string_lossy().starts_with(".byteday-"))
                            {
                                continue;
                            }
                            if p.extension().is_some_and(|s| s == "json") {
                                work.paths.insert(p);
                            } else {
                                work.check = true;
                            }
                        }
                        if !work.check && work.paths.is_empty() {
                            return;
                        }
                    }
                    Err(_) => {
                        work.check = true;
                        signals.rewatch.store(true, Ordering::Release);
                    }
                }
                drop(work);
                signals.signal();
            })?;
        watcher.watch(path, notify::RecursiveMode::NonRecursive)?;
        Ok(watcher)
    }
}

pub struct Worker {
    signals: Arc<Signals>,
    pub status: Arc<Status>,
    handle: Mutex<Option<JoinHandle<()>>>,
}
impl Worker {
    pub fn start(c: Connection, notify: impl Fn() + Send + 'static) -> Result<Self> {
        let (wake, rx) = mpsc::sync_channel(1);
        let signals = Arc::new(Signals {
            wake,
            pending: Mutex::new(Scan::full()),
            stopped: AtomicBool::new(false),
            rewatch: AtomicBool::new(false),
            edits: AtomicBool::new(false),
        });
        let status = Arc::new(Status::default());
        let shared = signals.clone();
        let progress = status.clone();
        let handle = thread::Builder::new()
            .name("planner-sync".into())
            .spawn(move || run(c, shared, progress, rx, notify))?;
        Ok(Self {
            signals,
            status,
            handle: Mutex::new(Some(handle)),
        })
    }

    pub fn request(&self) {
        self.signals.pending.lock().unwrap().full = true;
        self.signals.signal();
    }
    pub fn changed(&self) {
        self.signals.edits.store(true, Ordering::Release);
        self.signals.signal()
    }
    pub fn shutdown(&self) {
        self.signals.stopped.store(true, Ordering::Release);
        self.signals.signal();
        let Some(handle) = self.handle.lock().unwrap().take() else {
            return;
        };
        // An OS filesystem call may never return. Bound application shutdown
        // while still allowing the thread to clean up once the call returns.
        let deadline = Instant::now() + Duration::from_secs(2);
        while !handle.is_finished() && Instant::now() < deadline {
            thread::sleep(Duration::from_millis(5))
        }
        if handle.is_finished() {
            let _ = handle.join();
        }
    }
}
impl Drop for Worker {
    fn drop(&mut self) {
        self.shutdown()
    }
}

fn run(
    mut c: Connection,
    signals: Arc<Signals>,
    status: Arc<Status>,
    rx: mpsc::Receiver<()>,
    notify: impl Fn(),
) {
    let mut watcher = None;
    let mut binding = None;
    let mut cache = Reconciler::default();
    let mut next = Instant::now();
    let mut retry_delay = Duration::from_secs(1);
    while !signals.stopped.load(Ordering::Acquire) {
        if next > Instant::now()
            && rx
                .recv_timeout(next.saturating_duration_since(Instant::now()))
                .is_ok()
        {
            if signals.stopped.load(Ordering::Acquire) {
                break;
            }
            // Let a burst of committed autosaves travel in one pack. Cap the
            // delay from the first edit, even when typing never stops.
            let batch =
                signals.edits.swap(false, Ordering::AcqRel) && cache.compact_files.is_some();
            let until = Instant::now() + Duration::from_millis(if batch { 1800 } else { 100 });
            while !signals.stopped.load(Ordering::Acquire)
                && !signals.pending.lock().unwrap().full
                && Instant::now() < until
            {
                if rx
                    .recv_timeout(until.saturating_duration_since(Instant::now()))
                    .is_err()
                {
                    break;
                }
            }
        }
        if signals.stopped.load(Ordering::Acquire) {
            break;
        }
        let mut scan = std::mem::take(&mut *signals.pending.lock().unwrap());
        if Instant::now() >= next {
            scan.check = true;
            next = Instant::now() + Duration::from_secs(30);
        }
        let current = match Binding::read(&mut c) {
            Ok(value) => value,
            Err(err) => {
                status.set(
                    &get(&c, "generation").unwrap_or_default(),
                    Phase::Failed,
                    err.to_string(),
                );
                notify();
                continue;
            }
        };
        if signals.rewatch.swap(false, Ordering::AcqRel) || binding.as_ref() != Some(&current) {
            watcher = None;
            binding = Some(current.clone());
            cache = Reconciler::default();
            scan = Scan::full();
        }
        if current.folder.as_os_str().is_empty() {
            // A local planner needs no filesystem polling. Configuration
            // commands and shutdown both wake this receiver.
            if rx.recv().is_err() {
                break;
            }
            next = Instant::now();
            continue;
        }
        let report = |phase| {
            status.set(&current.generation, phase, String::new());
            notify();
        };
        report(Phase::Checking);
        if watcher.is_none() {
            watcher = signals.watch(&current.folder).ok()
        }
        match cache.run(&mut c, &current, scan, &signals.stopped, report) {
            Ok(()) => {
                retry_delay = Duration::from_secs(1);
                report(Phase::Synced)
            }
            Err(err) => {
                // A provider can deliver the marker before its files, with no
                // usable follow-up notification. Retry briefly, then back off
                // to the normal sweep cadence for a persistent problem.
                next = next.min(Instant::now() + retry_delay);
                retry_delay = (retry_delay * 2).min(Duration::from_secs(30));
                let offline = err
                    .downcast_ref::<io::Error>()
                    .is_some_and(|e| e.kind() != io::ErrorKind::InvalidData);
                if offline {
                    watcher = None
                }
                status.set(
                    &current.generation,
                    if offline {
                        Phase::Offline
                    } else {
                        Phase::Failed
                    },
                    format!("{err:#}"),
                );
                notify();
            }
        }
    }
}
