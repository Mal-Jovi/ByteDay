use super::*;
use std::{
    io::{Read, Write},
    net::{TcpListener as Listener, TcpStream},
    time::Duration,
};

fn reserve() -> Listener {
    Listener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap()
}

fn port() -> u16 {
    reserve().local_addr().unwrap().port()
}

fn planner() -> (tempfile::TempDir, PathBuf) {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("planner.sqlite");
    let mut c = db::open(&path).unwrap();
    crate::sync::configure(&mut c, "local", std::path::Path::new("")).unwrap();
    (dir, path)
}

async fn request(port: u16, target: &str) -> String {
    let wire = format!("{target} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nConnection: close\r\n\r\n");
    send(port, wire).await
}

async fn send(port: u16, wire: String) -> String {
    tokio::task::spawn_blocking(move || {
        let mut socket = TcpStream::connect((Ipv4Addr::LOCALHOST, port)).unwrap();
        socket
            .set_read_timeout(Some(Duration::from_secs(3)))
            .unwrap();
        socket.write_all(wire.as_bytes()).unwrap();
        let mut response = String::new();
        socket.read_to_string(&mut response).unwrap();
        response
    })
    .await
    .unwrap()
}

#[tokio::test]
async fn preview_serves_only_the_public_shell_and_its_assets() {
    let (_dir, path) = planner();
    let host = Host::default();
    let p = port();
    assert!(host.start(path, p, None).await.unwrap().listening);
    let page = request(p, "GET /").await;
    assert!(page.starts_with("HTTP/1.1 200"));
    assert!(page.contains("text/html") && page.contains("Web Companion"));
    assert!(page.contains("default-src 'none'") && page.contains("no-store"));
    assert!(page.contains("<script type=\"module\""));
    let style = page
        .split_once("rel=\"stylesheet\"")
        .unwrap()
        .1
        .split_once("href=\"")
        .unwrap()
        .1
        .split('"')
        .next()
        .unwrap();
    #[cfg(companion_bundle)]
    assert!(style.starts_with("/assets/index-"));
    let css = request(p, &format!("GET {style}")).await;
    assert!(css.contains("text/css") && css.contains(".landscape"));
    assert!(request(p, "GET /manifest.webmanifest")
        .await
        .contains("standalone"));
    assert!(request(p, "HEAD /icon.png").await.contains("image/png"));
    let head = request(p, "HEAD /").await;
    assert!(head.starts_with("HTTP/1.1 200") && head.ends_with("\r\n\r\n"));
    for path in [
        "/index.html",
        "/api/v1/planner",
        "/state",
        "/invoke",
        "/byteday.sqlite",
        "/src/main.tsx",
        "/../dist/index.html",
        "/assets/index.js.map",
    ] {
        assert!(request(p, &format!("GET {path}"))
            .await
            .starts_with("HTTP/1.1 404"));
    }
    for method in ["POST", "OPTIONS", "DELETE"] {
        assert!(request(p, &format!("{method} /"))
            .await
            .starts_with("HTTP/1.1 405"));
    }
    host.stop(true).await;
}

#[tokio::test]
async fn failed_start_leaves_planner_usable_and_retry_is_explicit() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("empty.sqlite");
    let mut db = db::open(&path).unwrap();
    let host = Host::default();
    assert!(!host.slot.lock().await.status().listening);
    let occupied = reserve();
    let p = occupied.local_addr().unwrap().port();
    assert!(host.start(path.clone(), p, None).await.is_err());
    crate::sync::configure(&mut db, "local", std::path::Path::new("")).unwrap();
    assert!(host.start(path.clone(), 80, None).await.is_err());
    let failed = host.start(path.clone(), p, None).await.unwrap();
    assert!(!failed.listening && failed.error.is_some());
    assert_eq!(failed.port, p);
    db::set(&db, "test", "still writable").unwrap();
    drop(occupied);
    assert!(!host.slot.lock().await.status().listening);
    assert!(host.start(path.clone(), p, None).await.unwrap().listening);
    assert!(host.start(path.clone(), port(), None).await.is_err());
    let idle = tokio::net::TcpStream::connect((Ipv4Addr::LOCALHOST, p))
        .await
        .unwrap();
    tokio::time::timeout(Duration::from_secs(1), host.stop(false))
        .await
        .unwrap();
    drop(idle);
    assert!(!host.stop(false).await.listening);
    assert!(host.start(path.clone(), p, None).await.unwrap().listening);
    host.stop(true).await;
    assert!(host.start(path, p, None).await.is_err());
    assert!(Listener::bind((Ipv4Addr::LOCALHOST, p)).is_ok());
}

#[tokio::test]
async fn stop_during_start_and_workspace_transitions_leave_no_listener() {
    let (_dir, path) = planner();
    let host = Host::default();
    let p = port();
    let (started, stopped) =
        tokio::join!(biased; host.start(path.clone(), p, None), host.stop(false));
    assert!(started.unwrap().listening && !stopped.listening);
    assert!(host.start(path.clone(), p, None).await.unwrap().listening);
    let guard = host.before_workspace_change().await;
    assert!(Listener::bind((Ipv4Addr::LOCALHOST, p)).is_ok());
    assert!(host.start(path.clone(), p, None).await.is_err());
    // A slow provider must not delay another workspace operation.
    let overlapping = tokio::time::timeout(Duration::from_secs(1), host.before_workspace_change())
        .await
        .unwrap();
    drop(guard);
    assert!(host.start(path.clone(), p, None).await.is_err());
    drop(overlapping); // Even a failed operation requires manual restart.
    assert!(!host.slot.lock().await.status().listening);
    assert!(host.start(path, p, None).await.unwrap().listening);
    host.stop(true).await;
}

const DOMAIN: &str = "private.example.ts.net";
async fn api(p: u16, method: &str, path: &str, cookie: &str, extra: &str, body: &str) -> String {
    let wire = format!(
        "{method} /api/v1/{path} HTTP/1.1\r\nHost: {DOMAIN}\r\nOrigin: https://{DOMAIN}\r\n\
         X-ByteDay: 1\r\nContent-Type: application/json\r\nCookie: {cookie}\r\n\
         {extra}Content-Length: {}\r\n\r\n{body}",
        body.len()
    );
    send(p, wire).await
}

fn credential(response: &str) -> &str {
    assert!(response.starts_with("HTTP/1.1 200"));
    let header = response
        .lines()
        .find_map(|l| l.strip_prefix("set-cookie: "))
        .unwrap();
    for field in [
        "__Host-ByteDay=",
        "HttpOnly",
        "Secure",
        "Path=/",
        "SameSite=Strict",
    ] {
        assert!(header.contains(field));
    }
    assert!(!header.contains("Domain="));
    header.split(';').next().unwrap()
}

