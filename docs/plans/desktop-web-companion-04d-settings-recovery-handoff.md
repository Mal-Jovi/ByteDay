# Web Companion 4D · Settings and recovery

[Previous handoff](desktop-web-companion-04c-progress-stats-handoff.md)

## Using Settings

Open the role button, or More → Settings. System, Light, Dark and the desktop palettes apply to the browser. Only explicit appearance selections are written to local storage. Both roles see their own expiry, connection, last refresh, platform, version, licenses and a summary of sync state. Device permissions and desktop options stay in desktop Settings.

Full planner adds Sync now for connected workspaces, conflict review, separate merge drafts and deleted records. The desktop checks the current revisions inside the write transaction. An intervening edit requires renewed review. If another client finishes first, compare the saved result with the draft. Restore the parent first for hidden grid cells or routine logs. Restoring an entry can recover only photos still present on this host.

## Computer approval

Open Request a desktop action and pick the operation. Desktop Settings identifies the requesting browser under Web Companion. Dismiss it or approve the named action, then use the same local file picker, warnings and key entry as a desktop operation. The browser sends no path or key. Pending requests can be cancelled, time out after two minutes or expire after 35 seconds of inactivity. A workspace change or restore closes the host. Start it again and pair afresh.

## Evidence and remaining checks

- The enabled Rust release suite passed 88 tests with seven opt-in cases skipped. Real HTTP tests covered a two-database conflict, stale and competing merges, draft separation, denied and cancelled requests, fixed record identities, all eight record kinds restored once across retries, an offline folder, sanitized status and workspace shutdown.
- 73 frontend tests and 35 Chrome scenarios passed, including local approval of a matching ticket and rejection of an expired ticket. The paired HTTPS harness passed in Chromium and WebKit with dark mode and palette persistence, backup cancellation, draft recovery after reload, conflict resolution and deleted goal restoration.
- Physical cameras, iPhone Safari and Home Screen, an installed Windows build, and user-driven native dialogs across both platforms remain release checks. Use a disposable workspace. Keep sharing disabled by default.
