use super::{db::*, model::*, sync::*};
use rusqlite::Connection;
use std::{fs, path::Path};
use tempfile::tempdir;
use uuid::Uuid;

pub(crate) fn setup() -> (tempfile::TempDir, Connection, Connection, PathBuf, Uuid) {
    let d = tempdir().unwrap();
    fs::create_dir(d.path().join("devices")).unwrap();
    let folder = d.path().join("cloud");
    fs::create_dir(&folder).unwrap();
    let mut a = open(&d.path().join("devices/a")).unwrap();
    let mut b = open(&d.path().join("devices/b")).unwrap();
    assert_ne!(get(&a, "device").unwrap(), get(&b, "device").unwrap());
    legacy_folder(&mut a, "new", &folder, "").unwrap();
    configure(&mut b, "connect", &folder).unwrap();
    let id = Uuid::new_v4();
    change(&mut a, id, "title", "Summit", false);
    reconcile(&mut a).unwrap();
    reconcile(&mut b).unwrap();
    assert_eq!(row(&b, id).fields["title"], "Summit");
    (d, a, b, folder, id)
}
use std::path::PathBuf;
fn row(c: &Connection, id: Uuid) -> Row {
    view(events(c, Some(id)).unwrap().iter().collect())
        .0
        .unwrap()
}
pub(crate) fn change(c: &mut Connection, id: Uuid, key: &str, value: &str, deleted: bool) {
    let heads = view(events(c, Some(id)).unwrap().iter().collect())
        .0
        .map(|r| r.heads)
        .unwrap_or_default();
    edit(
        c,
        Edit {
            id,
            kind: "goal".into(),
            heads,
            fields: Fields::from([(key.into(), value.into())]),
            deleted,
            resolve: true,
        },
    )
    .unwrap();
}
#[test]
fn causal_fields_and_conflict_resolution() {
    let (_d, mut a, mut b, _, id) = setup();
    change(&mut a, id, "notes", "Training", false);
    change(&mut b, id, "title", "Mountain", false);
    reconcile(&mut a).unwrap();
    reconcile(&mut b).unwrap();
    reconcile(&mut a).unwrap();
    let r = row(&a, id);
    assert!(r.conflicts.is_empty());
    assert_eq!(r.fields["notes"], "Training");
    assert_eq!(r.fields["title"], "Mountain");
    change(&mut a, id, "title", "North", false);
    change(&mut b, id, "title", "South", false);
    reconcile(&mut b).unwrap();
    reconcile(&mut a).unwrap();
    assert_eq!(row(&a, id).conflicts, ["title"]);
    assert_eq!(row(&a, id).versions.len(), 2);
    change(&mut a, id, "title", "Both", false);
    reconcile(&mut a).unwrap();
    reconcile(&mut b).unwrap();
    assert_eq!(row(&b, id).fields["title"], "Both");
    assert!(row(&b, id).conflicts.is_empty());
}
#[test]
fn deletion_and_offline_restart() {
    let (d, mut a, mut b, folder, id) = setup();
    let away = d.path().join("away");
    fs::rename(&folder, &away).unwrap();
    change(&mut a, id, "title", "Summit", true);
    assert!(reconcile(&mut a).is_err());
    drop(a);
    let mut a = open(&d.path().join("devices/a")).unwrap();
    assert!(row(&a, id).deleted);
    change(&mut b, id, "notes", "Offline", false);
    fs::rename(away, folder).unwrap();
    reconcile(&mut a).unwrap();
    reconcile(&mut b).unwrap();
    assert!(row(&b, id).conflicts.contains(&"deletion".into()));
    change(&mut b, id, "title", "Summit", true);
    reconcile(&mut b).unwrap();
    reconcile(&mut a).unwrap();
    assert!(row(&a, id).deleted);
}
fn write(folder: &Path, e: &Event, name: &str) {
    fs::write(folder.join(name), serde_json::to_vec(e).unwrap()).unwrap()
}
#[test]
fn rebuild_delayed_parent_duplicate_and_corruption() {
    let (d, mut a, _b, f, id) = setup();
    let parent = events(&a, None).unwrap().pop().unwrap();
    change(&mut a, id, "title", "Peak", false);
    let child = events(&a, None)
        .unwrap()
        .into_iter()
        .find(|e| e.revision == 2)
        .unwrap();
    fs::remove_file(f.join(format!("{}.json", parent.id))).unwrap();
    fs::write(f.join(".byteday-interrupted"), "{").unwrap();
    write(&f, &child, "child.json");
    let mut c = open(&d.path().join("devices/c")).unwrap();
    configure(&mut c, "connect", &f).unwrap();
    assert!(reconcile(&mut c).is_err());
    assert!(view(events(&c, None).unwrap().iter().collect()).0.is_none());
    write(&f, &parent, "parent.json");
    write(&f, &parent, "duplicate.json");
    fs::write(f.join("bad.json"), "{").unwrap();
    assert!(reconcile(&mut c).is_err());
    assert_eq!(row(&c, id).fields["title"], "Peak");
    fs::remove_file(f.join("bad.json")).unwrap();
    reconcile(&mut c).unwrap();
    reconcile(&mut c).unwrap();
    assert_eq!(events(&c, None).unwrap().len(), 2);
}
#[test]
fn restore_history_retains_device() {
    let (d, mut a, _, _, id) = setup();
    for mode in ["backup", "export"] {
        let path = d.path().join(if mode == "export" {
            "out.json"
        } else {
            "out.sqlite"
        });
        archive(&mut a, mode, &path).unwrap();
        let mut c = open(&d.path().join(mode)).unwrap();
        let device = get(&c, "device").unwrap();
        archive(&mut c, "restore", &path).unwrap();
        assert_eq!(device, get(&c, "device").unwrap());
        assert_eq!(row(&c, id).fields["title"], "Summit");
    }
}