#[tokio::test]
async fn pairing_http_rejects_untrusted_requests_and_blocks_writes_and_administration() {
    let (_dir, path) = planner();
    let host = Host::default();
    let p = port();
    let origin = Some(format!("https://{DOMAIN}"));
    assert!(host
        .start(path.clone(), p, origin.clone())
        .await
        .unwrap()
        .access
        .is_some());
    assert!(request(p, "GET /").await.starts_with("HTTP/1.1 421"));
    for headers in [
        "X-ByteDay: 1",
        "Origin: https://private.example.ts.net",
        "Origin: https://other.test\r\nX-ByteDay: 1\r\nX-Forwarded-Host: private.example.ts.net",
    ] {
        let wire = format!(
            "POST /api/v1/pair HTTP/1.1\r\nHost: {DOMAIN}\r\n{headers}\r\n\
             Content-Type: application/json\r\nContent-Length: 2\r\n\r\n{{}}"
        );
        let r = send(p, wire).await;
        assert!(r.starts_with("HTTP/1.1 403"));
        assert!(!r.contains("access-control-allow-origin"));
    }
    for route in ["approve", "revoke", "planner", "journal"] {
        assert!(api(p, "POST", route, "", "", "{}")
            .await
            .starts_with("HTTP/1.1 404"));
    }
    assert!(api(p, "POST", "pair", "", "", r#"{"role":"full"}"#)
        .await
        .starts_with("HTTP/1.1 400"));
    assert!(api(p, "POST", "pair", "", "", &" ".repeat(257))
        .await
        .starts_with("HTTP/1.1 413"));
    assert!(api(p, "GET", "session", "", "", "")
        .await
        .starts_with("HTTP/1.1 401"));
    let pending = api(p, "POST", "pair", "", "", "{}").await;
    let cookie = credential(&pending);
    assert!(api(p, "POST", "exchange", cookie, "", "{}")
        .await
        .starts_with("HTTP/1.1 401"));
    let overview = serde_json::to_value(host.slot.lock().await.status()).unwrap();
    let id = serde_json::from_value(overview["access"]["browsers"][0]["id"].clone()).unwrap();
    host.slot
        .lock()
        .await
        .server
        .as_ref()
        .unwrap()
        .pairing
        .as_ref()
        .unwrap()
        .decide(Decision::Approve {
            id,
            role: pairing::Role::View,
        })
        .unwrap();
    let session = api(p, "POST", "exchange", cookie, "", "{}").await;
    let live = credential(&session);
    assert_ne!(live, cookie);
    assert!(api(p, "POST", "exchange", cookie, "", "{}")
        .await
        .starts_with("HTTP/1.1 401"));
    assert!(api(p, "POST", "sign-out", live, "", "{}")
        .await
        .starts_with("HTTP/1.1 403"));
    let status = api(p, "GET", "session", live, "", "").await;
    let json: serde_json::Value =
        serde_json::from_str(status.split_once("\r\n\r\n").unwrap().1).unwrap();
    assert_eq!(json["role"], "view");
    assert_eq!(json.as_object().unwrap().len(), 3);
    let csrf = format!("X-CSRF-Token: {}\r\n", json["csrf"].as_str().unwrap());
    assert!(api(p, "POST", "sign-out", live, &csrf, "{}")
        .await
        .contains("Max-Age=0"));
    assert!(api(p, "GET", "session", live, "", "")
        .await
        .starts_with("HTTP/1.1 401"));
    let pending = api(p, "POST", "pair", "", "", "{}").await;
    drop(host.before_workspace_change().await);
    // The browser origin stays the same even if the local port changes.
    let p = port();
    host.start(path, p, origin).await.unwrap();
    assert!(api(p, "GET", "pair", credential(&pending), "", "")
        .await
        .starts_with("HTTP/1.1 401"));
    host.stop(true).await;
}

fn payload(response: &str) -> serde_json::Value {
    assert!(
        response.starts_with("HTTP/1.1 200"),
        "{}",
        response.lines().next().unwrap()
    );
    assert!(response.contains("no-store"));
    serde_json::from_str(response.split_once("\r\n\r\n").unwrap().1).unwrap()
}

#[tokio::test]
async fn scoped_planner_journal_and_photos_require_a_live_session() {
    use crate::model::Edit;
    use serde_json::json;
    use uuid::Uuid;
    let (_dir, path) = planner();
    let mut c = db::connect(&path).unwrap();
    let id = Uuid::new_v5(&Uuid::NAMESPACE_URL, b"journal/2026-03-08");
    let new = Edit {
        id,
        kind: "journal".into(),
        heads: vec![],
        fields: serde_json::from_value(
            json!({"date":"2026-03-08","rating":"5","wins":"private text","title":"wrong field"}),
        )
        .unwrap(),
        deleted: false,
        resolve: false,
    };
    let photo=serde_json::from_value(json!({"expected":[],"photos":[{"id":Uuid::new_v4(),"mime":"image/jpeg","data":"/9j/AA=="}]})).unwrap();
    let head = db::edit_with_photos(&mut c, new, Some(photo)).unwrap();
    let host = Host::default();
    let p = port();
    host.start(path, p, Some(format!("https://{DOMAIN}")))
        .await
        .unwrap();
    let pair = host
        .slot
        .lock()
        .await
        .server
        .as_ref()
        .unwrap()
        .pairing
        .clone()
        .unwrap();
    for role in [pairing::Role::View, pairing::Role::Full] {
        let pending = api(p, "POST", "pair", "", "", "{}").await;
        let cookie = credential(&pending);
        for path in [
            "planner",
            "journal",
            "journal?date=2026-03-08",
            "photos?date=2026-03-08",
        ] {
            assert!(api(p, "GET", path, cookie, "", "")
                .await
                .starts_with("HTTP/1.1 401"));
        }
        let overview = serde_json::to_value(pair.overview()).unwrap();
        let browser = serde_json::from_value(overview["browsers"][0]["id"].clone()).unwrap();
        pair.decide(Decision::Approve { id: browser, role })
            .unwrap();
        let auth = api(p, "POST", "exchange", cookie, "", "{}").await;
        let live = credential(&auth);
        let response = api(p, "GET", "planner", live, "", "").await;
        for secret in [
            "private text",
            "wrong field",
            "/9j/AA==",
            "versions",
            "heads",
            "folder",
            "device",
            &db::get(&c, "device").unwrap(),
            &head.to_string(),
        ] {
            assert!(!response.contains(secret));
        }
        let first = payload(&response);
        assert_eq!(
            first["changes"][0]["fields"],
            json!({"date":"2026-03-08","rating":"5"})
        );
        assert_eq!(first["role"], json!(role));
        assert_eq!(first["reset"], true);
        let cursor = first["cursor"].as_str().unwrap();
        let delta = format!("planner?since={cursor}");
        assert_eq!(
            payload(&api(p, "GET", &delta, live, "", "").await)["changes"],
            json!([])
        );
        assert_eq!(
            payload(&api(p, "GET", "planner?since=expired", live, "", "").await)["reset"],
            true
        );
        assert_eq!(
            payload(&api(p, "GET", "journal?date=2026-03-08", live, "", "").await)["count"],
            1
        );
        assert_eq!(
            payload(&api(p, "GET", "journal", live, "", "").await)["entries"][0]["fields"]["wins"],
            "private text"
        );
        assert_eq!(
            payload(&api(p, "GET", "photos?date=2026-03-08", live, "", "").await)[0]["mime"],
            "image/jpeg"
        );
        for bad in [
            "photos",
            "journal?date=2026-02-31",
            "planner?offset=2",
            "planner?since=a&since=b",
            "journal?all=1",
        ] {
            assert!(api(p, "GET", bad, live, "", "")
                .await
                .starts_with("HTTP/1.1 400"));
        }
        assert!(api(p, "POST", "planner", live, "", "{}")
            .await
            .starts_with("HTTP/1.1 404"));
        if role == pairing::Role::Full {
            db::edit(
                &mut c,
                Edit {
                    id,
                    kind: "journal".into(),
                    heads: vec![head],
                    fields: Default::default(),
                    deleted: true,
                    resolve: false,
                },
            )
            .unwrap();
            assert_eq!(
                payload(&api(p, "GET", &delta, live, "", "").await)["changes"],
                json!([{"removed":id}])
            );
            assert_eq!(
                payload(&api(p, "GET", "photos?date=2026-03-08", live, "", "").await),
                json!(null)
            );
            assert!(api(
                p,
                "GET",
                &format!("planner?at={cursor}&offset=1"),
                live,
                "",
                ""
            )
            .await
            .starts_with("HTTP/1.1 409"));
            db::set(&c, "generation", "another").unwrap();
            assert!(api(p, "GET", "planner", live, "", "")
                .await
                .starts_with("HTTP/1.1 401"));
        }
        pair.decide(Decision::RevokeAll).unwrap();
        assert!(api(p, "GET", "planner", live, "", "")
            .await
            .starts_with("HTTP/1.1 401"));
    }
    host.stop(true).await;
}

#[test]
fn page_long_history_and_measure_deltas() {
    use crate::model::Event;
    use serde_json::{json, Value};
    use uuid::Uuid;
    let (_dir, path) = planner();
    let mut c = db::connect(&path).unwrap();
    let reader = reader::Reader {
        path,
        generation: db::get(&c, "generation").unwrap(),
        status: Default::default(),
    };
    let routine = Uuid::new_v4();
    let device = Uuid::new_v4();
    let tx = c.transaction().unwrap();
    for n in 0..3650 {
        let day = (chrono::NaiveDate::from_ymd_opt(2016, 1, 1).unwrap()
            + chrono::Duration::days(n))
        .to_string();
        let record = Uuid::new_v5(
            &Uuid::NAMESPACE_URL,
            format!("check/{routine}{day}").as_bytes(),
        );
        db::insert(
            &tx,
            &Event {
                schema: 1,
                id: Uuid::new_v4(),
                device,
                record,
                modified: n,
                revision: 1,
                parents: vec![],
                kind: "check".into(),
                fields: serde_json::from_value(json!({"date":day,"routine":routine,"done":"yes"}))
                    .unwrap(),
                deleted: false,
            },
            true,
        )
        .unwrap();
    }
    tx.commit().unwrap();
    let read = |query: &str| reader.read("planner", query, pairing::Role::View).unwrap();
    let mut query = String::new();
    let mut count = 0;
    let mut pages = vec![];
    let since = loop {
        let bytes = read(&query);
        pages.push(bytes.len());
        let page: Value = serde_json::from_slice(&bytes).unwrap();
        let cursor = page["cursor"].as_str().unwrap();
        count += page["changes"].as_array().unwrap().len();
        if page["next"].is_null() {
            break format!("since={cursor}");
        }
        query = format!("at={cursor}&offset={}", page["next"]);
    };
    assert_eq!(count, 3650);
    assert!(pages.len() > 1);
    let unchanged = read(&since).len();
    db::edit(
        &mut c,
        crate::model::Edit {
            id: routine,
            kind: "routine".into(),
            heads: vec![],
            fields: serde_json::from_value(json!({"title":"Run"})).unwrap(),
            deleted: false,
            resolve: false,
        },
    )
    .unwrap();
    let added = read(&since);
    let delta: Value = serde_json::from_slice(&added).unwrap();
    assert_eq!(
        delta["changes"][0]["fields"]["start"],
        chrono::Local::now().date_naive().to_string()
    );
    println!(
        "3650 checks {pages:?} bytes, unchanged {unchanged}, added routine {}",
        added.len()
    );
}

#[test]
fn imports_and_compaction_preserve_the_reader_cursor_and_hide_sync_details() {
    use crate::{
        sync::{choose_compaction, reconcile},
        tests::{change, setup},
    };
    let (dir, mut a, mut b, folder, id) = setup();
    let reader = reader::Reader {
        path: dir.path().join("devices/a"),
        generation: db::get(&a, "generation").unwrap(),
        status: Default::default(),
    };
    let read = |query: &str| {
        let bytes = reader.read("planner", query, pairing::Role::View).unwrap();
        let page: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
        assert!(!page
            .to_string()
            .contains(&folder.to_string_lossy().to_string()));
        assert!(page["sync"].get("error").is_none());
        page
    };
    let initial = read("");
    assert_eq!(initial["changes"][0]["fields"]["title"], "Summit");
    let since = format!("since={}", initial["cursor"].as_str().unwrap());
    choose_compaction(&mut a, true).unwrap();
    assert_eq!(read(&since)["sync"]["compact"], "checking");
    reconcile(&mut a).unwrap();
    reconcile(&mut b).unwrap();
    change(&mut b, id, "title", "Imported", false);
    reconcile(&mut b).unwrap();
    reconcile(&mut a).unwrap();
    let delta = read(&since);
    assert_eq!(delta["reset"], false);
    assert_eq!(delta["changes"][0]["fields"]["title"], "Imported");
    change(&mut b, id, "title", "Remote", false);
    change(&mut a, id, "title", "Local", false);
    reconcile(&mut b).unwrap();
    reconcile(&mut a).unwrap();
    assert_eq!(read(&since)["changes"][0]["conflict"], true);
}

mod edits {
    use super::*;
    use crate::model::Edit;
    use serde_json::{json, Value};
    use uuid::Uuid;
    fn approve(pair: &Pairing, role: pairing::Role) -> (String, String) {
        let (token, _) = pair.request("", "phone", pairing::now()).unwrap();
        let list = serde_json::to_value(pair.overview()).unwrap();
        let pending = list["browsers"]
            .as_array()
            .unwrap()
            .iter()
            .find(|browser| !browser["code"].is_null())
            .unwrap();
        let id = serde_json::from_value(pending["id"].clone()).unwrap();
        pair.decide(Decision::Approve { id, role }).unwrap();
        let token = pair.exchange(&token, pairing::now()).unwrap();
        let csrf = pair.session(&token, pairing::now()).unwrap().2;
        (
            format!("__Host-ByteDay={token}"),
            format!("X-CSRF-Token: {csrf}\r\n"),
        )
    }
    async fn post(
        port: u16,
        session: &(String, String),
        path: &str,
        body: &Value,
        status: u16,
    ) -> Value {
        let response = api(
            port,
            "POST",
            path,
            &session.0,
            &session.1,
            &body.to_string(),
        )
        .await;
        assert!(
            response.starts_with(&format!("HTTP/1.1 {status}")),
            "{}",
            response.lines().next().unwrap()
        );
        serde_json::from_str(response.split_once("\r\n\r\n").unwrap().1).unwrap_or(Value::Null)
    }
    fn save(id: Uuid, kind: &str) -> Value {
        json!({"operation":Uuid::new_v4(),"change":{"type":"save","kind":kind,"editor":Uuid::new_v4(),"id":id,"expected":null,"title":"Walk","notes":"private","date":"","goal":null}})
    }
    async fn start(host: &Host, path: PathBuf) -> (u16, Arc<Pairing>) {
        let p = port();
        assert!(
            host.start(path, p, Some(format!("https://{DOMAIN}")))
                .await
                .unwrap()
                .listening
        );
        let pairing = host
            .slot
            .lock()
            .await
            .server
            .as_ref()
            .unwrap()
            .pairing
            .clone()
            .unwrap();
        (p, pairing)
    }

    #[tokio::test]
    async fn permission_draft_isolation_retries_and_local_refresh() {
        let (_dir, path) = planner();
        let (tx, rx) = std::sync::mpsc::channel();
        let app = App::start(path.clone(), move || {
            let _ = tx.send(());
        })
        .unwrap();
        let (p, pair) = start(&app.host, path.clone()).await;
        let viewer = approve(&pair, pairing::Role::View);
        let first = approve(&pair, pairing::Role::Full);
        let second = approve(&pair, pairing::Role::Full);
        let id = Uuid::new_v4();
        let create = save(id, "task");
        for path in ["draft", "drafts", "receipt", "mutate"] {
            post(p, &viewer, path, &create, 403).await;
            post(p, &(first.0.clone(), second.1.clone()), path, &create, 403).await;
            post(p, &("".into(), "".into()), path, &create, 401).await;
        }
        let mut bad = create.clone();
        bad["change"]["done"] = json!("yes");
        post(p, &first, "mutate", &bad, 400).await;
        bad = create.clone();
        bad["change"]["kind"] = json!("journal");
        post(p, &first, "mutate", &bad, 400).await;
        bad = create.clone();
        bad["change"]["date"] = json!("2026-02-30");
        post(p, &first, "mutate", &bad, 422).await;
        bad = create.clone();
        bad["change"]["title"] = json!("x".repeat(131072));
        post(p, &first, "mutate", &bad, 413).await;
        assert_eq!(post(p, &first, "receipt", &create, 200).await, Value::Null);
        post(p, &first, "draft", &create, 200).await;
        assert_eq!(
            post(p, &first, "drafts", &json!({}), 200).await["drafts"][0],
            create
        );
        assert_eq!(
            post(p, &second, "drafts", &json!({}), 200).await["drafts"],
            json!([])
        );
        let db = db::connect(&path).unwrap();
        assert_eq!(db::cursor(&db).unwrap(), 0);
        while rx.try_recv().is_ok() {}
        let (a, b) = tokio::join!(
            post(p, &first, "mutate", &create, 200),
            post(p, &first, "mutate", &create, 200)
        );
        rx.recv_timeout(Duration::from_millis(500))
            .expect("desktop notified immediately");
        assert_eq!(a, b);
        assert_eq!(a["id"], json!(id));
        assert_eq!(db::cursor(&db).unwrap(), 1);
        assert_eq!(
            post(p, &first, "drafts", &json!({}), 200).await["drafts"],
            json!([])
        );
        bad = create.clone();
        bad["change"]["notes"] = json!("different");
        assert_eq!(
            post(p, &first, "mutate", &bad, 409).await["error"],
            "operation"
        );
        app.host.stop(false).await;
        let (p, pair) = start(&app.host, path.clone()).await;
        let first = approve(&pair, pairing::Role::Full);
        assert_eq!(post(p, &first, "receipt", &create, 200).await, a);
        assert_eq!(post(p, &first, "mutate", &create, 200).await, a);
        let change = |done| json!({"operation":Uuid::new_v4(),"change":{"type":"complete","kind":"task","id":id,"expected":a["revision"],"done":done}});
        let newer = post(p, &first, "mutate", &change(true), 200).await;
        assert_eq!(
            post(p, &first, "mutate", &change(false), 409).await["error"],
            "stale"
        );
        let remove = json!({"operation":Uuid::new_v4(),"change":{"type":"delete","kind":"task","id":id,"expected":newer["revision"]}});
        let deleted = post(p, &first, "mutate", &remove, 200).await;
        let restore = json!({"operation":Uuid::new_v4(),"change":{"type":"restore","kind":"task","id":id,"expected":deleted["revision"]}});
        post(p, &first, "mutate", &restore, 200).await;
        assert_eq!(db::cursor(&db).unwrap(), 4);
        db.execute("DELETE FROM companion_receipts", []).unwrap();
        post(p, &first, "mutate", &create, 409).await;
        assert_eq!(db::cursor(&db).unwrap(), 4);
        app.host.stop(true).await;
    }
    #[tokio::test]
    async fn check_identity_parent_eligibility_and_competing_editors() {
        let (_dir, path) = planner();
        let mut c = db::connect(&path).unwrap();
        let host = Host::default();
        let (p, pair) = start(&host, path).await;
        let one = approve(&pair, pairing::Role::Full);
        let two = approve(&pair, pairing::Role::Full);
        let routine = Uuid::new_v4();
        let new = save(routine, "routine");
        let result = post(p, &one, "mutate", &new, 200).await;
        let today = chrono::Local::now().date_naive();
        let check = |date: chrono::NaiveDate| json!({"operation":Uuid::new_v4(),"change":{"type":"check","routine":routine,"parent":result["revision"],"expected":null,"date":date.to_string(),"done":true}});
        post(p, &one, "mutate", &check(today.pred_opt().unwrap()), 422).await;
        post(p, &one, "mutate", &check(today.succ_opt().unwrap()), 422).await;
        let ok = post(p, &one, "mutate", &check(today), 200).await;
        assert_eq!(
            ok["id"],
            json!(Uuid::new_v5(
                &Uuid::NAMESPACE_URL,
                format!("check/{routine}{today}").as_bytes()
            ))
        );
        post(p, &two, "mutate", &check(today), 409).await;
        let mut another = check(today);
        another["change"]["expected"] = ok["revision"].clone();
        another["change"]["done"] = json!(false);
        let mut edit1 = save(routine, "routine");
        edit1["change"]["title"] = json!("Phone branch");
        edit1["change"]["expected"] = result["revision"].clone();
        let mut edit2 = edit1.clone();
        edit2["operation"] = json!(Uuid::new_v4());
        edit2["change"]["title"] = json!("Other");
        let a = edit1.to_string();
        let b = edit2.to_string();
        let (left, right) = tokio::join!(
            api(p, "POST", "mutate", &one.0, &one.1, &a),
            api(p, "POST", "mutate", &two.0, &two.1, &b)
        );
        let mut codes = [&left[9..12], &right[9..12]];
        codes.sort();
        assert_eq!(codes, ["200", "409"]);
        post(p, &one, "mutate", &another, 409).await;
        let history = db::events(&c, Some(routine)).unwrap();
        db::edit(
            &mut c,
            Edit {
                id: routine,
                kind: "routine".into(),
                heads: vec![history[0].id],
                fields: [("title".into(), "Desktop branch".into())].into(),
                deleted: false,
                resolve: false,
            },
        )
        .unwrap();
        assert_eq!(
            post(p, &one, "mutate", &another, 409).await["error"],
            "conflict"
        );
        assert_eq!(db::cursor(&c).unwrap(), 4);
        host.stop(true).await;
    }

    #[tokio::test]
    async fn revocation_while_waiting_for_writer_rolls_back() {
        let (_dir, path) = planner();
        let mut c = db::connect(&path).unwrap();
        let host = Host::default();
        let (p, pair) = start(&host, path).await;
        let phone = approve(&pair, pairing::Role::Full);
        let blocked = db::write_transaction(&mut c).unwrap();
        let pending = tokio::spawn(async move {
            post(p, &phone, "mutate", &save(Uuid::new_v4(), "task"), 401).await
        });
        tokio::time::sleep(Duration::from_millis(80)).await;
        pair.decide(Decision::RevokeAll).unwrap();
        drop(blocked);
        pending.await.unwrap();
        assert_eq!(db::cursor(&c).unwrap(), 0);
        host.stop(true).await;
    }

    #[tokio::test]
    async fn linked_milestone_syncs_as_a_normal_event_without_receipts() {
        use crate::{
            sync::reconcile,
            tests::{change, setup},
        };
        let (dir, mut desktop, mut peer, _, goal) = setup();
        let host = Host::default();
        let (p, pair) = start(&host, dir.path().join("devices/a")).await;
        let phone = approve(&pair, pairing::Role::Full);
        let id = Uuid::new_v4();
        let mut create = save(id, "milestone");
        create["change"]["goal"] = json!(Uuid::new_v4());
        assert_eq!(
            post(p, &phone, "mutate", &create, 409).await["error"],
            "goal"
        );
        create["change"]["goal"] = json!(goal);
        create["change"]["date"] = json!("2028-02-29");
        let result = post(p, &phone, "mutate", &create, 200).await;
        reconcile(&mut desktop).unwrap();
        reconcile(&mut peer).unwrap();
        let events = db::events(&peer, Some(id)).unwrap();
        assert_eq!(events.len(), 1);
        assert_eq!(events[0].fields["goal"], goal.to_string());
        assert_eq!(events[0].fields["date"], "2028-02-29");
        assert_eq!(
            peer.query_row(
                "SELECT count(*) FROM sqlite_master WHERE name='companion_receipts'",
                [],
                |r| r.get::<_, i64>(0)
            )
            .unwrap(),
            0
        );
        change(&mut peer, goal, "title", "From the other desktop", false);
        reconcile(&mut peer).unwrap();
        reconcile(&mut desktop).unwrap();
        assert_eq!(post(p, &phone, "mutate", &create, 200).await, result);
        assert_eq!(db::events(&desktop, Some(id)).unwrap().len(), 1);
        host.stop(true).await;
    }
    async fn snapshot(port: u16, session: &(String, String)) -> Value {
        payload(&api(port, "GET", "planner", &session.0, "", "").await)["changes"].clone()
    }
    fn cell(id: Uuid, goal: Uuid, slot: &str, parent: &Value, area: &Value) -> Value {
        let mut request = save(id, if slot.contains('-') { "step" } else { "area" });
        request["change"]["grid"] =
            json!({"goal":goal,"slot":slot,"parent":parent,"area":area,"reuse":false});
        request
    }

    #[tokio::test]
    async fn all_grid_slots_and_goal_links_survive_removal_and_restoration() {
        let data: Value =
            serde_json::from_str(include_str!("../../../src/gridSlots.fixture.json")).unwrap();
        let goal: Uuid = serde_json::from_value(data["goal"].clone()).unwrap();
        let (_dir, path) = planner();
        let host = Host::default();
        let (p, pair) = start(&host, path).await;
        let phone = approve(&pair, pairing::Role::Full);
        let create = save(goal, "goal");
        let parent = post(p, &phone, "mutate", &create, 200).await;
        let mut parents = std::collections::HashMap::new();
        for (slot, value) in data["ids"].as_object().unwrap() {
            let id = serde_json::from_value(value.clone()).unwrap();
            let area = parents.get(&slot[..1]).unwrap_or(&Value::Null);
            let create = cell(id, goal, slot, &parent["revision"], area);
            let saved = post(p, &phone, "mutate", &create, 200).await;
            assert_eq!(saved["id"], *value);
            if slot.len() == 1 {
                parents.insert(slot.clone(), saved["revision"].clone());
            } else if slot.ends_with("-0") {
                let complete = json!({"operation":Uuid::new_v4(),"change":{"type":"complete","id":id,"kind":"step","expected":saved["revision"],"grid":create["change"]["grid"],"done":true}});
                post(p, &phone, "mutate", &complete, 200).await;
            }
        }
        for kind in ["task", "routine", "milestone"] {
            let mut linked = save(Uuid::new_v4(), kind);
            linked["change"]["goal"] = json!(goal);
            post(p, &phone, "mutate", &linked, 200).await;
        }
        let before = snapshot(p, &phone).await;
        let rows = before.as_array().unwrap();
        assert_eq!(rows.len(), 76);
        assert_eq!(
            rows.iter().filter(|r| r["fields"]["done"] == "yes").count(),
            8
        );
        let action = |kind: &str, rev: &Value| json!({"operation":Uuid::new_v4(),"change":{"type":kind,"id":goal,"kind":"goal","expected":rev}});
        let removed = post(
            p,
            &phone,
            "mutate",
            &action("delete", &parent["revision"]),
            200,
        )
        .await;
        let remaining = snapshot(p, &phone).await;
        let linked: Vec<_> = rows.iter().filter(|r| r["id"] != data["goal"]).collect();
        assert_eq!(remaining, json!(linked));
        let mut blocked = save(Uuid::new_v4(), "task");
        blocked["change"]["goal"] = data["goal"].clone();
        post(p, &phone, "mutate", &blocked, 409).await;
        let id = serde_json::from_value(data["ids"]["0"].clone()).unwrap();
        let stale = cell(id, goal, "0", &parent["revision"], &Value::Null);
        assert_eq!(
            post(p, &phone, "mutate", &stale, 409).await["error"],
            "parent"
        );
        post(
            p,
            &phone,
            "mutate",
            &action("restore", &removed["revision"]),
            200,
        )
        .await;
        let restored = snapshot(p, &phone).await;
        let children: Vec<_> = restored
            .as_array()
            .unwrap()
            .iter()
            .filter(|r| r["id"] != data["goal"])
            .collect();
        assert_eq!(children, linked);
        host.stop(true).await;
    }

    #[tokio::test]
    async fn orphan_links_can_be_preserved_changed_and_cleared() {
        let (_dir, path) = planner();
        let host = Host::default();
        let (p, pair) = start(&host, path).await;
        let phone = approve(&pair, pairing::Role::Full);
        let other = Uuid::new_v4();
        post(p, &phone, "mutate", &save(other, "goal"), 200).await;
        for kind in ["task", "routine", "milestone"] {
            let goal = Uuid::new_v4();
            let saved = post(p, &phone, "mutate", &save(goal, "goal"), 200).await;
            let id = Uuid::new_v4();
            let mut linked = save(id, kind);
            linked["change"]["goal"] = json!(goal);
            let mut result = post(p, &phone, "mutate", &linked, 200).await;
            let delete = json!({"operation":Uuid::new_v4(),"change":{
                "type":"delete","id":goal,"kind":"goal","expected":saved["revision"]
            }});
            post(p, &phone, "mutate", &delete, 200).await;
            for target in [json!(goal), json!(other), Value::Null] {
                linked["operation"] = json!(Uuid::new_v4());
                linked["change"]["expected"] = result["revision"].clone();
                linked["change"]["goal"] = target.clone();
                linked["change"]["notes"] = json!("kept");
                result = post(p, &phone, "mutate", &linked, 200).await;
                let rows = snapshot(p, &phone).await;
                let row = rows
                    .as_array()
                    .unwrap()
                    .iter()
                    .find(|r| r["id"] == json!(id))
                    .unwrap();
                assert_eq!(row["fields"]["goal"], target.as_str().unwrap_or_default());
                assert_eq!(row["fields"]["notes"], "kept");
            }
        }
        host.stop(true).await;
    }
    #[tokio::test]
    async fn slot_reuse_requires_exact_tombstone_and_parent_even_after_reconnect() {
        let (_dir, path) = planner();
        let host = Host::default();
        let (p, pair) = start(&host, path).await;
        let first = approve(&pair, pairing::Role::Full);
        let second = approve(&pair, pairing::Role::Full);
        let viewer = approve(&pair, pairing::Role::View);
        let goal = Uuid::new_v4();
        let parent = post(p, &first, "mutate", &save(goal, "goal"), 200).await;
        let id = Uuid::new_v5(&Uuid::NAMESPACE_URL, format!("step/{goal}/0-0").as_bytes());
        let mut request = cell(id, goal, "0-0", &parent["revision"], &Value::Null);
        let mut bad = request.clone();
        bad["change"]["grid"]["slot"] = json!("0-1");
        post(p, &first, "mutate", &bad, 422).await;
        bad["change"]["grid"]["slot"] = json!("4-0");
        post(p, &first, "mutate", &bad, 422).await;
        post(p, &viewer, "mutate", &request, 403).await;
        let saved = post(p, &first, "mutate", &request, 200).await;
        request["operation"] = json!(Uuid::new_v4());
        post(p, &second, "mutate", &request, 409).await;
        let delete = json!({"operation":Uuid::new_v4(),"change":{"type":"delete","id":id,"kind":"step","grid":request["change"]["grid"],"expected":saved["revision"]}});
        let cleared = post(p, &first, "mutate", &delete, 200).await;
        let rows = snapshot(p, &second).await;
        assert!(rows
            .as_array()
            .unwrap()
            .contains(&json!({"removed":id,"slotRevision":cleared["revision"]})));
        assert_eq!(snapshot(p, &viewer).await.as_array().unwrap().len(), 1);
        post(p, &second, "mutate", &request, 409).await;
        request["change"]["expected"] = cleared["revision"].clone();
        request["change"]["grid"]["reuse"] = json!(true);
        request["change"]["title"] = json!("Replacement");
        post(p, &second, "mutate", &request, 200).await;
        let aid = Uuid::new_v5(&Uuid::NAMESPACE_URL, format!("area/{goal}/0").as_bytes());
        let create = cell(aid, goal, "0", &parent["revision"], &Value::Null);
        post(p, &first, "mutate", &create, 200).await;
        assert_eq!(post(p, &first, "mutate", &delete, 200).await, cleared);
        let mut stale = delete.clone();
        stale["operation"] = json!(Uuid::new_v4());
        assert_eq!(
            post(p, &first, "mutate", &stale, 409).await["error"],
            "parent"
        );
        host.stop(true).await;
    }

    #[tokio::test]
    async fn desktop_and_imported_slot_edits_require_review() {
        use crate::{
            model::{view, Fields},
            sync::reconcile,
            tests::setup,
        };
        let (dir, mut desktop, mut peer, _, goal) = setup();
        let host = Host::default();
        let (p, pair) = start(&host, dir.path().join("devices/a")).await;
        let phone = approve(&pair, pairing::Role::Full);
        let parent = snapshot(p, &phone).await[0]["revision"].clone();
        let id = Uuid::new_v5(&Uuid::NAMESPACE_URL, format!("step/{goal}/0-1").as_bytes());
        let mut request = cell(id, goal, "0-1", &parent, &Value::Null);
        let create = |title: &str| Edit {
            id,
            kind: "step".into(),
            heads: vec![],
            fields: Fields::from([
                ("title".into(), title.into()),
                ("goal".into(), goal.to_string()),
                ("slot".into(), "0-1".into()),
            ]),
            deleted: false,
            resolve: false,
        };
        db::edit(&mut desktop, create("Desktop")).unwrap();
        assert_eq!(
            post(p, &phone, "mutate", &request, 409).await["error"],
            "stale"
        );
        db::edit(&mut peer, create("Peer")).unwrap();
        reconcile(&mut peer).unwrap();
        reconcile(&mut desktop).unwrap();
        let events = db::events(&desktop, Some(id)).unwrap();
        let row = view(events.iter().collect()).0.unwrap();
        assert!(!row.conflicts.is_empty());
        request["change"]["expected"] = json!(reader::revision(&row.heads));
        assert_eq!(
            post(p, &phone, "mutate", &request, 409).await["error"],
            "conflict"
        );
        host.stop(true).await;
    }
    #[tokio::test]
    async fn reflection_media_retry_stale_replacement_restore_and_folder_sync() {
        use crate::{photos, sync::reconcile, tests::setup};
        use base64::{engine::general_purpose::STANDARD, Engine};
        let (dir, mut desktop, mut peer, _, _) = setup();
        let host = Host::default();
        let (p, pair) = start(&host, dir.path().join("devices/a")).await;
        let phone = approve(&pair, pairing::Role::Full);
        let viewer = approve(&pair, pairing::Role::View);
        let day = "2026-03-08";
        let journal = Uuid::new_v5(&Uuid::NAMESPACE_URL, format!("journal/{day}").as_bytes());
        let png="iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
        let upload = || json!({"id":Uuid::new_v4(),"mime":"image/png","data":png});
        let images = [upload(), upload(), upload()];
        let ids: Vec<_> = images.iter().map(|v| v["id"].clone()).collect();
        let mut request = json!({"operation":Uuid::new_v4(),"change":{"type":"journal","entry":{
           "date":day,"expected":null,"expectedPhotos":[],"photos":images,"wins":"","notes":"","next":"","rating":"","delete":false,"restore":false
        }}});
        post(p, &viewer, "reflection", &request, 403).await;
        for bad in [
            json!([upload(), upload(), upload(), upload()]),
            json!([{"id":Uuid::new_v4(),"mime":"image/png","data":STANDARD.encode(vec![0u8;200001])}]),
            json!([{"id":Uuid::new_v4(),"mime":"image/jpeg","data":png}]),
            json!([{"id":Uuid::new_v4(),"mime":"image/png","data":STANDARD.encode([137u8,80,78,71,13,10,26,10])}]),
        ] {
            let mut invalid = request.clone();
            invalid["change"]["entry"]["photos"] = bad;
            post(p, &phone, "reflection", &invalid, 422).await;
        }
        assert!(photos::list(&desktop, journal).unwrap().is_empty());
        let saved = post(p, &phone, "reflection", &request, 200).await;
        assert_eq!(
            post(p, &phone, "reflection-receipt", &request, 200).await,
            saved
        );
        assert_eq!(post(p, &phone, "reflection", &request, 200).await, saved);
        assert_eq!(db::events(&desktop, Some(journal)).unwrap().len(), 1);
        let contents = photos::list(&desktop, journal).unwrap();
        assert_eq!(contents.len(), 3);
        let reader = reader::Reader {
            path: dir.path().join("devices/a"),
            generation: db::get(&desktop, "generation").unwrap(),
            status: Default::default(),
        };
        let at = payload(&api(p, "GET", "planner", &viewer.0, "", "").await)["cursor"]
            .as_str()
            .unwrap()
            .to_string();
        assert_eq!(
            reader.photo(day, ids[1].as_str().unwrap(), &at).unwrap().1,
            STANDARD.decode(png).unwrap()
        );
        assert!(reader
            .photo("2026-03-09", ids[0].as_str().unwrap(), &at)
            .is_err());
        let mut attempt = request.clone();
        attempt["operation"] = json!(Uuid::new_v4());
        attempt["change"]["entry"]["expected"] = saved["revision"].clone();
        attempt["change"]["entry"]["expectedPhotos"] = json!(ids);
        attempt["change"]["entry"]["photos"] = json!([ids[1], Uuid::new_v4()]);
        post(p, &phone, "reflection", &attempt, 409).await;
        assert!(contents == photos::list(&desktop, journal).unwrap());
        let mut stale = attempt.clone();
        attempt["change"]["entry"]["photos"] = json!([ids[1], ids[0], upload()]);
        attempt["change"]["entry"]["wins"] = json!("Synced text");
        let replaced = post(p, &phone, "reflection", &attempt, 200).await;
        stale["operation"] = json!(Uuid::new_v4());
        stale["change"]["entry"]["photos"] = json!([ids[0]]);
        post(p, &phone, "reflection", &stale, 409).await;
        let ordered = photos::list(&desktop, journal).unwrap();
        assert_eq!(ordered[0].id, contents[1].id);
        assert_eq!(ordered[1].id, contents[0].id);
        reconcile(&mut desktop).unwrap();
        reconcile(&mut peer).unwrap();
        assert!(photos::list(&peer, journal).unwrap().is_empty());
        assert!(db::events(&peer, Some(journal))
            .unwrap()
            .iter()
            .any(|e| e.fields["wins"] == "Synced text"));
        request["change"]["entry"]["expectedPhotos"] =
            json!(ordered.iter().map(|p| p.id).collect::<Vec<_>>());
        request["change"]["entry"]["photos"] = Value::Null;
        request["change"]["entry"]["expected"] = replaced["revision"].clone();
        for delete in [true, false] {
            request["operation"] = json!(Uuid::new_v4());
            request["change"]["entry"]["delete"] = json!(delete);
            request["change"]["entry"]["restore"] = json!(!delete);
            let result = post(p, &phone, "reflection", &request, 200).await;
            request["change"]["entry"]["expected"] = result["revision"].clone();
            assert_eq!(
                payload(&api(p, "GET", "photos?date=2026-03-08", &viewer.0, "", "").await)
                    .is_null(),
                delete
            );
            assert!(ordered == photos::list(&desktop, journal).unwrap());
        }
        let file = dir.path().join("journal.sqlite");
        crate::sync::archive(&mut desktop, "backup", &file).unwrap();
        let mut fresh = db::open(&dir.path().join("restored")).unwrap();
        crate::sync::archive(&mut fresh, "restore", &file).unwrap();
        crate::sync::archive(&mut fresh, "restore", &file).unwrap();
        assert!(ordered == photos::list(&fresh, journal).unwrap());
        fresh
            .execute("DELETE FROM journal_photos WHERE slot=2", [])
            .unwrap();
        assert!(crate::sync::archive(&mut fresh, "restore", &file).is_err());
        assert_eq!(photos::list(&fresh, journal).unwrap().len(), 2);
        host.stop(true).await;
    }
    #[tokio::test]
    async fn recovery_checks_session_drafts_current_heads_and_desktop_consent() {
        use crate::{
            sync::reconcile,
            tests::{change, setup},
        };
        let (dir, mut desktop, mut peer, _, id) = setup();
        let host = Host::default();
        let (p, pair) = start(&host, dir.path().join("devices/a")).await;
        let phone = approve(&pair, pairing::Role::Full);
        let other = approve(&pair, pairing::Role::Full);
        let viewer = approve(&pair, pairing::Role::View);
        let path = "recovery";
        let list = json!({"action":"list"});
        let detail = json!({"action":"detail","id":id});
        let request = json!({"action":"request","operation":"backup"});
        for q in [
            &list,
            &detail,
            &request,
            &json!({"action":"sync"}),
            &json!({"action":"status"}),
            &json!({"action":"cancel"}),
            &json!({"action":"forget","id":id}),
            &json!({"action":"remember","id":id}),
        ] {
            post(p, &viewer, path, q, 403).await;
        }
        post(
            p,
            &phone,
            path,
            &json!({"action":"request","operation":"backup","path":"/tmp/test"}),
            400,
        )
        .await;
        let ticket = post(p, &phone, path, &request, 200).await;
        assert_eq!(ticket["state"], "pending");
        let status = json!({"action":"status"});
        assert!(post(p, &other, path, &status, 200).await.is_null());
        let overview = json!(pair.overview());
        let browser = overview["browsers"]
            .as_array()
            .unwrap()
            .iter()
            .find(|b| b["request"] == ticket)
            .unwrap();
        let deny = || Decision::Respond {
            id: serde_json::from_value(browser["id"].clone()).unwrap(),
            ticket: serde_json::from_value(ticket["ticket"].clone()).unwrap(),
            state: pairing::State::Dismissed,
        };
        pair.decide(deny()).unwrap();
        assert!(pair.decide(deny()).is_err());
        assert_eq!(
            post(p, &phone, path, &status, 200).await["state"],
            "dismissed"
        );
        post(p, &phone, path, &request, 200).await;
        post(p, &phone, path, &json!({"action":"cancel"}), 200).await;
        change(&mut desktop, id, "title", "Home", false);
        change(&mut peer, id, "title", "Travel", false);
        reconcile(&mut peer).unwrap();
        reconcile(&mut desktop).unwrap();
        let versions = post(p, &phone, path, &detail, 200).await;
        assert_eq!(versions["versions"].as_array().unwrap().len(), 2);
        assert!(!versions.to_string().contains("device"));
        let revision = &versions["revision"];
        let draft = json!({"action":"remember","id":id,"draft":{"expected":revision,"fields":{"title":"Mine"}}});
        post(p, &phone, path, &draft, 200).await;
        assert!(post(p, &other, path, &detail, 200).await["draft"].is_null());
        let resolve = |expected: &Value| json!({"operation":Uuid::new_v4(),"change":{"type":"resolve","id":id,"expected":expected,"fields":{"title":"Combined"},"deleted":false}});
        change(&mut peer, id, "title", "Updated", false);
        reconcile(&mut peer).unwrap();
        reconcile(&mut desktop).unwrap();
        post(p, &phone, "mutate", &resolve(revision), 409).await;
        let newer = post(p, &phone, path, &detail, 200).await;
        assert_eq!(newer["draft"], draft["draft"]);
        let merge = resolve(&newer["revision"]);
        post(p, &other, "mutate", &merge, 200).await;
        post(p, &other, "mutate", &merge, 200).await;
        post(p, &phone, "mutate", &resolve(&newer["revision"]), 409).await;
        let resolved = post(p, &phone, path, &detail, 200).await;
        assert_eq!(resolved["fields"]["title"], "Combined");
        assert_eq!(resolved["draft"], draft["draft"]);
        post(p, &phone, path, &json!({"action":"forget","id":id}), 200).await;
        change(&mut desktop, id, "title", "Archived", true);
        let deleted = post(p, &phone, path, &list, 200).await;
        let restore = json!({"operation":Uuid::new_v4(),"change":{"type":"recover","id":id,"expected":deleted[0]["revision"]}});
        post(p, &viewer, "mutate", &restore, 403).await;
        post(p, &phone, "mutate", &restore, 200).await;
        assert_eq!(post(p, &phone, path, &list, 200).await, json!([]));
        host.stop(true).await;
    }
    #[tokio::test]
    async fn recovery_all_kinds_preserves_fixed_identities_and_retries() {
        use crate::model::{view, Fields};
        let (_dir, path) = planner();
        let mut db = db::open(&path).unwrap();
        let host = Host::default();
        let (p, pair) = start(&host, path).await;
        let phone = approve(&pair, pairing::Role::Full);
        post(p, &phone, "recovery", &json!({"action":"sync"}), 422).await;
        let goal = Uuid::new_v4();
        let routine = Uuid::new_v4();
        let date = "2025-03-31";
        let fixed = |key: String| Uuid::new_v5(&Uuid::NAMESPACE_URL, key.as_bytes());
        let entry = |kind: &str, id, fields: &[(&str, &str)]| Edit {
            id,
            kind: kind.into(),
            fields: fields
                .iter()
                .map(|(k, v)| (k.to_string(), v.to_string()))
                .collect::<Fields>(),
            heads: vec![],
            deleted: true,
            resolve: false,
        };
        let rows = [
            entry("goal", goal, &[("title", "Everest")]),
            entry(
                "routine",
                routine,
                &[("title", "Training"), ("start", date)],
            ),
            entry(
                "area",
                fixed(format!("area/{goal}/0")),
                &[("goal", &goal.to_string()), ("slot", "0")],
            ),
            entry(
                "step",
                fixed(format!("step/{goal}/0-1")),
                &[("goal", &goal.to_string()), ("slot", "0-1")],
            ),
            entry(
                "check",
                fixed(format!("check/{routine}{date}")),
                &[
                    ("routine", &routine.to_string()),
                    ("date", date),
                    ("done", "yes"),
                ],
            ),
            entry(
                "journal",
                fixed(format!("journal/{date}")),
                &[("date", date), ("wins", "Walked")],
            ),
            entry("task", Uuid::new_v4(), &[("title", "Book train")]),
            entry("milestone", Uuid::new_v4(), &[("title", "Arrive")]),
        ];
        let mut restore = Vec::new();
        for edit in rows {
            let id = edit.id;
            let head = db::edit(&mut db, edit).unwrap();
            restore.push(json!({"operation":Uuid::new_v4(),"change":{"type":"recover","id":id,"expected":reader::revision(&[head])}}));
        }
        let list = json!({"action":"list"});
        assert_eq!(
            post(p, &phone, "recovery", &list, 200)
                .await
                .as_array()
                .unwrap()
                .len(),
            8
        );
        for i in [2, 3, 4] {
            assert_eq!(
                post(p, &phone, "mutate", &restore[i], 409).await["error"],
                "dependency"
            );
        }
        for request in restore {
            let result = post(p, &phone, "mutate", &request, 200).await;
            assert_eq!(post(p, &phone, "mutate", &request, 200).await, result);
            let id = serde_json::from_value(result["id"].clone()).unwrap();
            let history = db::events(&db, Some(id)).unwrap();
            assert_eq!(history.len(), 2);
            assert!(!view(history.iter().collect()).0.unwrap().deleted);
        }
        assert_eq!(post(p, &phone, "recovery", &list, 200).await, json!([]));
        host.stop(true).await;
    }
    #[tokio::test]
    async fn phone_sync_uses_worker_and_hides_offline_folder() {
        let (dir, _desktop, _peer, folder, _) = crate::tests::setup();
        let path = dir.path().join("devices/a");
        std::fs::rename(&folder, dir.path().join("offline")).unwrap();
        let app = App::start(path.clone(), || {}).unwrap();
        let (p, pair) = start(&app.host, path).await;
        let phone = approve(&pair, pairing::Role::Full);
        assert_eq!(
            post(p, &phone, "recovery", &json!({"action":"sync"}), 200).await,
            json!({"queued":true})
        );
        let mut offline = false;
        for _ in 0..100 {
            let data = payload(&api(p, "GET", "planner", &phone.0, "", "").await);
            assert!(!data.to_string().contains(dir.path().to_str().unwrap()));
            assert!(data["sync"].get("error").is_none());
            if data["sync"]["phase"] == "offline" {
                offline = true;
                break;
            }
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
        assert!(offline);
        let _transition = app.host.before_workspace_change().await;
        assert!(json!(pair.overview())["browsers"] == json!([]));
    }
}

// This harness lives only in the unit-test binary. Approval requires the
// paired process to supply the exact pending code through its private directory.
#[tokio::test]
#[ignore = "run with npm run test:host"]
async fn isolated_browser_host() {
    use std::fs;
    let root = PathBuf::from(std::env::var_os("BYTEDAY_TEST_HOST").unwrap());
    let origin = format!(
        "https://localhost:{}",
        std::env::var("BYTEDAY_TEST_PORT")
            .unwrap()
            .parse::<u16>()
            .unwrap()
    );
    let (_dir, path) = planner();

    {
        use crate::model::{Edit, Fields};
        let mut c = db::open(&path).unwrap();
        for browser in ["chrome", "webkit"] {
            let id = uuid::Uuid::new_v4();
            for suffix in ["one", "two"] {
                db::edit(
                    &mut c,
                    Edit {
                        id,
                        kind: "task".into(),
                        heads: vec![],
                        fields: Fields::from([("title".into(), format!("{browser} {suffix}"))]),
                        deleted: false,
                        resolve: false,
                    },
                )
                .unwrap();
            }
            crate::tests::change(
                &mut c,
                uuid::Uuid::new_v4(),
                "title",
                &format!("Archived {browser}"),
                true,
            );
        }
    }
    let host = Host::default();
    let p = port();
    assert!(host.start(path, p, Some(origin)).await.unwrap().listening);
    let pair = host
        .slot
        .lock()
        .await
        .server
        .as_ref()
        .unwrap()
        .pairing
        .clone()
        .unwrap();
    fs::write(root.join("port"), p.to_string()).unwrap();
    for _ in 0..3600 {
        if root.join("stop").exists() {
            host.stop(true).await;
            return;
        }
        if let Ok(code) = fs::read_to_string(root.join("approve")) {
            let state = serde_json::to_value(pair.overview()).unwrap();
            if let Some(item) = state["browsers"]
                .as_array()
                .unwrap()
                .iter()
                .find(|b| b["code"] == code)
            {
                let id = serde_json::from_value(item["id"].clone()).unwrap();
                fs::remove_file(root.join("approve")).unwrap();
                pair.decide(Decision::Approve {
                    id,
                    role: pairing::Role::Full,
                })
                .unwrap();
            }
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    panic!("Browser harness timed out");
}
