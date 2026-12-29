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
