# Routine Stats chart handoff

[Implementation plan](routine-stats-chart-controls.md) · [ByteDay PR #8](https://github.com/Mal-Jovi/ByteDay/pull/8)

## Phase 1 · Date ranges and changes

The Week view shows seven days ending today. Month shows individual days of a calendar month. Quarter groups days into seven-day intervals from the start of the calendar quarter, with a shorter final interval when needed. Year shows calendar months. Earlier periods are reachable with the previous and next buttons.

A tracked year starts with the routine’s start date, even if the user never checked it off that year. With the current year visible, series stop at the matching date. Hiding it makes completed historical years available through December. The top averages and comparison table always refer to today. Positive and negative differences have arrows and signed values. Missing and unchanged differences have neither.

## Phase 2 · Interaction and motion

The chart keeps at least one year visible. Use the keyboard to toggle years, change the period and inspect the bars. The outgoing chart is inert during the 260 ms fade. Reduced motion skips the fade. No storage changes or new dependencies were needed.

## Phase 3 · Verification

The production build, 54 unit tests, 24 Chrome tests and three signing checks passed locally. Browser checks cover filtering, accessible chart values, rapid changes and reduced motion. Light and dark sample previews included a three-year comparison. Layout checks covered 320, 768, 840, 1024, 1210 and 1440 pixels.

Native macOS and Windows packaging runs in GitHub Actions. Native WebView motion was not inspected locally.