#[test]
fn stale_editor_creates_sibling_but_stale_resolution_is_rejected() {
    let (_d, mut a, _, _, id) = setup();
    let initial = row(&a, id).heads;
    change(&mut a, id, "title", "Incoming", false);
    let draft = |resolve| Edit {
        id,
        kind: "goal".into(),
        heads: initial.clone(),
        fields: Fields::from([("title".into(), "Draft".into())]),
        deleted: false,
        resolve,
    };
    edit(&mut a, draft(false)).unwrap();
    assert_eq!(row(&a, id).conflicts, ["title"]);
    assert!(edit(&mut a, draft(true)).is_err());
    assert_eq!(row(&a, id).versions.len(), 2);
}

#[test]
fn replaced_folder_does_not_receive_private_events() {
    let (d, mut a, _, folder, id) = setup();
    fs::rename(&folder, d.path().join("old")).unwrap();
    fs::create_dir(&folder).unwrap();
    let mut other = open(&d.path().join("devices/other")).unwrap();
    configure(&mut other, "new", &folder).unwrap();
    change(&mut a, id, "notes", "Private", false);
    assert!(reconcile(&mut a).is_err());
    assert_eq!(fs::read_dir(folder).unwrap().count(), 1);
    assert_eq!(row(&a, id).fields["notes"], "Private");
}

#[test]
fn unit_projection_is_order_independent_and_ignores_wall_clock() {
    let root = Event {
        schema: 1,
        id: Uuid::new_v4(),
        device: Uuid::new_v4(),
        record: Uuid::new_v4(),
        revision: 1,
        modified: 900,
        parents: vec![],
        fields: Fields::from([("title".into(), "A".into())]),
        kind: "goal".into(),
        deleted: false,
    };
    let title = Event {
        id: Uuid::new_v4(),
        revision: 2,
        modified: 1,
        parents: vec![root.id],
        fields: Fields::from([("title".into(), "B".into())]),
        ..root.clone()
    };
    let mut notes = Event {
        id: Uuid::new_v4(),
        revision: 2,
        parents: vec![root.id],
        ..root.clone()
    };
    notes.fields.insert("notes".into(), "N".into());
    for list in [vec![&title, &notes, &root], vec![&root, &notes, &title]] {
        let r = view(list).0.unwrap();
        assert!(r.conflicts.is_empty());
        assert_eq!(r.fields["title"], "B");
        assert_eq!(r.fields["notes"], "N");
    }
}

