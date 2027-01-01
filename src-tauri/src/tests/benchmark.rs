use super::*;

#[test]
#[ignore = "manual local performance measurement"]
fn history_1k() {
    measure(1000)
}
#[test]
#[ignore = "manual local performance measurement"]
fn history_10k() {
    measure(10_000)
}
#[test]
#[ignore = "manual local performance measurement"]
fn history_100k() {
    measure(100_000)
}

fn measure(count: usize) {
    use crate::{snapshot, Status};
    use std::sync::atomic::AtomicBool;
    use std::time::Instant;
    let d = tempdir().unwrap();
    let cloud = d.path().join("cloud");
    fs::create_dir(&cloud).unwrap();
    fs::create_dir(d.path().join("devices")).unwrap();
    let path = d.path().join("devices/byteday.sqlite");
    let mut c = open(&path).unwrap();
    legacy_folder(&mut c, "new", &cloud, "").unwrap();
    let mut last = Vec::<Event>::new();
    let device = Uuid::new_v4();
    let tx = write_transaction(&mut c).unwrap();
    for i in 0..count {
        let slot = i % 1000;
        let e = Event {
            schema: 1,
            record: last.get(slot).map_or_else(Uuid::new_v4, |e| e.record),
            id: Uuid::new_v4(),
            revision: (i / 1000 + 1) as u64,
            parents: last.get(slot).map(|e| vec![e.id]).unwrap_or_default(),
            modified: 1_600_000_000_000 + i as i64 * 900_000,
            device,
            kind: "goal".into(),
            deleted: false,
            fields: Fields::from([
                ("title".into(), format!("Example goal {slot}")),
                ("notes".into(), format!("Progress update {i}")),
            ]),
        };
        insert(&tx, &e, true).unwrap();
        write(&cloud, &e, &format!("{}.json", e.id));
        if i < 1000 {
            last.push(e)
        } else {
            last[slot] = e
        }
    }
    tx.commit().unwrap();
    let status = Status::default();
    let mut cache = Reconciler::default();
    let binding = Binding::read(&mut c).unwrap();
    let stopped = AtomicBool::new(false);
    let t = Instant::now();
    let initial = snapshot(&path, &status, None).unwrap();
    assert_eq!(initial.rows.len(), 1000);
    let full = t.elapsed();
    let t = Instant::now();
    let reopened = snapshot(&path, &status, None).unwrap();
    let reopen = t.elapsed();
    assert_eq!(initial.rows, reopened.rows);
    let t = Instant::now();
    for _ in 0..120 {
        assert!(snapshot(&path, &status, Some(initial.cursor))
            .unwrap()
            .rows
            .is_empty());
    }
    let idle = t.elapsed();
    let t = Instant::now();
    cache
        .run(&mut c, &binding, Scan::full(), &stopped, |_| {})
        .unwrap();
    let cold = t.elapsed();
    let t = Instant::now();
    cache
        .run(
            &mut c,
            &binding,
            Scan {
                check: true,
                ..Scan::default()
            },
            &stopped,
            |_| {},
        )
        .unwrap();
    let warm = t.elapsed();
    assert_eq!(cache.reads, count);
    let t = Instant::now();
    let item = last.last().unwrap();
    edit(&mut c, ordinary(item.record, vec![item.id], "Edited")).unwrap();
    let delta = snapshot(&path, &status, Some(initial.cursor)).unwrap();
    assert_eq!(delta.rows.len(), 1);
    let edit_time = t.elapsed();
    let t = Instant::now();
    cache
        .run(&mut c, &binding, Scan::default(), &stopped, |_| {})
        .unwrap();
    let publish = t.elapsed();
    let t = Instant::now();
    let mut recovered = open(&d.path().join("devices/rebuilt.sqlite")).unwrap();
    configure(&mut recovered, "connect", &cloud).unwrap();
    reconcile(&mut recovered).unwrap();
    assert_eq!(row(&recovered, item.record).fields["title"], "Edited");
    assert_eq!(cursor(&recovered).unwrap(), count as i64 + 1);
    println!("N={count} full={full:?} reopen={reopen:?} idle120={idle:?} cold={cold:?} warm={warm:?} edit_and_refresh={edit_time:?} publish={publish:?} rebuild={:?}",t.elapsed());
}
