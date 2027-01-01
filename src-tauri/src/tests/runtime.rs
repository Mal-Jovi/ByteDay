use super::*;
use crate::{snapshot, App, Phase, Status};
use std::{
    sync::{atomic::AtomicBool, mpsc},
    thread,
    time::{Duration, Instant},
};

fn pass(c: &mut Connection, cache: &mut Reconciler, scan: Scan) -> anyhow::Result<()> {
    let binding = Binding::read(c)?;
    cache.run(c, &binding, scan, &AtomicBool::new(false), |_| {})
}
fn sweep() -> Scan {
    Scan {
        check: true,
        ..Scan::default()
    }
}
fn wait_for(mut condition: impl FnMut() -> bool) {
    let end = Instant::now() + Duration::from_secs(6);
    while !condition() {
        assert!(Instant::now() < end, "Timed out waiting for the worker");
        thread::sleep(Duration::from_millis(25));
    }
}

#[test]
fn cursor_projects_only_changed_records_including_tombstones() {
    let (d, mut a, _, _, id) = setup();
    let other = Uuid::new_v4();
    change(&mut a, other, "title", "Untouched", false);
    let path = d.path().join("devices/a");
    let status = Status::default();
    let initial = snapshot(&path, &status, None).unwrap();
    assert!(initial.reset);
    assert_eq!(initial.rows.len(), 2);
    let since = Some(initial.cursor);
    let idle = snapshot(&path, &status, since).unwrap();
    assert!(!idle.reset && idle.rows.is_empty());
    change(&mut a, id, "notes", "Later", false);
    change(&mut a, id, "title", "Deleted", true);
    let delta = snapshot(&path, &status, since).unwrap();
    assert!(!delta.reset);
    assert_eq!(delta.rows.len(), 1);
    assert!(delta.rows[0].deleted);
    assert_eq!(delta.rows[0].fields["notes"], "Later");
    assert_eq!(delta.rows[0].id, id);
    assert_eq!(delta.pending, 3);
    let reset = snapshot(&path, &status, Some(delta.cursor + 1)).unwrap();
    assert!(reset.reset);
    assert_eq!(reset.rows.len(), 2);
    // A status update can change without appending any revisions.
    reconcile(&mut a).unwrap();
    let ack = snapshot(&path, &status, Some(delta.cursor)).unwrap();
    assert!(ack.rows.is_empty());
    assert_eq!(ack.pending, 0);
}

#[test]
fn metadata_sweep_skips_validated_files_and_forced_verification_rereads_them() {
    let (_d, mut a, mut b, folder, id) = setup();
    let mut cache = Reconciler::default();
    pass(&mut a, &mut cache, Scan::default()).unwrap();
    assert_eq!(cache.reads, 1);
    pass(&mut a, &mut cache, sweep()).unwrap();
    assert_eq!(cache.reads, 1);
    change(&mut b, id, "title", "Incoming", false);
    reconcile(&mut b).unwrap();
    let next = folder.join(format!("{}.json", row(&b, id).heads[0]));
    pass(
        &mut a,
        &mut cache,
        Scan {
            paths: [next.clone()].into(),
            ..Scan::default()
        },
    )
    .unwrap();
    assert_eq!(row(&a, id).fields["title"], "Incoming");
    assert_eq!(cache.reads, 2);
    fs::remove_file(&next).unwrap();
    pass(&mut a, &mut cache, sweep()).unwrap();
    assert!(next.exists());
    assert_eq!(cache.reads, 2);
    cache.verified = Some(Instant::now() - Duration::from_secs(901));
    pass(&mut a, &mut cache, Scan::default()).unwrap();
    assert_eq!(cache.reads, 4);
    pass(&mut a, &mut cache, Scan::full()).unwrap();
    assert_eq!(cache.reads, 6);
    fs::write(&next, "broken").unwrap();
    assert!(pass(&mut a, &mut cache, sweep()).is_err());
    assert_eq!(fs::read_to_string(next).unwrap(), "broken");
}

#[test]
fn cached_collision_blocks_descendants_and_retries_when_repaired() {
    let (_d, mut a, _, folder, id) = setup();
    let mut cache = Reconciler::default();
    pass(&mut a, &mut cache, Scan::full()).unwrap();
    let mut alias = events(&a, Some(id)).unwrap().remove(0);
    alias.record = Uuid::new_v4();
    write(&folder, &alias, "conflicting copy.json");
    change(&mut a, id, "title", "Keep local", false);
    let last = folder.join(format!("{}.json", row(&a, id).heads[0]));
    assert!(pass(&mut a, &mut cache, sweep())
        .unwrap_err()
        .to_string()
        .contains("collision"));
    assert!(!last.exists());
    fs::remove_file(folder.join("conflicting copy.json")).unwrap();
    pass(&mut a, &mut cache, Scan::default()).unwrap();
    assert!(last.exists());
    assert_eq!(events(&a, None).unwrap().len(), 2);
}