#[test]
fn background_worker_exports_after_commit_and_imports_on_restart() {
    let (d, mut a, mut b, folder, id) = setup();
    let worker = super::App::start(d.path().join("devices/a"), || {}).unwrap();
    let wait_for = |condition: &dyn Fn() -> bool| {
        for _ in 0..100 {
            if condition() {
                return;
            }
            std::thread::sleep(std::time::Duration::from_millis(50));
        }
        panic!("background sync did not finish");
    };
    change(&mut a, id, "title", "Published", false);
    worker.worker.changed();
    wait_for(&|| {
        fs::read_dir(&folder)
            .unwrap()
            .filter_map(|f| f.ok())
            .filter(|f| f.path().extension().is_some_and(|e| e == "json"))
            .count()
            == 2
    });
    reconcile(&mut b).unwrap();
    assert_eq!(row(&b, id).fields["title"], "Published");
    change(&mut b, id, "notes", "Return", false);
    reconcile(&mut b).unwrap();
    let path = d.path().join("devices/restart");
    let mut empty = open(&path).unwrap();
    configure(&mut empty, "connect", &folder).unwrap();
    let restarted = super::App::start(path, || {}).unwrap();
    wait_for(&|| {
        super::snapshot(&restarted.path, &restarted.worker.status, None)
            .unwrap()
            .phase
            == super::Phase::Synced
    });
    assert_eq!(row(&empty, id).fields["notes"], "Return");
}

fn ordinary(id: Uuid, heads: Vec<Uuid>, title: &str) -> Edit {
    Edit {
        id,
        kind: "goal".into(),
        heads,
        fields: Fields::from([("title".into(), title.into())]),
        deleted: false,
        resolve: false,
    }
}

#[test]
fn record_history_uses_index_and_excludes_unrelated_events() {
    let mut c = open(Path::new(":memory:")).unwrap();
    let id = Uuid::new_v4();
    let parent = edit(&mut c, ordinary(id, vec![], "One")).unwrap();
    edit(&mut c, ordinary(Uuid::new_v4(), vec![], "Other")).unwrap();
    edit(&mut c, ordinary(id, vec![parent], "Two")).unwrap();
    assert_eq!(events(&c, None).unwrap().len(), 3);
    let history = events(&c, Some(id)).unwrap();
    assert_eq!(history.len(), 2);
    assert!(history.iter().all(|e| e.record == id));
    let plan: String = c
        .query_row(
            &format!("EXPLAIN QUERY PLAN {RECORD_SQL}"),
            [id.to_string()],
            |r| r.get(3),
        )
        .unwrap();
    assert!(
        plan.contains("SEARCH events USING INDEX by_record"),
        "{plan}"
    );
}

