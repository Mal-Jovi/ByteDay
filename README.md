# ByteDay

ByteDay is an open-source desktop planner, activity log, and habit tracker for macOS and Windows. Plan goals on a grid, track routines and tasks, and review progress in your journal. Each installation has its own SQLite database. No account, hosted API or subscription is required. The application includes its fonts and artwork so it can start offline.

The app title and headings use [Fraunces](https://github.com/undercasetype/Fraunces), bundled for offline use. Its [copyright notice and SIL Open Font License 1.1](src/assets/fraunces/OFL.txt) are also available under **Settings → Fraunces font license**.

## Run and build

Install Node.js 22.12+ or 24, npm and a recent stable Rust toolchain. On macOS install Xcode Command Line Tools. On Windows use the MSVC Rust toolchain, Visual Studio Build Tools with Desktop development with C++, the Windows SDK and WebView2. Run these commands from the project root.

```sh
npm ci
npm run tauri dev
```

Development and debug builds show **ByteDay (Development)** in the window title. They start with a separate local planner, device ID, sync configuration and recovery draft. Use a disposable folder for testing because manually choosing the same workspace still shares records.

For a production package run the following on each target operating system.

```sh
npm run tauri build
```

For just the macOS application use `npm run tauri build -- --bundles app`. Look under `src-tauri/target/release/bundle/` for macOS or Windows artifacts. The local macOS build targets Apple Silicon. Normal development builds do not require release certificates. See [release validation and signing](RELEASE.md) for signed builds and the platform test matrix.

```sh
npm run build
npm test
npm run test:signing
npm run test:e2e
cargo test --locked --manifest-path src-tauri/Cargo.toml
```

The browser tests use installed Chrome in a disposable profile. These checks also cover the production frontend, React components, signing configuration and native Rust tests. Running `npm run dev` alone opens a frontend preview using separate browser storage. Use Tauri for real data. The preview cannot read your desktop database, access folders or create backups.

## Getting started

1. Choose **Start on this device** for a standalone planner. To sync, choose **Create a synced workspace** and select a dedicated empty folder in a filesystem sync provider. Keep the folder available offline. Wait for the provider to finish transferring it.
2. On the next computer, choose **Connect to a workspace** and pick the folder you created on the first computer. The app reconstructs records from the JSON history. A slow provider may leave the local view incomplete until the next reconciliation.
3. In **Goals**, create a goal and set a target date. Open its grid. Edit one of the eight areas around the central goal. The matching outer group uses the same area. Give each group eight actions and mark them complete as you go. Goal progress counts completed actions among the actions you have planned. The grid also shows its fixed capacity of 64 slots. Marking a goal complete separately removes it from the active overview.
4. Add daily routines, tasks and milestones in **Daily plan**. **Today** shows overdue and due-today tasks alongside eligible routines. Daily plan groups open tasks by date and keeps completed tasks in a disclosure. **Progress** lets you compare weeks and correct routine logs.
5. In **Journal**, choose a date and reflect. The 1–5 rating is optional. Edits save after a short pause. Give a new item a title to save it. Done, Enter in the title field and Escape wait for outstanding edits. If a save fails, the editor stays open. Retry with Done or explicitly discard unsaved changes. A local webview draft supports recovery if the app closes mid-edit.
6. Use **Settings** to change the theme, check sync health, manage backups and review conflicting or deleted records.

## Reviewing progress

**Progress** opens on the seven days ending today. Choose **4 weeks** or **12 weeks** to compare routine consistency, tasks, action steps, milestones and reflections week by week. Select a week-ending date to inspect or correct that week. Use **Return to today** to return to the latest period.

- Each day counts once per active routine from its start date. A new routine completed today scores 1/1. A dash marks a day before the start or a period with no eligible days. Older routines without a valid start use the local calendar date of the first recorded timestamp.
- Rates divide all completed routine days by all eligible routine days in the selected period. Unresolved routine or log conflicts are excluded. Open a warning to review them.
- Totals use current, undeleted, conflict-free records. Reopening a task, step or milestone removes its completion. Reflections use the journal date, and the rating average uses only scores from 1 to 5. Goal progress always shows the current state.

In **Goal grid**, choose **Area detail** to read and edit actions in a single area. **Full grid** returns to the same cell. Use the area selector to jump to an outer square. Its matching inner area is highlighted. Tab enters the chart once. Arrow keys move between cells, Home and End move along a row, and Ctrl or Command with Home or End goes to a corner. Enter or Space edits the focused cell. Escape returns to the goal from the chart.

## Reviewing conflicts

Open a conflicted record or go to **Settings → Conflicts**. Differences appear first. Expand **Show matching fields** to see shared values. Copy a field from either version into **Merge manually**, edit the result and save it. Choosing **Keep version** instead accepts the entire selected version, including its deletion state. If a conflict arrived while you were editing, **Use draft in merge** brings your unsaved edits into the form. Check the result before saving. Dates that identify a journal entry or routine log, routine IDs, and chart positions are fixed.

Manual changes stay on this device in the current profile. You can close the review and resume later. If new versions arrive, compare them and select **Reviewed new versions** before saving. If another device resolves the conflict, your local edits remain available to copy or discard in Settings. A storage warning means you should copy your work before quitting.

Keeping a deleted version leaves the record deleted. If two devices deleted different versions, review their differences before restoring a version or merging their contents. Use **Settings → Recovery → Deleted records** for ordinary restores. Restoring a goal makes its chart available again.

**One planner per installation.** Changing folders merges histories in both directions. Connecting an existing installation can publish all its local history, including private reflections and deleted data. Disconnecting retains both the local data and the old folder. Use only trusted private folders. Do not put the live database directory in cloud storage.

## Privacy and encryption

**Local storage stays readable.** SQLite, unsaved drafts, deleted records and earlier revisions can contain journal entries. Protect this device and its backups. Folder encryption only protects the synchronized contents.

- **Create a synced workspace** defaults to encrypted sync. Save the recovery key in a password manager, paste it back to confirm, then select an empty folder. Keep the key separate from the synced files. Anyone with the key and folder can read and change the history.
- **Connect to a workspace** on another computer using the same key. Leave the field blank only if the device already has the key in its system credential store. For an existing unencrypted workspace select **Plain JSON**.
- To move from plaintext, first reconcile every device and make a backup. Create a new encrypted workspace from a device with the complete history. Join it from the other devices and verify the results. Old files and provider history remain unchanged.
- **Encrypted backup** creates a separate JSON archive with a new recovery key. Save that key separately too. Choose **Restore history → Encrypted** to recover it. If a key is lost, use a device that still has the history to create a new protected copy. There is no hosted key reset.

## Recovery

- If the provider is unavailable, continue working locally. Reconnect the provider and use **Sync now**. Check the last successful time, error message and pending count. A successful sync means the local folder was reconciled. Only your provider can confirm delivery to other computers.
- Save SQLite backups and plain JSON exports under new filenames outside the workspace. Keep the suggested .sqlite or .json extension. SQLite snapshots include local configuration. JSON exports contain the immutable event history. Both contain sensitive historical values in plaintext.
- Restore either readable format through **Restore history → SQLite or plain JSON**. It imports missing events transactionally, retaining the current device identity and connection. A blank local planner recovers the exported state. Restoring into an existing planner preserves newer changes and tombstones. Use **Settings → Recovery → Deleted records** to undo a deletion. A restore is additive and does not roll all records back to an earlier date.
- If two files claim the same revision ID with different contents, sync pauses that revision and its dependent changes. Preserve both files and compare them against a trusted backup before moving the incorrect copy outside the folder. Run **Sync now** after repair. Unrelated valid records continue syncing.
- If a JSON file is damaged, preserve a copy outside the workspace before repairing it. Check the matching event on another device or use a backup. The app will republish missing files it still knows. Do not edit event IDs, overwrite revisions, or delete files as a way to delete data.

See [Synchronization design](SYNC.md) for storage, reconciliation, tests and limitations.
