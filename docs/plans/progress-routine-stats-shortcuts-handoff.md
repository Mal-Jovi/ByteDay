# Progress shortcuts and Stats percentage handoff

[Implementation plan](progress-routine-stats-shortcuts.md) · [ByteDay PR #8](https://github.com/Mal-Jovi/ByteDay/pull/8)

## Navigation and layout

Weekly Progress rows have a ChartLine button in their final column. The chosen routine ID stays in app state, separate from the saved goal. The sidebar and the shortcut share a single Stats view. Routines with unresolved conflicts have a disabled shortcut. The picker is about 215 pixels wide at the default desktop size.

## Change calculation

The arrow labels now show relative changes. Moving from 40% to 60% displays +50%. An increase from zero displays “From 0%” with an up arrow. A drop to zero displays −100%. Missing and unchanged comparisons retain their existing states.

## Verification

The frontend build, 55 unit tests, 25 Playwright tests, three signing checks and the local macOS debug build passed. In Chrome, the row shortcuts opened the intended routines by mouse and keyboard without changing the selected goal. The weekly table fit the 840-pixel minimum desktop width. Native UI interaction was not retested.
