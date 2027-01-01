use super::*;
use crate::privacy::generate;

fn pair() -> (tempfile::TempDir, Connection, Connection, PathBuf) {
    let d = tempdir().unwrap();
    let devices = d.path().join("devices");
    fs::create_dir(&devices).unwrap();
    let folder = d.path().join("cloud");
    fs::create_dir(&folder).unwrap();
    let a = open(&devices.join("a")).unwrap();
    let b = open(&devices.join("b")).unwrap();
    (d, a, b, folder)
}
#[test]
fn encrypted_workspace_requires_a_valid_key_before_configuration_and_recovers_on_restart() {
    let (d, mut a, mut b, folder) = pair();
    let key = generate().unwrap();
    let id = Uuid::new_v4();
    change(&mut a, id, "title", "Private journal ✨", false);
    setup_folder(&mut a, "secure", &folder, &key).unwrap();
    reconcile(&mut a).unwrap();
    for entry in fs::read_dir(&folder).unwrap() {
        let data = fs::read_to_string(entry.unwrap().path()).unwrap();
        assert!(
            !data.contains("Private journal") && !data.contains(&key) && !data.contains("fields")
        );
    }
    assert!(configure(&mut b, "connect", &folder).is_err());
    for invalid in ["", "passphrase", &generate().unwrap()] {
        assert!(setup_folder(&mut b, "unlock", &folder, invalid).is_err());
        assert!(get(&b, "folder").unwrap().is_empty());
        assert!(events(&b, None).unwrap().is_empty());
    }
    setup_folder(&mut b, "unlock", &folder, &key).unwrap();
    drop(b);
    let mut b = open(&d.path().join("devices/b")).unwrap();
    reconcile(&mut b).unwrap();
    assert_eq!(row(&b, id).fields["title"], "Private journal ✨");
    configure(&mut b, "local", Path::new("")).unwrap();
    setup_folder(&mut b, "unlock", &folder, "").unwrap();
    change(&mut b, id, "notes", "Another device", false);
    reconcile(&mut b).unwrap();
    reconcile(&mut a).unwrap();
    assert_eq!(row(&a, id).fields["notes"], "Another device");
    let path = d.path().join("copy.sqlite");
    archive(&mut a, "backup", &path).unwrap();
    assert!(!String::from_utf8_lossy(&fs::read(path).unwrap()).contains(&key));
}

#[test]
fn reject_corrupt_or_plain_revisions_and_keep_unrelated_history() {
    let (_d, mut a, mut b, folder) = pair();
    let key = generate().unwrap();
    legacy_folder(&mut a, "secure", &folder, &key).unwrap();
    let id = Uuid::new_v4();
    let valid = Uuid::new_v4();
    change(&mut a, id, "title", "Private", false);
    change(&mut a, valid, "title", "Good", false);
    reconcile(&mut a).unwrap();
    let path = folder.join(format!("{}.json", row(&a, id).heads[0]));
    let bytes = fs::read(&path).unwrap();
    let mut damaged: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
    let mut data = damaged["ciphertext"].as_str().unwrap().to_owned();
    data.replace_range(..1, if data.starts_with('A') { "B" } else { "A" });
    damaged["ciphertext"] = data.into();
    fs::write(&path, serde_json::to_vec(&damaged).unwrap()).unwrap();
    setup_folder(&mut b, "unlock", &folder, &key).unwrap();
    assert!(reconcile(&mut b).is_err());
    assert!(events(&b, Some(id)).unwrap().is_empty());
    assert_eq!(row(&b, valid).fields["title"], "Good");
    fs::write(
        &path,
        serde_json::to_vec(&events(&a, Some(id)).unwrap()[0]).unwrap(),
    )
    .unwrap();
    assert!(reconcile(&mut b).is_err());
    assert!(events(&b, Some(id)).unwrap().is_empty());
    fs::write(path, bytes).unwrap();
    reconcile(&mut b).unwrap();
    assert_eq!(row(&b, id).fields["title"], "Private");
}

