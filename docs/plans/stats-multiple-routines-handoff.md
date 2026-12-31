# Multi-routine Stats handoff

## Behavior

The compact dropdown beside Consistency stays open for multiple selections. At least one routine remains selected. Escape closes the menu and returns focus to the trigger. The selection lasts while the app is open. A Progress shortcut replaces that selection with the requested routine.

Stats opens with a line chart. The bar chart remains available in the same toolbar. When comparing routines, colors distinguish routines and dashed lines show prior years. Points with no eligible days create gaps. The chart and comparison table share period and year choices, and the top summary keeps separate year-to-date metrics for each routine.

## Verification

The production frontend and macOS debug app built successfully. All 56 unit tests, 26 browser tests and three signing checks passed. The four Stats and Progress browser tests passed again after final layout adjustments. Checked Chrome previews with sample histories in both appearances, including compact widths. The native app was rebuilt without relaunching it.
