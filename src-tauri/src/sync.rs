mod compact;
use crate::privacy::{Envelope, FolderCipher, Secret};
pub use crate::scan::{Reconciler, Scan};
use crate::worker::Phase;
use crate::{db::*, model::*};
use anyhow::{ensure, Context, Result};
use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use std::{
    collections::{HashMap, HashSet},
    fs,
    io::{self, Read, Write},
    path::{Path, PathBuf},
    sync::atomic::{AtomicBool, Ordering},
    time::Instant,
};
use uuid::Uuid;

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Marker {
    schema: u8,
    workspace: Uuid,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    proof: Option<Envelope>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    baseline: Option<compact::Baseline>,
}
fn atomic(path: &Path, bytes: &[u8]) -> Result<()> {
    let mut tmp = tempfile::Builder::new()
        .prefix(".byteday-")
        .tempfile_in(path.parent().unwrap())?;
    tmp.write_all(bytes)?;
    tmp.as_file().sync_all()?;
    tmp.persist_noclobber(path)?;
    Ok(())
}
const WORKSPACE_FILE: &str = "byteday.workspace";

fn read_regular(path: &Path, limit: u64) -> io::Result<Vec<u8>> {
    let metadata = fs::symlink_metadata(path)?;
    if !metadata.is_file() {
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            "Expected a regular file",
        ));
    }
    read_bounded(path, metadata.len(), limit)
}

fn read_bounded(path: &Path, len: u64, limit: u64) -> io::Result<Vec<u8>> {
    let invalid = || io::Error::new(io::ErrorKind::InvalidData, "Invalid file type or size");
    if len > limit {
        return Err(invalid());
    }
    #[cfg(unix)]
    let file = {
        use rustix::fs::{open, Mode, OFlags};
        fs::File::from(open(
            path,
            OFlags::RDONLY | OFlags::NOFOLLOW | OFlags::NONBLOCK | OFlags::CLOEXEC,
            Mode::empty(),
        )?)
    };
    #[cfg(not(unix))]
    let file = fs::File::open(path)?;
    if !file.metadata()?.is_file() {
        return Err(invalid());
    }
    let mut bytes = Vec::with_capacity(len as usize);
    file.take(limit + 1).read_to_end(&mut bytes)?;
    if bytes.len() as u64 > limit {
        return Err(invalid());
    }
    Ok(bytes)
}

fn marker(folder: &Path) -> Result<Marker> {
    let bytes = read_regular(&folder.join(WORKSPACE_FILE), 4096)
        .context("Cannot read the ByteDay workspace. Check the folder and cloud availability.")?;
    let m: Marker = serde_json::from_slice(&bytes)?;
    ensure!(
        matches!(
            (m.schema, m.proof.is_some()),
            (1 | 3, false) | (2 | 4, true)
        ) && (m.baseline.is_none() || m.schema >= 3),
        "Unsupported or incomplete workspace marker"
    );
    Ok(m)
}
pub fn compact_status(c: &Connection) -> Result<String> {
    let status = get(c, "compact_status")?;
    if !get(c, "compact_request")?.is_empty() {
        return Ok("checking".into());
    }
    if status.is_empty() && !get(c, "folder")?.is_empty() {
        return Ok("offer".into());
    }
    Ok(status)
}

pub fn choose_compaction(c: &mut Connection, upgrade: bool) -> Result<()> {
    let tx = write_transaction(c)?;
    let generation = get(&tx, "generation")?;
    ensure!(
        !get(&tx, "folder")?.is_empty() && !generation.is_empty(),
        "Connect a workspace first"
    );
    ensure!(
        get(&tx, "compact_status")?.is_empty(),
        "This folder is already compact"
    );
    if upgrade {
        set(&tx, "compact_request", &generation)?;
    } else {
        set(&tx, "compact_status", "skipped")?;
    }
    tx.commit()?;
    Ok(())
}

pub fn configure(c: &mut Connection, mode: &str, path: &Path) -> Result<()> {
    setup_folder(c, mode, path, "")
}

