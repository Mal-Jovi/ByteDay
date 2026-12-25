use anyhow::{ensure, Result};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};
use uuid::Uuid as Id;
pub type Fields = BTreeMap<String, String>;
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct Event {
    pub schema: u8,
    pub id: Id,
    pub record: Id,
    pub device: Id,
    pub revision: u64,
    pub parents: Vec<Id>,
    pub modified: i64,
    pub kind: String,
    pub deleted: bool,
    pub fields: Fields,
}
#[derive(Serialize, Deserialize, Debug, PartialEq)]
pub struct Row {
    pub id: Id,
    pub kind: String,
    pub heads: Vec<Id>,
    pub fields: Fields,
    pub versions: Vec<Event>,
    pub conflicts: Vec<String>,
    pub deleted: bool,
    pub created: i64,
}
#[derive(Deserialize)]
pub struct Edit {
    pub id: Id,
    pub kind: String,
    pub heads: Vec<Id>,
    pub fields: Fields,
    pub deleted: bool,
    #[serde(default)]
    pub resolve: bool,
}
impl Event {
    pub fn check(&self) -> Result<()> {
        self.check_metadata()?;
        ensure!(
            serde_json::to_vec(self)?.len() < 4_000_000,
            "Record too large"
        );
        Ok(())
    }

    fn check_metadata(&self) -> Result<()> {
        ensure!(
            self.schema == 1
                && self.revision > 0
                && self.revision < i64::MAX as u64
                && !self.parents.contains(&self.id)
                && self.parents.iter().collect::<HashSet<_>>().len() == self.parents.len()
                && (self.revision == 1) == self.parents.is_empty(),
            "Invalid event metadata"
        );
        ensure!(
            matches!(
                self.kind.as_str(),
                "goal" | "area" | "step" | "task" | "routine" | "milestone" | "journal" | "check"
            ),
            "Unknown record type"
        );
        ensure!(
            self.fields.keys().all(|k| matches!(
                k.as_str(),
                "title"
                    | "notes"
                    | "date"
                    | "goal"
                    | "slot"
                    | "done"
                    | "rating"
                    | "wins"
                    | "next"
                    | "routine"
                    | "start"
                    | "completed"
            )),
            "Unknown field"
        );
        // These keys are shared with fresh() and checked() in the React store.
        // Validating every snapshot also protects imports and manual resolutions.
        let field = |name: &str| {
            self.fields
                .get(name)
                .map(String::as_str)
                .ok_or_else(|| anyhow::anyhow!("Missing {name}"))
        };
        let reference = |name: &str| -> Result<&str> {
            let value = field(name)?;
            ensure!(
                Id::parse_str(value)?.to_string() == value,
                "Invalid {name} reference"
            );
            Ok(value)
        };
        let key = match self.kind.as_str() {
            "journal" | "check" => {
                let date = field("date")?;
                ensure!(
                    date.len() == 10 && chrono::NaiveDate::parse_from_str(date, "%Y-%m-%d").is_ok(),
                    "Invalid log date"
                );
                if self.kind == "check" {
                    format!("{}{date}", reference("routine")?)
                } else {
                    date.to_owned()
                }
            }
            "step" | "area" => {
                let slot = field("slot")?;
                let valid = |s: &str| matches!(s, "0" | "1" | "2" | "3" | "5" | "6" | "7" | "8");
                ensure!(
                    if self.kind == "area" {
                        valid(slot)
                    } else {
                        slot.split_once('-')
                            .is_some_and(|(a, b)| valid(a) && valid(b))
                    },
                    "Invalid chart slot"
                );
                format!("{}/{slot}", reference("goal")?)
            }
            _ => return Ok(()),
        };
        ensure!(
            self.record
                == Id::new_v5(
                    &Id::NAMESPACE_URL,
                    format!("{}/{key}", self.kind).as_bytes()
                ),
            "Record identity does not match its position or date"
        );
        Ok(())
    }
}

pub fn groups(events: &[Event]) -> BTreeMap<Id, Vec<&Event>> {
    let mut map = BTreeMap::<_, Vec<_>>::new();
    for e in events {
        map.entry(e.record).or_default().push(e)
    }
    map
}
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Validity {
    Ready,
    Waiting,
    Invalid,
}

