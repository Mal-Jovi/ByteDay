# Goal actions and other goals handoff

## Changes

Goals now places the grid shortcut before the goal name in both visual and keyboard order. Today and Progress keep their existing shortcut positions. Other goals and Goal actions are display names only, so saved records and sync identifiers remain valid.

The full Goal Grid lists all actions for the current goal in alphabetical area sections, even while a grid cell has focus. Only areas containing actions appear. Unnamed areas use the same area numbers as the grid. Both the grouped list and Area detail show earliest dates first, then undated actions. Checking off an action leaves it in date order.

## Verification

All 56 unit tests, 27 browser tests and three signing checks passed. Browser coverage includes the shortcut, editor labels, unnamed sections, date changes across years, completion counts and Area detail. Checked sample previews at 1210 and 840 pixels in light and dark mode. The production frontend and Mac debug builds succeeded. The running app was not restarted.
