# Football players and the helmet view

Players are football players drawn by `athleteVisual` through `PlayerVisual`. In POV the camera looks out of a helmet: a curved steel facemask, a padded brow, and the player's own gloves. There is no visor. The sampler, hop order and picking are as they were.

The viewer shell still follows `scenarios/responsive.md` scenario 1.

## Scenario 1 — The helmet is on only in POV

**Preconditions:** http://127.0.0.1:5173 is open.

**Steps:**

1. Press `1` or double-tap a player so the mode is POV.
2. Press `2` to return to Broadcast.
3. Click a player while the helmet is on.

**Expected:**

- In POV two bars curve over the top, one bent bar runs down each side, and one bar curves along the bottom with two uprights under it. A dark pad sits over the brow.
- Nothing is tinted and nothing reflects over the picture.
- The mask slides down in about 0.3 s, and off again in Broadcast.
- The middle of the picture is clear: no bar crosses the space where the players across from you stand.
- Clicks and taps land on the players. The mask does not take them.
- No player ever pokes through the mask, however close he is.

## Scenario 2 — It fits any screen

**Steps:**

1. In POV, set the window to 1366×768, 390×844 and 844×390.
2. Run `npx vitest run tests/helmet.test.ts`.

**Expected:**

- The bars stay near the edges at every size, and are thinner on a phone held upright.
- An upright phone shows a squarer opening, not one stretched the height of the screen.

## Scenario 3 — Head movement

**Preconditions:** POV on a receiver.

**Steps:**

1. Play the sample at 1×, then at 0.25×.
2. Pause in the middle of the route.
3. Turn on **Reduce motion** in the system settings and play it again.

**Expected:**

- The view bobs with his steps, never more than 0.06 yd, and tips into a cut, never more than about 6°.
- Paused, the view holds still.
- With **Reduce motion** on, the view stays level and the helmet appears at once.
- At the snap, before anyone moves, the view is level.

## Scenario 4 — The player's own hands

**Steps:**

1. In POV on a receiver, play the route.
2. In POV on H, scrub to just before the catch.
3. Drag down to look at the turf.

**Expected:**

- A glove swings into the bottom of the picture with each stride.
- Both hands come up as the ball arrives.
- The hands stay with the body when the head turns.
- The player's shadow is on the turf.

## Scenario 5 — Slower phones

**Steps:**

1. In DevTools set `sessionStorage['pov.quality'] = '3'` and reload.

**Expected:**

- Players switch to a lighter body and shadows go away. Numbers, the ball, the lines and the facemask stay.