fn account(c: &Connection, id: Uuid) -> Result<String> {
    Ok(format!("{}-{id}", get(c, "device")?))
}

pub fn setup_folder(c: &mut Connection, mode: &str, path: &Path, code: &str) -> Result<()> {
    setup_format(c, mode, path, code, true)
}

#[cfg(test)]
pub fn legacy_folder(c: &mut Connection, mode: &str, path: &Path, code: &str) -> Result<()> {
    setup_format(c, mode, path, code, false)
}

fn setup_format(
    c: &mut Connection,
    mode: &str,
    path: &Path,
    code: &str,
    compact: bool,
) -> Result<()> {
    let protected = matches!(mode, "secure" | "unlock");
    // Do potentially slow filesystem operations before reserving the SQLite writer.
    let generation = get(c, "generation")?;
    let workspace = if mode == "local" {
        None
    } else {
        let folder = path.canonicalize()?;
        ensure!(folder.is_dir(), "Choose a folder");
        let db = PathBuf::from(c.path().unwrap()).canonicalize()?;
        ensure!(
            !db.starts_with(&folder) && !folder.starts_with(db.parent().unwrap()),
            "Select a folder separate from the local database"
        );
        let m = if matches!(mode, "new" | "secure") {
            ensure!(
                fs::read_dir(&folder)?.all(|f| f.is_ok_and(|e| e.file_name() == ".DS_Store")),
                "Choose an empty folder for a new workspace"
            );
            let workspace = Uuid::new_v4();
            let proof = if protected {
                let cipher = FolderCipher {
                    workspace,
                    key: Secret::parse(code)?,
                };
                let proof = cipher.proof()?;
                cipher.key.remember(&account(c, workspace)?)?;
                Some(proof)
            } else {
                None
            };
            let m = Marker {
                schema: 1 + u8::from(protected) + 2 * u8::from(compact),
                baseline: None,
                workspace,
                proof,
            };
            atomic(&folder.join(WORKSPACE_FILE), &serde_json::to_vec(&m)?)?;
            m
        } else {
            ensure!(matches!(mode, "connect" | "unlock"), "Unknown setup option");
            let m = marker(&folder)?;
            ensure!(protected==m.proof.is_some(),"Workspace protection differs. Choose the matching encryption option and try again.");
            if let Some(proof) = &m.proof {
                let account = account(c, m.workspace)?;
                let key = if code.is_empty() {
                    Secret::load(&account)?
                } else {
                    Secret::parse(code)?
                };
                let cipher = FolderCipher {
                    workspace: m.workspace,
                    key,
                };
                cipher.verify(proof)?;
                if !code.is_empty() {
                    cipher.key.remember(&account)?;
                }
            }
            m
        };
        Some((m.workspace, folder, m.schema >= 3))
    };
    let tx = write_transaction(c)?;
    ensure!(
        generation == get(&tx, "generation")?,
        "Folder selection changed. Try again."
    );
    set(&tx, "generation", &Uuid::new_v4().to_string())?;
    set(&tx, "compact_request", "")?;
    set(&tx, "compact_status", "")?;
    if let Some((id, folder, packed)) = workspace {
        if packed {
            set(&tx, "compact_status", "checking")?;
        }
        set(
            &tx,
            "folder_canonical",
            folder.to_str().context("Invalid path")?,
        )?;
        set(&tx, "folder", path.to_str().context("Invalid path")?)?;
        set(&tx, "workspace", &id.to_string())?;
        tx.execute("UPDATE events SET sent=0", [])?;
    } else {
        set(&tx, "folder", "")?;
        set(&tx, "folder_canonical", "")?;
        set(&tx, "workspace", "")?;
    }
    set(&tx, "encrypted", if protected { "yes" } else { "no" })?;
    set(&tx, "ready", "yes")?;
    set(&tx, "last", "")?;
    // Errors are scoped to the running worker and the current selection.
    tx.execute("DELETE FROM config WHERE key='error'", [])?;
    tx.commit()?;
    Ok(())
}
pub(crate) fn read_event(path: &Path, len: u64, cipher: Option<&FolderCipher>) -> Result<Event> {
    let e: Event = if let Some(cipher) = cipher {
        // A 4 MB event plus the tag, base64 encoding and envelope.
        let bytes = cipher.decode(&read_bounded(path, len, 5_340_000)?)?;
        ensure!(bytes.len() <= 4_000_000, "Oversized encrypted event");
        serde_json::from_slice(&bytes)?
    } else {
        serde_json::from_slice(&read_bounded(path, len, 4_000_000)?)?
    };
    // Providers may append a copy suffix. An actual UUID filename, however,
    // must identify the revision inside it.
    if let Some(id) = path
        .file_stem()
        .and_then(|s| s.to_str())
        .and_then(|s| Uuid::parse_str(s).ok())
    {
        ensure!(id == e.id, "Revision ID does not match filename");
    }
    e.check()?;
    Ok(e)
}
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Binding {
    pub folder: PathBuf,
    workspace: String,
    encrypted: bool,
    pub generation: String,
}
impl Binding {
    pub fn read(c: &mut Connection) -> Result<Self> {
        let tx = c.transaction()?;
        Ok(Self {
            folder: get(&tx, "folder")?.into(),
            workspace: get(&tx, "workspace")?,
            encrypted: get(&tx, "encrypted")? == "yes",
            generation: get(&tx, "generation")?,
        })
    }
    fn current(&self, c: &Connection, stopped: &AtomicBool) -> Result<()> {
        ensure!(
            !stopped.load(Ordering::Acquire) && get(c, "generation")? == self.generation,
            "Workspace changed during sync"
        );
        Ok(())
    }
}

