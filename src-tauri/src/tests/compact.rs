use super::*;
use std::collections::BTreeMap;
use std::sync::atomic::AtomicBool;

fn files(folder: &Path, ext: &str) -> Vec<PathBuf> {
    fs::read_dir(folder)
        .unwrap()
        .map(|e| e.unwrap().path())
        .filter(|p| p.extension().is_some_and(|s| s == ext))
        .collect()
}

fn transfer(from: &Path, to: &Path, ext: &str) {
    for p in files(from, ext) {
        fs::copy(&p, to.join(p.file_name().unwrap())).unwrap();
    }
}

fn history(c: &Connection) -> BTreeMap<Uuid, Event> {
    events(c, None)
        .unwrap()
        .into_iter()
        .map(|e| (e.id, e))
        .collect()
}

fn pending(c: &Connection) -> i64 {
    c.query_row("SELECT count(*) FROM events WHERE sent=0", [], |r| r.get(0))
        .unwrap()
}

#[test]
fn two_replicas_wait_for_both_receipts_and_keep_offline_changes() {
    let (d, mut a, mut b, left, id) = setup();
    change(&mut b, id, "notes", "second device", false);
    reconcile(&mut b).unwrap();
    let right = d.path().join("second");
    fs::create_dir(&right).unwrap();
    for ext in ["workspace", "json"] {
        transfer(&left, &right, ext);
    }
    configure(&mut b, "connect", &right).unwrap();
    reconcile(&mut b).unwrap();
    change(&mut b, id, "title", "offline", false);
    let offline = history(&b);
    change(&mut a, id, "title", "concurrent", false);
    let old_marker = fs::read(left.join("byteday.workspace")).unwrap();
    choose_compaction(&mut a, true).unwrap();
    reconcile(&mut a).unwrap();
    assert_eq!(get(&a, "compact_status").unwrap(), "1/2");
    assert_eq!(files(&left, "json").len(), 3);
    assert_eq!(files(&left, "bdack").len(), 1);
    // Marker can beat the snapshot to a different computer.
    transfer(&left, &right, "workspace");
    assert!(reconcile(&mut b).is_err());
    assert_eq!(history(&b), offline);
    assert_eq!(pending(&b), 1);
    assert_eq!(files(&right, "json").len(), 2);
    transfer(&left, &right, "bdsnap");
    reconcile(&mut b).unwrap();
    assert_eq!(row(&b, id).conflicts, ["title"]);
    assert_eq!(files(&right, "json").len(), 2);
    assert_eq!(files(&right, "bdpack").len(), 1);
    // An unrelated receipt cannot grant permission to delete anything.
    let first = files(&left, "bdack").pop().unwrap();
    let second = files(&right, "bdack").pop().unwrap();
    fs::copy(&first, left.join(second.file_name().unwrap())).unwrap();
    assert!(reconcile(&mut a).is_err());
    assert_eq!(files(&left, "json").len(), 3);
    transfer(&right, &left, "bdpack");
    transfer(&right, &left, "bdack");
    reconcile(&mut a).unwrap();
    transfer(&left, &right, "bdack");
    reconcile(&mut b).unwrap();
    assert_eq!(history(&a), history(&b));
    assert_eq!(history(&a).len(), 4);
    assert_eq!(row(&a, id).conflicts, ["title"]);
    assert!(files(&left, "json").is_empty() && files(&right, "json").is_empty());
    assert_eq!(get(&a, "compact_status").unwrap(), "ready");
    let backups = files(&d.path().join("devices"), "sqlite");
    assert_eq!(backups.len(), 2);
    assert!(backups
        .iter()
        .any(|file| history(&connect(file).unwrap()) == offline));
    let mut fresh = open(&d.path().join("devices/new")).unwrap();
    configure(&mut fresh, "connect", &left).unwrap();
    reconcile(&mut fresh).unwrap();
    assert_eq!(history(&fresh), history(&a));
    fs::write(left.join("byteday.workspace"), old_marker).unwrap();
    assert!(reconcile(&mut a).is_err());
    assert!(files(&left, "json").is_empty());
}

