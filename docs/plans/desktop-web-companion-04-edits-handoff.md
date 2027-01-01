# Phase 4 — Daily Plan and phone editing

Based on [Phase 3, PR #12](https://github.com/Mal-Jovi/ByteDay/pull/12) at `7c228ae`. Web Companion remains an opt-in build. Use the [private setup](desktop-web-companion-02-pairing-handoff.md#private-setup-on-macos-or-windows) with a disposable planner. Native approval now describes the current permissions.

## What works

- **View only** retains the [Phase 3 read path](desktop-web-companion-03-today-handoff.md), including private journal entries and local attachments.
- **Full planner** adds tasks and routines on Today and Daily Plan, plus Other goals on Daily Plan. Tap a name to edit it or the checkbox to complete or reopen it. Use the date field, Today or Clear date to reschedule. Notes and goal links travel with the record. New tasks default to the displayed desktop day. The desktop assigns routine start dates and task completion dates at commit.
- **Progress** supports individual routine checks on eligible dates. A routine definition and its daily check are separate records. Changes refresh the canonical planner, so reports use the same underlying events as the desktop.
- **Done** drains autosave. Back and Escape attempt the same close. Discard and deletion ask for confirmation. Discard only removes unsaved changes. Undo deletion restores the most recently deleted record while the undo control is available. Saved on desktop means SQLite committed. Settings shows folder sync independently.

## API and concurrency

The four new routes are JSON POSTs under `/api/v1/`. All require the configured Host and Origin, `X-ByteDay: 1`, the host session cookie, Full planner and session-bound `X-CSRF-Token`. The body limit is 128 KiB. The existing pairing routes keep their smaller limit. Native administration stays on the desktop.

| Route | Body and result |
| --- | --- |
| `mutate` | A UUID v4 operation and a typed change. Returns the record ID and revision after commit. |
| `receipt` | The identical command. Returns the committed result or null. A different payload under the same operation ID is rejected. |
| `draft` | A save command with an editor UUID. The host holds up to eight ordinary drafts per browser session. |
| `drafts` | An empty object lists that session's drafts. An optional discard UUID removes one editor's draft. |

A new task request looks like this.

```json
{
  "operation": "c91a7a6a-b273-40c6-a491-a29093e3d1ec",
  "change": {
    "type": "save",
    "editor": "d8d15077-0834-4da0-b550-8e4cd64a79ee",
    "id": "709fc8c7-e1ea-413a-936b-6b81d6b9f0ea",
    "kind": "task",
    "expected": null,
    "title": "Walk",
    "notes": "",
    "date": "2026-03-08",
    "goal": null
  }
}
```

- Save uses a stable record ID, with null for expected absence or the last observed revision for edits. Complete and check specify a boolean. Delete and restore require a revision. Check includes the observed routine revision, date and expected check revision or absence. Rust derives the canonical UUID v5 and validates the parent and eligibility inside the writer transaction.
- The transaction reserves the SQLite writer, checks the current workspace generation, validates records and links and uses the same event writer as desktop saves. A final authorization check serializes commit with revocation, sign-out and stop. A competing desktop form retains its original history semantics.
- A 409 with `{"error":"stale"}` means a precondition changed. Review the current record before explicitly reapplying edits. A 409 with `{"error":"conflict"}` means stored history needs review on desktop. Other 409 reasons include `goal` and `operation`. Missing access returns 401 or 403, bad shapes 400, oversize requests 413, invalid values 422 and unavailable storage 503.
- The local receipts table is created on demand. Generation, operation ID, normalized change digest, record ID, event ID and save time are committed atomically. No draft text or attachment bytes are stored in receipts. Successful new writes clean up receipts older than 30 days. Stable IDs and version checks remain after cleanup. Folder imports use the event log only. A raw SQLite backup may include the local table.
- A new commit wakes the existing worker and emits the desktop change notification even for local-only planners. A lost response triggers a receipt check and canonical refresh. An unconfirmed retry reuses the original operation ID. The host never silently rebases a stale edit.

## Recovery and validation

The editor keeps newer typing while an older save finishes. Acknowledged drafts live in the host's session memory, separate from desktop drafts and backups. Saving the corresponding operation, discarding, ending access or stopping the host clears them. Reload offers recovery while the same approved session is alive. Hidden or offline views are masked. Text that has not reached the host can be lost if the page is discarded. Browser storage is unused.

- [Native tests](../../src-tauri/src/companion/tests.rs) cover simultaneous requests, one event for duplicate creation, two competing phones, one stale response, a separate desktop conflict, session and CSRF isolation, revocation under SQLite contention, local notification without polling, receipt replay after host restart, deletion and restoration, and a linked milestone reaching another desktop without the receipt table.
- [Client fixtures](../../src/companionEdits.test.ts) and [browser cases](../../e2e/companion.pw.ts) cover canonical check IDs, host dates, connection loss before and after commit, input during autosave, review and reapply, Back and draft recovery.
- A packaged Mac debug app with a separate test profile and temporary local HTTPS proxy accepted synthetic edits from Chrome. The task appeared on desktop. Completion, date clearing, reopening, deletion, undo, routine check-ins from Daily Plan and Progress, and sign-out passed. The editor had no automated accessibility findings. The test listener was stopped. No live Tailscale configuration changed.
- Combined physical validation is deferred until the remaining phases are complete. Include iPhone Safari and Home Screen, Wi-Fi and cellular, live Serve, Mac and Windows interaction, VoiceOver, keyboard and date controls, sleep and wake, and revoked access during an edit. No historical application binary was run against the additive schema.

## Next phases

Phase 4A adds goal, area and grid action editing. Extend the typed commands with deterministic slot IDs and parent preconditions. Phase 4B adds journal and photo changes with attachment preconditions. Phase 4C expands reporting and Phase 4D adds recovery and conflict resolution. Keep view-only permission tests for every new operation.
