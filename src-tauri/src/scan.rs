// Cache only canonical files confirmed against committed local revisions.
// Provider copies are always checked during directory sweeps.
use crate::{model::Event, privacy::FolderCipher, sync::read_event};
use anyhow::Result;
use std::{
    collections::{HashMap, HashSet},
    fs, io,
    path::{Path, PathBuf},
    time::{Duration, Instant, SystemTime},
};
use uuid::Uuid;

const VERIFY_INTERVAL: Duration = Duration::from_secs(15 * 60);

#[derive(Default)]
pub struct Scan {
    pub full: bool,
    pub check: bool,
    pub paths: HashSet<PathBuf>,
}
impl Scan {
    pub fn full() -> Self {
        Self {
            full: true,
            ..Self::default()
        }
    }
}

#[derive(PartialEq, Eq)]
pub(crate) struct Stamp {
    len: u64,
    modified: SystemTime,
    #[cfg(unix)]
    identity: (u64, u64, i64, i64),
}
impl Stamp {
    pub(crate) fn read(path: &Path) -> io::Result<Self> {
        #[cfg(unix)]
        use std::os::unix::fs::MetadataExt;
        let m = fs::symlink_metadata(path)?;
        if !m.is_file() {
            return Err(io::Error::new(
                io::ErrorKind::InvalidData,
                "Expected a regular file",
            ));
        }
        Ok(Self {
            len: m.len(),
            modified: m.modified()?,
            #[cfg(unix)]
            identity: (m.dev(), m.ino(), m.ctime(), m.ctime_nsec()),
        })
    }
}

#[derive(Default)]
pub struct Reconciler {
    files: HashMap<Uuid, Stamp>,
    pub(crate) compact_files: Option<HashMap<PathBuf, Stamp>>,
    pub(crate) generation: Option<String>,
    pub(crate) verified: Option<Instant>,
    pub(crate) retry: bool,
    #[cfg(test)]
    pub reads: usize,
}
#[derive(Default)]
pub(crate) struct Changes {
    pub candidates: Vec<Event>,
    pub errors: Vec<String>,
    pub affected: HashSet<Uuid>,
    staged: HashMap<Uuid, Stamp>,
}
impl Changes {
    pub fn canonical(&self, id: Uuid) -> bool {
        self.staged.contains_key(&id)
    }
}
fn canonical_id(p: &Path) -> Option<Uuid> {
    let stem = p.file_stem()?.to_str()?;
    let id = Uuid::parse_str(stem).ok()?;
    (stem == id.to_string()).then_some(id)
}
impl Reconciler {
    pub(crate) fn needs_verification(&self) -> bool {
        self.verified.is_none_or(|t| t.elapsed() >= VERIFY_INTERVAL)
    }
    pub(crate) fn contains(&self, id: Uuid) -> bool {
        self.files.contains_key(&id)
    }
    pub(crate) fn confirm(&mut self, changes: &mut Changes, id: Uuid) {
        if let Some(stamp) = changes.staged.remove(&id) {
            self.files.insert(id, stamp);
        }
    }
    pub(crate) fn published(
        &mut self,
        p: &Path,
        event: &Event,
        cipher: Option<&FolderCipher>,
    ) -> Result<()> {
        let stamp = Stamp::read(p)?;
        anyhow::ensure!(
            read_event(p, stamp.len, cipher)? == *event,
            "Published revision changed"
        );
        self.files.insert(event.id, stamp);
        Ok(())
    }
    pub(crate) fn scan(
        &mut self,
        folder: &Path,
        scan: Scan,
        known: &HashMap<Uuid, Event>,
        cipher: Option<&FolderCipher>,
        mut check: impl FnMut() -> Result<()>,
    ) -> Result<Changes> {
        let mut changes = Changes::default();
        if scan.full || scan.check {
            let mut found = HashSet::new();
            for (index, entry) in fs::read_dir(folder)?.enumerate() {
                if index % 128 == 0 {
                    check()?
                }
                let p = entry?.path();
                if p.extension().is_none_or(|s| s != "json") {
                    continue;
                }
                let id = canonical_id(&p);
                if let Some(id) = id {
                    found.insert(id);
                }
                self.inspect(
                    &p,
                    id,
                    scan.full || scan.paths.contains(&p),
                    known,
                    cipher,
                    &mut changes,
                );
            }
            self.files.retain(|id, _| {
                if found.contains(id) {
                    true
                } else {
                    changes.affected.insert(*id);
                    false
                }
            });
        } else {
            for (index, p) in scan.paths.iter().enumerate() {
                if index % 128 == 0 {
                    check()?
                }
                // Use only a direct child name. Notifications may carry an
                // absolute, normalized path different from the selected alias.
                if let Some(name) = p.file_name() {
                    self.inspect(
                        &folder.join(name),
                        canonical_id(p),
                        true,
                        known,
                        cipher,
                        &mut changes,
                    );
                }
            }
        }
        Ok(changes)
    }
    fn inspect(
        &mut self,
        p: &Path,
        id: Option<Uuid>,
        force: bool,
        known: &HashMap<Uuid, Event>,
        cipher: Option<&FolderCipher>,
        changes: &mut Changes,
    ) {
        let stamp = Stamp::read(p);
        if let Some(id) = id {
            if !force && stamp.as_ref().is_ok_and(|s| self.files.get(&id) == Some(s)) {
                return;
            }
            if self.files.remove(&id).is_some() {
                changes.affected.insert(id);
            }
        }
        let stamp = match stamp {
            Ok(s) => s,
            Err(e) if e.kind() == io::ErrorKind::NotFound => return,
            Err(e) => {
                changes.errors.push(format!("{} — {e}", p.display()));
                return;
            }
        };
        #[cfg(test)]
        {
            self.reads += 1;
        }
        match read_event(p, stamp.len, cipher) {
            Ok(e) => {
                if id == Some(e.id) {
                    changes.staged.insert(e.id, stamp);
                }
                if known.get(&e.id) != Some(&e) {
                    changes.candidates.push(e)
                }
            }
            Err(err) => changes.errors.push(format!("{} — {err}", p.display())),
        }
    }
}
