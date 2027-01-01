# Web Companion phase 5 · Integrated validation

**Release recommendation — keep the feature disabled by default.** This branch is ready for combined device testing. The preview requires the web-companion feature. No publishing, signing, updater rollout or live Tailscale changes are part of this run.

## Build under test

ByteDay 0.1.10, integrated desktop Stats 7e04a93. The preview incorporates [host](desktop-web-companion-01-host-handoff.md) 23ef37f, [pairing](desktop-web-companion-02-pairing-handoff.md) 19899aa, [read-only](desktop-web-companion-03-today-handoff.md) 7c228ae, [editing](desktop-web-companion-04-edits-handoff.md) 216a9c1, [goals](desktop-web-companion-04a-goals-handoff.md) 687d006, [journal and photos](desktop-web-companion-04b-journal-photos-handoff.md) 0edcb89, [reports](desktop-web-companion-04c-progress-stats-handoff.md) 3ff10f5 and [recovery](desktop-web-companion-04d-settings-recovery-handoff.md) 7698b0e. This validation revision adds checks and documentation only.

## Automated evidence

Run from the project root with a disposable profile. The paired harness uses loopback HTTPS with a temporary certificate, synthetic images, test-only approval and a real Rust listener. Chrome pins the test certificate. WebKit accepts the temporary certificate in an isolated context restricted to the test origin. This does not verify the private network or Safari’s certificate trust.

| Check | Observed on macOS 27.3, Node 24.6, Playwright 1.66.1 |
| --- | --- |
| `npm ci` and `npm run build:desktop` | Passed, including type checking, the embedded companion, local HEIC worker and desktop bundle. Vite warned about the desktop chunk size. |
| `npm test` and `npm run test:signing` | 73 frontend and 3 signing checks passed. These check signing configuration only. |
| `npm run test:e2e` | All 35 Chrome cases passed, including desktop updater, accessibility, offline edits, grid navigation, history and comparisons. |
| `npm run test:host` | Chrome and WebKit passed the paired journal, HEIC, replacement, deletion, restoration, Progress → Stats → Progress, appearance, request cancellation, merge draft reload, conflict resolution, deleted goal and sign-out flows. The harness checked page width at 320, 390, 430 and 844 pixels, page errors, visible cookies and web storage. |
| `cargo test --locked --manifest-path src-tauri/Cargo.toml` | 63 passed, 6 opt-in tests ignored. |
| Same command with `--features web-companion` | 88 passed, 7 ignored. The paired harness runs the ignored real-browser host separately. Includes bad uploads, retries, competing imports, scoped sessions, restore, offline sync and host shutdown. |
| Rust formatting and release Clippy | Passed, including both feature configurations with warnings denied. |
| Dependency review | Runtime npm audit reported zero advisories. Full audit reported five in Vitest, its mocker, tinypool, jsdom and parse5. Review the suggested major toolchain upgrades separately before release. |

The first Mac CI run for 4B exposed a missed draft update after losing connectivity. A deterministic test now waits for the failed update, reconnects, edits, reloads and verifies recovery. Three repeated runs and the integrated suite passed. Unconfirmed writes still require a receipt check.

## Device evidence and release blockers

| Environment | Status |
| --- | --- |
| Mac host | Automated desktop and isolated host tests passed. See the package notes below. |
| Windows host | Check [desktop validation](https://github.com/Mal-Jovi/ByteDay/actions/workflows/desktop.yml) for the candidate build. Installed launch, upgrade and private pairing remain untested. |
| iPhone Safari, Home Screen, Wi-Fi and cellular | Untested on both host platforms. Browser automation cannot replace these checks. |
| Live sync and networking | Temporary folders and a loopback proxy only. Two real computers on a private network and an encrypted test workspace remain untested. |

### Mac package notes

Debug and optimized bundles built with the separate identifier dev.jovisidhu.byteday.companiontest. The optimized app launched from a temporary location outside the checkout. The macOS automation helper found a running process but exposed no usable window controls in either build. Installed pairing, asset loading and native dialogs remain unverified. The real-listener browser results above use the disposable Rust harness.

## Combined acceptance run

Use the [setup and teardown guide](../../README.md#use-the-web-companion-preview) and [recovery matrix](../../SYNC.md#web-companion-preview). Record the tested commit, OS versions, device, network and actual result for every run. Repeat on both host platforms and in Safari and Home Screen mode.

- [ ] Launch fresh and upgraded profiles with sharing off. Verify offline desktop use, updater, occupied port, absent proxy, denied pairing, role limits, expiry, revocation, browser Back, host sleep and restart. Verify old sessions cannot load media, reports or drafts.
- [ ] Move an unscheduled task to Today. Create a routine, goal and linked other goal. Fill a mirrored grid and its final slot. Restore a deleted goal. Check refresh both ways locally and with an encrypted test folder on two computers.
- [ ] Capture camera and library photos. Check orientation, photo-only entries, full viewer, replacement, removal, interrupted saves, retry and restore into fresh and competing SQLite profiles. Confirm local-only photo behavior.
- [ ] Correct a historical routine log, compare all report ranges, overlay years and return to Progress. Check an overnight date change, a long history, large text, keyboard overlap, reduced motion, appearance and VoiceOver.
- [ ] Resolve a concurrent goal or journal. Introduce another edit during a merge. Confirm the newer revision needs review. Exercise cancellation, denial and native approval of backup and restore. Verify a workspace switch ends sharing.
- [ ] Inspect private caches and logs, idle CPU, refresh latency, media memory use, long-history transfer and chart response. Validate fresh installation, upgrade and feature disablement with committed data intact. Check signed artifacts, licensing and updater behavior before release.

Stop and investigate any duplicate event, lost edit, unauthorized access, cross-profile content, inaccessible attachment or desktop regression. To roll back the preview, stop the dedicated proxy mapping and host, then use a normal build with sharing disabled. Keep the current planner and backups.
