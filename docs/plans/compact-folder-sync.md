# Compact folder sync

## Goals

Keep the local save and conflict model. Reduce the number of cloud objects without discarding a single revision, deletion or parent link. Support old folders until the owner deliberately upgrades. Protect a sleeping computer's unpublished edits.

## Rollout

1. Ship support for both formats. Create new folders in compact format. Existing folders keep their current protocol until the owner chooses **Upgrade sync** in the one-time update dialog after updating all computers. Remember a decline for the current connection. Show migration progress only while it is needed.
2. Reserve the selected workspace generation. Run a full legacy reconciliation, verify the history, make a private SQLite recovery copy and write a bounded, immutable snapshot. Read it back before atomically switching the marker. Old apps must reject that marker.
3. Each installation backs up its own SQLite state before adopting the snapshot. Merge by revision ID, publish missing edits and verify the result before issuing a receipt tied to the exact snapshot. Only retire a canonical JSON whose parsed payload matches the verified snapshot, once all original writers have issued receipts. Retain unknown files, late changes and provider copies.
4. Batch saves on the background worker. Each device extends only its own current pack in a checked atomic replacement. Seal full packs as immutable history and open a new one. Never overwrite another device's edits or prune SQLite.
5. Exercise migration, interrupted delivery, missing devices, encrypted folders, overlapping edits, corrupt data, worker restart, and reconstruction in fresh profiles. Rehearse on a disposable copy of the real folder. Keep private test data outside Git.

## Release checks

Verify on macOS and Windows with disposable, independently replicated Google Drive folders. Measure provider latency separately from local file counts. Publish a release only after review. Upgrade both machines before enabling compact mode. Do not roll one installation back to the old folder protocol.
