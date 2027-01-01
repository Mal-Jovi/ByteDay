//! The migration snapshot never changes. Later publications extend a pack
//! owned by one device. Coverage always means a validated canonical copy,
//! never a receipt, a filename, a provider conflict copy or a SQLite flag.
use super::*;
use crate::{publication::Directory, scan::Stamp};
use serde::de::DeserializeOwned;
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;

const SNAPSHOT_BYTES: usize = 4_000_000;
// Bound recurring uploads even if the provider transfers the whole file.
const ACTIVE_BYTES: usize = 512 * 1024;
const FILE_LIMIT: u64 = 5_400_000;

#[derive(Serialize, Deserialize, Clone, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub(super) struct Baseline {
    id: Uuid,
    parts: u32,
    digest: [u8; 32],
}

#[derive(Serialize, Deserialize, PartialEq)]
#[serde(deny_unknown_fields)]
struct Pack {
    workspace: Uuid,
    writer: Uuid,
    id: Uuid,
    part: u32,
    events: Vec<Event>,
}

#[derive(Serialize, Deserialize, PartialEq)]
#[serde(deny_unknown_fields)]
struct Receipt {
    workspace: Uuid,
    baseline: Baseline,
    device: Uuid,
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Checked<T> {
    data: T,
    digest: [u8; 32],
}

pub(super) struct Session<'a> {
    pub directory: &'a Directory,
    pub binding: &'a Binding,
    pub stopped: &'a AtomicBool,
    pub cipher: Option<&'a FolderCipher>,
    pub report: &'a dyn Fn(Phase),
    pub marker: &'a Marker,
}

type History = BTreeMap<Uuid, Event>;
type Listing = HashMap<PathBuf, Stamp>;

fn merge(history: &mut History, event: Event) -> Result<()> {
    event.check()?;
    if let Some(stored) = history.get(&event.id) {
        ensure!(stored == &event, "Revision ID collision for {}", event.id);
    } else {
        history.insert(event.id, event);
    }
    Ok(())
}

fn validate(history: &History) -> Result<()> {
    for (event, status) in classify(history.values()) {
        ensure!(
            status == Validity::Ready,
            "Incomplete or invalid history for {}. Keep all files and wait for sync.",
            event.id
        );
    }
    Ok(())
}

fn list(folder: &Path) -> Result<Listing> {
    let mut files = HashMap::new();
    for entry in fs::read_dir(folder)? {
        let path = entry?.path();
        if matches!(
            path.extension().and_then(|v| v.to_str()),
            Some("json" | "bdpack" | "bdsnap" | "bdack" | "workspace")
        ) {
            files.insert(path.clone(), Stamp::read(&path)?);
        }
    }
    Ok(files)
}

// Keep bounded segments. A large valid single revision gets its own segment.
fn append(pack: &mut Pack, pending: &mut Vec<Event>, limit: usize) -> Result<()> {
    let mut bytes = serde_json::to_vec(&pack.events)?.len();
    while let Some(next) = pending.last() {
        let len = serde_json::to_vec(next)?.len() + 1;
        if !pack.events.is_empty() && bytes + len > limit {
            break;
        }
        bytes += len;
        pack.events.push(pending.pop().unwrap());
    }
    Ok(())
}

