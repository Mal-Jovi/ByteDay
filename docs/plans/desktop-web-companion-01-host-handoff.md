# Web Companion phase 1 — Desktop host handoff

Based on ByteDay v0.1.10 at `22cfdd2`, including [compact folder sync](compact-folder-sync.md) and Stats.

## Trying the preview

1. Run `npm ci` and `npm run tauri dev -- --features web-companion`. For a packaged test use `npm run tauri build -- --debug --features web-companion --bundles app` on macOS or replace `app` with `nsis` on Windows. Use a disposable development planner.
2. Open a planner and choose **Settings → Web Companion → Start preview**. Copy the local address into a browser on that computer. The default port is 49381 in development and 49380 in an explicitly enabled release build. Change the port before starting if it is occupied. A custom port lasts until app exit.
3. Check the welcome page in both appearances. Stop the preview and reload the browser to verify shutdown. Test quitting with the preview running and verify a fresh launch starts off.

Normal builds omit the Rust host, native commands and capability flag. The panel requires both the native bridge and an enabled, initialized planner. The listener binds only to IPv4 loopback. There is no phone pairing, LAN listener, planner API or external proxy configuration in this phase.

## Integration details

- The desktop hooks build `companion/index.html` separately with Vite. Only its compiled HTML and referenced hashed stylesheet are embedded from `companion/dist/`. Desktop assets remain in the root `dist/`. A clean Cargo test build can use the two source fixtures. Feature-enabled application builds require the Vite bundle.
- The isolated HTTP handler serves GET and HEAD for the root and that one CSS path. It has no app handle, SQLite connection or IPC bridge. Hyper runs on Tauri’s Tokio runtime with at most 16 connections, a five-second deadline, bounded request buffers and no keep-alive. Stop closes the listener and drains cancelled static requests before worker shutdown.
- Native Settings displays Off, Starting, Listening, Stopping and error states. Start checks readiness on a blocking thread. Cancelled pickers leave the host intact. Local setup, connect, disconnect, encrypted setup, unlock and either restore stop it before the operation. Starts remain blocked through overlapping transitions, including failed operations. No automatic restart occurs.

## Sync compatibility and later phases

- Compact migration preserves the workspace binding generation and append-only event model. Upgrade, decline, automatic adoption, Sync now, backups and exports can leave this static host running. Keep the upgrade choice and its verification UI on the desktop. Never make a phone a sync writer or receipt participant.
- For pairing, bind authorization to the active planner generation. Extend the stop path to revoke access, drain committing operations and discard drafts before switching. A compact snapshot ID is not a planner identity.
- For reads, project only allowed fields. Refresh compact verification progress and pending counts independently of the event cursor. A receipt or publication can change status without appending an event.
- For edits, commit through the existing SQLite event path, emit the desktop refresh and wake the worker with `changed()`. Preserve its 1.8-second batching window. Reserve `request()` for explicit sync. Distinguish local commit, verified folder publication and provider delivery.
- Journal photos are still local SQLite data, including in pre-upgrade SQLite backups. Current history restore imports events only. Future photo recovery must preserve compact metadata and keep browser credentials and drafts out of recovery copies.
- Stats is already integrated. The phone reporting phase should share the current multi-routine selector and line/bar comparisons. Match Other goals and Goal actions labels and ordering. No Stats merge is needed.

## Verification

- macOS release-mode Rust tests passed with the feature off (63) and on (67), with six optional tests ignored in each. The new two-replica test verifies a compact upgrade and subsequent edit while the listener remains available. Clean feature test compilation also passed without companion output.
- Frontend builds, 61 unit tests, 29 Chrome end-to-end tests, three signing checks, Rust formatting and feature-enabled Clippy passed.
- Opened a packaged macOS debug build with a separate test identity and blank local planner. Confirmed loopback-only binding, stop, restart, quit, port release and Off after relaunch. Chrome loaded the embedded HTML and CSS without Vite. The planner, SQLite and desktop source paths returned 404. No automated accessibility violations were reported at 320, 390, 768, 1024 and 1440 CSS pixels.
- Windows package interaction, a second physical LAN machine and phone connectivity were not tested locally. The desktop PR workflow exercises the opted-in Rust host tests on macOS and Windows. Device pairing belongs to phase 2.
