use super::*;
use crate::{checkpoint, snapshot, Status};

fn populated(path: &Path) -> (Connection, Event) {
    let mut c = open(path).unwrap();
    let mut e = Event {
        schema: 1,
        id: Uuid::new_v4(),
        record: Uuid::new_v4(),
        device: Uuid::new_v4(),
        kind: "goal".into(),
        revision: 1,
        parents: vec![],
        deleted: false,
        modified: 42,
        fields: Fields::from([("title".into(), "First".into())]),
    };
    let tx = write_transaction(&mut c).unwrap();
    for _ in 0..1000 {
        e.record = Uuid::new_v4();
        e.id = Uuid::new_v4();
        insert(&tx, &e, true).unwrap();
    }
    tx.commit().unwrap();
    (c, e)
}

fn cached_at(c: &Connection) -> i64 {
    c.query_row(
        "SELECT coalesce(max(cursor),0) FROM view_checkpoint",
        [],
        |r| r.get(0),
    )
    .unwrap()
}

fn replay(c: &Connection) -> Vec<Row> {
    let history = events(c, None).unwrap();
    let mut rows: Vec<_> = groups(&history)
        .into_values()
        .filter_map(|g| view(g).0)
        .collect();
    rows.sort_by_key(|r| (r.created, r.id));
    rows
}

#[test]
fn reopened_cache_matches_replay_with_conflicts_tombstones_and_delayed_parents() {
    let d = tempdir().unwrap();
    let path = d.path().join("db");
    let (mut c, root) = populated(&path);
    let status = Status::default();
    let first = snapshot(&path, &status, None).unwrap();
    assert_eq!(cached_at(&c), 1000);
    assert_eq!(first.rows, snapshot(&path, &status, None).unwrap().rows);
    assert!(!checkpoint::read(&c, 1000).unwrap().1);
    let parent = Event {
        id: Uuid::new_v4(),
        record: Uuid::new_v4(),
        ..root.clone()
    };
    let child = Event {
        id: Uuid::new_v4(),
        revision: 2,
        parents: vec![parent.id],
        deleted: true,
        ..parent.clone()
    };
    insert(&c, &child, true).unwrap();
    change(&mut c, root.record, "title", "Local", false);
    let remote = Event {
        id: Uuid::new_v4(),
        device: Uuid::new_v4(),
        revision: 2,
        parents: vec![root.id],
        deleted: true,
        ..root.clone()
    };
    insert(&c, &remote, true).unwrap();
    let delta = snapshot(&path, &status, Some(first.cursor)).unwrap();
    assert_eq!(delta.rows.len(), 1);
    assert!(delta.rows[0].conflicts.contains(&"deletion".to_string()));
    assert_eq!(cached_at(&c), 1000);
    let interim = snapshot(&path, &status, None).unwrap();
    assert_eq!(interim.rows, replay(&c));
    assert_eq!(interim.pending, 1);
    assert_eq!(cached_at(&c), 1003);
    insert(&c, &parent, true).unwrap();
    let latest = snapshot(&path, &status, None).unwrap();
    assert_eq!(latest.rows, replay(&c));
    assert!(latest
        .rows
        .iter()
        .any(|r| r.id == parent.record && r.deleted));
    assert_eq!(snapshot(&path, &status, None).unwrap().rows, latest.rows);
    change(&mut c, root.record, "title", "Resolved", false);
    assert_eq!(snapshot(&path, &status, None).unwrap().rows, replay(&c));
    assert_eq!(events(&c, None).unwrap().len(), 1005);
}

#[test]
fn stale_or_corrupt_checkpoints_are_replaced_and_never_restored() {
    let d = tempdir().unwrap();
    let path = d.path().join("db");
    let (mut c, _) = populated(&path);
    let status = Status::default();
    let expected = snapshot(&path, &status, None).unwrap().rows;
    for field in [
        "version=0",
        "anchor='missing'",
        "payload=x'5b5d'",
        "checksum=-1",
        "cursor=2000",
    ] {
        c.execute(&format!("UPDATE view_checkpoint SET {field}"), [])
            .unwrap();
        assert!(checkpoint::read(&c, 1000).unwrap().1);
        assert_eq!(snapshot(&path, &status, None).unwrap().rows, expected);
        assert!(!checkpoint::read(&c, 1000).unwrap().1);
    }
    c.execute("UPDATE view_checkpoint SET payload=x'5b5d'", [])
        .unwrap();
    let backup = d.path().join("copy.sqlite");
    archive(&mut c, "backup", &backup).unwrap();
    let dest = d.path().join("restored");
    let mut restored = open(&dest).unwrap();
    archive(&mut restored, "restore", &backup).unwrap();
    assert_eq!(cached_at(&restored), 0);
    assert_eq!(snapshot(&dest, &status, None).unwrap().rows, expected);
    assert_eq!(cached_at(&restored), 1000);
    restored.execute("UPDATE events SET sent=1", []).unwrap();
    assert_eq!(cached_at(&restored), 1000);
    restored
        .execute("DELETE FROM events WHERE rowid=10", [])
        .unwrap();
    assert_eq!(cached_at(&restored), 0);
}

#[test]
fn busy_writer_and_stale_cache_fill_never_block_open_or_replace_newer_results() {
    let d = tempdir().unwrap();
    let path = d.path().join("db");
    let (mut c, event) = populated(&path);
    let status = Status::default();
    let tx = write_transaction(&mut c).unwrap();
    let initial = snapshot(&path, &status, None).unwrap();
    assert_eq!(initial.rows.len(), 1000);
    assert_eq!(cached_at(&tx), 0);
    tx.commit().unwrap();
    change(&mut c, event.record, "title", "New edit", false);
    let newer = snapshot(&path, &status, None).unwrap();
    checkpoint::store(&connect(&path).unwrap(), initial.cursor, &initial.rows).unwrap();
    assert_eq!(cached_at(&c), 1001);
    assert_eq!(snapshot(&path, &status, None).unwrap().rows, newer.rows);
}

#[test]
fn small_and_oversized_planners_remain_readable_without_a_checkpoint() {
    let d = tempdir().unwrap();
    let path = d.path().join("db");
    let mut c = open(&path).unwrap();
    let id = Uuid::new_v4();
    edit(&mut c, ordinary(id, vec![], "One")).unwrap();
    let first = snapshot(&path, &Status::default(), None).unwrap();
    assert_eq!(cached_at(&c), 0);
    let mut rows = first.rows;
    rows[0]
        .fields
        .insert("notes".into(), "x".repeat(16 * 1024 * 1024));
    assert!(checkpoint::store(&connect(&path).unwrap(), 1, &rows).is_err());
    assert_eq!(cached_at(&c), 0);
    assert_eq!(
        snapshot(&path, &Status::default(), None).unwrap().rows,
        replay(&c)
    );
}
