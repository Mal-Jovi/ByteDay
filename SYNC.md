# ByteDay synchronization design

## Storage and trust boundary

Tauri resolves the platform local app data directory for `dev.jovisidhu.byteday` and opens `byteday.sqlite` there. Typical paths are `~/Library/Application Support/dev.jovisidhu.byteday/` and `%LOCALAPPDATA%\dev.jovisidhu.byteday\`. Development and debug builds set the runtime identifier to `dev.jovisidhu.byteday.dev` before Tauri resolves paths. Each profile initializes its own planner, device and folder settings. Draft recovery waits for the native profile and uses a separate webview storage key per profile. The location is independent of the selected folder. Rust rejects selecting the database directory, its ancestors or descendants as a workspace.

The UI invokes native commands for snapshots, edits, named operations and recovery key generation. Rust obtains paths through native dialogs and the locally persisted configuration. No general webview filesystem or shell API is enabled. Standard desktop filesystem permissions apply. This build targets ordinary desktop installation. Sandboxed store distribution and security-scoped bookmarks have not been validated.

SQLite stores a device UUID, setup flag, workspace UUID, selected and resolved folder paths, a configuration generation and the last successful sync time in config. The events table stores immutable JSON payloads, a primary event ID, an indexed record ID and a mutable publication flag. A partial index covers unpublished revisions. The initial save and outstanding publication state commit together. SQLite coordinates concurrent writers using immediate transactions so edits reserve the writer before reading ancestry. A connection waits up to five seconds for a busy database. Contention beyond that limit can still fail an operation and the editor keeps unsaved work for retry. Filesystem scans and publications run outside write transactions. Ordinary edits query the record index directly. Read-only snapshots retain deferred transactions. Application edits wake a background worker after commit. A crash between commit and wake leaves the revision available for the next startup.

## Reading planner state

The main window subscribes to the native `planner-changed` notification before reading the planner. Notifications contain no planner data. The first read projects the complete planner. Subsequent reads send the last observed SQLite row ID. In one read transaction Rust captures the maximum row ID, finds records with newer events and projects their full histories, including tombstones. An unchanged cursor returns only status and configuration. The cursor relies on append-only events and is valid only for the current session. A missing or out-of-range cursor requests a full read. It is never used to decide revision ancestry.

React coalesces overlapping reads, refreshes after commands and checks on window focus and every 30 seconds to recover missed events. It waits up to 2.2 seconds for initial reconciliation before showing locally available data. A slow folder can continue loading in the background. The selected folder starts queued, even if a previous session succeeded. Checking, importing, publishing, pending changes, offline storage and errors have separate indicators. Only a completed pass with no outstanding local publications can display **Synced**. Conflicts are shown separately and can coexist with errors.

### Local snapshot checkpoint

For histories of at least 1,000 revisions, a full read can cache one projection of the planner in the local SQLite table `view_checkpoint`. It includes deleted rows, conflict versions and revision IDs. A format version, local row ID, matching event UUID and CRC32 protect against stale formats and accidental cache damage. CRC32 provides no authentication. The local database is trusted and remains plaintext.

On reopen, the reader checks this entry in the same transaction as the event cursor. For any records changed since the checkpoint it recomputes the complete history, including previously missing parents. It then replaces those rows and sorts by creation time and UUID. A missing or invalid entry falls back to full replay. Changes to publication flags have no effect on the projection. Any future change to projection semantics or the serialized row format must bump `VERSION` in `src-tauri/src/checkpoint.rs`.

The reader releases its transaction before attempting a cache write. It skips writes on an unchanged cursor, a busy database, an intervening append or a serialized projection over 16 MiB. Incremental reads never populate the cache. Edits, sync, conflict resolution and restoration read the original events. A SQLite backup may contain the cache, but restoring it imports events only. The projection cache is independent of the sync protocol.

## Folder protocol

All workspaces require `byteday.workspace`. Schema 1 (plaintext) and 2 (encrypted) store one JSON per revision. New folders use schema 3 (plaintext) or 4 (encrypted). Never put the live SQLite database, WAL or journal in the sync folder. Both protocols retain complete history, including tombstones.

### Upgrading a folder

1. Update ByteDay on **all** computers. Wait for the cloud provider to finish transferring the folder and keep it available offline.
2. After a successful sync, choose **Upgrade sync** in the one-time dialog on **one computer only**. Choosing **Keep current format** or closing the dialog keeps the legacy format on this connection. That choice persists across restarts and updates. Reconnecting the legacy folder offers the choice again. There is no permanent migration control.
3. Allow the new files to transfer. Open the updated app on the other computers. They join automatically, including computers which previously declined. Keep a computer with unpublished edits intact until it has rejoined and its changes have reached the other computers. Settings shows verification progress until cleanup is complete.
4. Let ByteDay retire the original JSONs. A device that authored any snapshot revision must verify the snapshot before cleanup. A retired device can delay cleanup indefinitely. New edits still use packs during this wait. Never manufacture a receipt or manually remove old revisions.

**Recovery.** Each computer makes a readable `before-compact-<uuid>.sqlite` backup beside its local database before switching. Protect this copy like the original database. If the folder is incomplete, leave it intact, check the provider and choose **Sync now** after downloads finish. A failed verification stops cleanup. For recovery use the updated app's **Recovery** controls to merge a SQLite backup into a local planner. If the shared snapshot is permanently lost, create a new empty workspace from a complete local planner and reconnect the other computers to merge their histories. Keep the original folder and all local profiles until verified. Do not downgrade or replace a device database with another computer's database.

### Compact files and migration safety

- The initiating worker completes a full legacy pass and verifies a local backup. It splits the complete revision graph into immutable `.bdsnap` parts of about 4 MB each, reads it back, checks every revision against SQLite and atomically changes the workspace marker. The marker keeps the workspace ID and encryption mode and records a snapshot ID, part count and SHA-256 checksum. Old clients reject this marker. Missing or damaged parts stop the pass. Interrupted staging can leave unreferenced snapshot parts that are ignored.
- Readers validate all parts, parent links, record identities, checksums and any duplicate revision IDs before import. The original SQLite events remain append-only. Each writer saves a local recovery copy, commits missing revisions, publishes any uncovered history, and checks the files before creating a `.bdack` receipt tied to the workspace and exact snapshot. Every original author and the initiator must have a matching receipt. There is no time-based expiry. A verified installation rejects a rollback to the old marker.
- Once all receipts are present the worker rereads the snapshot. It removes only canonical UUID JSONs whose parsed payloads still equal their snapshot revisions. This can resume after interruption. Late revisions and provider copies remain on disk and are included in compact coverage. Unknown files are never removed.
- Local saves still commit immediately. The background worker batches up to 1.8 seconds of changes and **Sync now** bypasses that wait. Each installation owns its own active `.bdpack` file. An append compares the prior bytes, atomically replaces the file with a superset, verifies the result and marks only the covered edits as sent. At roughly 512 KiB the pack is sealed and a new one starts. A larger single revision gets its own segment. This limits recurring uploads while allowing the archive to grow. No live SQLite database or shared mutable planner file travels between computers.
- A metadata sweep checks for new, removed or changed files. On an unchanged, verified listing, local publication reads only the active pack and affected records. Startup, manual sync, every 15 minutes, changed listings and retries trigger complete validation. The worker retries failed passes with backoff up to 30 seconds. Missing packs can be reconstructed from a device that has their revisions. A fresh device cannot detect an entirely absent independent pack without help from the provider or another device. **Synced** means verified in the local folder. Cloud delivery can still be pending.
- Compact plaintext files include a SHA-256 checksum for accidental corruption. Encrypted files use the workspace key with separate purposes for snapshots, packs and receipts. The same trust assumptions apply as below. Receipt filenames reveal writer IDs. Local-only journal photos stay in the database and its SQLite backups.

### Protection and recovery

- For a new encrypted folder the native app generates a random 32-byte secret. The recovery code encodes it with a version prefix and URL-safe base64. Save the complete key outside the folder. It grants both read and write access.
- The marker contains a workspace UUID and an encrypted proof. A device verifies that proof before accepting a key. It stores the key in macOS Keychain or Windows Credential Manager under the local device ID and workspace UUID. Disconnecting retains that credential for reconnection. A fresh device needs the recovery code. Credential store errors stop encrypted sync without preventing local edits.
- [RustCrypto XChaCha20-Poly1305](https://docs.rs/chacha20poly1305/0.10.1/chacha20poly1305/) authenticates each payload with a fresh random 24-byte nonce. The envelope stores a schema, nonce and ciphertext with tag. Associated data separates proofs, revisions and portable backups. Folder payloads also bind the workspace UUID. The event UUID remains inside the encrypted content and must match any UUID filename. The app pins the selected format and refuses plaintext substitution.
- Encrypted JSON backups use their own independent key. Restore checks authentication before opening a write transaction. Existing SQLite and plaintext JSON archives are identified by content. SQLite restoration checks database integrity and verifies the stored IDs against each event before merging. Restore does not apply source credentials, device settings or folder selections.
- The local SQLite database, webview drafts, plain JSON exports and SQLite backup files remain readable. The system store uses the native backends of [keyring](https://docs.rs/keyring/3.6.3/keyring/). Recovery codes also appear on screen and may remain in the clipboard if copied. Filesystem observers can see revision IDs, file counts, sizes and times. A shared key does not identify individual writers or prevent withheld, deleted or replayed files. Use trusted private folders and device protection.

An event has a schema number, event ID, stable record UUID, device UUID, kind, parent event IDs, revision number, modification time in UTC milliseconds, complete string fields and a deleted flag. Most records use random IDs. Chart positions, journal days and routine/day pairs use deterministic UUIDs to let separate devices identify the same logical record.

### Legacy revision files

The legacy worker performs a full verification at startup, after setup or restore, on **Sync now** and at the first opportunity after 15 minutes since the previous full verification. This reads each JSON file and checks it against SQLite. The cache is in memory and is discarded on restart or folder change. There is no checkpoint file and no revision is pruned.

- Saves wake the worker after commit. It queries pending records through the partial index. A normal edit does not require a directory listing.
- The watcher coalesces notifications for individual files. Changed paths are read again. An ambiguous notification or the 30-second fallback triggers a directory sweep. The sweep compares canonical filenames, sizes and modification times, plus file identity and change time on Unix. It reads changed files and provider copies, detects missing files and skips unchanged confirmed files. Metadata is a performance hint. A missed notification with unchanged metadata can delay detection until a full verification.
- Each incremental pass includes the complete local histories of affected records, existing revisions sharing incoming IDs and records referenced by parents. An interrupted or unsuccessful pass forces a directory sweep and full local history check next time. File errors leave a working watcher attached. If native notifications are unavailable, periodic checks continue.

Each pass follows these rules.

1. Open the directory and verify the marker. Markers and events must be regular files within their size limits. UUID filenames must match their payloads. A provider may give an identical copy a descriptive suffix.
2. Compare all candidates before importing any. Different payloads with the same ID block that revision and its descendants for this pass, including any pending local publication. Neither file is overwritten. Other records continue. Mixed record types are reported. A known local record keeps its original type.
3. Classify revisions in causal order. A missing parent leaves a child waiting in SQLite. Impossible parent links, repeated parents and invalid revisions are reported and excluded from publication and new imports. Previously stored invalid revisions remain in SQLite for inspection. Valid branches remain editable. Backup restore rolls back the transaction on an invalid incoming revision or an ID collision.
4. Recheck the folder and commit incoming changes. Recheck the marker before staging each missing valid revision and before publishing it. On macOS and Linux, stage and rename relative to an open directory descriptor. Windows holds an open directory handle without delete sharing. Never replace an existing event. When another writer publishes first, compare its contents.
5. Check the folder again before acknowledging successfully verified pending publications in one SQLite update. Revisions saved concurrently remain queued unless verified by this pass. Only a clean pass advances the last successful sync timestamp. If a pass is interrupted, the next scan checks existing files again.

The directory checks address accidental replacement during synchronization. They cannot authenticate the provider or protect against someone who can forge a valid workspace marker. A detected collision requires manual repair. Do not delete an event just to silence an error.

## Local recovery and shutdown

Each folder selection or disconnection creates a new configuration generation, including when reconnecting the same folder. The worker checks this generation while scanning, before publication, and inside import and acknowledgement transactions. Results from an earlier selection cannot change the new selection’s status. A publication already completed in the previous folder stays there.

Backup, export, restore and disconnect use their own SQLite connections. They do not wait for a synchronization lock. Backup checks use the saved folder paths and the chosen destination without resolving the connected cloud folder. Destination ancestors are also checked for workspace markers, including after disconnect. SQLite writer contention and an unavailable backup destination can still delay recovery.

Shutdown signals the worker, wakes a sleeping thread and joins it, dropping the watcher and SQLite connection. An operating system call already blocked in a provider cannot be cancelled immediately. The app waits up to two seconds for worker completion on exit. Any outstanding publication is checked again at the next launch.

## Conflict rules

For each record, sort by revision and UUID. A root has revision one. A child must have the same record and kind as its known parents and revision one greater than their maximum. The current frontier contains all valid tips with no known successor. Clocks are for display and ordering the planner, never for choosing a winning edit.

For concurrent tips, track the original writers of each field through the revision graph. An automatic join that carries forward a uniquely determined value keeps its existing writers. Choosing between competing values creates a new write. Remove writes superseded by another causal descendant. Equal values agree. Independent fields combine. Different surviving values raise a conflict. A deletion concurrent with a live tip always requires review. Concurrent deletions remain deleted. Their independent changes combine for recovery, while conflicting contents require an explicit choice before restore. Unresolved conflicts retain full branch snapshots and appear in Settings. Displayed values during a conflict are provisional.

A normal edit references the frontier the editor observed. A stale form creates a branch from that original history. A resolution must match the exact current frontier and writes a child of all tips. A device that receives the resolution before its parents waits for the missing revisions. Rust recomputes deterministic UUIDs for journal dates, routine logs and chart positions on save and import. The review form displays these identity fields as read-only.

Manual merge drafts are stored in the webview per profile and record, separate from ordinary drafts. Drafts contain the reviewed revision IDs and edited fields. Untouched fields follow incoming revisions. A changed frontier requires another review. Remote resolution leaves a copy of the unsaved fields in Settings. Drafts are local, unencrypted and outside SQLite backups. A storage failure leaves the current draft in memory and displays a warning.

## Validation and limits

The tests in `src-tauri/src/tests.rs` and `src-tauri/src/tests/runtime.rs` use temporary SQLite databases and real filesystem operations. They exercise initial joining, independent fields, clock skew, same-field edits, stale forms, stale resolutions, unavailable and replaced folders, deletion versus edit, restart, duplicates, malformed JSON, interrupted staging, delayed parents, reconstruction, backup import, automatic worker publication and startup import, separate profiles, indexed history lookups and simultaneous writers to distinct and shared records. Frontend tests in `src/Editor.test.tsx` run with a mocked Tauri bridge and delayed IPC replies. They exercise editor closure, recovery, immutable identity fields, review after new revisions, simultaneous drafts, storage errors and draft isolation. Native regressions also cover delayed and invalid ancestry, divergent deletions, automatic joins, identity checks, competing file contents and replacement during publication.

Runtime regressions cover cursor updates, cache invalidation, periodic verification, concurrent saves during acknowledgement, a delayed folder, same-folder reconnection, backup path aliases, offline recovery, native watcher delivery alongside malformed files, and repeated shutdown. A missed notification during a failed pass also exercises the retry timer. Frontend tests cover subscription cleanup, delayed reads, missed notifications and combined conflict and sync indicators.

Compact sync regression tests in `src-tauri/src/tests/compact.rs` cover two separate replicas, offline conflicts, missing snapshots, wrong receipts, encrypted corruption, declined upgrades, late edits and rebuilding. For an optional migration rehearsal, set `BYTEDAY_LEGACY_SAMPLE` to a readable plaintext legacy folder and run the following command. Only copies in a temporary directory are migrated.

```sh
cargo test --locked --manifest-path src-tauri/Cargo.toml rehearse_plain_migration -- --ignored --nocapture
```

Run the opt-in legacy release benchmarks on an otherwise idle machine with local temporary storage. They create up to 100,000 JSON files with 1,000 logical records and verify reconstruction into a second database. They compare a full replay with the checkpoint result and report timings for both reads, 120 unchanged cursor checks, full and cached directory scans, an edit with its state update, publication and reconstruction. They exclude webview rendering and cloud transfer.

```sh
cargo test --release --locked --manifest-path src-tauri/Cargo.toml tests::benchmark -- --ignored --nocapture --test-threads=1
```

For physical-device validation, repeat this procedure separately with iCloud Drive, Google Drive, Dropbox and OneDrive. On two computers, create and join a disposable folder, pause both providers, change separate fields, resume transfer and compare both views. Repeat with conflicting titles and a deletion. Resolve on one computer, reopen both, and verify the same result. Also test a provider placeholder, offline launch and folder disconnection. See [release validation](RELEASE.md) for optional provider and OS credential tests.

History grows with every save. Startup, manual and periodic full verification still examine the entire folder. Long individual record histories increase edit cost. Packing reduces file count and preserves earlier contents. It does not provide secure erasure. Decoded events must fit within 4 MB. Encrypted JSON files can be larger due to encoding. Use a provider that supports local atomic publication and keep files downloaded. Filesystem availability, cloud delivery, and remote durability are separate concerns. A blocked filesystem call can delay background operations while local editing continues.

## Web Companion preview

The optional host uses the active desktop database and the existing sync worker. Pairing a browser never creates a second folder participant. The host calendar date and time zone determine Today, routine eligibility and report boundaries. With the page visible, the browser normally polls every ten seconds, also refreshing on focus and after a save. A saved change is committed on the desktop. Check Desktop sync separately for publication or folder errors.

After a lost response, use **Check and retry**. The desktop checks the operation receipt before repeating a change. Review a newer revision before applying edits. A conflict resolution must match all current versions. Use Settings to review versions or restore deleted records. Restore a deleted goal or routine before its child records. Each restoration adds an event.

Ordinary phone drafts and manual merge drafts live separately in memory on the host, scoped to that browser session. They can survive reloading the page once acknowledged. They expire with the session, including sign-out, revocation, stopping the host or switching workspaces. Journal edits and camera selections awaiting Save can be lost on reload. Browser storage retains only explicitly chosen presentation preferences. Session authentication uses a private cookie. These rules are separate from the desktop webview drafts above.

### Journal recovery

Up to three ordered photos per reflection are stored locally. A phone can view them through the desktop that holds them. Check a readable SQLite backup before moving to a new computer.

| Source | Event history and journal text | Local photo bytes | What happens on import |
| --- | --- | --- | --- |
| Synced folder, including encrypted and compact formats | Yes | No | Another desktop may display the same entry without its images. |
| Encrypted history backup | Yes | No | Supply its recovery key on the computer. Existing local photos stay in place. |
| Readable JSON export | Yes | No | Import merges events and keeps existing photos. |
| Readable SQLite backup | Yes | Yes, when present in that database | Review counts on the computer. Add missing sets, skip identical sets and explicitly keep or replace differing sets. A legacy backup without a photo table leaves local sets alone. |

Restore validates events and photo sets before committing them together. Restore does not transfer device permissions, pairing sessions, credentials or operation receipts. Deleting an entry retains its current local attachments for restoration. Removing or replacing individual images loses their former bytes unless a separate SQLite backup still holds them. Protect readable backups, which can also contain deleted records. Choose files on the host outside sync folders.

For a workspace change or restore, finish pending edits first. Sharing stops before the desktop applies the transition and can stay off even if the operation fails. Pair again after checking the active database. Stopping sharing or rebuilding without the feature leaves committed records and images available. Do not roll back the database to disable sharing.
