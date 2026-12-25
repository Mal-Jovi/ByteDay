# Desktop validation and signing

## Automated checks

The [desktop workflow](.github/workflows/desktop.yml) runs on pull requests to main and pushes to main. Each macOS and Windows job installs locked dependencies, runs TypeScript, React, browser, signing configuration and Rust checks, then packages an unsigned app or NSIS installer. Jobs have read-only repository permissions. They neither publish releases nor receive signing credentials.

Use the commands in [README.md](README.md) locally. Chrome is required for the browser tests. The keyboard tests exercise the browser preview and inspect the accessibility tree with Playwright and axe. They do not certify screen-reader behavior in native webviews.

To exercise the native credential store, run this from an unlocked desktop session. It creates and removes one uniquely named test entry.

```sh
cargo test --release --locked --manifest-path src-tauri/Cargo.toml native_credential_roundtrip -- --ignored
```

## Provider and physical-device checks

Set `BYTEDAY_PROVIDER_ROOT` to a provider's locally mounted, writable directory. Run the following separately for Google Drive, Dropbox, OneDrive and iCloud Drive. It creates a unique temporary child folder, uses synthetic encrypted records and three isolated local databases, then removes the temporary folder. The provider may retain its own history.

```sh
cargo test --release --locked --manifest-path src-tauri/Cargo.toml disposable_provider_workspace -- --ignored
```

A local folder pass does not establish delivery. On separate macOS and Windows computers with throwaway planner profiles, follow the [physical-device checklist](SYNC.md#validation-and-limits). Verify both plain and encrypted joining, recovery after losing a device, and a provider placeholder with no network connection. Record platform, provider, build and outcome for each check.

## Assistive technology

On the packaged app, use VoiceOver on macOS and Narrator on Windows. Enable keyboard navigation, then test the following in light and dark mode.

1. Navigate onboarding with Tab and Shift+Tab. Confirm the privacy notice and encryption choice are available. Only use disposable recovery keys for these checks.
2. Open a new goal, type a title and press Enter. Confirm one goal is saved, the dialog closes once and focus returns to the opener. Verify the progress control announces the goal name and completed action count.
3. Open a journal reflection. Confirm the dialog name, date and focused question. Use arrow keys to select a rating, then Escape and reopen. Confirm the selected radio and value are announced.
4. Review sync errors alongside a conflict. Cancel a readable export, then restore an encrypted backup in a disposable profile. Check announcements, focus return and keyboard-only access.

## Signed local packages

Use a trusted release checkout. Supply credentials through the local environment, never a committed configuration file. Run `npm ci` and then `npm run build:signed` on the corresponding operating system. The command stops when required settings are missing or verification fails. It does not publish artifacts.

### macOS

Install a Developer ID Application certificate and private key in the login Keychain. Supply `APPLE_SIGNING_IDENTITY` with the full Developer ID Application identity, `APPLE_ID`, `APPLE_TEAM_ID` and an app-specific `APPLE_PASSWORD`. Tauri submits the app to Apple for notarization. The script verifies the code signature, stapled ticket and Gatekeeper assessment. See [Tauri macOS signing](https://v2.tauri.app/distribute/sign/macos/).

### Windows

Install the signing identity in the current user's certificate store with access to its private key. Supply `WINDOWS_CERTIFICATE_THUMBPRINT` and an HTTPS `WINDOWS_TIMESTAMP_URL` from the certificate provider. Tauri signs with SHA-256. The script checks the app and NSIS installers for valid timestamped signatures from that certificate. Use a clean bundle directory to avoid stale installers. See [Tauri Windows signing](https://v2.tauri.app/distribute/sign/windows/).

## In-app updates from GitHub Releases

In a desktop release, choose **Settings → Check for updates**. ByteDay shows the available version and asks before installing and restarting. The planner database stays in the existing application data directory. Install an updater-enabled build manually once to bootstrap this flow.

Keep a backup of the updater signing key in a secure location. Its public half is in the Tauri configuration. Set the repository Actions secret `TAURI_SIGNING_PRIVATE_KEY` to the private key file contents. Only the release workflow needs it. Update the versions in Cargo, Tauri and npm (including their lockfiles), commit, then push a matching tag such as `v0.1.1`. The workflow assembles the Apple Silicon, Intel Mac and Windows x64 packages in a draft, checks the platform entries and publishes the release. The ordinary validation builds do not use the signing key. Updater signatures authenticate in-app downloads. Developer ID signing, Apple notarization and Windows code signing for installer distribution require the platform credentials described above.

While the repo is private, launch the release build with `BYTEDAY_UPDATE_TOKEN` set to a personal fine-grained GitHub token restricted to **Mal-Jovi/ByteDay → Contents: Read-only**. Launch the executable directly from that shell so it inherits the variable. For example, on macOS with zsh:

```sh
read -rs 'BYTEDAY_UPDATE_TOKEN?Private update token: '
echo
export BYTEDAY_UPDATE_TOKEN
/Applications/ByteDay.app/Contents/MacOS/ByteDay
unset BYTEDAY_UPDATE_TOKEN
```

The app uses the token for the selected repository's release API. It does not save the token to planner data or preferences. The ordinary launch uses the public GitHub Releases URL. Once the repository and release are public, quit and launch normally. Existing updater-enabled installations can use the same feed and public signing key. To test an upgrade, start with an installed version below the published version.

Before making the repository public, review release assets and Actions history for material intended only for private testers, and restrict who can edit release workflows and push version tags. Keep the private updater key in the secret store and your secure local backup. Revoke the tester token after private testing. Visibility alone does not require changing the public verification key.
