# Phase 3 — Read-only phone companion and Today

Based on [Phase 2, PR #11](https://github.com/Mal-Jovi/ByteDay/pull/11) at `19899aa`. The companion remains an opt-in build feature. Both roles can now read the active desktop planner, including private journal text and the photos stored on that desktop. Neither role can mutate records. Restarting the host requires fresh approval.

Use a disposable planner and follow the [private pairing setup](desktop-web-companion-02-pairing-handoff.md#private-setup-on-macos-or-windows). The pairing-only description there applies to Phase 2. With no HTTPS origin, the loopback preview serves just the welcome screen and its assets.

## Phone coverage

- Today shares the desktop agenda, routine eligibility, goal counts, active grid preview and palette artwork. Due work includes overdue tasks completed on the desktop day. Conflicts are flagged for desktop review. The reflection opens Journal and shows the day's local photo strip.
- Daily Plan covers each task group, routines and other goals. Goals opens read-only areas and actions. Journal supports date selection, ratings, prompts, photos and paged history.
- More opens seven-day Progress, per-routine year-to-date Stats with monthly rates and Settings with sync status, palette and sign-out. These are read-only summaries. The integrated desktop history and Stats functions calculate the rates. The full report controls and comparisons belong to Phase 4C.
- The browser follows system appearance. Palette and navigation selections live in memory. Back uses a numeric history index. The manifest and icon support standalone launch. There is no offline planner, service worker, local draft storage or preview fallback.

## HTTP inventory

Public GET and HEAD serve only the shell, two compiled dependencies, manifest and icon. The [Phase 2 pairing and session routes](desktop-web-companion-02-pairing-handoff.md#session-boundaries) still apply. New GET routes under `/api/v1/` require the expected host, custom header and a live session. A supplied Origin must match. The server rechecks the session after a read. SQLite opens read-only and the workspace generation is checked in the transaction. The existing desktop sync worker remains the only sync engine.

| Route | Result |
| --- | --- |
| `planner` with optional `since` | Host day, role, safe sync phase, pending count, compact status, generation-bound cursor, reset, changes and next offset. Each live record includes the allowed fields for its kind, creation order, revision token and conflict flag. Journal rows carry only date and rating. Deletions on incremental reads carry only a removed ID. |
| `journal?date=YYYY-MM-DD` | Current reflection fields, conflict flag and local photo count, or null for absent or deleted entries. |
| `journal` with optional `before=YYYY-MM-DD` | Up to 20 reflections newest first and the exclusive date for the next page. |
| `photos?date=YYYY-MM-DD` | Up to three desktop attachments for an active journal entry. No deleted photo recovery or cross-desktop image replication. |

The planner client keeps the original `since` for continuations, adds `at` with the first page's cursor and sends the returned `next` as `offset`. Journal and photo reads use the same `at`. A changed snapshot returns 409 and triggers a refresh. An expired cursor resets the dataset. A changed workspace invalidates access. Planner pages target 256 KiB or 1,000 records, whichever comes first, with whole records allowed to cross the byte target. Continuations reread the snapshot, so large cold histories can cost additional CPU. Only complete results are published.

Visible browsers refresh about every ten seconds and on focus, reconnect or return. The server supplies the day and sync state even on empty deltas. Failure blocks the view and retries with backoff. Hiding masks the planner and cancels browser reads. Resume revalidates the session and reloads. Sign-out, detected expiry or revocation clears the mounted planner. Already delivered data cannot be recalled. Revocation is detected on the next protected request.

## Verification

- [Native fixtures](../../src-tauri/src/companion/tests.rs) exercise both roles, missing and revoked approval, field filtering, deleted photos, stale boundaries, imported changes, conflicts and folder compaction. The read path uses the same SQLite snapshot, checkpoint and changed events as the desktop. The reader never stores a checkpoint.
- With 3,650 synthetic checks, four uncompressed JSON responses measured 242,073, 243,183, 243,183 and 158,133 bytes. Total 886,572 bytes, unchanged delta 185 bytes, single new routine 391 bytes. These are body sizes on a local fixture, excluding assets, headers, journal text and images.
- [Shared selector and merge tests](../../src/agenda.test.ts) cover missing dates, future routines, overdue completions, disputed work, resets and inconsistent pages. [Browser fixtures](../../e2e/companion.pw.ts) cover pairing, phone navigation, host date rollover with the browser in Auckland time, removal, photos, privacy and reconnect. The normal preview retains its independent storage tests.
- An isolated packaged macOS debug app served two Chrome profiles through a temporary localhost HTTPS proxy. Matching codes, independent approval, denial, reload, sign-out, revocation, re-pair and revoke-all passed. Automated accessibility checks found no issues on the request screen and Today. Manual layout checks used 320 and 390 CSS pixels. No live Tailscale settings were changed.
- Still to verify on devices are Tailscale Serve over Wi-Fi and cellular, physical Safari and Home Screen, VoiceOver, desktop sleep and wake, real travel and DST transitions, and interactive Windows approval. Use a test profile until these checks pass.

## Next step

Phase 4 adds editing to Today and Daily Plan. Require Full planner, fresh authorization and CSRF checks, validated typed operations, stale revision handling, idempotent retries and desktop refresh. Test simultaneous desktop and phone changes before enabling writes. Goal editing, journal uploads and recovery, detailed reports and host administration remain in their respective later phases.
