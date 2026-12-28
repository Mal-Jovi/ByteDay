# Routine Stats chart controls

Build on the Stats page in ByteDay PR #8. Keep the existing daily eligibility rules, averages and comparisons. No stored data changes are needed.

## 1. Date ranges and comparisons

- Add Week, Month, Quarter and Year to the chart. Show daily bars for Week and Month, weekly bars for Quarter and monthly bars for Year.
- Let people toggle tracked calendar years independently. Keep at least one year visible. Show the current and prior year by default when the routine has more than a year of history.
- Use local calendar dates, handle leap years and leave untracked days out of denominators. Keep the summary and comparison table anchored to today.
- Add directional arrows beside signed percentage-point changes. Leave zero changes and unavailable comparisons neutral.

## 2. Interaction and motion

- Give each visible series a labeled control and a readout with its check-in count. Support keyboard inspection and compact windows.
- Crossfade the chart on range, year and routine changes. Keep the controls stable, remove outgoing content from focus and accessibility navigation, and honor reduced motion.

## 3. Verification and handoff

- Test calendar boundaries, tracked years, comparisons, keyboard controls, rapid changes, reduced motion and layout.
- Run the build and test suites, inspect light and dark previews and update the existing pull request. Record results in [the handoff](routine-stats-chart-controls-handoff.md).