#[test]
fn batch_acknowledgement_excludes_edits_committed_during_publication() {
    let (d, mut a, _, _, id) = setup();
    let mut cache = Reconciler::default();
    pass(&mut a, &mut cache, Scan::full()).unwrap();
    change(&mut a, id, "notes", "First", false);
    let other = Uuid::new_v4();
    change(&mut a, other, "title", "Second", false);
    let binding = Binding::read(&mut a).unwrap();
    cache
        .run(
            &mut a,
            &binding,
            Scan::default(),
            &AtomicBool::new(false),
            |phase| {
                if phase == Phase::Publishing {
                    let mut writer = connect(&d.path().join("devices/a")).unwrap();
                    change(&mut writer, id, "title", "Third", false);
                }
            },
        )
        .unwrap();
    let pending = || {
        a.query_row("SELECT id FROM events WHERE sent=0", [], |r| {
            r.get::<_, String>(0)
        })
        .unwrap()
    };
    assert_eq!(pending(), row(&a, id).heads[0].to_string());
    assert_eq!(cache.reads, 1);
    pass(&mut a, &mut cache, Scan::default()).unwrap();
    assert_eq!(
        a.query_row("SELECT count(*) FROM events WHERE sent=0", [], |r| r
            .get::<_, i64>(0))
            .unwrap(),
        0
    );
}

#[test]
fn delayed_first_check_allows_local_operations_and_stale_generation_cannot_publish() {
    let (d, mut a, _, folder, id) = setup();
    let path = d.path().join("devices/a");
    change(&mut a, id, "title", "Not yet published", false);
    let target = folder.join(format!("{}.json", row(&a, id).heads[0]));
    let (signal, started) = mpsc::channel();
    let (resume, paused) = mpsc::channel();
    let paused = std::sync::Mutex::new(paused);
    let app = App::start(path.clone(), move || {
        if signal.send(()).is_ok() {
            paused
                .lock()
                .unwrap()
                .recv_timeout(Duration::from_secs(6))
                .unwrap();
        }
    })
    .unwrap();
    started.recv_timeout(Duration::from_secs(3)).unwrap();
    let state = || snapshot(&path, &app.worker.status, None).unwrap();
    assert_eq!(state().phase, Phase::Checking);
    assert!(!state().last.is_empty()); // a previous session succeeded
    let backup = d.path().join("local.sqlite");
    crate::operate(&path, "backup", &backup).unwrap();
    assert_eq!(
        row(&connect(&backup).unwrap(), id).fields["title"],
        "Not yet published"
    );
    crate::operate(&path, "export", &d.path().join("local.json")).unwrap();
    crate::operate(&path, "restore", &backup).unwrap();
    crate::operate(&path, "local", Path::new("")).unwrap();
    assert_eq!(state().phase, Phase::Local);
    crate::operate(&path, "connect", &folder).unwrap();
    assert_eq!(state().phase, Phase::Queued);
    resume.send(()).unwrap();
    started.recv_timeout(Duration::from_secs(3)).unwrap();
    assert_eq!(state().phase, Phase::Queued);
    assert!(state().error.is_empty() && state().last.is_empty());
    assert!(!target.exists());
    assert_eq!(state().pending, 2);
    drop(started);
    resume.send(()).unwrap();
    app.worker.request();
    wait_for(|| state().phase == Phase::Synced);
    assert!(target.exists());
}

#[test]
fn switching_even_to_the_same_folder_cancels_an_in_flight_publish() {
    let (d, mut a, _, folder, id) = setup();
    change(&mut a, id, "title", "Draft", false);
    let target = folder.join(format!("{}.json", row(&a, id).heads[0]));
    let binding = Binding::read(&mut a).unwrap();
    let result = Reconciler::default().run(
        &mut a,
        &binding,
        Scan::full(),
        &AtomicBool::new(false),
        |phase| {
            if phase == Phase::Publishing {
                crate::operate(&d.path().join("devices/a"), "connect", &folder).unwrap();
            }
        },
    );
    assert!(result
        .unwrap_err()
        .to_string()
        .contains("Workspace changed"));
    assert!(!target.exists());
    assert!(get(&a, "last").unwrap().is_empty());
}