#[test]
fn concurrent_saves_preserve_all_independent_edits() {
    let d = tempdir().unwrap();
    let path = d.path().join("byteday.sqlite");
    let mut c = open(&path).unwrap();
    let writers = [open(&path).unwrap(), open(&path).unwrap()];
    let batches = writers.map(|writer| {
        let edits: Vec<_> = (0..30)
            .map(|_| {
                let id = Uuid::new_v4();
                let parent = edit(&mut c, ordinary(id, vec![], "Before")).unwrap();
                ordinary(id, vec![parent], "After")
            })
            .collect();
        (writer, edits)
    });
    let start = std::sync::Barrier::new(2);
    let errors = std::thread::scope(|s| {
        let jobs = batches.map(|(mut writer, edits)| {
            let barrier = &start;
            s.spawn(move || {
                // Collect errors after both writers finish to avoid stranding a peer.
                let mut errors = vec![];
                for input in edits {
                    barrier.wait();
                    if let Err(e) = edit(&mut writer, input) {
                        errors.push(e.to_string());
                    }
                }
                errors
            })
        });
        jobs.into_iter()
            .flat_map(|job| job.join().unwrap())
            .collect::<Vec<_>>()
    });
    assert!(
        errors.is_empty(),
        "{} failed saves: {:?}",
        errors.len(),
        errors.first()
    );
    let all = events(&c, None).unwrap();
    assert_eq!(all.len(), 120);
    for history in groups(&all).into_values() {
        let (r, missing) = view(history);
        let r = r.unwrap();
        assert_eq!(missing, 0);
        assert_eq!(r.fields["title"], "After");
        assert_eq!(r.heads.len(), 1);
    }
}

#[test]
fn development_and_production_have_independent_devices_and_workspaces() {
    let d = tempdir().unwrap();
    let profile = |development| {
        let mut config: tauri::Config =
            serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        super::configure_profile(&mut config, development);
        let dir = d.path().join(&config.identifier);
        fs::create_dir_all(&dir).unwrap();
        let c = open(&dir.join("byteday.sqlite")).unwrap();
        (config.identifier, c)
    };
    let (prod_id, mut prod) = profile(false);
    assert_eq!(prod_id, "dev.jovisidhu.byteday");
    let cloud = d.path().join("cloud");
    fs::create_dir(&cloud).unwrap();
    configure(&mut prod, "new", &cloud).unwrap();
    let (dev_id, mut dev) = profile(true);
    assert_eq!(dev_id, "dev.jovisidhu.byteday.dev");
    assert!(get(&dev, "folder").unwrap().is_empty());
    assert!(get(&dev, "ready").unwrap().is_empty());
    assert_ne!(get(&dev, "device").unwrap(), get(&prod, "device").unwrap());
    edit(&mut dev, ordinary(Uuid::new_v4(), vec![], "Development")).unwrap();
    reconcile(&mut dev).unwrap();
    reconcile(&mut prod).unwrap();
    assert!(events(&prod, None).unwrap().is_empty());
    assert_eq!(fs::read_dir(&cloud).unwrap().count(), 1);
}

#[test]
fn workspace_requires_its_own_valid_marker() {
    let (_dir, mut connection, _, folder, _) = setup();
    let marker = folder.join("byteday.workspace");
    fs::rename(&marker, folder.join("other.workspace")).unwrap();
    assert!(reconcile(&mut connection).is_err());
    fs::write(marker, "{").unwrap();
    assert!(reconcile(&mut connection).is_err());
}

#[test]
fn concurrent_saves_to_one_record_keep_both_branches_during_sync() {
    let (d, mut a, mut b, _, id) = setup();
    let path = d.path().join("devices/a");
    let initial = row(&a, id).heads;
    let start = std::sync::Barrier::new(3);
    std::thread::scope(|scope| {
        for title in ["Left", "Right"] {
            let mut writer = connect(&path).unwrap();
            let input = ordinary(id, initial.clone(), title);
            let barrier = &start;
            scope.spawn(move || {
                barrier.wait();
                edit(&mut writer, input).unwrap();
            });
        }
        start.wait();
        reconcile(&mut a).unwrap();
    });
    reconcile(&mut a).unwrap();
    reconcile(&mut b).unwrap();
    for conn in [&mut a, &mut b] {
        let r = row(conn, id);
        assert_eq!(r.conflicts, ["title"]);
        let mut titles: Vec<_> = r
            .versions
            .iter()
            .map(|v| v.fields["title"].as_str())
            .collect();
        titles.sort();
        assert_eq!(titles, ["Left", "Right"]);
        assert_eq!(events(conn, Some(id)).unwrap().len(), 3);
        let error = edit(conn, ordinary(id, r.heads, "Blocked")).unwrap_err();
        assert!(error.to_string().contains("Review conflicting versions"));
        assert_eq!(row(conn, id).versions.len(), 2);
    }
}