#[test]
fn migration_preserves_legacy_copies_and_rejects_damaged_history() {
    let (_d, mut a, _, folder, id) = setup();
    let original = files(&folder, "json").pop().unwrap();
    let bytes = fs::read(&original).unwrap();
    let old = fs::read(folder.join("byteday.workspace")).unwrap();
    fs::write(&original, "broken").unwrap();
    choose_compaction(&mut a, true).unwrap();
    assert!(reconcile(&mut a).is_err());
    assert_eq!(fs::read(folder.join("byteday.workspace")).unwrap(), old);
    assert!(files(&folder, "bdsnap").is_empty());
    fs::write(&original, &bytes).unwrap();
    let alias = folder.join("provider copy.json");
    fs::write(&alias, &bytes).unwrap();
    change(&mut a, id, "title", "deleted", true);
    reconcile(&mut a).unwrap();
    assert!(!original.exists());
    assert_eq!(fs::read(alias).unwrap(), bytes);
    assert!(row(&a, id).deleted);
    // A late canonical revision that wasn't in the baseline must be bundled
    // without deleting the only copy an old machine may have published.
    let mut late = history(&a)
        .into_values()
        .find(|e| e.parents.is_empty())
        .unwrap();
    late.id = Uuid::new_v4();
    late.record = Uuid::new_v4();
    let name = format!("{}.json", late.id);
    write(&folder, &late, &name);
    reconcile(&mut a).unwrap();
    assert!(folder.join(name).exists());
    assert_eq!(history(&a)[&late.id], late);
    assert_eq!(files(&folder, "bdpack").len(), 1);
}

#[test]
fn encrypted_snapshot_and_packs_reject_damage_and_keep_pending_edits() {
    let d = tempdir().unwrap();
    let cloud = d.path().join("cloud");
    fs::create_dir(&cloud).unwrap();
    fs::create_dir(d.path().join("devices")).unwrap();
    let mut a = open(&d.path().join("devices/a")).unwrap();
    let mut b = open(&d.path().join("devices/b")).unwrap();
    let key = crate::privacy::generate().unwrap();
    legacy_folder(&mut a, "secure", &cloud, &key).unwrap();
    let id = Uuid::new_v4();
    change(&mut a, id, "title", "hidden entry", false);
    choose_compaction(&mut a, true).unwrap();
    reconcile(&mut a).unwrap();
    change(&mut a, id, "notes", "hidden entry", false);
    reconcile(&mut a).unwrap();
    setup_folder(&mut b, "unlock", &cloud, &key).unwrap();
    for ext in ["bdpack", "bdsnap", "bdack"] {
        let file = files(&cloud, ext).pop().unwrap();
        let data = fs::read(&file).unwrap();
        assert!(!String::from_utf8_lossy(&data).contains("hidden entry"));
        fs::write(&file, b"{}").unwrap();
        assert!(reconcile(&mut b).is_err());
        if ext != "bdack" {
            assert!(history(&b).is_empty());
        }
        fs::write(&file, data).unwrap();
    }
    reconcile(&mut b).unwrap();
    assert_eq!(history(&a), history(&b));
    change(&mut a, id, "notes", "pending", false);
    let file = files(&cloud, "bdpack").pop().unwrap();
    fs::write(&file, b"broken").unwrap();
    assert!(reconcile(&mut a).is_err());
    assert_eq!(pending(&a), 1);
    assert_eq!(fs::read(&file).unwrap(), b"broken");
}

