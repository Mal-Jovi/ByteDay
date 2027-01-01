# Phase 4A — Goals and Goal Grid on the phone

This builds on [Phase 4 editing](desktop-web-companion-04-edits-handoff.md) and [PR #13](https://github.com/Mal-Jovi/ByteDay/pull/13) at `216a9c1`. The companion remains opt-in. Use the [private pairing guide](desktop-web-companion-02-pairing-handoff.md#private-setup-on-macos-or-windows) with a disposable planner.

## Using a grid

1. With **Full planner** access, open **Goals** and create a goal. Set a target date and notes if useful. Tap its preview to open the grid. Today and Progress also open the grid.
2. Pick one of eight areas around the goal. Name the area, add notes and tap **Add action** for the first empty position. Tap a numbered empty action to choose a specific position instead. Check or uncheck an action to complete or reopen it.
3. Tap **Full grid** to scroll through the entire chart. The two labels for each area edit the same record. Arrow keys move between cells, Home and End move within a row, Control or Command with Home or End moves to a corner, Enter edits and Escape returns to the goal.
4. **New other goal** in a grid starts a linked milestone. Daily Plan and Goals also offer an unlinked starting point. The linked goal picker works on tasks, routines and milestones.
5. Clearing an area removes its name and notes while keeping its actions. Deleting a goal hides its grid and leaves linked records intact. Use **Undo deletion** for the most recent deletion while the control is available. Existing links to unavailable goals may be kept, changed or cleared.

**View only** can browse both layouts. Review conflicting records on the desktop. A changed parent requires reviewing the grid and reopening the cell. Edits use the existing session draft, save and retry behavior.

## Comparing the two layouts

This sample has eight completed actions out of 16 planned, occupying 16 of 64 available slots. Both counts exclude conflicted actions. The slot meter always uses 64 as its denominator.

[Desktop overview](companion-04a/grid-desktop.png) · [Phone area selector](companion-04a/grid-detail.png) · [Phone overview centered on the goal](companion-04a/grid-phone.png)

## Identity and sync

The [shared slot fixture](../../src/gridSlots.fixture.json) covers all 72 non-goal records. Both clients use the same grid component and URL-namespace UUID v5 names, `area/{goal}/{slot}` and `step/{goal}/{area}-{cell}`. Each coordinate excludes 4. The writer validates the supplied identity, parent goal, optional parent area and target revisions in the same transaction as the event write.

A Full planner snapshot includes only the removed ID and slot revision for cleared grid records. This lets a newly loaded browser reuse the exact slot without inheriting text, dates or completion state. A competing edit cannot redirect the write to another slot. The existing desktop event format, folder reconciliation and local receipts are unchanged.

## Verification and follow-up

- Native tests exercise all 64 steps, eight completions, two editing sessions, read-only access, reusing cleared positions, stale parent changes, linked record preservation, desktop edits and a conflict imported from a second folder-sync database.
- Browser tests exercise the two mirrored labels, editor focus, goal switching, Back from Today and Progress, date changes, deletion and restoration, a full grid with long names, all 81 keyboard positions and conflict counts at portrait and landscape widths.
- A packaged Mac test build paired with Chrome over local HTTPS using a disposable planner. Mirrored edits, a second save after reusing a slot, restoration with a linked milestone, reload and sign-out passed. The local test listener was stopped.
- Automated accessibility checks cover the area selector, full grid and editor. Keep iPhone Safari, VoiceOver, private-network access and a real Windows host in the combined device pass after the remaining phases.
- Phase 4B covers journal and photo editing. This phase leaves journal and photo access read-only.
