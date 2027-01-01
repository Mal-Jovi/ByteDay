//! Project planner rows for paired browsers without exposing native metadata.
//! All reads use a generation-checked, read-only SQLite transaction.
use super::pairing::Role;
use crate::{
    db,
    model::{view, Row},
    photos,
    worker::Status,
};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use chrono::{Local, NaiveDate, TimeZone};
use hyper::StatusCode;
use rusqlite::{Connection, OpenFlags};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{collections::HashMap, path::PathBuf, sync::Arc};
use uuid::Uuid;

#[derive(Clone)]
pub(super) struct Reader {
    pub path: PathBuf,
    pub generation: String,
    pub status: Arc<Status>,
}

pub(super) fn digest(input: &[u8]) -> String {
    URL_SAFE_NO_PAD.encode(Sha256::digest(input))
}

// A cursor is only a hint. It confers no access and expires with the workspace.
fn cursor(generation: &str, position: i64) -> String {
    format!(
        "{position}.{}",
        digest(format!("{generation}/{position}").as_bytes())
    )
}

pub(super) fn day(s: &str) -> bool {
    s.len() == 10 && NaiveDate::parse_from_str(s, "%Y-%m-%d").is_ok_and(|d| d.to_string() == s)
}

pub(super) fn revision(heads: &[Uuid]) -> String {
    digest(&serde_json::to_vec(heads).unwrap())
}
pub(super) fn start(row: &Row) -> Option<String> {
    row.fields
        .get("start")
        .filter(|s| day(s))
        .cloned()
        .or_else(|| {
            Local
                .timestamp_millis_opt(row.created)
                .single()
                .map(|t| t.date_naive().to_string())
        })
}
fn project(mut row: Row) -> Value {
    let allowed: &[&str] = match row.kind.as_str() {
        "check" => &["routine", "date", "done"],
        "journal" => &["date", "rating"],
        "routine" => &["title", "notes", "goal", "start"],
        "step" => &[
            "title",
            "notes",
            "goal",
            "slot",
            "date",
            "done",
            "completed",
        ],
        "area" => &["title", "notes", "goal", "slot"],
        "goal" => &["title", "notes", "date", "done", "completed"],
        "task" | "milestone" => &["title", "notes", "goal", "date", "done", "completed"],
        _ => &[],
    };
    row.fields.retain(|key, _| allowed.contains(&key.as_str()));
    if row.kind == "routine" {
        if let Some(date) = start(&row) {
            row.fields.insert("start".into(), date);
        }
    }
    json!({"id": row.id,"kind":row.kind,"created":row.created,"fields":row.fields,
        "conflict":!row.conflicts.is_empty(),"revision":revision(&row.heads)})
}

fn journal(c: &Connection, date: &str, images: bool) -> anyhow::Result<Value> {
    let id = Uuid::new_v5(&Uuid::NAMESPACE_URL, format!("journal/{date}").as_bytes());
    let events = db::events(c, Some(id))?;
    let Some(row) = view(events.iter().collect())
        .0
        .filter(|r| !r.deleted && r.kind == "journal")
    else {
        return Ok(Value::Null);
    };
    if images {
        return Ok(json!(photos::list(c, id)?
            .iter()
            .map(|p| json!({"id":p.id,"mime":p.mime}))
            .collect::<Vec<_>>()));
    }
    let count: usize = c.query_row(
        "SELECT count(*) FROM journal_photos WHERE journal=?",
        [id.to_string()],
        |r| r.get(0),
    )?;
    Ok(entry(row, count))
}

fn entry(mut row: Row, count: usize) -> Value {
    row.fields
        .retain(|k, _| matches!(k.as_str(), "date" | "rating" | "wins" | "notes" | "next"));
    json!({"id":row.id,"revision":revision(&row.heads),"fields":row.fields,"count":count,"conflict":!row.conflicts.is_empty()})
}

fn history(c: &Connection, before: &str) -> anyhow::Result<Value> {
    let (rows, _) = crate::checkpoint::read(c, db::cursor(c)?)?;
    let mut journals: Vec<_> = rows
        .into_iter()
        .filter(|r| {
            r.kind == "journal"
                && !r.deleted
                && (before.is_empty() || r.fields["date"].as_str() < before)
        })
        .collect();
    journals.sort_by(|a, b| b.fields["date"].cmp(&a.fields["date"]));
    let counts = photos::counts(c)?;
    let mut entries = vec![];
    let mut bytes = 0;
    let mut next = None;
    for row in journals {
        if entries.len() >= 20 || bytes >= 256 * 1024 {
            next = entries.last().map(|v: &Value| v["fields"]["date"].clone());
            break;
        }
        let count = counts.get(&row.id.to_string()).copied().unwrap_or(0);
        let item = entry(row, count);
        bytes += serde_json::to_vec(&item)?.len();
        entries.push(item);
    }
    Ok(json!({"entries":entries,"next":next}))
}