#[test]
fn invalid_ancestry_and_missing_parents_do_not_poison_valid_edits() {
    let (_d, mut a, mut b, folder, id) = setup();
    let root = events(&a, None).unwrap().pop().unwrap();
    let mut broken = Event {
        id: Uuid::new_v4(),
        parents: vec![root.id],
        revision: 9,
        ..root.clone()
    };
    broken.fields.insert("title".into(), "Bad".into());
    write(&folder, &broken, "bad-link.json");
    let mut child = Event {
        id: Uuid::new_v4(),
        revision: 3,
        parents: vec![Uuid::new_v4()],
        ..root.clone()
    };
    child.fields.insert("notes".into(), "Late".into());
    write(&folder, &child, "waiting.json");
    assert!(reconcile(&mut a).is_err());
    let heads = row(&a, id).heads;
    edit(&mut a, ordinary(id, heads, "Local")).unwrap();
    assert!(!events(&a, None).unwrap().iter().any(|e| e.id == broken.id));
    assert!(events(&a, None).unwrap().iter().any(|e| e.id == child.id));
    assert!(reconcile(&mut a).is_err());
    for e in [&broken, &child] {
        assert!(!folder.join(format!("{}.json", e.id)).exists());
    }
    fs::remove_file(folder.join("bad-link.json")).unwrap();
    let parent = Event {
        id: child.parents[0],
        revision: 2,
        parents: vec![root.id],
        ..root
    };
    write(&folder, &parent, "late-parent.json");
    reconcile(&mut a).unwrap();
    reconcile(&mut b).unwrap();
    for c in [&a, &b] {
        let current = row(c, id);
        assert_eq!(current.fields["title"], "Local");
        assert_eq!(current.fields["notes"], "Late");
    }
}

#[test]
fn reject_duplicate_parents_cross_record_and_wrong_kind() {
    let (_d, mut a, _, folder, id) = setup();
    let root = events(&a, None).unwrap().pop().unwrap();
    let bad = Event {
        id: Uuid::new_v4(),
        revision: 2,
        parents: vec![root.id],
        ..root.clone()
    };
    write(
        &folder,
        &Event {
            parents: vec![root.id, root.id],
            ..bad.clone()
        },
        "duplicate.json",
    );
    write(
        &folder,
        &Event {
            id: Uuid::new_v4(),
            record: Uuid::new_v4(),
            ..bad
        },
        "foreign.json",
    );
    write(
        &folder,
        &Event {
            id: Uuid::new_v4(),
            kind: "task".into(),
            ..root
        },
        "wrong.json",
    );
    assert!(reconcile(&mut a).is_err());
    assert_eq!(events(&a, None).unwrap().len(), 1);
    assert_eq!(row(&a, id).kind, "goal");
}

#[test]
fn restore_with_invalid_revision_rolls_back_every_event() {
    let (d, mut a, _, _, _) = setup();
    let root = events(&a, None).unwrap().pop().unwrap();
    let new = Event {
        id: Uuid::new_v4(),
        record: Uuid::new_v4(),
        ..root
    };
    let broken = Event {
        id: Uuid::new_v4(),
        revision: 5,
        parents: vec![new.id],
        ..new.clone()
    };
    let file = d.path().join("invalid.json");
    fs::write(&file, serde_json::to_vec(&[new, broken]).unwrap()).unwrap();
    assert!(archive(&mut a, "restore", &file).is_err());
    assert_eq!(events(&a, None).unwrap().len(), 1);
}

