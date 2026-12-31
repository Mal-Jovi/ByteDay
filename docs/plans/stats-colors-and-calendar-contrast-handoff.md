# Stats colors and calendar contrast handoff

[Implementation plan](stats-colors-and-calendar-contrast.md) · [PR #8](https://github.com/Mal-Jovi/ByteDay/pull/8)

## Chart

Evergreen uses softer greens for the current year. The previous year uses a pastel gray across palettes. Chart-specific color variables keep bars, legend and year toggles in sync without changing app text or other accents.

## Calendar

The seven-day strip and year grid use a stronger fill and a one-pixel inset edge for unfilled days. The two outer meters in the collapsed pill use the same treatment. The middle month grid and week meter, elapsed squares and today marker retain their original colors.

## Verification

Chrome measurements across seven palettes in both appearances showed increased fill contrast in all 14 combinations. The minimum contrast ratio between the new edge and the panel was 3.17 to 1. Weekday text on the new fill measured at least 5.12 to 1. Chart swatches matched the bars in all 14 combinations.

The frontend and macOS debug builds, 55 unit tests, 25 Playwright tests and three signing checks passed. Visual comparisons used sample data in Chrome. Native WebView colors were not separately inspected.

## Evergreen refinement

The green series now uses `#67c29b` in light mode and `#84d1af` in dark mode. Saturation increased by about eight percentage points at the same HSL lightness. The gray series is unchanged. Both Chrome previews were inspected and the calendar images matched the earlier captures byte for byte. The frontend build, 55 unit tests and macOS debug build passed.

## Stronger green and period-aware comparisons

The final Evergreen colors are `#56d39d` in light mode and `#76dfb1` in dark mode, a further increase of about 16 HSL saturation points. The gray series and calendar are unchanged.

The comparison table follows the selected chart period, paging and visible years. Each row uses the chart’s check-ins and eligible days for one year. Change is the second column. The last two columns name the selected and previous week, month, quarter or year. This replaces the earlier fixed set of rows. In-progress intervals compare through the equivalent calendar date. Earlier complete periods compare in full. The averages at the top still cover this year through today.

The production frontend and macOS debug builds passed, as did 56 unit tests, 25 browser tests and three signing checks. The three Stats and Progress browser tests passed again after adding period labels for narrow windows. Inspected sample previews in both appearances, including a compact comparison table. The rebuilt native app was not relaunched.