#[test]
fn rolling_packs_rebuild_and_recover_after_missing_file_and_concurrent_edit() {
    let d = tempdir().unwrap();
    let cloud = d.path().join("cloud");
    fs::create_dir(&cloud).unwrap();
    fs::create_dir(d.path().join("devices")).unwrap();
    let db = d.path().join("devices/a");
    let mut a = open(&db).unwrap();
    configure(&mut a, "new", &cloud).unwrap();
    let id = Uuid::new_v4();
    for i in 0..60 {
        change(&mut a, id, "title", &i.to_string(), false);
        if i % 10 == 9 {
            reconcile(&mut a).unwrap();
        }
    }
    assert_eq!(files(&cloud, "bdpack").len(), 1);
    assert!(files(&cloud, "json").is_empty());
    let pack = files(&cloud, "bdpack").pop().unwrap();
    fs::remove_file(&pack).unwrap();
    let binding = Binding::read(&mut a).unwrap();
    Reconciler::default()
        .run(
            &mut a,
            &binding,
            Scan::full(),
            &AtomicBool::new(false),
            |phase| {
                if phase == crate::Phase::Publishing {
                    change(&mut connect(&db).unwrap(), id, "title", "late", false);
                }
            },
        )
        .unwrap();
    assert_eq!(pending(&a), 1);
    drop(a);
    let mut a = open(&db).unwrap();
    reconcile(&mut a).unwrap();
    assert_eq!(pending(&a), 0);
    let mut b = open(&d.path().join("devices/b")).unwrap();
    configure(&mut b, "connect", &cloud).unwrap();
    reconcile(&mut b).unwrap();
    assert_eq!(history(&a), history(&b));
    change(&mut b, id, "notes", "independent", false);
    reconcile(&mut b).unwrap();
    reconcile(&mut a).unwrap();
    assert_eq!(files(&cloud, "bdpack").len(), 2);
    assert_eq!(history(&a), history(&b));
    assert_eq!(history(&a).len(), 62);
}

#[test]
fn choice_survives_restart_but_does_not_block_a_peer_upgrade() {
    let (d, mut a, mut b, folder, id) = setup();
    assert_eq!(compact_status(&a).unwrap(), "offer");
    choose_compaction(&mut a, false).unwrap();
    drop(a);
    let mut a = open(&d.path().join("devices/a")).unwrap();
    reconcile(&mut a).unwrap();
    assert_eq!(compact_status(&a).unwrap(), "skipped");
    assert!(choose_compaction(&mut a, true).is_err());
    change(&mut b, id, "notes", "peer", false);
    choose_compaction(&mut b, true).unwrap();
    reconcile(&mut b).unwrap();
    reconcile(&mut a).unwrap();
    assert_eq!(compact_status(&a).unwrap(), "ready");
    assert_eq!(history(&a), history(&b));
    assert!(files(&folder, "json").is_empty());
}

#[test]
fn migration_prevents_replacement_or_cleanup_after_disconnect() {
    let (d, mut a, _, folder, _) = setup();
    let before = fs::read(folder.join("byteday.workspace")).unwrap();
    choose_compaction(&mut a, true).unwrap();
    let binding = Binding::read(&mut a).unwrap();
    let result = Reconciler::default().run(
        &mut a,
        &binding,
        Scan::full(),
        &AtomicBool::new(false),
        |phase| {
            if phase == crate::Phase::Publishing {
                configure(
                    &mut connect(&d.path().join("devices/a")).unwrap(),
                    "local",
                    Path::new(""),
                )
                .unwrap();
            }
        },
    );
    assert!(result.is_err());
    assert_eq!(fs::read(folder.join("byteday.workspace")).unwrap(), before);
    assert_eq!(files(&folder, "json").len(), 1);
    assert!(files(&folder, "bdsnap").is_empty());
}

#[test]
fn compact_rollover_preserves_sealed_files() {
    let (d, mut a, _, folder, id) = setup();
    choose_compaction(&mut a, true).unwrap();
    reconcile(&mut a).unwrap();
    change(&mut a, id, "notes", &"a".repeat(2_010_000), false);
    reconcile(&mut a).unwrap();
    let sealed = files(&folder, "bdpack").pop().unwrap();
    let bytes = fs::read(&sealed).unwrap();
    change(&mut a, id, "notes", &"b".repeat(2_010_000), false);
    reconcile(&mut a).unwrap();
    assert_eq!(files(&folder, "bdpack").len(), 2);
    assert!(fs::read(&sealed).unwrap() == bytes);
    let mut fresh = open(&d.path().join("devices/new")).unwrap();
    configure(&mut fresh, "connect", &folder).unwrap();
    reconcile(&mut fresh).unwrap();
    assert!(history(&a) == history(&fresh));
}