#[test]
fn colliding_ids_do_not_pick_a_winner_or_publish_either_variant() {
    for reverse in [false, true] {
        let (_d, mut a, _, folder, _) = setup();
        let base = events(&a, None).unwrap().pop().unwrap();
        let left = Event {
            id: Uuid::new_v4(),
            record: Uuid::new_v4(),
            ..base
        };
        let right = Event {
            fields: Fields::from([("title".into(), "Different".into())]),
            ..left.clone()
        };
        let (first, second) = if reverse {
            (&right, &left)
        } else {
            (&left, &right)
        };
        write(&folder, first, "a.json");
        write(&folder, second, "b.json");
        write(&folder, first, "copy.json");
        for _ in 0..2 {
            assert!(reconcile(&mut a)
                .unwrap_err()
                .to_string()
                .contains("collision"));
            assert!(events(&a, Some(left.record)).unwrap().is_empty());
            assert!(!folder.join(format!("{}.json", left.id)).exists());
        }
        fs::remove_file(folder.join("b.json")).unwrap();
        reconcile(&mut a).unwrap();
        assert_eq!(events(&a, Some(left.record)).unwrap(), vec![first.clone()]);
    }
}

#[test]
fn collision_with_pending_local_event_preserves_outbox() {
    let (_d, mut a, _, folder, id) = setup();
    change(&mut a, id, "title", "Keep me", false);
    let mut pending = events(&a, None)
        .unwrap()
        .into_iter()
        .find(|e| e.revision == 2)
        .unwrap();
    pending.fields.insert("title".into(), "Other".into());
    write(&folder, &pending, "collision.json");
    assert!(reconcile(&mut a).is_err());
    assert!(!folder.join(format!("{}.json", pending.id)).exists());
    assert_eq!(row(&a, id).fields["title"], "Keep me");
    let count = |c: &Connection| {
        c.query_row("SELECT count(*) FROM events WHERE sent=0", [], |r| {
            r.get::<_, i64>(0)
        })
        .unwrap()
    };
    assert_eq!(count(&a), 1);
    fs::remove_file(folder.join("collision.json")).unwrap();
    reconcile(&mut a).unwrap();
    assert_eq!(count(&a), 0);
}

#[test]
fn automatic_join_does_not_turn_an_inherited_field_into_a_new_write() {
    let (_d, mut a, mut b, _, id) = setup();
    change(&mut a, id, "title", "First", false);
    let title_head = row(&a, id).heads;
    change(&mut b, id, "notes", "Other", false);
    reconcile(&mut b).unwrap();
    reconcile(&mut a).unwrap();
    change(&mut a, id, "date", "2026-09-01", false);
    edit(&mut a, ordinary(id, title_head, "Later")).unwrap();
    let merged = row(&a, id);
    assert!(merged.conflicts.is_empty());
    assert_eq!(merged.fields["title"], "Later");
    assert_eq!(merged.fields["notes"], "Other");
    assert_eq!(merged.fields["date"], "2026-09-01");
}

#[test]
fn concurrent_deletes_preserve_both_versions_until_explicit_recovery() {
    let (_d, mut a, mut b, _, id) = setup();
    change(&mut a, id, "title", "A", false);
    change(&mut b, id, "title", "B", false);
    for c in [&mut a, &mut b] {
        let mut input = ordinary(id, row(c, id).heads, "");
        input.fields.clear();
        input.deleted = true;
        edit(c, input).unwrap();
    }
    reconcile(&mut a).unwrap();
    reconcile(&mut b).unwrap();
    let deletion = row(&b, id);
    assert!(deletion.deleted);
    assert_eq!(deletion.conflicts, ["title"]);
    assert_eq!(deletion.versions.len(), 2);
    assert!(edit(&mut b, ordinary(id, deletion.heads, "Blind restore")).is_err());
    change(&mut b, id, "title", "Restored both", false);
    reconcile(&mut b).unwrap();
    reconcile(&mut a).unwrap();
    assert_eq!(row(&a, id).fields["title"], "Restored both");
    assert!(!row(&a, id).deleted);
}

