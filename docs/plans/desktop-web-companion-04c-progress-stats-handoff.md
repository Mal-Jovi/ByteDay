# Web Companion 4C · Progress and Stats

Desktop baseline [7e04a93, PR #8](https://github.com/Mal-Jovi/ByteDay/pull/8). Both routes now use StatsReport, ProgressTables, RoutineTrend, TrendPlot, history and routineStats. The phone uses the host day and the complete planner projection. A narrow layout and point selector supplement direct chart interaction. Reporting periods and routine choices stay in memory on navigation.

## Evidence

- The frontend suite passed 71 tests including the companion projection parity fixture. Shared scoring covers missing days, conflict exclusions, leap days, time zones, partial periods and zero baselines.
- All 35 Chrome scenarios passed after installing the locked dependencies in the test checkout. The desktop scenarios exercise chart ranges, comparison and keyboard access. The phone scenario corrects history, checks totals and returns from Stats.
- Run `npm run test:host` for the paired HTTPS trace in scripts/check-companion.mjs. Chrome and WebKit both created a routine, checked it in Progress, opened its own Stats, verified 1 of 1 days, selected Week and returned with Back to the checked day. This used an isolated native host. The clock, media and network were local test fixtures.

## Remaining checks

Phase 4D connects review links to individual conflicts. Check touch and large text on physical devices, an overnight date change, long histories and both installed desktop platforms in phase 5. Production sharing remains disabled.