// A candidate can collide with a different record's revision or point to
// a parent of another type. Include those histories in causal validation.
fn affected_events(c: &Connection, changes: &crate::scan::Changes) -> Result<Vec<Event>> {
    let mut ids = changes.affected.clone();
    let mut records = HashSet::new();
    for e in &changes.candidates {
        ids.insert(e.id);
        ids.extend(&e.parents);
        records.insert(e.record);
    }
    let mut q = c.prepare(
        "SELECT json FROM events WHERE record IN (
        SELECT record FROM events WHERE sent=0
        UNION SELECT record FROM events WHERE id IN (SELECT value FROM json_each(?1))
        UNION SELECT value FROM json_each(?2))",
    )?;
    let rows = q.query_map(
        [
            serde_json::to_string(&ids)?,
            serde_json::to_string(&records)?,
        ],
        |r| r.get::<_, String>(0),
    )?;
    rows.map(|row| Ok(serde_json::from_str(&row?)?)).collect()
}

#[cfg(test)]
pub fn reconcile(c: &mut Connection) -> Result<()> {
    let binding = Binding::read(c)?;
    Reconciler::default().run(c, &binding, Scan::full(), &AtomicBool::new(false), |_| {})
}

impl Reconciler {
    pub fn run(
        &mut self,
        c: &mut Connection,
        binding: &Binding,
        mut scan: Scan,
        stopped: &AtomicBool,
        report: impl Fn(Phase),
    ) -> Result<()> {
        let folder = &binding.folder;
        if folder.as_os_str().is_empty() {
            return Ok(());
        }
        if self.generation.as_ref() != Some(&binding.generation) {
            *self = Self::default();
            self.generation = Some(binding.generation.clone());
        }
        let migrate =
            get(c, "compact_request")? == binding.generation && !binding.generation.is_empty();
        scan.full |= self.needs_verification() || migrate;
        let full = scan.full;
        // If a pass was interrupted or found invalid data, revisit all
        // unsettled histories and files before reporting success.
        let all = full || self.retry;
        scan.check |= self.retry;
        self.retry = true;
        binding.current(c, stopped)?;
        let cipher = if binding.encrypted {
            let workspace = binding.workspace.parse()?;
            Some(FolderCipher {
                workspace,
                key: Secret::load(&account(c, workspace)?)?,
            })
        } else {
            None
        };
        let cipher = cipher.as_ref();
        let directory = crate::publication::Directory::open(folder)?;
        let initial = marker(folder)?;
        let check = |c: &Connection| -> Result<()> {
            directory.verify(folder)?;
            let marker = marker(folder)?;
            ensure!(
                marker.workspace.to_string() == binding.workspace
                    && marker.proof.is_some() == binding.encrypted
                    && marker.schema == initial.schema
                    && marker.baseline == initial.baseline,
                "Workspace identity changed. Reconnect through Settings."
            );
            if let (Some(cipher), Some(proof)) = (cipher, &marker.proof) {
                cipher.verify(proof)?;
            }
            binding.current(c, stopped)
        };
        check(c)?;
        let session = compact::Session {
            directory: &directory,
            binding,
            stopped,
            cipher,
            report: &report,
            marker: &initial,
        };
        if session.marker.schema >= 3 {
            session.run(c, &mut self.compact_files, all || !scan.paths.is_empty())?;
            if full {
                self.verified = Some(Instant::now());
            }
            self.retry = false;
            return Ok(());
        }
        ensure!(
            get(c, &session.pin_key())?.is_empty(),
            "Compact sync marker missing. Wait for the correct workspace to download."
        );
        // Compare known revisions while streaming a full verification so
        // the directory and SQLite need not both fit in memory twice.
        let mut seen: HashMap<Uuid, Event> = if all {
            events(c, None)?.into_iter().map(|e| (e.id, e)).collect()
        } else {
            HashMap::new()
        };
        let mut changes = self.scan(folder, scan, &seen, cipher, || binding.current(c, stopped))?;
        let mut errors = std::mem::take(&mut changes.errors);
        if !all {
            seen.extend(affected_events(c, &changes)?.into_iter().map(|e| (e.id, e)));
        }
        let existing: HashSet<_> = seen.keys().copied().collect();
        let mut blocked = HashSet::new();
        for e in std::mem::take(&mut changes.candidates) {
            if seen.get(&e.id).is_some_and(|other| other != &e) {
                if blocked.insert(e.id) {
                    errors.push(format!("ID collision for {}", e.id));
                }
                continue;
            }
            seen.entry(e.id).or_insert(e);
        }
        // Do not let directory order decide between incompatible roots or events.
        // A previously accepted local kind remains authoritative.
        let local_kinds: HashMap<_, _> = seen
            .values()
            .filter(|e| existing.contains(&e.id) && e.parents.is_empty())
            .map(|e| (e.record, &e.kind))
            .collect();
        let mut kinds = HashMap::new();
        let mut mixed = HashSet::new();
        for e in seen
            .values()
            .filter(|e| e.parents.is_empty() && !blocked.contains(&e.id))
        {
            if kinds
                .insert(e.record, &e.kind)
                .is_some_and(|kind| kind != &e.kind)
            {
                mixed.insert(e.record);
            }
        }
        let mut incoming = vec![];
        let mut publish = vec![];
        let mut waiting = 0;
        for (e, status) in classify(seen.values().filter(|e| {
            !mixed.contains(&e.record) || local_kinds.get(&e.record).copied() == Some(&e.kind)
        })) {
            if blocked.contains(&e.id) || e.parents.iter().any(|p| blocked.contains(p)) {
                blocked.insert(e.id);
                continue;
            }
            match status {
                Validity::Invalid => {
                    errors.push(format!(
                        "Invalid ancestry or identity for revision {}",
                        e.id
                    ));
                    continue;
                }
                Validity::Waiting => waiting += 1,
                Validity::Ready => publish.push(e),
            }
            if !existing.contains(&e.id) {
                incoming.push(e);
            }
        }
        for id in mixed {
            errors.push(format!("Multiple record types for {id}"));
        }
        if waiting > 0 {
            errors.push(format!("{waiting} revisions waiting for valid parents"));
        }
        if !incoming.is_empty() {
            report(Phase::Importing);
            check(c)?;
            let tx = write_transaction(c)?;
            binding.current(&tx, stopped)?;
            for e in incoming {
                ensure!(!stopped.load(Ordering::Acquire), "Sync stopped");
                insert(&tx, e, changes.canonical(e.id))?;
            }
            tx.commit()?;
        }
        if full {
            self.verified = Some(Instant::now());
        }
        let mut pending = c
            .prepare("SELECT id FROM events WHERE sent=0")?
            .query_map([], |r| r.get::<_, String>(0))?
            .map(|id| Ok(Uuid::parse_str(&id?)?))
            .collect::<Result<HashSet<_>>>()?;
        let mut sent = vec![];
        let mut publishing = false;
        for e in publish {
            self.confirm(&mut changes, e.id);
            if !self.contains(e.id) {
                if !publishing {
                    report(Phase::Publishing);
                    publishing = true;
                }
                let p = folder.join(format!("{}.json", e.id));
                let mut bytes = serde_json::to_vec(e)?;
                if let Some(cipher) = cipher {
                    bytes = cipher.encode(&bytes)?;
                }
                let result = directory.publish(folder, e.id, &bytes, || check(c));
                if result.is_err() {
                    check(c)?
                }
                // A competing no-clobber publish is fine only for identical content.
                if let Err(err) = self.published(&p, e, cipher) {
                    errors.push(format!(
                        "Could not publish {} — {}",
                        e.id,
                        result.err().unwrap_or(err)
                    ));
                    continue;
                }
            }
            if pending.remove(&e.id) {
                sent.push(e.id);
            }
        }
        check(c)?;
        let tx = write_transaction(c)?;
        binding.current(&tx, stopped)?;
        if !sent.is_empty() {
            tx.execute(
                "UPDATE events SET sent=1 WHERE sent=0 AND id IN (SELECT value FROM json_each(?))",
                [serde_json::to_string(&sent)?],
            )?;
        }
        if errors.is_empty() {
            set(&tx, "last", &chrono::Utc::now().to_rfc3339())?;
        }
        tx.commit()?;
        ensure!(
            errors.is_empty(),
            "{} sync issue(s). {}",
            errors.len(),
            errors[0]
        );
        if migrate {
            report(Phase::Publishing);
            session.migrate(c)?;
            self.verified = None;
        }
        self.retry = false;
        Ok(())
    }
}
pub fn archive(c: &mut Connection, mode: &str, path: &Path) -> Result<()> {
    archive_with_key(c, mode, path, "")
}