#[test]
fn concurrent_deletes_combine_independent_fields_for_restore() {
    let (_d, mut a, mut b, _, id) = setup();
    change(&mut a, id, "title", "New title", true);
    change(&mut b, id, "notes", "New notes", true);
    reconcile(&mut a).unwrap();
    reconcile(&mut b).unwrap();
    let deletion = row(&b, id);
    assert!(deletion.deleted && deletion.conflicts.is_empty());
    assert_eq!(deletion.fields["title"], "New title");
    assert_eq!(deletion.fields["notes"], "New notes");
}

#[test]
fn identity_uses_the_same_keys_as_react_and_rejects_reassignment() {
    let mut c = open(Path::new(":memory:")).unwrap();
    let goal = "8b4e798a-bb62-4b00-b18c-e33c898aaaad";
    for (kind, raw, fields, key, other) in [
        (
            "journal",
            "20c6f7d5-292e-5833-b49f-b0226e1a9226",
            vec![("date", "2026-03-10")],
            "date",
            "2026-03-11",
        ),
        (
            "check",
            "8530650e-6223-590d-bffa-67cd652483d5",
            vec![("routine", goal), ("date", "2026-03-10")],
            "routine",
            "a6594365-0d22-498a-b19a-2b7c6f742f3c",
        ),
        (
            "step",
            "58ea6edf-a8f3-577e-b527-668640802cd5",
            vec![("goal", goal), ("slot", "3-8")],
            "slot",
            "3-7",
        ),
        (
            "area",
            "22bc9c6e-fb88-57ff-97dd-dadd34c82bcf",
            vec![("goal", goal), ("slot", "0")],
            "goal",
            "a6594365-0d22-498a-b19a-2b7c6f742f3c",
        ),
    ] {
        let id = raw.parse().unwrap();
        let mut input = ordinary(id, vec![], "Example");
        input.kind = kind.into();
        input.fields.extend(
            fields
                .into_iter()
                .map(|(k, v)| (k.to_owned(), v.to_owned())),
        );
        edit(&mut c, input).unwrap();
        let mut forged = events(&c, Some(id)).unwrap().pop().unwrap();
        forged.fields.insert(key.into(), other.into());
        assert!(forged.check().is_err());
        let mut resolution = ordinary(id, row(&c, id).heads, "Changed");
        resolution.kind = kind.into();
        resolution.resolve = true;
        resolution.fields = forged.fields;
        assert!(edit(&mut c, resolution).is_err());
        assert_eq!(events(&c, Some(id)).unwrap().len(), 1);
    }
}

#[test]
fn interrupted_publication_is_cleaned_and_never_overwrites_an_existing_file() {
    use std::cell::Cell;
    let d = tempdir().unwrap();
    let directory = super::publication::Directory::open(d.path()).unwrap();
    let id = Uuid::new_v4();
    let calls = Cell::new(0);
    let result = directory.publish(d.path(), id, b"private", || {
        calls.set(calls.get() + 1);
        anyhow::ensure!(calls.get() == 1, "Workspace changed during staging");
        Ok(())
    });
    assert!(result.is_err());
    assert_eq!(calls.get(), 2);
    assert_eq!(fs::read_dir(d.path()).unwrap().count(), 0);
    directory
        .publish(d.path(), id, b"original", || Ok(()))
        .unwrap();
    assert!(directory
        .publish(d.path(), id, b"conflict", || Ok(()))
        .is_err());
    assert_eq!(
        fs::read(d.path().join(format!("{id}.json"))).unwrap(),
        b"original"
    );
    assert_eq!(fs::read_dir(d.path()).unwrap().count(), 1);
}

#[cfg(unix)]
#[test]
fn swap_between_staging_and_publish_leaves_replacement_empty() {
    let d = tempdir().unwrap();
    let folder = d.path().join("cloud");
    let old = d.path().join("previous");
    fs::create_dir(&folder).unwrap();
    let directory = super::publication::Directory::open(&folder).unwrap();
    let result = directory.publish(&folder, Uuid::new_v4(), b"private", || {
        if fs::read_dir(&folder)?.next().is_some() {
            fs::rename(&folder, &old)?;
            fs::create_dir(&folder)?;
        }
        Ok(())
    });
    assert!(result.is_err());
    for path in [&folder, &old] {
        assert_eq!(fs::read_dir(path).unwrap().count(), 0);
    }
}

