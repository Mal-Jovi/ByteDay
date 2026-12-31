# Goals preview handoff

Goals now lists the miniature grids from Today with their names and action counts. The entire preview opens its Goal Grid. The label identifies the active grid shown on Today, other goal grids and completed grids. A separate pencil lets users edit the name, date, notes or completion status. It appears on hover and keyboard focus, and stays visible on touch devices.

Other goals, the empty state and progress rows on Today and Progress retain their existing behavior. No storage changes were needed.

The production frontend and Mac debug builds passed, along with 56 unit tests, 27 browser tests and three signing checks. Browser checks covered grid and name clicks, opening with Enter, keyboard editing, the selected grid and miniature completion states. Reviewed Chrome previews in both appearances and checked long titles at 320 pixels. The Mac app was rebuilt without restarting it.
