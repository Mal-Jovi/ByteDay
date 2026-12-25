use anyhow::{anyhow, ensure, Context, Result};
use serde::Deserialize;
use std::time::Duration;
use tauri::AppHandle;
use tauri_plugin_updater::{Update, UpdaterExt};

const RELEASE_API: &str = "https://api.github.com/repos/Mal-Jovi/ByteDay/releases";

#[derive(Deserialize)]
struct Release {
    assets: Vec<Asset>,
}

#[derive(Deserialize)]
struct Asset {
    id: u64,
    name: String,
    browser_download_url: String,
}

fn asset_url(id: u64) -> Result<tauri::Url> {
    Ok(format!("{RELEASE_API}/assets/{id}").parse()?)
}

fn release_client() -> reqwest::Result<reqwest::Client> {
    reqwest::Client::builder()
        .user_agent("ByteDay updater")
        .timeout(Duration::from_secs(30))
        .build()
}

async fn available(app: &AppHandle) -> Result<Option<Update>> {
    let builder = app.updater_builder().timeout(Duration::from_secs(30));
    let Ok(token) = std::env::var("BYTEDAY_UPDATE_TOKEN") else {
        return Ok(builder.build()?.check().await?);
    };

    // Private testing is opt-in. Only send the tester's credential to the
    // fixed GitHub repository API, including when downloading the payload.
    let response = release_client()?
        .get(format!("{RELEASE_API}/latest"))
        .bearer_auth(&token)
        .send()
        .await?
        .error_for_status()?;
    let release: Release = response.json().await?;
    let manifest = release
        .assets
        .iter()
        .find(|a| a.name == "latest.json")
        .context("The latest release has no update manifest.")?;
    let updater = builder
        .endpoints(vec![asset_url(manifest.id)?])?
        .header("Authorization", format!("Bearer {token}"))?
        .header("Accept", "application/octet-stream")?
        .build()?;
    let Some(mut update) = updater.check().await? else {
        return Ok(None);
    };
    let package = release
        .assets
        .iter()
        .find(|a| a.browser_download_url == update.download_url.as_str())
        .context("The update package is missing from the selected GitHub release.")?;
    update.download_url = asset_url(package.id)?;
    Ok(Some(update))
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

#[test]
fn private_release_client_starts_before_the_updater() {
    tauri::async_runtime::block_on(async { release_client().unwrap() });
}
