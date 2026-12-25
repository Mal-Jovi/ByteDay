//! Disposable local cache for opening large histories. Only snapshots use it.
//! Revision ancestry, edits, publication and restore always use the event log.
use crate::{db, model::*};
use anyhow::{ensure, Result};
use rusqlite::{params, Connection};
use std::{io, time::Duration};

// Bump whenever the serialized rows or the meaning of view() changes.
const VERSION: i64 = 1;
const MIN_EVENTS: i64 = 1000;
const MAX_BYTES: usize = 16 * 1024 * 1024;

pub fn init(c: &Connection) -> Result<()> {
    c.execute_batch(
        "CREATE TABLE IF NOT EXISTS view_checkpoint(
            slot INTEGER PRIMARY KEY CHECK(slot=1), version INTEGER NOT NULL,
            cursor INTEGER NOT NULL, anchor TEXT NOT NULL, payload BLOB NOT NULL,
            checksum INTEGER NOT NULL);
        CREATE TRIGGER IF NOT EXISTS invalidate_deleted AFTER DELETE ON events
          BEGIN DELETE FROM view_checkpoint; END;
        CREATE TRIGGER IF NOT EXISTS invalidate_rewritten AFTER UPDATE OF id,record,json ON events
          BEGIN DELETE FROM view_checkpoint; END;",
    )?;
    Ok(())
}

fn checksum(cursor: i64, anchor: &str, payload: &[u8]) -> u32 {
    let mut hash = crc32fast::Hasher::new();
    hash.update(&VERSION.to_le_bytes());
    hash.update(&cursor.to_le_bytes());
    hash.update(anchor.as_bytes());
    hash.update(payload);
    hash.finalize()
}

fn load(c: &Connection, cursor: i64) -> Result<(i64, Vec<Row>)> {
    let (at, anchor, payload, stored): (i64, String, Vec<u8>, u32) = c.query_row(
        "SELECT v.cursor, v.anchor, v.payload, v.checksum
         FROM view_checkpoint v JOIN events e ON e.rowid=v.cursor AND e.id=v.anchor
         WHERE v.version=?1 AND v.cursor BETWEEN 1 AND ?2 AND length(v.payload)<=?3",
        params![VERSION, cursor, MAX_BYTES],
        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
    )?;
    ensure!(
        checksum(at, &anchor, &payload) == stored,
        "Invalid checkpoint"
    );
    Ok((at, serde_json::from_slice(&payload)?))
}

// Only called on full reads within a single SQLite snapshot. Complete histories
// of affected records handle concurrent branches and out-of-order parents.
pub fn read(c: &Connection, cursor: i64) -> Result<(Vec<Row>, bool)> {
    let cacheable = cursor >= MIN_EVENTS;
    let (mut rows, history) = match cacheable.then(|| load(c, cursor).ok()).flatten() {
        Some((at, rows)) if at == cursor => return Ok((rows, false)),
        Some((at, rows)) => (rows, db::changed_events(c, at)?),
        None => (Vec::new(), db::events(c, None)?),
    };
    let changed = groups(&history);
    rows.retain(|r| !changed.contains_key(&r.id));
    rows.extend(changed.into_values().filter_map(|g| view(g).0));
    rows.sort_by_key(|r| (r.created, r.id));
    Ok((rows, cacheable))
}

// Stop serialization at the limit instead of duplicating an arbitrarily large
// planner in memory just to decide it is too big to cache.
#[derive(Default)]
struct Payload(Vec<u8>);
impl io::Write for Payload {
    fn write(&mut self, bytes: &[u8]) -> io::Result<usize> {
        if bytes.len() > MAX_BYTES - self.0.len() {
            return Err(io::Error::other("Checkpoint too large"));
        }
        self.0.extend_from_slice(bytes);
        Ok(bytes.len())
    }

    fn flush(&mut self) -> io::Result<()> {
        Ok(())
    }
}

// Called after releasing the read transaction on a short-lived connection.
// A concurrent edit wins. Never wait for a writer or replace a newer snapshot.
pub fn store(c: &Connection, cursor: i64, rows: &[Row]) -> Result<()> {
    c.busy_timeout(Duration::ZERO)?;
    let mut buffer = Payload::default();
    serde_json::to_writer(&mut buffer, rows)?;
    let payload = buffer.0;
    let anchor: String = c.query_row("SELECT id FROM events WHERE rowid=?", [cursor], |r| {
        r.get(0)
    })?;
    let crc = checksum(cursor, &anchor, &payload);
    c.execute(
        "INSERT OR REPLACE INTO view_checkpoint
         SELECT 1, ?1, ?2, ?3, ?4, ?5 WHERE (SELECT max(rowid) FROM events)=?2",
        params![VERSION, cursor, anchor, payload, crc],
    )?;
    Ok(())
}
