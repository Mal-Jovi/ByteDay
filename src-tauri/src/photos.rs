use anyhow::{ensure, Result};
use base64::{engine::general_purpose::STANDARD, Engine};
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use uuid::Uuid;

const MAX_BYTES: usize = 200_000;

#[derive(Deserialize, Serialize)]
pub struct Photo {
    id: Uuid,
    mime: String,
    data: String,
}

#[derive(Deserialize)]
pub struct PhotoChange {
    expected: Vec<Uuid>,
    photos: Vec<Photo>,
}

pub fn init(c: &Connection) -> Result<()> {
    c.execute_batch("CREATE TABLE IF NOT EXISTS journal_photos(
        journal TEXT NOT NULL, slot INTEGER NOT NULL CHECK(slot BETWEEN 0 AND 2),
        id TEXT NOT NULL UNIQUE, mime TEXT NOT NULL, bytes BLOB NOT NULL CHECK(length(bytes) BETWEEN 1 AND 200000),
        PRIMARY KEY(journal, slot))")?;
    Ok(())
}

pub fn list(c: &Connection, journal: Uuid) -> Result<Vec<Photo>> {
    let mut q =
        c.prepare("SELECT id,mime,bytes FROM journal_photos WHERE journal=? ORDER BY slot")?;
    let rows = q.query_map([journal.to_string()], |r| {
        Ok((
            r.get::<_, String>(0)?,
            r.get::<_, String>(1)?,
            r.get::<_, Vec<u8>>(2)?,
        ))
    })?;
    rows.map(|r| {
        let (id, mime, bytes) = r?;
        Ok(Photo {
            id: id.parse()?,
            mime,
            data: STANDARD.encode(bytes),
        })
    })
    .collect()
}

pub fn counts(c: &Connection) -> Result<HashMap<String, usize>> {
    let mut q = c.prepare("SELECT journal, count(*) FROM journal_photos GROUP BY journal")?;
    let counts = q
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?
        .collect::<rusqlite::Result<HashMap<_, _>>>()?;
    Ok(counts)
}

pub fn replace(tx: &rusqlite::Transaction<'_>, journal: Uuid, change: PhotoChange) -> Result<()> {
    ensure!(
        change.photos.len() <= 3,
        "A reflection can have up to three photos."
    );
    let mut q = tx.prepare("SELECT id FROM journal_photos WHERE journal=? ORDER BY slot")?;
    let ids = q
        .query_map([journal.to_string()], |r| r.get::<_, String>(0))?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    ensure!(
        ids.into_iter()
            .eq(change.expected.iter().map(Uuid::to_string)),
        "Photos changed. Reopen the reflection before editing them."
    );
    tx.execute(
        "DELETE FROM journal_photos WHERE journal=?",
        [journal.to_string()],
    )?;
    for (slot, photo) in change.photos.into_iter().enumerate() {
        ensure!(
            photo.data.len() <= MAX_BYTES.div_ceil(3) * 4,
            "Photo exceeds 200 KB."
        );
        let bytes = STANDARD.decode(photo.data)?;
        ensure!(bytes.len() <= MAX_BYTES, "Photo exceeds 200 KB.");
        ensure!(
            match photo.mime.as_str() {
                "image/webp" => bytes.starts_with(b"RIFF") && bytes.get(8..12) == Some(b"WEBP"),
                "image/png" => bytes.starts_with(b"\x89PNG\r\n\x1a\n"),
                "image/jpeg" => bytes.starts_with(&[0xff, 0xd8, 0xff]),
                _ => false,
            },
            "Unsupported photo format."
        );
        tx.execute(
            "INSERT INTO journal_photos(journal,slot,id,mime,bytes) VALUES(?,?,?,?,?)",
            params![
                journal.to_string(),
                slot,
                photo.id.to_string(),
                photo.mime,
                bytes
            ],
        )?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn replacement_enforces_count_size_and_stale_edits_atomically() {
        let mut c = Connection::open_in_memory().unwrap();
        init(&c).unwrap();
        let journal = Uuid::new_v4();
        let photo = |size: usize| {
            let mut bytes = vec![0; size];
            bytes[..3].copy_from_slice(&[0xff, 0xd8, 0xff]);
            Photo {
                id: Uuid::new_v4(),
                mime: "image/jpeg".into(),
                data: STANDARD.encode(bytes),
            }
        };
        let first = photo(MAX_BYTES);
        let id = first.id;
        let mut apply = |expected, photos| -> Result<()> {
            let tx = c.transaction()?;
            replace(&tx, journal, PhotoChange { expected, photos })?;
            tx.commit()?;
            Ok(())
        };
        apply(vec![], vec![first]).unwrap();
        assert!(apply(vec![], vec![]).is_err());
        assert!(apply(vec![id], vec![photo(16), photo(MAX_BYTES + 1)]).is_err());
        assert!(apply(vec![id], (0..4).map(|_| photo(16)).collect()).is_err());
        let saved = list(&c, journal).unwrap();
        assert_eq!(saved.len(), 1);
        assert_eq!(saved[0].id, id);
        assert_eq!(STANDARD.decode(&saved[0].data).unwrap().len(), MAX_BYTES);
    }
}
