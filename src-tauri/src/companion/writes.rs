//! Phase 4 mutations use the desktop event writer, with stricter optimistic
//! concurrency for phones. No arbitrary kinds or field maps cross this API.
use super::{
    pairing::{now, Pairing},
    reader::{self, Reader},
};
use crate::photos::{self, Photo, PhotoChange};
use crate::{
    db,
    model::{view, Edit, Fields, Row},
};
use hyper::StatusCode;
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::sync::Arc;
use uuid::Uuid;

pub(super) type Changed = Arc<dyn Fn(bool) + Send + Sync>;
pub(super) type Response = (StatusCode, Value);
type Result<T> = std::result::Result<T, Failure>;
#[derive(Debug)]
struct Failure(StatusCode, &'static str);
const INVALID: Failure = Failure(StatusCode::UNPROCESSABLE_ENTITY, "invalid");
const STALE: Failure = Failure(StatusCode::CONFLICT, "stale");
const REVIEW: Failure = Failure(StatusCode::CONFLICT, "conflict");
const BUSY: Failure = Failure(StatusCode::SERVICE_UNAVAILABLE, "unavailable");
impl From<StatusCode> for Failure {
    fn from(status: StatusCode) -> Self {
        Self(status, "access")
    }
}
impl From<rusqlite::Error> for Failure {
    fn from(_: rusqlite::Error) -> Self {
        BUSY
    }
}
impl From<anyhow::Error> for Failure {
    fn from(_: anyhow::Error) -> Self {
        BUSY
    }
}

#[derive(Clone, Copy, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "lowercase")]
enum Kind {
    Task,
    Routine,
    Milestone,
    Goal,
    Area,
    Step,
}
impl Kind {
    fn name(self) -> &'static str {
        match self {
            Self::Task => "task",
            Self::Routine => "routine",
            Self::Milestone => "milestone",
            Self::Goal => "goal",
            Self::Area => "area",
            Self::Step => "step",
        }
    }
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Grid {
    goal: Uuid,
    slot: String,
    parent: String,
    #[serde(deserialize_with = "Deserialize::deserialize")]
    area: Option<String>,
    reuse: bool,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Command {
    operation: Uuid,
    change: Change,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(untagged)]
enum Attachment {
    Retain(Uuid),
    Upload(Photo),
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct Reflection {
    date: String,
    expected: Option<String>,
    expected_photos: Vec<Uuid>,
    photos: Option<Vec<Attachment>>,
    wins: String,
    notes: String,
    next: String,
    rating: String,
    delete: bool,
    restore: bool,
}
impl Reflection {
    fn validate(&self) -> Result<()> {
        if !reader::day(&self.date)
            || !matches!(self.rating.as_str(), "" | "1" | "2" | "3" | "4" | "5")
            || [&self.wins, &self.notes, &self.next]
                .iter()
                .any(|s| s.len() > 65536)
            || self.expected_photos.len() > 3
            || self.delete && self.restore
            || (self.delete || self.restore) && (self.expected.is_none() || self.photos.is_some())
        {
            return Err(INVALID);
        }
        if let Some(items) = &self.photos {
            if items.len() > 3 {
                return Err(INVALID);
            }
            static DECODE: std::sync::Mutex<()> = std::sync::Mutex::new(());
            let _guard = DECODE.try_lock().map_err(|_| BUSY)?;
            for item in items {
                if let Attachment::Upload(p) = item {
                    if p.id.get_version_num() != 4 || p.validate().is_err() {
                        return Err(Failure(StatusCode::UNPROCESSABLE_ENTITY, "photo"));
                    }
                }
            }
        }
        Ok(())
    }
    fn edit(&self, db: &Connection) -> Result<(Edit, Option<PhotoChange>)> {
        let id = Uuid::new_v5(
            &Uuid::NAMESPACE_URL,
            format!("journal/{}", self.date).as_bytes(),
        );
        let mut edit = edit_base(db, id, "journal", self.expected.as_deref(), self.restore)?;
        let current = photos::list(db, id)?;
        if !current
            .iter()
            .map(|p| p.id)
            .eq(self.expected_photos.iter().copied())
        {
            return Err(STALE);
        }
        if self.delete || self.restore {
            edit.deleted = self.delete;
            return Ok((edit, None));
        }
        for (key, value) in [
            ("date", &self.date),
            ("wins", &self.wins),
            ("notes", &self.notes),
            ("next", &self.next),
            ("rating", &self.rating),
        ] {
            edit.fields.insert(key.into(), value.clone());
        }
        let mut replacement = None;
        if let Some(request) = &self.photos {
            let mut photos = vec![];
            for item in request {
                let photo = match item {
                    Attachment::Retain(key) => {
                        current.iter().find(|p| p.id == *key).ok_or(STALE)?
                    }
                    Attachment::Upload(p) => {
                        if db.query_row(
                            "SELECT EXISTS(SELECT 1 FROM journal_photos WHERE id=?)",
                            [p.id.to_string()],
                            |r| r.get::<_, bool>(0),
                        )? {
                            return Err(INVALID);
                        }
                        p
                    }
                };
                if photos.iter().any(|p: &Photo| p.id == photo.id) {
                    return Err(INVALID);
                }
                photos.push(photo.clone());
            }
            replacement = Some(PhotoChange {
                expected: self.expected_photos.clone(),
                photos,
            });
        }
        Ok((edit, replacement))
    }
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(tag = "type", rename_all = "camelCase", deny_unknown_fields)]
enum Change {
    Resolve {
        id: Uuid,
        expected: String,
        fields: Fields,
        deleted: bool,
    },
    Recover {
        id: Uuid,
        expected: String,
    },
    Journal {
        entry: Box<Reflection>,
    },
    Save {
        editor: Uuid,
        id: Uuid,
        kind: Kind,
        #[serde(skip_serializing_if = "Option::is_none")]
        grid: Option<Grid>,
        #[serde(deserialize_with = "Deserialize::deserialize")]
        expected: Option<String>,
        title: String,
        notes: String,
        date: String,
        #[serde(deserialize_with = "Deserialize::deserialize")]
        goal: Option<Uuid>,
    },
    Complete {
        id: Uuid,
        kind: Kind,
        #[serde(skip_serializing_if = "Option::is_none")]
        grid: Option<Grid>,
        expected: String,
        done: bool,
    },
    Delete {
        editor: Option<Uuid>,
        id: Uuid,
        kind: Kind,
        #[serde(skip_serializing_if = "Option::is_none")]
        grid: Option<Grid>,
        expected: String,
    },
    Restore {
        id: Uuid,
        kind: Kind,
        #[serde(skip_serializing_if = "Option::is_none")]
        grid: Option<Grid>,
        expected: String,
    },
    Check {
        routine: Uuid,
        parent: String,
        date: String,
        #[serde(deserialize_with = "Deserialize::deserialize")]
        expected: Option<String>,
        done: bool,
    },
}

fn row(db: &Connection, id: Uuid) -> Result<Option<Row>> {
    let events = db::events(db, Some(id))?;
    let (record, missing) = view(events.iter().collect());
    if missing > 0 {
        return Err(REVIEW);
    }
    if record.as_ref().is_some_and(|r| !r.conflicts.is_empty()) {
        return Err(REVIEW);
    }
    Ok(record)
}
fn edit_base(
    db: &Connection,
    id: Uuid,
    kind: &str,
    expected: Option<&str>,
    restore: bool,
) -> Result<Edit> {
    let heads = match row(db, id)? {
        Some(r)
            if r.kind == kind
                && r.deleted == restore
                && expected == Some(&reader::revision(&r.heads)) =>
        {
            r.heads
        }
        None if expected.is_none() && !restore => vec![],
        _ => return Err(STALE),
    };
    Ok(Edit {
        id,
        kind: kind.into(),
        heads,
        fields: Fields::new(),
        deleted: false,
        resolve: false,
    })
}
fn slot_id(kind: &str, goal: Uuid, slot: &str) -> Uuid {
    Uuid::new_v5(
        &Uuid::NAMESPACE_URL,
        format!("{kind}/{goal}/{slot}").as_bytes(),
    )
}

// Validate the exact displayed cell. Never pick a different free slot when
// an edit races an import, a desktop save or another browser.
fn grid_guard(db: &Connection, kind: Kind, id: Uuid, grid: Option<&Grid>) -> Result<()> {
    let Some(grid) = grid else {
        return if matches!(kind, Kind::Area | Kind::Step) {
            Err(INVALID)
        } else {
            Ok(())
        };
    };
    if !crate::model::valid_slot(kind.name(), &grid.slot)
        || id != slot_id(kind.name(), grid.goal, &grid.slot)
    {
        return Err(INVALID);
    }
    let changed = || Failure(StatusCode::CONFLICT, "parent");
    let goal = row(db, grid.goal)?.ok_or_else(changed)?;
    if goal.deleted || goal.kind != "goal" || reader::revision(&goal.heads) != grid.parent {
        return Err(changed());
    }
    if let Some((area, _)) = grid.slot.split_once('-') {
        let current = row(db, slot_id("area", grid.goal, area))?;
        if current.map(|r| reader::revision(&r.heads)) != grid.area {
            return Err(changed());
        }
    } else if grid.area.is_some() {
        return Err(INVALID);
    }
    Ok(())
}

fn mark(edit: &mut Edit, done: bool, day: &str) {
    edit.fields
        .insert("done".into(), if done { "yes" } else { "no" }.into());
    edit.fields
        .insert("completed".into(), if done { day } else { "" }.into());
}

fn intent(db: &Connection, change: &Change, today: &str) -> Result<Edit> {
    match change {
        Change::Resolve {
            id,
            expected,
            fields,
            deleted,
        } => resolution(db, *id, expected, Some((fields, *deleted))),
        Change::Recover { id, expected } => resolution(db, *id, expected, None),
        Change::Journal { .. } => Err(INVALID),
        Change::Save {
            editor: _,
            grid,
            id,
            kind,
            expected,
            title,
            notes,
            date,
            goal,
        } => {
            if title.trim().is_empty()
                || title.len() > 4096
                || notes.len() > 65536
                || (!date.is_empty()
                    && (!reader::day(date) || matches!(kind, Kind::Routine | Kind::Area)))
                || (expected.is_none() && grid.is_none() && id.get_version_num() != 4)
            {
                return Err(INVALID);
            }
            grid_guard(db, *kind, *id, grid.as_ref())?;
            let reuse = grid.as_ref().is_some_and(|g| g.reuse);
            if (reuse && expected.is_none())
                || (goal.is_some() && (grid.is_some() || *kind == Kind::Goal))
            {
                return Err(INVALID);
            }
            let mut edit = edit_base(db, *id, kind.name(), expected.as_deref(), reuse)?;
            if let Some(grid) = grid {
                edit.fields.insert("goal".into(), grid.goal.to_string());
                edit.fields.insert("slot".into(), grid.slot.clone());
                if reuse && *kind == Kind::Step {
                    mark(&mut edit, false, today)
                }
            } else if *kind != Kind::Goal {
                if let Some(parent) = goal {
                    // A deleted goal can leave linked records behind. Keep an
                    // existing link intact, but reject new links to missing goals.
                    let key = parent.to_string();
                    let unchanged =
                        row(db, *id)?.is_some_and(|r| r.fields.get("goal") == Some(&key));
                    if !unchanged
                        && !row(db, *parent)?.is_some_and(|r| r.kind == "goal" && !r.deleted)
                    {
                        return Err(Failure(StatusCode::CONFLICT, "goal"));
                    }
                }
                edit.fields.insert(
                    "goal".into(),
                    goal.map(|g| g.to_string()).unwrap_or_default(),
                );
            }
            edit.fields.insert("title".into(), title.clone());
            edit.fields.insert("notes".into(), notes.clone());
            if *kind == Kind::Routine {
                if edit.heads.is_empty() {
                    edit.fields.insert("start".into(), today.to_owned());
                }
            } else if *kind != Kind::Area {
                edit.fields.insert("date".into(), date.clone());
            }
            Ok(edit)
        }
        Change::Complete {
            id,
            kind,
            grid,
            expected,
            done,
        } => {
            if matches!(kind, Kind::Routine | Kind::Area) || grid.as_ref().is_some_and(|g| g.reuse)
            {
                return Err(INVALID);
            }
            grid_guard(db, *kind, *id, grid.as_ref())?;
            let mut edit = edit_base(db, *id, kind.name(), Some(expected), false)?;
            mark(&mut edit, *done, today);
            Ok(edit)
        }
        Change::Delete {
            id,
            kind,
            grid,
            expected,
            ..
        }
        | Change::Restore {
            id,
            kind,
            grid,
            expected,
        } => {
            if grid.as_ref().is_some_and(|g| g.reuse) {
                return Err(INVALID);
            }
            grid_guard(db, *kind, *id, grid.as_ref())?;
            let restoring = matches!(change, Change::Restore { .. });
            let mut edit = edit_base(db, *id, kind.name(), Some(expected), restoring)?;
            edit.deleted = !restoring;
            Ok(edit)
        }
        Change::Check {
            routine,
            parent,
            date,
            expected,
            done,
        } => {
            let definition = row(db, *routine)?.ok_or(STALE)?;
            if definition.kind != "routine"
                || definition.deleted
                || reader::revision(&definition.heads) != *parent
            {
                return Err(STALE);
            }
            if !reader::day(date)
                || date.as_str() > today
                || reader::start(&definition).is_none_or(|d| date < &d)
            {
                return Err(INVALID);
            }
            let id = Uuid::new_v5(
                &Uuid::NAMESPACE_URL,
                format!("check/{routine}{date}").as_bytes(),
            );
            let mut edit = edit_base(db, id, "check", expected.as_deref(), false)?;
            edit.fields.insert("routine".into(), routine.to_string());
            edit.fields.insert("date".into(), date.clone());
            mark(&mut edit, *done, date);
            Ok(edit)
        }
    }
}

fn decode<T: serde::de::DeserializeOwned>(bytes: &[u8]) -> Result<T> {
    serde_json::from_slice(bytes).map_err(|_| Failure(StatusCode::BAD_REQUEST, "request"))
}

pub(super) struct Access {
    pub pairing: Arc<Pairing>,
    pub token: String,
    pub csrf: String,
    pub reader: Reader,
    pub changed: Option<Changed>,
}

mod recovery;
use recovery::resolution;
pub(super) use recovery::MergeDraft;
impl Access {
    pub fn handle(&self, path: &str, bytes: &[u8]) -> Response {
        match self.dispatch(path, bytes) {
            Ok(value) => (StatusCode::OK, value),
            Err(Failure(status, error)) => (status, json!({"error":error})),
        }
    }
    fn dispatch(&self, path: &str, bytes: &[u8]) -> Result<Value> {
        self.pairing.full(&self.token, &self.csrf, |_| ())?;
        if path == "recovery" {
            return self.recovery(decode(bytes)?);
        }
        if path == "drafts" {
            #[derive(Deserialize)]
            #[serde(deny_unknown_fields)]
            struct Query {
                discard: Option<Uuid>,
            }
            let q: Query = decode(bytes)?;
            return self.pairing.full(&self.token, &self.csrf, |drafts| {
                if let Some(key) = q.discard {
                    drafts.edits.remove(&key);
                }
                Ok(json!({"drafts":drafts.edits.values().collect::<Vec<_>>()}))
            })?;
        }
        let command: Command = decode(bytes)?;
        if matches!(path, "reflection" | "reflection-receipt")
            != matches!(command.change, Change::Journal { .. })
        {
            return Err(INVALID);
        }
        if let Change::Journal { entry } = &command.change {
            if path == "reflection" {
                entry.validate()?;
            }
        }
        if command.operation.get_version_num() != 4 {
            return Err(INVALID);
        }
        if path == "draft" {
            let Change::Save { editor, .. } = command.change else {
                return Err(INVALID);
            };
            return self.pairing.full(&self.token, &self.csrf, |drafts| {
                if !drafts.edits.contains_key(&editor) && drafts.edits.len() >= 8 {
                    return Err(Failure(StatusCode::TOO_MANY_REQUESTS, "drafts"));
                }
                drafts.edits.insert(editor, command.clone());
                Ok(json!({}))
            })?;
        }

        let mut db = Connection::open_with_flags(
            &self.reader.path,
            rusqlite::OpenFlags::SQLITE_OPEN_READ_WRITE,
        )?;
        db.busy_timeout(std::time::Duration::from_secs(2))?;
        let tx = db::write_transaction(&mut db)?;
        let generation = db::get(&tx, "generation")?;
        if db::get(&tx, "ready")? != "yes" || generation != self.reader.generation {
            return Err(StatusCode::UNAUTHORIZED.into());
        }
        self.pairing.full(&self.token, &self.csrf, |_| ())?;
        // Additive, local-only schema. Older clients continue using events unchanged.
        tx.execute_batch(
            "CREATE TABLE IF NOT EXISTS companion_receipts(
     generation TEXT NOT NULL, operation TEXT NOT NULL, fingerprint TEXT NOT NULL,
     record TEXT NOT NULL,event TEXT NOT NULL, saved INTEGER NOT NULL,
     PRIMARY KEY(generation,operation))",
        )?;
        let operation = command.operation.to_string();
        let fingerprint =
            reader::digest(&serde_json::to_vec(&command.change).map_err(|_| INVALID)?);
        let prior: Option<(String, String, String)> = tx
            .query_row(
                "SELECT fingerprint,record,event FROM companion_receipts
                 WHERE generation=? AND operation=?",
                params![generation, operation],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .optional()?;
        let (record, event, new) = if let Some((hash, record, event)) = prior {
            if hash != fingerprint {
                return Err(Failure(StatusCode::CONFLICT, "operation"));
            }
            (record, event.parse().map_err(|_| BUSY)?, false)
        } else {
            if matches!(path, "receipt" | "reflection-receipt") {
                return Ok(Value::Null);
            }
            if !matches!(path, "mutate" | "reflection") {
                return Err(INVALID);
            }
            let (edit, photos) = if let Change::Journal { entry } = &command.change {
                entry.edit(&tx)?
            } else {
                (
                    intent(
                        &tx,
                        &command.change,
                        &chrono::Local::now().date_naive().to_string(),
                    )?,
                    None,
                )
            };
            let record = edit.id.to_string();
            let event = db::edit_in_transaction(&tx, edit, photos)?;
            tx.execute(
                "DELETE FROM companion_receipts WHERE saved<?",
                [now() - 30 * 86400],
            )?;
            tx.execute(
                "INSERT INTO companion_receipts VALUES(?,?,?,?,?,?)",
                params![
                    generation,
                    operation,
                    fingerprint,
                    record,
                    event.to_string(),
                    now()
                ],
            )?;
            (record, event, true)
        };
        self.pairing
            .full(&self.token, &self.csrf, |drafts| -> Result<()> {
                tx.commit()?;
                match command.change {
                    Change::Resolve { id, expected, .. }
                        if new
                            && drafts
                                .merges
                                .get(&id)
                                .is_some_and(|d| d.expected == expected) =>
                    {
                        drafts.merges.remove(&id);
                    }
                    Change::Save { editor, .. }
                        if drafts
                            .edits
                            .get(&editor)
                            .is_some_and(|draft| draft.operation == command.operation) =>
                    {
                        drafts.edits.remove(&editor);
                    }
                    Change::Delete {
                        editor: Some(editor),
                        id,
                        ..
                    } if drafts.edits.get(&editor).is_some_and(
                        |draft| matches!(draft.change,Change::Save{id:target,..} if id==target),
                    ) =>
                    {
                        drafts.edits.remove(&editor);
                    }
                    _ => {}
                }
                Ok(())
            })??;
        if new {
            if let Some(changed) = &self.changed {
                changed(false)
            }
        }
        Ok(json!({"id":record,"revision":reader::revision(&[event])}))
    }
}

#[cfg(test)]
#[test]
fn check_matches_desktop_and_uses_host_day_for_eligibility() {
    let mut c = Connection::open_in_memory().unwrap();
    c.execute_batch(
        "CREATE TABLE events(id TEXT PRIMARY KEY,record TEXT,json TEXT,sent INTEGER);
      CREATE TABLE config(key TEXT PRIMARY KEY,value TEXT);",
    )
    .unwrap();
    db::set(&c, "device", &Uuid::new_v4().to_string()).unwrap();
    let routine = "3f4d4072-bd6c-4963-bd03-3578e0486a11".parse().unwrap();
    let id = db::edit(
        &mut c,
        Edit {
            id: routine,
            kind: "routine".into(),
            fields: [("start".into(), "2026-03-03".into())].into(),
            heads: vec![],
            deleted: false,
            resolve: false,
        },
    )
    .unwrap();
    let change = Change::Check {
        routine,
        parent: reader::revision(&[id]),
        date: "2026-03-08".into(),
        expected: None,
        done: true,
    };
    assert!(intent(&c, &change, "2026-03-07").is_err());
    let edit = intent(&c, &change, "2026-03-09").unwrap();
    assert_eq!(edit.id.to_string(), "af2f68f2-07cb-5ea8-b42d-f2500f8f42b3");
    assert_eq!(edit.fields["completed"], "2026-03-08");
}
