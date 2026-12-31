# Goal actions and other goals handoff

## Changes

Goals now places the grid shortcut before the goal name in both visual and keyboard order. Today and Progress keep their existing shortcut positions. Other goals and Goal actions are display names only, so saved records and sync identifiers remain valid.

The full Goal Grid lists all actions for the current goal in alphabetical area sections, even while a grid cell has focus. Only areas containing actions appear. Unnamed areas use the same area numbers as the grid. Both the grouped list and Area detail show earliest dates first, then undated actions. Checking off an action leaves it in date order.

## Verification

All 56 unit tests, 27 browser tests and three signing checks passed. Browser coverage includes the shortcut, editor labels, unnamed sections, date changes across years, completion counts and Area detail. Checked sample previews at 1210 and 840 pixels in light and dark mode. The production frontend and Mac debug builds succeeded. The running app was not restarted.

## Other goals date order

Other goals now sorts by target date on Goals, Goal Grid and Daily Plan. Dates run from earliest to latest, including across years. Entries with matching dates retain their existing order. Undated entries appear last. Changing a date updates the list immediately. The miniature grid previews above the list keep their original order.

The frontend and Mac debug builds passed, along with 56 unit tests, 28 browser tests and three signing checks. Checked the built Goals page in Chrome using sample dates. The native app was not restarted.
