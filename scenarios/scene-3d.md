# 3D scene

The field is geometry, not a texture. Open http://127.0.0.1:5173 after `npm run dev`. The sample play must load.

## Scenario 1 — Yard lines and numbers stay sharp

**Preconditions:** WebGL available.

**Steps:**

1. Open http://127.0.0.1:5173/?dpr is not required. In DevTools, set device pixel ratio emulation to 0.75, or append nothing and inspect the canvas `data-dpr` only as a cap. Reload at a narrow window so the field fills the view.

**Expected:**

- The sky is light blue, deeper overhead.
- Grass is green with alternating mow stripes, and shows blades near the camera.
- It looks like a small high school field: a rust-colored running track, aluminum bleachers on both sides, light poles, team benches, a scoreboard, a brick school, and trees and hills behind. The home bleachers are longer and have a press box. The seats are partly full. Nothing carries a team or sponsor name.
- In POV, looking fully left or right shows no gap or bare edge.
- White yard lines, hash marks, and block numbers are crisp edges, not a blurred texture.
- Yellow goalposts stand on both goal lines.

## Scenario 2 — NCAA hashes

**Steps:**

1. Open http://127.0.0.1:5173/?hash=ncaa .
2. Compare the hash marks with http://127.0.0.1:5173/ .

**Expected:**

- The hash marks sit farther from the sidelines than the NFHS default.
- The unit test `tests/field.test.ts` expects NFHS y = 17.78 and 35.56, and NCAA y = 20 and 33.33.

## Scenario 3 — Ball spot on the 25

**Steps:**

1. Open http://127.0.0.1:5173/?spot=1 .

**Expected:**

- A red sphere sits on the near hash side of midfield, on the 25-yard line (field x = 35, y = 26.67), which is world x = −25 and z ≈ 0.

## Scenario 4 — Triangle budget

The budget was 6,000 triangles and 10 meshes while players were eight blocks. It was raised on purpose in December 2026 for the football-player bodies, their shadows, the high school field around them and the helmet.

**Steps:**

1. Run `npx vitest run tests/field.test.ts tests/budget.test.ts`.

**Expected:**

- Grass is 48 triangles. Markings, including goalposts, are at or under 6,000 triangles.
- The whole scene stays at or under 70,000 triangles at full detail (L0 and L1) and 30,000 on L2 and L3.
- A player is at most 1,900 triangles, or 850 in the light version.
- POV is at most 16 draw calls. Broadcast is at most 13.

## Scenario 5 — Twenty-two players at the snap

**Preconditions:** The sample play has loaded.

**Steps:**

1. Open http://127.0.0.1:5173/ .

**Expected:**

- 22 football players stand on the formation at the snap: helmet and facemask, shoulder pads, jersey, pants, socks and gloves.
- Linemen are in a two-point stance, chest up. The center bends to the ball on the turf. Receivers stagger their feet, and corners and safeties sit low.
- Offense wears a `#b40c28` jersey. Defense wears `#f2f2f2`.
- Every player has one shadow on the turf, on the same side. Overlapping shadows do not get darker.
- There are no three.js lights. The sun is worked out in the materials (`src/scene/lighting.ts`).

## Scenario 6 — Jersey numbers from the sideline

**Steps:**

1. Look at the formation from the sideline camera (the default frame, south of the field).

**Expected:**

- Numbers are on the chest, the back and both shoulder pads. Offense wears white numbers and defense wears dark ones.
- 16 reads 16, not 91.
- Numbers are one draw call for every player, and move with the jersey they are on.

## Scenario 7 — Swap the player visual

**Steps:**

1. Read `src/scene/Players.tsx`.

**Expected:**

- It takes a `PlayerVisual` and does not import `BoxGeometry` or a body material.
- Passing a different visual is the only change required to swap the art.

## Scenario 8 — The ball follows the sample

**Preconditions:** Dev server running. WebGL available.

**Steps:**

1. Open http://127.0.0.1:5173/ .
2. Run `npx vitest run tests/ball.test.ts`.

**Expected:**

- A tan football with two white stripes is on the field with the players. It is one mesh, at most 240 triangles.
- Before the snap it lies on the turf under the center's hand.
- At the snap the ball leaves the center and arrives at the quarterback.
- While the quarterback carries it, the ball stays at his hand (0.35 yd forward, 1.1 yd up) and moves with his velocity.
- The quarterback cocks his arm with the ball in his hand, and the ball spirals after he lets go.
- The throw leaves the quarterback at 2.0 s, peaks halfway by the apex (3 yd) above the straight line between the hands, and is in H's hand at 2.9 s.
- Before t = 0 and after the play ends, the ball holds still at the first and last hand positions.
- Players are sampled once per frame, so facing is not smoothed twice.

## Scenario 9 — Unlit daylight

**Steps:**

1. Open http://127.0.0.1:5173/?perf=1 .
2. Read `src/scene/Field.tsx`.

**Expected:**

- The horizon stays the theme's light blue (`#cfe3f5`). The grass stays green. The ball stays tan.
- `Field.tsx` has no light, and the renderer's shadow map stays off.

## Scenario 10 — Running follows the play clock

**Steps:**

1. Play the sample at 1×, then at 0.25×.
2. Pause, and drag the scrubber back and forth over the same moment.
3. Run `npx vitest run tests/athlete.test.ts`.

**Expected:**

- Legs and arms swing with the distance run. At 0.25× the stride is the same, only slower.
- The same time always shows the same stride. A paused play holds still.
- Defenders backpedal with their legs going backward, and linemen keep a low base with their hands on the man across from them.
- Feet stay on the turf.
- Top-down hides the bleachers, trees and the shadows, and keeps the plain chart.