// Read-only input. Sync and cleanup only ever target a fresh private TempDir.
// No paths, names, record IDs or user content are printed by this rehearsal.
#[test]
#[ignore = "requires BYTEDAY_LEGACY_SAMPLE pointing at a readable, plain legacy folder"]
fn rehearse_plain_migration_on_disposable_copy() {
    use std::collections::BTreeSet;
    let source = PathBuf::from(std::env::var_os("BYTEDAY_LEGACY_SAMPLE").unwrap());
    let d = tempdir().unwrap();
    let cloud = d.path().join("test-cloud");
    fs::create_dir(&cloud).unwrap();
    fs::create_dir(d.path().join("devices")).unwrap();
    transfer(&source, &cloud, "workspace");
    transfer(&source, &cloud, "json");
    let mut originals = BTreeMap::new();
    let mut writers = BTreeSet::new();
    for file in files(&cloud, "json") {
        let event: Event = serde_json::from_slice(&fs::read(file).unwrap()).unwrap();
        writers.insert(event.device);
        assert!(originals.insert(event.id, event).is_none());
    }
    assert!(!writers.is_empty());
    let mut clients = Vec::new();
    for (i, device) in writers.iter().enumerate() {
        let mut c = open(&d.path().join(format!("devices/test-{i}"))).unwrap();
        set(&c, "device", &device.to_string()).unwrap();
        configure(&mut c, "connect", &cloud).unwrap();
        reconcile(&mut c).unwrap();
        assert!(history(&c) == originals);
        clients.push(c);
    }
    let before = fs::read_dir(&cloud).unwrap().count();
    choose_compaction(&mut clients[0], true).unwrap();
    for (i, client) in clients.iter_mut().enumerate() {
        reconcile(client).unwrap();
        assert!(history(client) == originals);
        if i + 1 < writers.len() {
            assert_eq!(files(&cloud, "json").len(), originals.len());
        }
    }
    for client in &mut clients {
        reconcile(client).unwrap();
        assert_eq!(pending(client), 0);
    }
    assert!(files(&cloud, "json").is_empty());
    let after = fs::read_dir(&cloud).unwrap().count();
    let mut rebuilt = open(&d.path().join("devices/fresh")).unwrap();
    configure(&mut rebuilt, "connect", &cloud).unwrap();
    reconcile(&mut rebuilt).unwrap();
    let copy = history(&rebuilt);
    assert!(copy == originals);
    let records = originals
        .values()
        .map(|e| e.record)
        .collect::<BTreeSet<_>>();
    for record in &records {
        assert!(row(&rebuilt, *record) == row(&clients[0], *record));
    }
    println!("{} writers, {} revisions, {} records. Files before {before}, after {after}. Rebuild verified.",writers.len(),copy.len(),records.len());
}