#[test]
fn marker_downgrade_cannot_publish_pending_data_or_replace_the_active_workspace() {
    let (_d, mut a, mut b, folder) = pair();
    let key = generate().unwrap();
    setup_folder(&mut a, "secure", &folder, &key).unwrap();
    let marker = folder.join("byteday.workspace");
    let original = fs::read(&marker).unwrap();
    let id = Uuid::new_v4();
    change(&mut a, id, "title", "Confidential", false);
    fs::write(
        &marker,
        serde_json::to_vec(
            &serde_json::json!({"schema":1,"workspace":get(&a,"workspace").unwrap()}),
        )
        .unwrap(),
    )
    .unwrap();
    assert!(reconcile(&mut a).is_err());
    assert_eq!(fs::read_dir(&folder).unwrap().count(), 1);
    assert!(setup_folder(&mut b, "unlock", &folder, &key).is_err());
    assert!(get(&b, "folder").unwrap().is_empty());
    fs::write(marker, original).unwrap();
    reconcile(&mut a).unwrap();
}

#[test]
fn encrypted_backup_is_portable_authenticated_and_atomic() {
    let (d, mut a, mut b, folder) = pair();
    let key = generate().unwrap();
    let id = Uuid::new_v4();
    let dest = d.path().join("safe.json");
    change(&mut a, id, "title", "Keep private", false);
    archive_with_key(&mut a, "seal", &dest, &key).unwrap();
    let bytes = fs::read_to_string(&dest).unwrap();
    assert!(!bytes.contains("Keep private") && !bytes.contains(&key));
    assert!(archive_with_key(&mut a, "seal", &dest, &key).is_err());
    assert!(archive(&mut b, "restore", &dest).is_err());
    assert!(archive_with_key(&mut b, "recover", &dest, &generate().unwrap()).is_err());
    fs::write(&dest, &bytes[..bytes.len() - 3]).unwrap();
    assert!(archive_with_key(&mut b, "recover", &dest, &key).is_err());
    assert!(events(&b, None).unwrap().is_empty());
    fs::write(&dest, bytes).unwrap();
    archive_with_key(&mut b, "recover", &dest, &key).unwrap();
    assert_eq!(row(&b, id).fields["title"], "Keep private");
    // An encrypted backup cannot be spliced into an encrypted sync history.
    setup_folder(&mut a, "secure", &folder, &key).unwrap();
    fs::copy(dest, folder.join("backup.json")).unwrap();
    assert!(reconcile(&mut a).is_err());
}

#[test]
fn legacy_archives_detect_content_preserve_local_identity_and_restore_all_record_types() {
    let (d, mut a, mut b, folder) = pair();
    let goal = Uuid::new_v4();
    let routine = Uuid::new_v4();
    let date = "2026-04-03";
    change(&mut a, goal, "title", "Mountain", false);
    let keyed = |key: &str| Uuid::new_v5(&Uuid::NAMESPACE_URL, key.as_bytes());
    for (kind, id, extra) in [
        ("routine", routine, vec![("title", "Walk".to_string())]),
        (
            "area",
            keyed(&format!("area/{goal}/2")),
            vec![("goal", goal.to_string()), ("slot", "2".into())],
        ),
        (
            "step",
            keyed(&format!("step/{goal}/2-3")),
            vec![("goal", goal.to_string()), ("slot", "2-3".into())],
        ),
        (
            "check",
            keyed(&format!("check/{routine}{date}")),
            vec![("routine", routine.to_string()), ("date", date.into())],
        ),
        (
            "journal",
            keyed(&format!("journal/{date}")),
            vec![("date", date.into()), ("wins", "A win".into())],
        ),
        ("task", Uuid::new_v4(), vec![("title", "Prepare".into())]),
        (
            "milestone",
            Uuid::new_v4(),
            vec![("title", "First attempt".into())],
        ),
    ] {
        edit(
            &mut a,
            Edit {
                id,
                kind: kind.into(),
                heads: vec![],
                deleted: false,
                resolve: false,
                fields: extra.into_iter().map(|(k, v)| (k.into(), v)).collect(),
            },
        )
        .unwrap();
    }
    change(&mut a, goal, "title", "Mountain", true);
    configure(&mut b, "new", &folder).unwrap();
    let identity = get(&b, "device").unwrap();
    let workspace = get(&b, "workspace").unwrap();
    for (mode, name) in [
        ("export", "older.JSON"),
        ("backup", "archive-without-extension"),
    ] {
        let dest = d.path().join(name);
        archive(&mut a, mode, &dest).unwrap();
        let mut fresh = open(&d.path().join(format!("devices/{mode}"))).unwrap();
        archive(&mut fresh, "restore", &dest).unwrap();
        assert_eq!(events(&fresh, None).unwrap().len(), 9);
        assert!(row(&fresh, goal).deleted);
        archive(&mut b, "restore", &dest).unwrap();
        assert_eq!(get(&b, "device").unwrap(), identity);
        assert_eq!(get(&b, "workspace").unwrap(), workspace);
        assert_eq!(events(&b, None).unwrap().len(), 9);
    }
}