struct Archive {
    events: Vec<Event>,
    attachments: HashMap<Uuid, Vec<crate::photos::Photo>>,
}
fn read_backup(path: &Path) -> Result<Archive> {
    // Detect the format from the file itself. Native save dialogs can
    // change extensions and older exports did not require an extension.
    let mut header = [0; 16];
    let mut file = fs::File::open(path)?;
    ensure!(file.metadata()?.is_file(), "Choose a regular backup file");
    if file.read_exact(&mut header).is_ok() && &header == b"SQLite format 3\0" {
        let source = Connection::open_with_flags(path, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY)?;
        source.execute_batch("PRAGMA trusted_schema=OFF; PRAGMA query_only=ON; BEGIN;")?;
        let check: String = source.query_row("PRAGMA quick_check(1)", [], |r| r.get(0))?;
        ensure!(check == "ok", "Damaged SQLite backup");
        let mut q = source.prepare("SELECT id,record,json FROM events")?;
        let rows = q.query_map([], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, String>(2)?,
            ))
        })?;
        let events = rows
            .map(|row| {
                let (id, record, json) = row?;
                let event: Event = serde_json::from_str(&json)?;
                ensure!(
                    event.id.to_string() == id && event.record.to_string() == record,
                    "Backup revision identity mismatch"
                );
                Ok(event)
            })
            .collect::<Result<Vec<_>>>()?;
        let mut attachments = HashMap::new();
        if source.query_row(
            "SELECT EXISTS(SELECT 1 FROM sqlite_schema WHERE name='journal_photos')",
            [],
            |r| r.get::<_, bool>(0),
        )? {
            ensure!(source.query_row("SELECT count(*) FROM pragma_table_list WHERE schema='main' AND name='journal_photos' AND type='table' AND ncol=5",[],|r|r.get::<_,u32>(0))?==1,"Unexpected photo schema");
            let journals: HashSet<_> = events
                .iter()
                .filter(|e| e.kind == "journal")
                .map(|e| e.record)
                .collect();
            let mut seen = HashSet::new();
            let mut q=source.prepare("SELECT journal,slot,id,mime,length(bytes),typeof(bytes) FROM journal_photos ORDER BY journal,slot")?;
            let mut rows = q.query([])?;
            let mut counts: HashMap<Uuid, usize> = HashMap::new();
            while let Some(r) = rows.next()? {
                let key: String = r.get(0)?;
                let journal = Uuid::parse_str(&key)?;
                let id: String = r.get(2)?;
                let photo = Uuid::parse_str(&id)?;
                let slot: usize = r.get(1)?;
                let count = counts.entry(journal).or_default();
                ensure!(
                    journals.contains(&journal)
                        && journal.to_string() == key
                        && id == photo.to_string()
                        && seen.insert(photo)
                        && slot == *count
                        && slot < 3
                        && r.get::<_, String>(5)? == "blob"
                        && (1..=crate::photos::MAX_BYTES).contains(&r.get::<_, usize>(4)?),
                    "Invalid photo set"
                );
                *count += 1;
            }
            for (journal, count) in counts {
                let photos = crate::photos::list(&source, journal)?;
                ensure!(photos.len() == count, "Missing attachments");
                for photo in &photos {
                    photo.validate()?;
                }
                attachments.insert(journal, photos);
            }
        }
        Ok(Archive {
            events,
            attachments,
        })
    } else {
        let events=serde_json::from_reader(io::BufReader::new(fs::File::open(path)?)).context("Choose a ByteDay SQLite or JSON backup. Encrypted backups require the recovery key option.")?;
        Ok(Archive {
            events,
            attachments: HashMap::new(),
        })
    }
}