// Sort once so a lower-revision parent has already been classified. A known
// impossible edge is different from an event which has not yet arrived.
pub fn classify<'a>(events: impl IntoIterator<Item = &'a Event>) -> Vec<(&'a Event, Validity)> {
    use Validity::*;
    let mut ordered: Vec<_> = events.into_iter().collect();
    ordered.sort_by_key(|e| (e.revision, e.id));
    let index: HashMap<_, _> = ordered.iter().map(|e| (e.id, *e)).collect();
    let mut state = HashMap::new();
    let mut roots = HashMap::new();
    ordered
        .into_iter()
        .map(|e| {
            let mut status = Ready;
            let mut max = 0;
            for p in &e.parents {
                let Some(parent) = index.get(p) else {
                    status = Waiting;
                    continue;
                };
                if parent.record != e.record
                    || parent.kind != e.kind
                    || parent.revision >= e.revision
                    || state.get(p) == Some(&Invalid)
                {
                    status = Invalid;
                    break;
                }
                if state.get(p) == Some(&Waiting) {
                    status = Waiting;
                }
                max = max.max(parent.revision);
            }
            if e.check_metadata().is_err()
                || (status == Ready && e.revision != max + 1)
                || (status == Ready && *roots.entry(e.record).or_insert(&e.kind) != &e.kind)
            {
                status = Invalid;
            }
            state.insert(e.id, status);
            (e, status)
        })
        .collect()
}

// A field inherited through a join retains its original writers. Only a new
// value or the explicit choice between divergent values constitutes a write.
fn field_values<'a>(
    key: &str,
    ordered: &[&'a Event],
    heads: &[Id],
    known: &HashMap<Id, &'a Event>,
) -> BTreeSet<&'a str> {
    let mut sources = HashMap::<Id, Vec<Id>>::new();
    let maximal = |ids: &[Id], sources: &HashMap<Id, Vec<Id>>| {
        let mut writers: HashSet<_> = ids
            .iter()
            .flat_map(|p| sources[p].iter().copied())
            .collect();
        if writers.len() > 1 {
            let mut stack: Vec<_> = writers
                .iter()
                .flat_map(|id| known[id].parents.iter().copied())
                .collect();
            let mut visited = HashSet::new();
            while let Some(id) = stack.pop() {
                if visited.insert(id) {
                    writers.remove(&id);
                    stack.extend(&known[&id].parents);
                }
            }
        }
        writers.into_iter().collect::<Vec<_>>()
    };
    let value = |id: &Id| known[id].fields.get(key).map(String::as_str).unwrap_or("");
    for e in ordered {
        let inherited = match e.parents.as_slice() {
            [] => vec![],
            [parent] => sources[parent].clone(),
            parents => maximal(parents, &sources),
        };
        let changed = if inherited.is_empty() {
            e.fields.contains_key(key)
        } else {
            inherited.iter().any(|id| value(id) != value(&e.id))
        };
        sources.insert(e.id, if changed { vec![e.id] } else { inherited });
    }
    maximal(heads, &sources).iter().map(value).collect()
}

pub fn view(events: Vec<&Event>) -> (Option<Row>, usize) {
    let mut known = HashMap::<Id, &Event>::new();
    let mut heads = BTreeSet::new();
    let mut missing = 0;
    let mut created = i64::MAX;
    let mut ordered = vec![];
    for (e, status) in classify(events) {
        if status != Validity::Ready {
            missing += 1;
            continue;
        }
        created = created.min(e.modified);
        for p in &e.parents {
            heads.remove(p);
        }
        heads.insert(e.id);
        known.insert(e.id, e);
        ordered.push(e);
    }
    let heads: Vec<_> = heads.into_iter().collect();
    let Some(first) = heads.first().map(|id| known[id]) else {
        return (None, missing);
    };
    let tips: Vec<_> = heads.iter().map(|id| known[id]).collect();
    let mut conflicts = vec![];
    let deleted = tips.iter().all(|e| e.deleted);
    if tips.iter().any(|e| e.deleted != deleted) {
        conflicts.push("deletion".to_string())
    }
    let mut fields = first.fields.clone();
    if tips.len() > 1 {
        for key in tips
            .iter()
            .flat_map(|e| e.fields.keys())
            .collect::<BTreeSet<_>>()
        {
            let values = field_values(key, &ordered, &heads, &known);
            if values.len() > 1 {
                conflicts.push(key.clone())
            }
            if let Some(v) = values.first() {
                fields.insert(key.clone(), (*v).to_owned());
            }
        }
    }
    let versions = if conflicts.is_empty() {
        vec![]
    } else {
        tips.into_iter().cloned().collect()
    };
    (
        Some(Row {
            id: first.record,
            kind: first.kind.clone(),
            heads,
            fields,
            deleted,
            conflicts,
            versions,
            created,
        }),
        missing,
    )
}