#[test]
fn offline_directory_reports_failure_and_local_backup_remains_available() {
    let (d, _, _, folder, _) = setup();
    let path = d.path().join("devices/a");
    let away = d.path().join("unavailable");
    fs::rename(&folder, &away).unwrap();
    let app = App::start(path.clone(), || {}).unwrap();
    let state = || snapshot(&path, &app.worker.status, None).unwrap();
    wait_for(|| state().phase == Phase::Offline);
    assert!(!state().error.is_empty());
    crate::operate(&path, "backup", &d.path().join("safe.sqlite")).unwrap();
    fs::rename(&away, &folder).unwrap();
    app.worker.request();
    wait_for(|| state().phase == Phase::Synced);
    assert!(state().error.is_empty());
}

#[cfg(unix)]
#[test]
fn backup_excludes_canonical_folder_and_alias_even_after_upgrade() {
    let (d, mut a, _, folder, _) = setup();
    let alias = d.path().join("link");
    std::os::unix::fs::symlink(&folder, &alias).unwrap();
    configure(&mut a, "connect", &alias).unwrap();
    for legacy in [false, true] {
        if legacy {
            set(&a, "folder_canonical", "").unwrap()
        }
        for dir in [&folder, &alias] {
            assert!(archive(&mut a, "export", &dir.join("private.json")).is_err());
        }
    }
    assert!(!folder.join("private.json").exists());
}

#[test]
fn watcher_imports_good_files_alongside_bad_ones_without_a_manual_wake() {
    let (d, _, mut b, folder, id) = setup();
    let path = d.path().join("devices/a");
    let problem = folder.join("broken.json");
    fs::write(&problem, "{").unwrap();
    let app = App::start(path.clone(), || {}).unwrap();
    let state = || snapshot(&path, &app.worker.status, None).unwrap();
    wait_for(|| state().phase == Phase::Failed);
    let last = state().last;
    change(&mut b, id, "title", "Received", false);
    assert!(reconcile(&mut b).is_err());
    wait_for(|| {
        let s = state();
        s.phase == Phase::Failed && s.rows[0].fields["title"] == "Received"
    });
    assert_eq!(state().last, last);
    fs::remove_file(problem).unwrap();
    wait_for(|| state().phase == Phase::Synced);
    assert_ne!(state().last, last);
}

#[test]
fn shutdown_joins_repeated_workers_and_releases_notifications() {
    let (d, _, _, _, _) = setup();
    let path = d.path().join("devices/a");
    for _ in 0..4 {
        let (tx, rx) = mpsc::channel();
        let app = App::start(path.clone(), move || {
            let _ = tx.send(());
        })
        .unwrap();
        wait_for(|| snapshot(&path, &app.worker.status, None).unwrap().phase == Phase::Synced);
        app.worker.shutdown();
        app.worker.shutdown();
        while rx.try_recv().is_ok() {}
        assert_eq!(rx.try_recv(), Err(mpsc::TryRecvError::Disconnected));
    }
}

#[test]
fn local_worker_wakes_on_connection_and_reports_pending_until_acknowledgement() {
    let (d, _, _, folder, id) = setup();
    let path = d.path().join("devices/new");
    let mut c = open(&path).unwrap();
    configure(&mut c, "local", Path::new("")).unwrap();
    let app = App::start(path.clone(), || {}).unwrap();
    let state = || snapshot(&path, &app.worker.status, None).unwrap();
    assert_eq!(state().phase, Phase::Local);
    configure(&mut c, "connect", &folder).unwrap();
    app.worker.request();
    wait_for(|| state().phase == Phase::Synced);
    assert_eq!(state().rows[0].id, id);
    change(&mut c, id, "title", "New local title", false);
    assert_eq!(state().phase, Phase::Pending);
    app.worker.changed();
    wait_for(|| state().phase == Phase::Synced);
    assert_eq!(state().pending, 0);
}

#[test]
fn cancelled_import_keeps_the_database_unchanged_and_retries_on_restart() {
    let (d, _, _, folder, id) = setup();
    let mut c = open(&d.path().join("devices/c")).unwrap();
    configure(&mut c, "connect", &folder).unwrap();
    let binding = Binding::read(&mut c).unwrap();
    let stopped = AtomicBool::new(false);
    let result = Reconciler::default().run(&mut c, &binding, Scan::full(), &stopped, |phase| {
        assert_eq!(phase, Phase::Importing);
        stopped.store(true, std::sync::atomic::Ordering::Release);
    });
    assert!(result.is_err());
    assert!(events(&c, None).unwrap().is_empty());
    assert!(get(&c, "last").unwrap().is_empty());
    reconcile(&mut c).unwrap();
    assert_eq!(row(&c, id).fields["title"], "Summit");
}