const BACKUP_PURPOSE: &str = "ByteDay/v2/backup";

pub fn archive_with_key(c: &mut Connection, mode: &str, path: &Path, code: &str) -> Result<()> {
    if matches!(mode, "restore" | "recover") {
        restore(c, mode, path, code, |_, _, _, different| {
            ensure!(
                different == 0,
                "Choose whether to replace existing photos on the desktop."
            );
            Ok(false)
        })?;
    } else {
        ensure!(
            !path.exists(),
            "Choose a new filename to keep existing backups safe."
        );
        let parent = path.parent().unwrap().canonicalize()?;
        // Resolve only the chosen destination. A disconnected provider
        // must not be consulted to make a local recovery copy.
        let tx = c.transaction()?;
        let folder = get(&tx, "folder")?;
        let canonical = get(&tx, "folder_canonical")?;
        tx.commit()?;
        if !folder.is_empty() {
            ensure!(
                !path.starts_with(&folder)
                    && !parent.starts_with(&folder)
                    && (canonical.is_empty() || !parent.starts_with(&canonical)),
                "Save backups outside your sync folder."
            );
        }
        // Also protect disconnected workspaces and paths reached via an alias.
        for ancestor in parent.ancestors() {
            ensure!(
                !ancestor.join(WORKSPACE_FILE).try_exists()?,
                "Save backups outside workspace folders."
            );
        }
        ensure!(
            matches!(mode, "seal" | "export" | "backup"),
            "Unknown backup mode"
        );
        if mode == "seal" {
            let history = zeroize::Zeroizing::new(serde_json::to_vec(&events(c, None)?)?);
            let envelope = Secret::parse(code)?.seal(BACKUP_PURPOSE, &history)?;
            atomic(path, &serde_json::to_vec(&envelope)?)?
        } else if mode == "export" {
            atomic(path, &serde_json::to_vec(&events(c, None)?)?)?
        } else {
            let tmp = tempfile::NamedTempFile::new_in(parent)?;
            c.backup("main", tmp.path(), None)?;
            tmp.persist_noclobber(path)?;
        }
    }
    Ok(())
}

