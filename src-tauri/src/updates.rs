use anyhow::{anyhow, ensure, Result};
use std::time::Duration;
use tauri::{async_runtime::Mutex, AppHandle};
use tauri_plugin_updater::{Update, UpdaterExt};

async fn available(app: &AppHandle) -> Result<Option<Update>> {
    ensure!(
        !crate::DEVELOPMENT,
        "Updates are disabled during development."
    );
    Ok(app
        .updater_builder()
        .timeout(Duration::from_secs(30))
        .build()?
        .check()
        .await?)
}

#[tauri::command]
pub async fn check_update(app: AppHandle) -> Result<Option<String>, String> {
    available(&app)
        .await
        .map(|update| update.map(|u| u.version))
        .map_err(|err| format!("Could not check GitHub Releases: {err}"))
}

// IPC calls can overlap even while the webview is disabling its buttons.
static INSTALLING: Mutex<()> = Mutex::const_new(());

async fn install_once(
    install: impl std::future::Future<Output = Result<()>>,
    restart: impl FnOnce(),
) -> Result<()> {
    let _guard = INSTALLING
        .try_lock()
        .map_err(|_| anyhow!("An update is already being installed."))?;
    install.await?;
    // Windows exits inside the plugin and NSIS handles relaunch. On macOS
    // download_and_install returns after replacing the app.
    restart();
    Ok(())
}

fn confirm_version(requested: &str, offered: &str) -> Result<()> {
    ensure!(
        offered == requested,
        "The available version changed. Check for updates again."
    );
    Ok(())
}

#[tauri::command]
pub async fn install_update(app: AppHandle, version: String) -> Result<(), String> {
    install_once(
        async {
            let mut update = available(&app)
                .await?
                .ok_or_else(|| anyhow!("No update is available."))?;
            confirm_version(&version, &update.version)?;
            update.timeout = Some(Duration::from_secs(600));
            update.download_and_install(|_, _| {}, || {}).await?;
            Ok(())
        },
        || app.restart(),
    )
    .await
    .map_err(|err| format!("Could not install the update: {err}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_a_successful_confirmed_install_restarts() {
        tauri::async_runtime::block_on(async {
            let unexpected = || panic!("unexpected restart");
            let changed = install_once(async { confirm_version("1", "2") }, unexpected);
            assert!(changed.await.unwrap_err().to_string().contains("changed"));

            let failed = install_once(
                async {
                    let duplicate = install_once(async { panic!("second download") }, unexpected);
                    assert!(duplicate.await.unwrap_err().to_string().contains("already"));
                    Err(anyhow!("install failed"))
                },
                unexpected,
            );
            assert_eq!(failed.await.unwrap_err().to_string(), "install failed");

            let mut restarted = false;
            install_once(async { confirm_version("2", "2") }, || restarted = true)
                .await
                .unwrap();
            assert!(restarted);
        });
    }
}
