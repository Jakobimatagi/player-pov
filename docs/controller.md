# Watching plays with a game controller

Pair an Xbox, PlayStation or Switch controller in the phone or computer's Bluetooth settings,
open a play, and press any button. Browsers hide a controller from the page until a button is
pressed on it. The controller button at the top right of the viewer shows the map, with the
names printed on the controller in use.

| Control               | 3D viewer                                    | Film clip on the chart page |
| --------------------- | -------------------------------------------- | --------------------------- |
| Left stick            | Move your player                             |                             |
| Right stick           | Look around (POV), orbit, or zoom from above |                             |
| A                     | Play or pause                                | Play or pause               |
| X                     | Replay from the start                        | Replay from the start       |
| B                     | Back to the drawn route                      |                             |
| Y                     | Change camera                                |                             |
| LT / RT               | Hold to rewind / fast forward                | The same                    |
| LB / RB               | Previous / next play                         | Previous / next clip        |
| D-pad left / right    | Step 0.1 s                                   | Step one frame              |
| D-pad up / down       | Next teammate / nearest opponent             |                             |
| Left stick click/View | Slow motion                                  | Slow motion                 |
| Right stick click     | Look straight ahead                          |                             |
| Menu                  | Show or hide the map                         |                             |

## How it fits together

- `src/input/pad.ts` turns any controller into one reading: layout, dead zone, worn sticks.
- `src/input/padHub.ts` is the one poll loop. It runs only while a controller is on and a page
  listens. It also counts as activity, so study time and the session timeout see it.
- `src/play/freeRun.ts` is the player run by hand. His run is kept by play time, so rewind and
  replay read it back. The other 21 players stay on the drawn play. A throw still goes to its
  drawn spot, so a hand-run receiver has to be there to catch it.
- `src/scene/RunDriver.tsx` reads the sticks between the clock and the players.
- `src/viewer/usePlayPad.ts` and `src/chart/clipPad.ts` hold what the buttons do.
- `src/play/playOrder.ts` remembers the list a play was opened from, for next and previous.

## Known limits

- iPad Safari in full screen may not report the bumpers and triggers (WebKit bug 311151).
- A video can't play backward, so rewinding a clip steps through its pictures.
