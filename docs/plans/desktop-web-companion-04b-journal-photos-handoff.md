# Phase 4B — Journal and photos

Based on [PR #14](https://github.com/Mal-Jovi/ByteDay/pull/14) at `687d006`. Both roles can open active reflections and view their photos. Full planner can edit, rate, delete and undo. Today and Journal share the editor. Swipe or use the viewer buttons to move between images.

## Storage and concurrency

The browser compresses at most three images sequentially, starting at 1,600 pixels on the longest edge and targeting 200,000 bytes per file. HEIC uses native decoding first and a separate local worker from the pinned heic-to package if needed. No conversion service receives files. The host limits reflection requests to 1 MiB, decodes one batch at a time, checks dimensions and format, then verifies the journal revision and ordered attachment IDs inside the event and receipt transaction. Reads require a live session, a matching planner generation and a current attachment in an active journal. Photos stay in memory on the phone.

The desktop stores image bytes locally. Folder sync, encrypted history and JSON travel without those bytes. A readable SQLite backup includes photos. The native restore preview counts missing, identical and differing attachment sets. Missing sets are added. Identical ones stay in place. Choose whether to replace differing sets or keep local images. Cancellation aborts the import. Restoring closes sharing and requires pairing again. A deleted reflection retains its images. Removing or replacing a photo does not retain its previous bytes in event history.

## Evidence

- The native test `reflection_media_retry_stale_replacement_restore_and_folder_sync` covers three-photo writes, corrupt and oversized content, wrong format, stale replacement, cross-record IDs, committed retries, a second synced database without photos, soft deletion and fresh SQLite restore with ordered bytes. It checks an existing conflicting set is preserved without a decision.
- `npm run test:host` builds the companion and pairs disposable Chrome and Playwright WebKit profiles to a test-only native listener. Both imported a synthetic HEIC and two PNGs, updated text and rating, reopened after reload, viewed, replaced and removed photos, restored and signed out. Chromium pins the temporary certificate. WebKit accepts the isolated test certificate within a context restricted to that loopback origin.
- The editor retains unsaved input during a stale save and lets you review the latest entry. Unsaved camera selections do not survive closing the browser. The installed desktop must remain awake for saves.
- Physical iPhone camera, library orientation and Home Screen behavior remain unverified. Include them and the decoder distribution notices in release review. Production remains disabled.