fn restore(
    c: &mut Connection,
    mode: &str,
    path: &Path,
    code: &str,
    confirm: impl FnOnce(usize, usize, usize, usize) -> Result<bool>,
) -> Result<()> {
    let Archive {
        events: incoming,
        attachments,
    } = if mode == "recover" {
        let envelope: Envelope =
            serde_json::from_reader(io::BufReader::new(fs::File::open(path)?))?;
        Archive {
            events: serde_json::from_slice(&Secret::parse(code)?.open(BACKUP_PURPOSE, &envelope)?)?,
            attachments: HashMap::new(),
        }
    } else {
        read_backup(path)?
    };
    for event in &incoming {
        event.check()?;
    }
    let before = cursor(c)?;
    let mut missing = 0;
    let mut same = 0;
    let mut different = 0;
    let mut sets = vec![];
    for (journal, photos) in attachments {
        let local = crate::photos::list(c, journal)?;
        for photo in &photos {
            let collision = c.query_row(
                "SELECT EXISTS(SELECT 1 FROM journal_photos WHERE id=?)",
                [photo.id.to_string()],
                |r| r.get::<_, bool>(0),
            )?;
            ensure!(!collision || local.contains(photo), "Photo ID collision");
        }
        if local == photos {
            same += 1;
            continue;
        }
        if local.is_empty() {
            missing += 1;
        } else {
            different += 1;
        }
        let expected = local.into_iter().map(|p| p.id).collect();
        sets.push((journal, crate::photos::PhotoChange { expected, photos }));
    }
    let replace = confirm(incoming.len(), missing, same, different)?;
    let tx = write_transaction(c)?;
    ensure!(
        cursor(&tx)? == before,
        "Planner changed during preview. Review the backup again."
    );
    let mut restored = HashSet::new();
    for e in incoming {
        restored.insert(e.id);
        insert(&tx, &e, false)?;
    }
    let all = events(&tx, None)?;
    let mut kinds = HashMap::new();
    for (e, status) in classify(&all) {
        ensure!(
            !restored.contains(&e.id) || status != Validity::Invalid,
            "Invalid revision {} in backup",
            e.id
        );
        ensure!(
            kinds
                .insert(e.record, &e.kind)
                .is_none_or(|kind| kind == &e.kind),
            "Conflicting record types for {}",
            e.record
        );
    }

    for (journal, set) in sets {
        if replace || set.expected.is_empty() {
            crate::photos::replace(&tx, journal, set)?;
        }
    }
    tx.commit()?;
    Ok(())
}

pub fn restore_on_desktop(c: &mut Connection, mode: &str, path: &Path, code: &str) -> Result<()> {
    use rfd::{MessageButtons, MessageDialog, MessageDialogResult};
    restore(c, mode, path, code, |events, missing, same, different| {
        let summary=format!("{events} history revisions. Photo sets will be added to {missing} reflections. {same} identical sets will stay unchanged. {different} sets differ from this computer. Backups without photos leave all attachments unchanged.");
        let result = MessageDialog::new()
            .set_title("Review ByteDay restore")
            .set_description(summary)
            .set_buttons(MessageButtons::OkCancel)
            .show();
        ensure!(result == MessageDialogResult::Ok, "Restore cancelled");
        if different == 0 {
            return Ok(false);
        }
        let choice=MessageDialog::new().set_title("Replace different photos?").set_description("Yes replaces the differing sets with the backup photos. This permanently removes the current copies. No keeps the current photos. Cancel stops the entire import.").set_buttons(MessageButtons::YesNoCancel).show();
        match choice {
            MessageDialogResult::Yes => Ok(true),
            MessageDialogResult::No => Ok(false),
            _ => anyhow::bail!("Restore cancelled"),
        }
    })
}