impl Session<'_> {
    pub fn pin_key(&self) -> String {
        format!("compact:{}", self.marker.workspace)
    }

    fn check(&self, c: &Connection) -> Result<()> {
        self.directory.verify(&self.binding.folder)?;
        let now = marker(&self.binding.folder)?;
        ensure!(
            now.workspace == self.marker.workspace
                && now.schema == self.marker.schema
                && now.baseline == self.marker.baseline,
            "Sync folder changed during compaction"
        );
        if let (Some(cipher), Some(proof)) = (self.cipher, now.proof.as_ref()) {
            cipher.verify(proof)?;
        }
        self.binding.current(c, self.stopped)
    }

    fn encode<T: Serialize>(&self, kind: &str, data: &T) -> Result<Vec<u8>> {
        let bytes = serde_json::to_vec(data)?;
        let encoded = match self.cipher {
            Some(cipher) => serde_json::to_vec(
                &cipher
                    .key
                    .seal(&format!("ByteDay/v3/{kind}/{}", cipher.workspace), &bytes)?,
            )?,
            None => serde_json::to_vec(&Checked {
                data,
                digest: Sha256::digest(bytes).into(),
            })?,
        };
        ensure!(encoded.len() as u64 <= FILE_LIMIT, "Oversized sync file");
        Ok(encoded)
    }

    fn decode<T: DeserializeOwned + Serialize>(&self, kind: &str, bytes: &[u8]) -> Result<T> {
        if let Some(cipher) = self.cipher {
            let data = cipher.key.open(
                &format!("ByteDay/v3/{kind}/{}", cipher.workspace),
                &serde_json::from_slice(bytes)?,
            )?;
            return Ok(serde_json::from_slice(&data)?);
        }
        let checked: Checked<T> = serde_json::from_slice(bytes)?;
        let digest: [u8; 32] = Sha256::digest(serde_json::to_vec(&checked.data)?).into();
        ensure!(checked.digest == digest, "Damaged {kind} file");
        Ok(checked.data)
    }

    // File bytes are verified after the atomic rename and before any SQLite
    // acknowledgement. Only the marker and our own active tail may be replaced.
    fn write(
        &self,
        c: &Connection,
        name: &str,
        bytes: &[u8],
        prior: Option<&[u8]>,
    ) -> Result<Stamp> {
        let folder = &self.binding.folder;
        let path = folder.join(name);
        self.directory
            .write(folder, name, bytes, prior.is_some(), || {
                self.check(c)?;
                if let Some(expected) = prior {
                    ensure!(
                        read_regular(&path, FILE_LIMIT)? == expected,
                        "Sync file changed during publication"
                    );
                }
                Ok(())
            })?;
        let stamp = Stamp::read(&path)?;
        ensure!(
            read_regular(&path, FILE_LIMIT)? == bytes && stamp == Stamp::read(&path)?,
            "Could not verify {name}"
        );
        Ok(stamp)
    }

    fn backup(&self, c: &mut Connection, id: Uuid) -> Result<()> {
        let key = format!("compact-backup:{}:{id}", self.marker.workspace);
        if !get(c, &key)?.is_empty() {
            return Ok(());
        }
        let db = PathBuf::from(c.path().context("Missing local planner")?);
        let backup = db.with_file_name(format!("before-compact-{}.sqlite", Uuid::new_v4()));
        self.check(c)?;
        archive(c, "backup", &backup)?;
        read_backup(&backup).context("Could not verify the pre-migration SQLite backup")?;
        let tx = write_transaction(c)?;
        self.binding.current(&tx, self.stopped)?;
        set(&tx, &key, backup.to_str().context("Invalid backup path")?)?;
        tx.commit()?;
        Ok(())
    }

    fn pack(&self, writer: Uuid, id: Uuid, part: u32) -> Pack {
        Pack {
            workspace: self.marker.workspace,
            writer,
            id,
            part,
            events: vec![],
        }
    }

    fn snapshot(&self, baseline: &Baseline) -> Result<(History, HashSet<Uuid>)> {
        let mut history = History::new();
        let mut writers = HashSet::new();
        let mut hash = Sha256::new();
        ensure!(baseline.parts > 0, "Empty migration manifest");
        for part in 0..baseline.parts {
            let path = self
                .binding
                .folder
                .join(format!("{}-{part}.bdsnap", baseline.id));
            let bytes = read_regular(&path, FILE_LIMIT).context(
                "Waiting for the complete ByteDay snapshot. Keep the folder available offline.",
            )?;
            hash.update(&bytes);
            let pack: Pack = self.decode("snapshot", &bytes)?;
            ensure!(
                pack.workspace == self.marker.workspace
                    && pack.id == baseline.id
                    && pack.part == part,
                "Wrong migration snapshot"
            );
            writers.insert(pack.writer);
            for event in pack.events {
                writers.insert(event.device);
                merge(&mut history, event)?;
            }
        }
        let digest: [u8; 32] = hash.finalize().into();
        ensure!(
            digest == baseline.digest,
            "Migration snapshot checksum mismatch"
        );
        validate(&history)?;
        Ok((history, writers))
    }

    pub fn migrate(&self, c: &mut Connection) -> Result<()> {
        // Reuse verified parts and the private backup across a crash or a
        // failed marker replacement, including randomized encrypted bytes.
        let tx = c.transaction()?;
        self.binding.current(&tx, self.stopped)?;
        let writer = get(&tx, "device")?.parse()?;
        let cursor = cursor(&tx)?;
        let mut history = History::new();
        for event in events(&tx, None)? {
            merge(&mut history, event)?;
        }
        tx.commit()?;
        validate(&history)?;
        let id = Uuid::new_v5(
            &self.marker.workspace,
            format!("{}:{writer}:{cursor}", self.binding.generation).as_bytes(),
        );
        self.backup(c, id)?;
        let mut pending = history.values().rev().cloned().collect();
        let mut hash = Sha256::new();
        let mut parts = 0;
        loop {
            let mut pack = self.pack(writer, id, parts);
            append(&mut pack, &mut pending, SNAPSHOT_BYTES)?;
            let name = format!("{id}-{parts}.bdsnap");
            let path = self.binding.folder.join(&name);
            let bytes = if path.try_exists()? {
                let staged = read_regular(&path, FILE_LIMIT)?;
                ensure!(
                    self.decode::<Pack>("snapshot", &staged)? == pack,
                    "Staged snapshot differs from local history"
                );
                staged
            } else {
                let bytes = self.encode("snapshot", &pack)?;
                self.write(c, &name, &bytes, None)?;
                bytes
            };
            hash.update(bytes);
            parts += 1;
            if pending.is_empty() {
                break;
            }
        }
        let baseline = Baseline {
            id,
            parts,
            digest: hash.finalize().into(),
        };
        ensure!(
            self.snapshot(&baseline)?.0 == history,
            "Snapshot did not preserve all revisions"
        );
        let before = read_regular(&self.binding.folder.join(WORKSPACE_FILE), 4096)?;
        let mut upgraded: Marker = serde_json::from_slice(&before)?;
        upgraded.schema = self.marker.schema + 2;
        upgraded.baseline = Some(baseline);
        self.write(
            c,
            WORKSPACE_FILE,
            &serde_json::to_vec(&upgraded)?,
            Some(&before),
        )?;
        let next = Session {
            marker: &upgraded,
            ..*self
        };
        next.run(c, &mut None, true)
    }

    // Read one immutable receipt for each writer in the baseline. A device
    // offline for months cannot be silently voted out by elapsed time.
    fn acknowledge(
        &self,
        c: &Connection,
        baseline: &Baseline,
        writers: &HashSet<Uuid>,
        device: Uuid,
    ) -> Result<usize> {
        let mut count = 0;
        for &writer in writers {
            let name = format!("{}-{writer}.bdack", baseline.id);
            let path = self.binding.folder.join(&name);
            let receipt = Receipt {
                workspace: self.marker.workspace,
                baseline: baseline.clone(),
                device: writer,
            };
            if !path.try_exists()? {
                if writer != device {
                    continue;
                }
                self.write(c, &name, &self.encode("receipt", &receipt)?, None)?;
            }
            let bytes = read_regular(&path, 4096)?;
            ensure!(
                self.decode::<Receipt>("receipt", &bytes)? == receipt,
                "Wrong migration receipt"
            );
            count += 1;
        }
        Ok(count)
    }

    fn retire(&self, c: &Connection, baseline: &Baseline, legacy: &[PathBuf]) -> Result<()> {
        if legacy.is_empty() {
            return Ok(());
        }
        // Verify again immediately before cleanup, regardless of cached stamps.
        let (originals, _) = self.snapshot(baseline)?;
        for path in legacy {
            let Some(name) = path.file_stem().and_then(|s| s.to_str()) else {
                continue;
            };
            let Ok(id) = name.parse::<Uuid>() else {
                continue;
            };
            let Some(expected) = originals.get(&id) else {
                continue;
            };
            if name != id.to_string() || !path.try_exists()? {
                continue;
            }
            self.check(c)?;
            let stamp = Stamp::read(path)?;
            let event = read_event(path, fs::symlink_metadata(path)?.len(), self.cipher)?;
            ensure!(
                &event == expected && stamp == Stamp::read(path)?,
                "Legacy revision changed during migration"
            );
            self.directory.retire_revision(&self.binding.folder, id)?;
        }
        Ok(())
    }

    fn publish(
        &self,
        c: &Connection,
        device: Uuid,
        mut tail: Option<(Pack, Vec<u8>)>,
        mut pending: Vec<Event>,
        files: &mut Listing,
    ) -> Result<()> {
        let key = format!("tail:{}", self.marker.workspace);
        while !pending.is_empty() {
            let (mut pack, prior) = match tail.take() {
                Some((pack, bytes)) => (pack, Some(bytes)),
                None => (self.pack(device, Uuid::new_v4(), 0), None),
            };
            let before = pending.len();
            append(&mut pack, &mut pending, ACTIVE_BYTES)?;
            // No space left in the current segment. It becomes immutable.
            if before == pending.len() {
                continue;
            }
            let name = format!("{}.bdpack", pack.id);
            let bytes = self.encode("pack", &pack)?;
            let stamp = self.write(c, &name, &bytes, prior.as_deref())?;
            files.insert(self.binding.folder.join(&name), stamp);
            ensure!(
                self.decode::<Pack>("pack", &bytes)? == pack,
                "Pack readback failed"
            );
            if prior.is_none() {
                set(c, &key, &pack.id.to_string())?;
            }
        }
        Ok(())
    }

    // A local-only wake with a verified, unchanged directory should cost
    // one active pack plus the affected records, independent of folder age.
    fn local_edits(
        &self,
        c: &mut Connection,
        device: Uuid,
        tail_id: &str,
        files: &mut Listing,
    ) -> Result<()> {
        let tx = c.transaction()?;
        let mut records = History::new();
        for event in affected_events(&tx, &crate::scan::Changes::default())? {
            merge(&mut records, event)?;
        }
        validate(&records)?;
        let pending = {
            let mut q = tx.prepare("SELECT id FROM events WHERE sent=0")?;
            let rows = q.query_map([], |row| row.get::<_, String>(0))?;
            rows.map(|s| Ok(s?.parse::<Uuid>()?))
                .collect::<Result<Vec<_>>>()?
        };
        tx.commit()?;
        let tail = if let Some((id, path, stamp)) = tail_id.parse::<Uuid>().ok().and_then(|id| {
            let path = self.binding.folder.join(format!("{id}.bdpack"));
            files.get(&path).map(|stamp| (id, path, stamp))
        }) {
            let bytes = read_regular(&path, FILE_LIMIT)?;
            let pack: Pack = self.decode("pack", &bytes)?;
            ensure!(
                &Stamp::read(&path)? == stamp
                    && pack.id == id
                    && pack.writer == device
                    && pack.workspace == self.marker.workspace
                    && pack.part == 0,
                "Active sync pack changed"
            );
            Some((pack, bytes))
        } else {
            None
        };
        let changes = pending
            .iter()
            .map(|id| records.remove(id).context("Missing local revision"))
            .collect::<Result<Vec<_>>>()?;
        (self.report)(Phase::Publishing);
        self.publish(c, device, tail, changes, files)?;
        self.check(c)?;
        let tx = write_transaction(c)?;
        self.binding.current(&tx, self.stopped)?;
        tx.execute(
            "UPDATE events SET sent=1 WHERE sent=0 AND id IN (SELECT value FROM json_each(?))",
            [serde_json::to_string(&pending)?],
        )?;
        set(&tx, "last", &chrono::Utc::now().to_rfc3339())?;
        tx.commit()?;
        Ok(())
    }

    pub fn run(&self, c: &mut Connection, cache: &mut Option<Listing>, force: bool) -> Result<()> {
        let folder = &self.binding.folder;
        let pin = self
            .marker
            .baseline
            .as_ref()
            .map_or_else(|| "new".to_owned(), |b| b.id.to_string());
        let previous = get(c, &self.pin_key())?;
        ensure!(
            previous.is_empty() || previous == pin,
            "Unexpected compact workspace generation. Keep both copies and check the folder."
        );
        let mut files = list(folder)?;
        let unchanged = !force && cache.as_ref() == Some(&files) && previous == pin;
        if unchanged
            && !c.query_row(
                "SELECT EXISTS(SELECT 1 FROM events WHERE sent=0)",
                [],
                |r| r.get::<_, bool>(0),
            )?
        {
            return self.check(c);
        }
        // Multiple windows can have independent workers. Serialize read-extend-
        // replace on this installation without holding a SQLite transaction.
        let lock_path =
            Path::new(c.path().context("Missing local database")?).with_extension("pack-lock");
        let lock = fs::File::options()
            .create(true)
            .truncate(false)
            .write(true)
            .open(lock_path)?;
        lock.try_lock()
            .context("Another window is syncing. Retrying shortly.")?;
        let device = get(c, "device")?.parse()?;
        let tail_id = get(c, &format!("tail:{}", self.marker.workspace))?;
        if unchanged {
            self.local_edits(c, device, &tail_id, &mut files)?;
            *cache = Some(files);
            return Ok(());
        }
        let (mut history, writers) = match &self.marker.baseline {
            Some(baseline) => self.snapshot(baseline)?,
            None => (History::new(), HashSet::new()),
        };
        let mut covered: HashSet<_> = history.keys().copied().collect();
        let mut legacy = Vec::new();
        let mut tail = None;
        for path in files.keys() {
            self.binding.current(c, self.stopped)?;
            match path.extension().and_then(|s| s.to_str()) {
                Some("json") => {
                    merge(
                        &mut history,
                        read_event(path, fs::symlink_metadata(path)?.len(), self.cipher)?,
                    )?;
                    legacy.push(path.clone());
                }
                Some("bdpack") => {
                    let bytes = read_regular(path, FILE_LIMIT)?;
                    let pack: Pack = self
                        .decode("pack", &bytes)
                        .with_context(|| format!("Cannot verify {}", path.display()))?;
                    ensure!(
                        pack.workspace == self.marker.workspace
                            && pack.part == 0
                            && !pack.events.is_empty(),
                        "Invalid sync pack"
                    );
                    let stem = path
                        .file_stem()
                        .and_then(|v| v.to_str())
                        .unwrap_or_default();
                    let canonical = stem == pack.id.to_string();
                    ensure!(
                        canonical || stem.parse::<Uuid>().is_err(),
                        "Sync pack ID does not match filename"
                    );
                    for event in &pack.events {
                        if canonical {
                            covered.insert(event.id);
                        }
                        merge(&mut history, event.clone())?;
                    }
                    if canonical && stem == tail_id && pack.writer == device {
                        tail = Some((pack, bytes));
                    }
                }
                _ => {}
            }
        }
        let local = events(c, None)?;
        let known: HashSet<_> = local.iter().map(|e| e.id).collect();
        for event in local {
            merge(&mut history, event)?;
        }
        validate(&history)?;
        self.check(c)?;
        if let Some(baseline) = &self.marker.baseline {
            self.backup(c, baseline.id)?;
        }
        if history.len() > known.len() {
            (self.report)(Phase::Importing);
            self.check(c)?;
            let tx = write_transaction(c)?;
            self.binding.current(&tx, self.stopped)?;
            for e in history.values().filter(|e| !known.contains(&e.id)) {
                insert(&tx, e, false)?;
            }
            tx.commit()?;
        }
        let missing: Vec<_> = history
            .values()
            .filter(|e| !covered.contains(&e.id))
            .cloned()
            .collect();
        if !missing.is_empty() {
            (self.report)(Phase::Publishing);
            self.publish(c, device, tail, missing, &mut files)?;
        }
        self.check(c)?;
        let mut status = "ready".to_string();
        if let Some(baseline) = &self.marker.baseline {
            let count = self.acknowledge(c, baseline, &writers, device)?;
            if count == writers.len() {
                self.retire(c, baseline, &legacy)?;
            } else {
                status = format!("{count}/{}", writers.len());
            }
        }
        self.check(c)?;
        let tx = write_transaction(c)?;
        self.binding.current(&tx, self.stopped)?;
        // Never acknowledge an edit that arrived while the provider was busy.
        tx.execute(
            "UPDATE events SET sent=1 WHERE sent=0 AND id IN (SELECT value FROM json_each(?))",
            [serde_json::to_string(&history.keys().collect::<Vec<_>>())?],
        )?;
        set(&tx, &self.pin_key(), &pin)?;
        set(&tx, "compact_status", &status)?;
        set(&tx, "compact_request", "")?;
        set(&tx, "last", &chrono::Utc::now().to_rfc3339())?;
        tx.commit()?;
        // Cache input stamps plus our verified writes only. No unrelated
        // provider change during this pass can be mistaken for our work.
        *cache = Some(files);
        Ok(())
    }
}