#[test]
fn inconsistent_sqlite_backup_is_rejected_before_any_rows_are_merged() {
    let (d, mut a, mut b, folder) = pair();
    configure(&mut a, "new", &folder).unwrap();
    let id = Uuid::new_v4();
    change(&mut a, id, "title", "Test", false);
    let path = d.path().join("archive.sqlite");
    archive(&mut a, "backup", &path).unwrap();
    let backup = connect(&path).unwrap();
    backup
        .execute("UPDATE events SET record='damaged'", [])
        .unwrap();
    assert!(archive(&mut b, "restore", &path).is_err());
    assert!(events(&b, None).unwrap().is_empty());
    assert!(archive(&mut b, "export", &folder.join("leak.json")).is_err());
}

fn exercise_devices(folder: &Path) {
    let (d, mut a, mut b, _) = pair();
    let mut c = open(&d.path().join("devices/c")).unwrap();
    let id = Uuid::new_v4();
    let key = generate().unwrap();
    setup_folder(&mut a, "secure", folder, &key).unwrap();
    change(&mut a, id, "title", "Disposable test", false);
    reconcile(&mut a).unwrap();
    for client in [&mut b, &mut c] {
        setup_folder(client, "unlock", folder, &key).unwrap();
        reconcile(client).unwrap();
    }
    // Independent devices edit without syncing, then reconnect in a different order.
    change(&mut a, id, "title", "North", false);
    change(&mut b, id, "title", "South", false);
    change(&mut c, id, "notes", "Walk", false);
    for client in [&mut c, &mut a, &mut b] {
        reconcile(client).unwrap();
    }
    for client in [&mut a, &mut b, &mut c] {
        reconcile(client).unwrap();
        let r = row(client, id);
        assert_eq!(r.conflicts, vec!["title"]);
        assert_eq!(r.fields["notes"], "Walk");
    }
    change(&mut b, id, "title", "East", false);
    for client in [&mut b, &mut c, &mut a] {
        reconcile(client).unwrap();
        let r = row(client, id);
        assert_eq!(r.fields["title"], "East");
        assert!(r.conflicts.is_empty());
    }
}
#[test]
fn three_encrypted_devices_reconcile_after_offline_edits() {
    let d = tempdir().unwrap();
    exercise_devices(d.path());
}

#[test]
#[ignore = "requires an explicit local provider root"]
fn disposable_provider_workspace() {
    let root = std::env::var_os("BYTEDAY_PROVIDER_ROOT").expect("Choose a mounted provider root");
    let folder = tempfile::Builder::new()
        .prefix("ByteDay-test-")
        .tempdir_in(root)
        .unwrap();
    exercise_devices(folder.path());
    folder.close().unwrap();
}
