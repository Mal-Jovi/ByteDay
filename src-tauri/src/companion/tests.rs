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
async fn only_the_preview_and_its_stylesheet_are_available() {
    let (_dir, path) = planner();
    let host = Host::default();
    let p = port();
    assert!(host.start(path, p).await.unwrap().listening);
    let page = request(p, "GET /").await;
    assert!(page.starts_with("HTTP/1.1 200"));
    assert!(page.contains("text/html") && page.contains("Web Companion"));
    assert!(page.contains("default-src 'none'") && page.contains("no-store"));
    assert!(!page.contains("<script"));
    let style = page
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
    assert!(host.start(path.clone(), p).await.is_err());
    crate::sync::configure(&mut db, "local", std::path::Path::new("")).unwrap();
    assert!(host.start(path.clone(), 80).await.is_err());
    let failed = host.start(path.clone(), p).await.unwrap();
    assert!(!failed.listening && failed.error.is_some());
    assert_eq!(failed.port, p);
    db::set(&db, "test", "still writable").unwrap();
    drop(occupied);
    assert!(!host.slot.lock().await.status().listening);
    assert!(host.start(path.clone(), p).await.unwrap().listening);
    assert!(host.start(path.clone(), port()).await.is_err());
    let idle = tokio::net::TcpStream::connect((Ipv4Addr::LOCALHOST, p))
        .await
        .unwrap();
    tokio::time::timeout(Duration::from_secs(1), host.stop(false))
        .await
        .unwrap();
    drop(idle);
    assert!(!host.stop(false).await.listening);
    assert!(host.start(path.clone(), p).await.unwrap().listening);
    host.stop(true).await;
    assert!(host.start(path, p).await.is_err());
    assert!(Listener::bind((Ipv4Addr::LOCALHOST, p)).is_ok());
}

#[tokio::test]
async fn stop_during_start_and_workspace_transitions_leave_no_listener() {
    let (_dir, path) = planner();
    let host = Host::default();
    let p = port();
    let (started, stopped) = tokio::join!(biased; host.start(path.clone(), p), host.stop(false));
    assert!(started.unwrap().listening && !stopped.listening);
    assert!(host.start(path.clone(), p).await.unwrap().listening);
    let guard = host.before_workspace_change().await;
    assert!(Listener::bind((Ipv4Addr::LOCALHOST, p)).is_ok());
    assert!(host.start(path.clone(), p).await.is_err());
    // A slow provider must not delay another workspace operation.
    let overlapping = tokio::time::timeout(Duration::from_secs(1), host.before_workspace_change())
        .await
        .unwrap();
    drop(guard);
    assert!(host.start(path.clone(), p).await.is_err());
    drop(overlapping); // Even a failed operation requires manual restart.
    assert!(!host.slot.lock().await.status().listening);
    assert!(host.start(path, p).await.unwrap().listening);
    host.stop(true).await;
}
