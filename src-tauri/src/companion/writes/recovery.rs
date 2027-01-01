// Full-planner recovery uses the current database generation. Only the
// selected record's field values are returned, never device IDs or paths.
use super::*;
use crate::companion::pairing::Operation;

#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(in crate::companion) struct MergeDraft {
    pub(super) expected: String,
    fields: Fields,
}

#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "camelCase", deny_unknown_fields)]
pub(super) enum Query {
    List,
    Detail { id: Uuid },
    Remember { id: Uuid, draft: MergeDraft },
    Forget { id: Uuid },
    Request { operation: Operation },
    Cancel,
    Status,
    Sync,
}
fn load(db: &Connection, id: Uuid) -> Result<Row> {
    let history = db::events(db, Some(id))?;
    let (row, missing) = view(history.iter().collect());
    if missing > 0 {
        return Err(REVIEW);
    }
    row.ok_or(STALE)
}
fn fixed(kind: &str, key: &str) -> bool {
    matches!(
        (kind, key),
        ("journal", "date") | ("step" | "area", "goal" | "slot") | ("check", "date" | "routine")
    )
}
fn validate(row: &Row, fields: &Fields) -> Result<()> {
    for (key, value) in fields {
        if row.fields.get(key) == Some(value) {
            continue;
        }
        if fixed(&row.kind, key) || value.len() > 65536 {
            return Err(INVALID);
        }
        let legal = match key.as_str() {
            "title" => !matches!(row.kind.as_str(), "journal" | "check") && value.len() <= 4096,
            "notes" => row.kind != "check",
            "done" => {
                matches!(
                    row.kind.as_str(),
                    "step" | "check" | "task" | "goal" | "milestone"
                ) && matches!(value.as_str(), "" | "yes" | "no")
            }
            "completed" if row.kind == "check" => {
                value.is_empty() || row.fields.get("date") == Some(value)
            }
            "completed" | "date" => {
                matches!(row.kind.as_str(), "step" | "task" | "goal" | "milestone")
                    && (value.is_empty() || reader::day(value))
            }
            "start" => row.kind == "routine" && reader::day(value),
            "rating" => {
                row.kind == "journal" && matches!(value.as_str(), "" | "1" | "2" | "3" | "4" | "5")
            }
            "next" | "wins" => row.kind == "journal",
            "goal" => {
                matches!(row.kind.as_str(), "task" | "routine" | "milestone")
                    && (value.is_empty()
                        || row
                            .versions
                            .iter()
                            .any(|v| v.fields.get(key) == Some(value)))
            }
            _ => false,
        };
        if !legal {
            return Err(INVALID);
        }
    }
    Ok(())
}

pub(super) fn resolution(
    db: &Connection,
    id: Uuid,
    expected: &str,
    choice: Option<(&Fields, bool)>,
) -> Result<Edit> {
    let record = load(db, id)?;
    if reader::revision(&record.heads) != expected {
        return Err(STALE);
    }
    let (fields, deleted, resolve) = match choice {
        Some((fields, deleted)) if !record.conflicts.is_empty() => {
            validate(&record, fields)?;
            (fields.clone(), deleted, true)
        }
        None if record.deleted && record.conflicts.is_empty() => (Fields::new(), false, false),
        _ => return Err(STALE),
    };
    if !deleted {
        if record.kind == "journal" {
            for photo in photos::list(db, id)? {
                photo.validate().map_err(|_| REVIEW)?;
            }
        }
        let dependency = match record.kind.as_str() {
            "step" | "area" => Some(("goal", "goal")),
            "check" => Some(("routine", "routine")),
            _ => None,
        };
        if let Some((key, kind)) = dependency {
            let parent = record
                .fields
                .get(key)
                .ok_or(REVIEW)?
                .parse()
                .map_err(|_| REVIEW)?;
            if !row(db, parent)?.is_some_and(|p| p.kind == kind && !p.deleted) {
                return Err(Failure(StatusCode::CONFLICT, "dependency"));
            }
        }
    }
    Ok(Edit {
        id,
        kind: record.kind,
        heads: record.heads,
        fields,
        deleted,
        resolve,
    })
}

