use anyhow::{anyhow, ensure, Result};
use std::time::Duration;
use tauri::AppHandle;
use tauri_plugin_updater::{Update, UpdaterExt};

async fn available(app: &AppHandle) -> Result<Option<Update>> {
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

#[tauri::command]
pub async fn install_update(app: AppHandle, version: String) -> Result<(), String> {
    async fn install(app: &AppHandle, version: &str) -> Result<()> {
        let mut update = available(app)
            .await?
            .ok_or_else(|| anyhow!("No update is available."))?;
        ensure!(
            update.version == version,
            "The available version changed. Check for updates again."
        );
        update.timeout = Some(Duration::from_secs(600));
        update.download_and_install(|_, _| {}, || {}).await?;
        Ok(())
    }
    install(&app, &version)
        .await
        .map_err(|err| format!("Could not install the update: {err}"))?;
    app.restart();
}