#[test]
fn warm_worker_batches_local_history_and_falls_back_when_files_change() {
    let (d, mut a, _, cloud, id) = setup();
    choose_compaction(&mut a, true).unwrap();
    reconcile(&mut a).unwrap();
    let mut cache = Reconciler::default();
    let binding = Binding::read(&mut a).unwrap();
    let stopped = AtomicBool::new(false);
    let pass = |a: &mut Connection, cache: &mut Reconciler| {
        cache.run(a, &binding, Scan::default(), &stopped, |_| {})
    };
    pass(&mut a, &mut cache).unwrap();
    let snap = files(&cloud, "bdsnap").pop().unwrap();
    let baseline = fs::read(&snap).unwrap();
    for i in 0..5 {
        for n in 0..3 {
            change(&mut a, id, "notes", &format!("note {i}-{n}"), false);
        }
        pass(&mut a, &mut cache).unwrap();
        assert_eq!(files(&cloud, "bdpack").len(), 1);
        assert_eq!(pending(&a), 0);
    }
    assert_eq!(fs::read(&snap).unwrap(), baseline);
    let mut b = open(&d.path().join("devices/peer")).unwrap();
    configure(&mut b, "connect", &cloud).unwrap();
    reconcile(&mut b).unwrap();
    assert_eq!(history(&a), history(&b));
    change(&mut a, id, "title", "local", false);
    change(&mut b, id, "notes", "remote", false);
    reconcile(&mut b).unwrap();
    pass(&mut a, &mut cache).unwrap();
    assert_eq!(row(&a, id).fields["notes"], "remote");
    assert_eq!(row(&a, id).fields["title"], "local");
    change(&mut a, id, "notes", "pending", false);
    fs::write(&snap, "corruption").unwrap();
    assert!(pass(&mut a, &mut cache).is_err());
    assert_eq!(pending(&a), 1);
    fs::write(snap, baseline).unwrap();
    pass(&mut a, &mut cache).unwrap();
    assert_eq!(pending(&a), 0);
    reconcile(&mut b).unwrap();
    assert_eq!(history(&a), history(&b));
}

#[test]
fn interrupted_marker_switch_reuses_staged_parts_and_backup() {
    let (d, mut a, mut b, folder, id) = setup();
    change(&mut b, id, "notes", "second writer", false);
    reconcile(&mut b).unwrap();
    let old = fs::read(folder.join("byteday.workspace")).unwrap();
    let pin = format!("compact:{}", get(&a, "workspace").unwrap());
    choose_compaction(&mut a, true).unwrap();
    reconcile(&mut a).unwrap();
    let new = fs::read(folder.join("byteday.workspace")).unwrap();
    assert_eq!(files(&folder, "bdsnap").len(), 1);
    // Model interruption after staging but before the marker or receipt.
    fs::write(folder.join("byteday.workspace"), old).unwrap();
    fs::remove_file(files(&folder, "bdack").pop().unwrap()).unwrap();
    set(&a, &pin, "").unwrap();
    set(&a, "compact_status", "").unwrap();
    choose_compaction(&mut a, true).unwrap();
    reconcile(&mut a).unwrap();
    assert_eq!(fs::read(folder.join("byteday.workspace")).unwrap(), new);
    assert_eq!(files(&folder, "bdsnap").len(), 1);
    assert_eq!(files(&d.path().join("devices"), "sqlite").len(), 1);
    assert_eq!(files(&folder, "json").len(), 2);
    reconcile(&mut b).unwrap();
    assert_eq!(history(&a), history(&b));
    assert!(files(&folder, "json").is_empty());
}

#[cfg(feature = "web-companion")]
#[tokio::test]
async fn companion_serves_through_compaction_without_becoming_a_writer() {
    let (d, mut a, mut b, folder, id) = setup();
    let host = crate::companion::Host::default();
    let port = std::net::TcpListener::bind(("127.0.0.1", 0))
        .unwrap()
        .local_addr()
        .unwrap()
        .port();
    let path = d.path().join("devices/a");
    let before = history(&a);
    let generation = get(&a, "generation").unwrap();
    host.start(path, port, None).await.unwrap();
    choose_compaction(&mut a, true).unwrap();
    reconcile(&mut a).unwrap();
    reconcile(&mut b).unwrap();
    assert_eq!(history(&a), before);
    assert_eq!(get(&a, "generation").unwrap(), generation);
    assert_eq!(files(&folder, "bdsnap").len(), 1);
    change(&mut b, id, "title", "After upgrade", false);
    reconcile(&mut b).unwrap();
    reconcile(&mut a).unwrap();
    assert_eq!(row(&a, id).fields["title"], "After upgrade");
    assert_eq!(history(&a), history(&b));
    assert_eq!(pending(&a), 0);
    assert!(tokio::net::TcpStream::connect(("127.0.0.1", port))
        .await
        .is_ok());
    host.stop(true).await;
}
