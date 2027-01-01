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
            payload(&api(p, "GET", "photos?date=2026-03-08", live, "", "").await)[0]["data"],
            "/9j/AA=="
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