impl Access {
    pub(super) fn recovery(&self, query: Query) -> Result<Value> {
        let mut db = Connection::open_with_flags(
            &self.reader.path,
            rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY,
        )?;
        let tx = db.transaction()?;
        if db::get(&tx, "generation")? != self.reader.generation || db::get(&tx, "ready")? != "yes"
        {
            return Err(StatusCode::UNAUTHORIZED.into());
        }
        match query {
            Query::Request { operation } => Ok(json!(self.pairing.ticket(
                &self.token,
                &self.csrf,
                Some(operation),
                false
            )?)),
            Query::Status | Query::Cancel => Ok(json!(self.pairing.ticket(
                &self.token,
                &self.csrf,
                None,
                matches!(query, Query::Cancel)
            )?)),
            Query::Sync => {
                if db::get(&tx, "folder")?.is_empty() {
                    return Err(INVALID);
                }
                let changed = self.changed.as_ref().ok_or(BUSY)?;
                self.pairing
                    .full(&self.token, &self.csrf, |_| changed(true))?;
                Ok(json!({"queued":true}))
            }
            Query::List => {
                let rows = crate::checkpoint::read(&tx, db::cursor(&tx)?)?.0;
                let keys = self.pairing.full(&self.token, &self.csrf, |drafts| {
                    drafts
                        .merges
                        .keys()
                        .copied()
                        .collect::<std::collections::HashSet<_>>()
                })?;
                let entries: Vec<_> = rows
                    .into_iter()
                    .filter(|r| r.deleted || !r.conflicts.is_empty() || keys.contains(&r.id))
                    .map(|r| {
                        json!({
                            "id": r.id,
                            "kind": r.kind,
                            "revision": reader::revision(&r.heads),
                            "title": r.fields.get("title").or_else(|| r.fields.get("date")),
                            "conflict": !r.conflicts.is_empty(),
                            "deleted": r.deleted,
                            "draft": keys.contains(&r.id)
                        })
                    })
                    .collect();
                Ok(json!(entries))
            }
            Query::Detail { id } => {
                let r = load(&tx, id)?;
                let draft = self.pairing.full(&self.token, &self.csrf, |drafts| {
                    drafts.merges.get(&id).cloned()
                })?;
                if r.conflicts.is_empty() && draft.is_none() {
                    return Err(STALE);
                }
                let versions: Vec<_> = r
                    .versions
                    .iter()
                    .map(|v| json!({"fields":v.fields,"deleted":v.deleted,"modified":v.modified}))
                    .collect();
                Ok(
                    json!({"revision":reader::revision(&r.heads),"fields":r.fields,"deleted":r.deleted,"conflicts":r.conflicts,"versions":versions,"draft":draft}),
                )
            }
            Query::Remember { id, draft } => {
                let r = load(&tx, id)?;
                if r.conflicts.is_empty() || draft.expected != reader::revision(&r.heads) {
                    return Err(STALE);
                }
                if draft
                    .fields
                    .keys()
                    .any(|k| fixed(&r.kind, k) && draft.fields.get(k) != r.fields.get(k))
                {
                    return Err(INVALID);
                }
                self.pairing.full(&self.token, &self.csrf, |drafts| {
                    if drafts.merges.len() >= 8 && !drafts.merges.contains_key(&id) {
                        return Err(Failure(StatusCode::TOO_MANY_REQUESTS, "drafts"));
                    }
                    drafts.merges.insert(id, draft);
                    Ok(json!({}))
                })?
            }
            Query::Forget { id } => {
                self.pairing.full(&self.token, &self.csrf, |drafts| {
                    drafts.merges.remove(&id);
                })?;
                Ok(json!({}))
            }
        }
    }
}