#[test]
fn invalid_history_already_in_sqlite_does_not_block_or_get_republished() {
    let (_d, mut a, mut b, folder, id) = setup();
    let root = events(&a, None).unwrap().pop().unwrap();
    let bad = Event {
        id: Uuid::new_v4(),
        parents: vec![root.id],
        revision: 7,
        ..root
    };
    insert(&a, &bad, false).unwrap();
    let heads = row(&a, id).heads;
    edit(&mut a, ordinary(id, heads, "Still editable")).unwrap();
    assert!(reconcile(&mut a).is_err());
    assert!(!folder.join(format!("{}.json", bad.id)).exists());
    reconcile(&mut b).unwrap();
    assert_eq!(row(&b, id).fields["title"], "Still editable");
}

#[test]
fn another_edit_after_a_real_resolution_is_still_concurrent() {
    let (_d, mut a, mut b, _, id) = setup();
    change(&mut a, id, "title", "A", false);
    let causal_parent = row(&a, id).heads;
    change(&mut b, id, "title", "B", false);
    reconcile(&mut b).unwrap();
    reconcile(&mut a).unwrap();
    change(&mut a, id, "title", "A", false);
    edit(&mut a, ordinary(id, causal_parent, "New")).unwrap();
    assert_eq!(row(&a, id).conflicts, ["title"]);
}

#[test]
fn collision_also_holds_back_children_but_allows_unrelated_progress() {
    let (_d, mut a, _, folder, id) = setup();
    let base = events(&a, None).unwrap().pop().unwrap();
    let other = Event {
        id: Uuid::new_v4(),
        record: Uuid::new_v4(),
        ..base
    };
    write(&folder, &other, "one.json");
    write(
        &folder,
        &Event {
            deleted: true,
            ..other.clone()
        },
        "two.json",
    );
    write(
        &folder,
        &Event {
            id: Uuid::new_v4(),
            parents: vec![other.id],
            revision: 2,
            ..other.clone()
        },
        "descendant.json",
    );
    change(&mut a, id, "title", "New", false);
    let independent = row(&a, id).heads[0];
    assert!(reconcile(&mut a).is_err());
    assert!(events(&a, Some(other.record)).unwrap().is_empty());
    assert!(folder.join(format!("{independent}.json")).exists());
}

#[test]
fn canonical_filename_must_match_the_revision_it_contains() {
    let (_d, mut a, _, folder, _) = setup();
    let base = events(&a, None).unwrap().pop().unwrap();
    let broken = Event {
        id: Uuid::new_v4(),
        record: Uuid::new_v4(),
        ..base
    };
    write(&folder, &broken, &format!("{}.json", Uuid::new_v4()));
    assert!(reconcile(&mut a).is_err());
    assert!(events(&a, Some(broken.record)).unwrap().is_empty());
    assert!(!folder.join(format!("{}.json", broken.id)).exists());
}

#[cfg(unix)]
#[test]
fn linked_marker_cannot_authorize_a_replacement_folder() {
    let (d, mut a, _, folder, id) = setup();
    let old = d.path().join("original");
    fs::rename(&folder, &old).unwrap();
    fs::create_dir(&folder).unwrap();
    std::os::unix::fs::symlink(
        old.join("byteday.workspace"),
        folder.join("byteday.workspace"),
    )
    .unwrap();
    change(&mut a, id, "notes", "private", false);
    assert!(reconcile(&mut a).is_err());
    assert_eq!(fs::read_dir(folder).unwrap().count(), 1);
}
mod benchmark;
mod checkpoint;
mod compact;
mod privacy;
mod runtime;