type Query<'a> = HashMap<&'a str, &'a str>;
const BAD: StatusCode = StatusCode::BAD_REQUEST;
const BUSY: StatusCode = StatusCode::SERVICE_UNAVAILABLE;
impl Reader {
    pub fn photo(&self, date: &str, id: &str, at: &str) -> Result<(String, Vec<u8>), StatusCode> {
        if !day(date) || Uuid::parse_str(id).is_err() {
            return Err(BAD);
        }
        let mut db = Connection::open_with_flags(&self.path, OpenFlags::SQLITE_OPEN_READ_ONLY)
            .map_err(|_| BUSY)?;
        let tx = db.transaction().map_err(|_| BUSY)?;
        if db::get(&tx, "ready").map_err(|_| BUSY)? != "yes"
            || db::get(&tx, "generation").map_err(|_| BUSY)? != self.generation
        {
            return Err(StatusCode::UNAUTHORIZED);
        }
        if cursor(&self.generation, db::cursor(&tx).map_err(|_| BUSY)?) != at {
            return Err(StatusCode::CONFLICT);
        }
        let entry = journal(&tx, date, false).map_err(|_| BUSY)?;
        let key = entry["id"].as_str().ok_or(StatusCode::NOT_FOUND)?;
        let result: (String, Vec<u8>) = tx
            .query_row(
                "SELECT mime,bytes FROM journal_photos WHERE journal=? AND id=?",
                [key, id],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .map_err(|_| StatusCode::NOT_FOUND)?;
        if !matches!(result.0.as_str(), "image/jpeg" | "image/webp" | "image/png") {
            return Err(BAD);
        }
        Ok(result)
    }
    pub fn read(&self, route: &str, query: &str, role: Role) -> Result<Vec<u8>, StatusCode> {
        let mut params = Query::new();
        if !query.is_empty() {
            for pair in query.split('&') {
                let (key, val) = pair.split_once('=').ok_or(BAD)?;
                if val.is_empty() || val.len() > 100 || params.insert(key, val).is_some() {
                    return Err(BAD);
                }
            }
        }
        let mut db = Connection::open_with_flags(&self.path, OpenFlags::SQLITE_OPEN_READ_ONLY)
            .map_err(|_| BUSY)?;
        let tx = db.transaction().map_err(|_| BUSY)?;
        if db::get(&tx, "ready").map_err(|_| BUSY)? != "yes"
            || db::get(&tx, "generation").map_err(|_| BUSY)? != self.generation
        {
            return Err(StatusCode::UNAUTHORIZED);
        }
        let position = db::cursor(&tx).map_err(|_| BUSY)?;
        let at = cursor(&self.generation, position);
        let boundary = params.remove("at");
        if boundary.is_some_and(|v| v != at) {
            return Err(StatusCode::CONFLICT);
        }
        let value = match route {
            "planner" => {
                let since = params.remove("since").and_then(|hint| {
                    let n = hint.split_once('.')?.0.parse::<i64>().ok()?;
                    (hint == cursor(&self.generation, n)).then_some(n)
                });
                let offset = match params.remove("offset") {
                    Some(s) if boundary.is_some() => s.parse::<usize>().map_err(|_| BAD)?,
                    Some(_) => return Err(BAD),
                    None => 0,
                };
                if !params.is_empty() {
                    return Err(BAD);
                }
                let snap = crate::read_snapshot(&tx, &self.status, since)
                    .map_err(|_| BUSY)?
                    .0;
                let mut changes = Vec::new();
                let mut next = None;
                let mut bytes = 0;
                for (i, row) in snap.rows.into_iter().enumerate().skip(offset) {
                    if bytes >= 256 * 1024 || changes.len() >= 1000 {
                        next = Some(i);
                        break;
                    }
                    let item = if row.deleted {
                        // A cleared cell still has history. Only editors need its
                        // revision, never the deleted goal link, text or dates.
                        if role == Role::Full && matches!(row.kind.as_str(), "area" | "step") {
                            json!({"removed":row.id,"slotRevision":revision(&row.heads)})
                        } else if snap.reset {
                            continue;
                        } else {
                            json!({"removed":row.id})
                        }
                    } else {
                        project(row)
                    };
                    bytes += serde_json::to_vec(&item).map_err(|_| BUSY)?.len();
                    changes.push(item);
                }
                let compact = match snap.compact.as_str() {
                    "checking" | "offer" | "ready" | "skipped" => Some(snap.compact.as_str()),
                    s if s.split_once('/').is_some_and(|(a, b)| {
                        a.parse::<u64>().is_ok() && b.parse::<u64>().is_ok()
                    }) =>
                    {
                        Some(s)
                    }
                    _ => None,
                };
                json!({"platform":std::env::consts::OS,"cursor":at,"next":next,"reset":snap.reset,"role":role,"day":Local::now().date_naive().to_string(),
                    "sync":{"phase":snap.phase,"pending":snap.pending,"compact":compact},"changes":changes})
            }
            "journal" | "photos"
                if params.len() == 1 && params.get("date").is_some_and(|s| day(s)) =>
            {
                journal(&tx, params["date"], route == "photos").map_err(|_| BUSY)?
            }
            "journal"
                if params.is_empty()
                    || (params.len() == 1 && params.get("before").is_some_and(|s| day(s))) =>
            {
                history(&tx, params.get("before").copied().unwrap_or("")).map_err(|_| BUSY)?
            }
            _ => return Err(BAD),
        };
        serde_json::to_vec(&value).map_err(|_| BUSY)
    }
}
