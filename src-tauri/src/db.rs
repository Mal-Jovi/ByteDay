use crate::model::*;
use anyhow::{ensure, Result};
use rusqlite::{params, Connection, OptionalExtension, Transaction, TransactionBehavior};
use std::path::Path;
use std::time::Duration;
use uuid::Uuid as Id;

pub fn connect(path: &Path) -> Result<Connection> {
    let c = Connection::open(path)?;
    // SQLite waits for the current writer before beginning a new write.
    c.busy_timeout(Duration::from_secs(5))?;
    c.execute_batch("PRAGMA synchronous=FULL;")?;
    Ok(c)
}

// Acquire the SQLite writer reservation before reading any rows. Upgrading a
// deferred read transaction can fail immediately when another writer is waiting.
pub fn write_transaction(c: &mut Connection) -> Result<Transaction<'_>> {
    Ok(c.transaction_with_behavior(TransactionBehavior::Immediate)?)
}

pub fn open(path: &Path) -> Result<Connection> {
    let c = connect(path)?;
    c.execute_batch("
CREATE TABLE IF NOT EXISTS config(key TEXT PRIMARY KEY,value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS events(id TEXT PRIMARY KEY,record TEXT NOT NULL,json TEXT NOT NULL,sent INTEGER NOT NULL DEFAULT 0);
CREATE INDEX IF NOT EXISTS by_record ON events(record);
CREATE INDEX IF NOT EXISTS pending ON events(sent) WHERE sent=0;")?;
    crate::checkpoint::init(&c)?;
    crate::photos::init(&c)?;
    c.execute(
        "INSERT OR IGNORE INTO config VALUES ('device',?1)",
        [Id::new_v4().to_string()],
    )?;
    Ok(c)
}
pub fn get(c: &Connection, key: &str) -> Result<String> {
    Ok(
        c.query_row("SELECT value FROM config WHERE key=?", [key], |r| r.get(0))
            .optional()?
            .unwrap_or_default(),
    )
}
pub fn set(c: &Connection, key: &str, v: &str) -> Result<()> {
    c.execute("INSERT OR REPLACE INTO config VALUES(?,?)", [key, v])?;
    Ok(())
}
pub(crate) const RECORD_SQL: &str = "SELECT json FROM events WHERE record=?1";
pub fn events(c: &Connection, record: Option<Id>) -> Result<Vec<Event>> {
    let mut q = c.prepare(if record.is_some() {
        RECORD_SQL
    } else {
        "SELECT json FROM events"
    })?;
    let rows = q.query_map(
        rusqlite::params_from_iter(record.map(|id| id.to_string())),
        |r| r.get::<_, String>(0),
    )?;
    rows.map(|s| Ok(serde_json::from_str(&s?)?)).collect()
}
// Events are append-only. The cursor is local to a running planner and
// never crosses devices or replaces causal revision IDs.
pub fn cursor(c: &Connection) -> Result<i64> {
    Ok(
        c.query_row("SELECT coalesce(max(rowid),0) FROM events", [], |r| {
            r.get(0)
        })?,
    )
}

pub fn changed_events(c: &Connection, since: i64) -> Result<Vec<Event>> {
    let mut q = c.prepare(
        "SELECT json FROM events WHERE record IN
        (SELECT record FROM events WHERE rowid > ?1)",
    )?;
    let rows = q.query_map([since], |r| r.get::<_, String>(0))?;
    rows.map(|row| Ok(serde_json::from_str(&row?)?)).collect()
}

pub fn insert(c: &Connection, e: &Event, sent: bool) -> Result<()> {
    e.check()?;
    let json = serde_json::to_string(e)?;
    let id = e.id.to_string();
    if c.execute(
        "INSERT OR IGNORE INTO events VALUES(?,?,?,?)",
        params![id, e.record.to_string(), json, sent],
    )? == 0
    {
        let existing: String =
            c.query_row("SELECT json FROM events WHERE id=?", [&id], |r| r.get(0))?;
        ensure!(existing == json, "Revision ID collision for {id}");
    }
    Ok(())
}
#[cfg(test)]
pub fn edit(c: &mut Connection, input: Edit) -> Result<Id> {
    edit_with_photos(c, input, None)
}

pub fn edit_with_photos(
    c: &mut Connection,
    input: Edit,
    photos: Option<crate::photos::PhotoChange>,
) -> Result<Id> {
    let tx = write_transaction(c)?;
    let id = edit_in_transaction(&tx, input, photos)?;
    tx.commit()?;
    Ok(id)
}

pub(crate) fn edit_in_transaction(
    tx: &Transaction<'_>,
    input: Edit,
    photos: Option<crate::photos::PhotoChange>,
) -> Result<Id> {
    let is_journal = input.kind == "journal";
    let history = events(tx, Some(input.id))?;
    // Invalid and incomplete branches cannot block edits to a valid frontier.
    let (mut row, _) = view(history.iter().collect());
    ensure!(
        row.as_ref().is_none_or(|r| r.kind == input.kind),
        "Record type mismatch"
    );
    // A form can stay open while the watcher imports changes. Save from the
    // exact frontier that the editor saw, preserving both concurrent histories.
    if !input.resolve && row.as_ref().is_some_and(|r| r.heads != input.heads) {
        let by_id: std::collections::HashMap<_, _> = history.iter().map(|e| (e.id, e)).collect();
        let mut stack = input.heads.clone();
        let mut base = std::collections::HashSet::new();
        while let Some(id) = stack.pop() {
            if base.insert(id) {
                let event = by_id
                    .get(&id)
                    .ok_or_else(|| anyhow::anyhow!("Missing edit parent"))?;
                stack.extend(&event.parents);
            }
        }
        row = view(history.iter().filter(|e| base.contains(&e.id)).collect()).0;
    }
    let mut revision = 1;
    let mut fields = Fields::new();
    if let Some(row) = row {
        ensure!(
            row.heads == input.heads,
            "This record changed. Reopen it to review the latest version before saving."
        );
        ensure!(
            row.kind == input.kind && (row.conflicts.is_empty() || input.resolve),
            "Review conflicting versions in Settings first."
        );
        revision += history
            .iter()
            .filter(|e| input.heads.contains(&e.id))
            .map(|e| e.revision)
            .max()
            .unwrap();
        fields = row.fields;
    } else {
        ensure!(input.heads.is_empty(), "Missing record")
    }
    fields.extend(input.fields);
    let id = Id::new_v4();
    insert(
        tx,
        &Event {
            schema: 1,
            id,
            device: get(tx, "device")?.parse()?,
            record: input.id,
            kind: input.kind,
            modified: chrono::Utc::now().timestamp_millis(),
            parents: input.heads,
            revision,
            fields,
            deleted: input.deleted,
        },
        false,
    )?;
    if let Some(change) = photos {
        ensure!(
            is_journal && !input.deleted,
            "Photos require an active reflection."
        );
        crate::photos::replace(tx, input.id, change)?;
    }
    Ok(id)
}
