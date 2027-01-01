use super::*;
use crate::companion::Host;
use tokio::time::{sleep, timeout};

// Exercise the real parent, pipes and HTTP bridge with a disposable process.
// Node is already required for the desktop frontend. This never joins a tailnet.
const FIXTURE: &str = r#"
const fs = require('node:fs');
const net = require('node:net');
const mode = process.argv[1];
const report = (kind,value) => console.log(JSON.stringify({kind,value}));
let input = '';
process.stdin.on('data', chunk => {
  input += chunk;
  if (!input.includes('\n')) return;
  const {Dir, Port, Client, Server} = JSON.parse(input);
  process.stdin.on('end', () => fs.writeFileSync(Dir + '.stopped', 'yes'));
  if (mode === 'login') return report('login','https://login.tailscale.com/a/0123456789abcdef');
  if (mode === 'crash') return process.exit(1);
  report('ready','https://test.example.ts.net');
  const conn = net.connect(Port,'127.0.0.1', () => conn.write(Client));
  let response = '';
  let sent = false;
  conn.on('data', data => {
    response += data.toString();
    if (response.length >= 32 && !sent) {
      if (!response.startsWith(Server)) process.exit(2);
      sent = true;
      conn.write('GET / HTTP/1.1\r\nHost: test.example.ts.net\r\nConnection: close\r\n\r\n');
    }
  });
  conn.on('end', () => {
    if (response.includes('200 OK') && response.includes('ByteDay Web Companion'))
      fs.writeFileSync(Dir + '.ready','yes');
  });
});
"#;

#[test]
fn sign_in_is_limited_to_interactive_tailscale_links() {
    assert!(trusted_login(
        "https://login.tailscale.com/a/0123456789abcdef"
    ));
    for url in [
        "https://login.tailscale.com.invalid/a/0123456789",
        "https://login.tailscale.com/a/0123456789?url=elsewhere",
        "http://login.tailscale.com/a/0123456789",
        "https://login.tailscale.com/a/../../other",
    ] {
        assert!(!trusted_login(url));
    }
}

async fn fixture(mode: &str) -> (tempfile::TempDir, Host) {
    let dir = tempfile::tempdir().unwrap();
    let host = Host::default();
    let reader = Reader {
        path: dir.path().join("isolated.sqlite"),
        generation: Uuid::new_v4().to_string(),
        status: host.status.clone(),
    };
    let mut command = Command::new("node");
    command.arg("-e").arg(FIXTURE).arg(mode);
    let server = launch(command, reader, None).await.unwrap();
    host.slot.lock().await.server = Some(server);
    timeout(Duration::from_secs(10), async {
        loop {
            let status = host.slot.lock().await.status();
            if match mode {
                "login" => status.login && status.access.is_none(),
                "crash" => !status.listening && status.error.is_some(),
                _ => status.access.is_some() && dir.path().join("tsnet.ready").exists(),
            } {
                break;
            }
            sleep(Duration::from_millis(20)).await;
        }
    })
    .await
    .unwrap();
    (dir, host)
}

#[tokio::test]
async fn stop_quit_and_workspace_change_reap_the_child() {
    for mode in ["login", "active", "quit", "workspace"] {
        let (dir, host) = fixture(mode).await;
        let status = host.slot.lock().await.status();
        assert!(!serde_json::to_string(&status)
            .unwrap()
            .contains("login.tailscale.com"));
        if mode == "workspace" {
            let _transition = host.before_workspace_change().await;
        } else {
            host.stop(mode == "quit").await;
        }
        assert!(dir.path().join("tsnet.stopped").exists(), "{mode}");
        let status = host.slot.lock().await.status();
        assert!(!status.listening && !status.login && status.access.is_none());
    }
}

#[tokio::test]
async fn early_child_exit_fails_closed() {
    let (_dir, host) = fixture("crash").await;
    let status = host.slot.lock().await.status();
    assert!(!status.listening && status.access.is_none());
}
