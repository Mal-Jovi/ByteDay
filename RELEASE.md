# Desktop validation and signing

## Automated checks

The [desktop workflow](.github/workflows/desktop.yml) runs only on pull requests targeting `main`. Merging a PR or pushing directly to `main` starts no additional validation. Each macOS and Windows job installs locked dependencies, runs TypeScript, React, browser, signing configuration and Rust checks, then packages an unsigned app or NSIS installer. A separate Linux job tests the release checker with disposable keys. All PR jobs have read-only repository access and receive no signing credentials.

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

Desktop releases check for an update once at launch. The sidebar offers **Install and relaunch** above Settings when a newer version is available. Dismissing the tile hides that version across launches. **Settings → Check for updates** remains available. ByteDay shows the available version and asks before installing and restarting. The planner database stays in the existing application data directory. Install an updater-enabled build manually once to bootstrap this flow.

Keep a backup of the updater signing key in a secure location. Its public half is in the Tauri configuration. Set the `TAURI_SIGNING_PRIVATE_KEY` Actions secret in the `updater-signing` environment to the private key file contents. This environment permits deployment from `v*` tags only. Only the release workflow needs it. Update the versions in Cargo, Tauri and npm (including their lockfiles), commit, then push a matching tag such as `v0.1.2`. The [release workflow](.github/workflows/release.yml) runs only on `v*` tag pushes. It checks the tag against the Tauri version and proceeds directly to signed builds without repeating the PR tests. The signing jobs build Apple Silicon, Intel Mac and Windows x64 packages serially into one draft. Publication waits for verification of the downloaded draft assets. The ordinary validation builds do not use the signing key. Updater signatures authenticate in-app downloads. Developer ID signing, Apple notarization and Windows code signing for installer distribution require the platform credentials described above.

Updates use the public release URL without credentials. Anyone can download the published packages and signatures. Only the public verification key is included in the app. Keep repository write access and the ability to push release tags limited to trusted maintainers. Review workflow changes before tagging a release.

### Release checks

On Ubuntu 24.04 with Node 24, install `minisign nsis p7zip-full` with apt and run `node --test scripts/test-release.mjs`. The tests create disposable keys and synthetic packages. The client requires signed version metadata. The publish job uses the public key in `tauri.conf.json` to check the actual updater files. Both generic and installer-specific manifest entries must point to the expected asset and match its signature. Minisign authenticates the bytes and signed version before the checker inspects the packaged executable. A failure leaves the draft unpublished. Recheck the failed job and the tag SHA before retrying.

### Disposable native upgrade

Run once per row in a fresh VM or dedicated throwaway machine. Disconnect shared folders and cloud accounts. Never use a real installation, database, sync folder or credentials. A second copy of the app in the same user account can share production data.

| Host | Expected updater payload | Relaunch |
| --- | --- | --- |
| Apple Silicon Mac, native | `ByteDay_aarch64.app.tar.gz` | ByteDay restarts after app replacement |
| Intel Mac | `ByteDay_x64.app.tar.gz` | ByteDay restarts after app replacement |
| Windows x64 | `ByteDay_<version>_x64-setup.exe` | Tauri exits after handing off to NSIS, which relaunches ByteDay |

1. Record the OS, CPU, source commit, installed version and the version and asset URL in the [public manifest](https://github.com/Mal-Jovi/ByteDay/releases/latest/download/latest.json). Use an older trusted updater-enabled release with the same public key. If unavailable, build the candidate in the VM with a temporary lower version overlay, for example `npm run tauri build -- --bundles app --config smoke.json` after `npm ci`, with `{"version":"0.1.2"}` in an untracked `smoke.json` for a 0.1.3 target. Use `nsis` on Windows. Keep the repository config unchanged. This exercises the candidate as the **source** of the upgrade. Record which build runs after relaunch.
2. Install the NSIS package or copy the Mac app into a writable Applications folder. Launch offline, create a new plain workspace in an empty local folder outside app data, add a uniquely named goal and journal entry, and switch themes. Wait for pending writes to finish. Quit and reopen offline to verify persistence.
3. With ByteDay closed, run the following read-only checks using `sqlite3 -readonly` against the VM's `byteday.sqlite` in `~/Library/Application Support/dev.jovisidhu.byteday/` or `%LOCALAPPDATA%\dev.jovisidhu.byteday\`. Save the results and snapshot the VM.

```sql
PRAGMA integrity_check;
SELECT key,value FROM config WHERE key IN ('device','folder','workspace','encrypted','ready') ORDER BY key;
SELECT id,record,json FROM events ORDER BY id;
```

4. Reconnect, launch, check the offered version and dismiss it. In **Settings → Check for updates**, cancel once, then check again and confirm. Verify the actual package request against the table using guest network diagnostics or updater logs when available. Record any unobservable steps as unverified. A successful native install must pass Tauri signature verification. Check for a single relaunch without manually starting the app.
5. Confirm the footer version, theme, goal, journal and workspace path. Check again for the up-to-date message. Quit and compare the read-only query results with the baseline, including `integrity_check = ok`. Reopen and verify a new edit reaches the same local workspace. Restore the snapshot to repeat via the sidebar button, then discard the VM.

Record pass, failure or unverified for each stage. Mock IPC tests and package inspection alone cannot establish a successful native upgrade.
