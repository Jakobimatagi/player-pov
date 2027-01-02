# Real clip checks (#100, #101, #102, #106)

The "done when" checks of the film-to-play issues, run on 2026-12-06 against one real Hudl game (Wide angle, 1920×1080, 30 fps). The film belongs to a real team and is not in the repo; no frames from it are committed. Detection timings for #101 are in [`perf.md`](perf.md#player-detection-issue-101).

| Issue | Check                                                          | Result                                              | Met?                    |
| ----- | -------------------------------------------------------------- | --------------------------------------------------- | ----------------------- |
| #100  | Projected yard lines sit on the painted ones at the snap frame | On the paint, within about 5–15 px (0.1–0.3 yd)     | Met                     |
| #101  | 8 s clip under 15 s on WebGPU, no long task over 100 ms        | 2.1–2.5 s, no long tasks; WASM 46 s                 | Met                     |
| #102  | Fewer than 3 manual fixes per skill player, over 10 clips      | 4.3 per player on 3 clips (a lower bound)           | Not met (3 of 10 clips) |
| #106  | Median taps per play at least halved                           | By hand 22 and 38; tracked plays could not be saved | Not met                 |

Machine: Apple M3 Pro laptop, the Claude desktop app's built-in Chromium 156 pane with WebGPU, local Supabase stack, `yolox_s.onnx` fetched with `npm run fetch-model`.

## Getting the film in

The game came in two forms:

- **The Hudl zip** (`Wide - Clip 001.mp4` … plus `End Zone - Clip …` and `breakdown.xlsx`): the layout `/chart` reads (scenario 5 in `scenarios/film.md`). It works. For these checks 13 Wide clips, 2 End Zone clips and `breakdown.xlsx` were taken out of it and opened with **Choose folder**: 13 plays, 15 clips, both angles, breakdown fields filled in.
- **An intercut folder**: one full-game video per angle (`… - Wide.mp4`, `… - End Zone.mp4`) and a `.plays.json` per angle (`"format": "scheme-hq-plays"`, one entry per play with `start_ms`/`end_ms`). **`/chart` does not accept this layout.** `src/film/hudlExport.ts` groups only files named `<Angle> - Clip <n>`, needs `breakdown.xlsx`, and nothing in `src/` reads `scheme-hq-plays`. No importer was built for it.

## #100 Field calibration

Clip 3, snap frame (8.9 s). Four taps where the left 10 and left 30 cross both hashes; each tap snapped onto the paint.

- The drawn yard lines and hash ticks sit on the painted ones across the frame. Away from the two tapped lines they run parallel to the paint and about 5–15 px off at 1080p, roughly 0.1–0.3 yd.
- As a numeric check, `proposeCalibration` was run from that calibration on the same frame: it found 11 yard line × hash crossings on the paint with a worst residual of 0.26 yd. The same check on clip 14 (11 crossings, 0.27 yd) and clip 24 (12 crossings, 0.26 yd) gave the same fit.
- Pick lines away from the ball. A first try on the left 20 failed: its far-hash crossing was behind the line of scrimmage, and the tap snapped onto a player's white jersey. The grid was visibly wrong, so it was easy to see.
- The guided order is near, far, far, near (the second line starts at the far hash). Tapping both lines near then far gives a twisted grid.
- The hash setting moves only the sidelines. The game was played in a college stadium, and which hash spacing is painted was not settled; the yard lines don't depend on it.

## #102 Tracking

**Not met.** On this film the Wide camera pans and zooms to follow the ball once the play starts. The tracker turns every frame into yards with the snap frame's homography (`track(H, …)` in `src/vision/track.ts`), so once the camera moves, every tracked point is off by however far it moved. Nothing in the tracker follows the camera within a clip. That is the "estimate the drift between frames (Phase 3)" item in #100.

**In the app, clip 3:** calibrate, tap the ball, place the dots, **Track play** (3 s for 10 s of clip).

- The formation guess said Gun Trips Right (the breakdown says DOUBLES) and put 4 of 22 dots on players. 16 dots were dragged onto detected players; 2 players were not detected and their dots stayed. Linemen stayed on their spots (the default).
- Result: **141 waypoints to check (34 lost)** across the 22.
- At +1.5 s the skill players' dots were on their players. By +3.5 s the camera had panned and tilted, and the dots no longer matched the players.
- **Save play was refused**: four `Too big: expected number to be <=55.333` errors, because tracked points ended up beyond the far sideline. A coach has to fix those points before anything saves.

**Fix count:** a local harness, not committed, ran the app's own detector and `track()` on 3 clips with best-case seeding: every player detected at the snap got a dot exactly on him. To get each frame's true position it followed the camera with `proposeCalibration`, frame to frame.

- Each skill player (offensive non-linemen) was checked every 0.5 s for 4 s after the snap, 8 checks.
- A check needs a fix when the tracked point is more than 1 yd from where that pixel really is on the field, or the player is lost.
- Identity swaps are not counted, so these numbers are a lower bound.

| Clip | Snap   | Camera moved at +1 / +2 / +3 / +4 s (yd) | Fixes per skill player (of 8) | Mean |
| ---- | ------ | ---------------------------------------- | ----------------------------- | ---- |
| 3    | 8.8 s  | 0.4 / 1.5 / 3.0 / 2.7                    | 5, 2, 6, 3, 6, 5              | 4.5  |
| 14   | 7.2 s  | 0.8 / 0.2 / 9.0 / 20.2                   | 5, 4, 7, 6, 5, 4              | 5.2  |
| 24   | 10.1 s | 0.4 / 0.4 / 1.1 / 0.9                    | 2, 3, 1                       | 2.0  |

**Mean: 4.3 fixes per skill player (64 over 15 players).** In the first 2 s after the snap, before most pans, it is 0.9 per player (13 over 15). On clip 24 only 3 skill players were found: the harness tells offense from defense by red jersey pixels, and the offense stood in shadow. Following the camera with `proposeCalibration` failed on 15 of 41 frames of clip 3. In those frames it reused the last good calibration, which also makes the error an underestimate.

**Why 3 clips, not 10:** each clip needs its own calibration, made from hand-found crossings. Proposing from the previous clip's calibration failed on all 12 other clips (see #106), so every clip took a manual calibration. Three clips were enough to show the camera-motion problem, which no number of clips would change.

## #106 Less tapping

**Not met, and the "after" number can't be recorded yet.** The tap counter in `src/chart/tapLog.ts` records a play when it is saved, and no tracked play could be saved (see #102).

**By hand** (counter on the chart page): two plays from a blank 11-on-11, since the local team has no formation templates. Each needed scrub to the snap, **Set snap**, three drags, **Route**, five players with two points each, and **Save play**.

| Play | Taps | Notes                                                                                                                                                     |
| ---- | ---- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 24   | 22   | Clean run                                                                                                                                                 |
| 14   | 38   | 16 were corrections: a route point tapped near a defender selects him, and the bin button removes one leg, not the route. Coaches will hit the same thing |

Median 30 over 2 plays (22 for a clean run).

**Tracked**, clip 3, a clean count of the presses needed before fixing a single waypoint:

| Step                                                                   | Taps |
| ---------------------------------------------------------------------- | ---- |
| **Find the snap** (fails, see below), scrub, **Set snap**              | 3    |
| **Track this play**, set the two lines (3 selects), 4 calibration taps | 8    |
| **Use this calibration**, tap the ball                                 | 2    |
| Drag the dots the formation guess missed                               | 16   |
| **Track play**, **Save play**                                          | 2    |
| Total                                                                  | 31   |

On top of that come the waypoint fixes (4.3 or more per skill player, about 26 for six). So the tracked path is longer than charting by hand on this film, not half.

How the three tap-savers did on real film:

- **Find the snap** searches the first 4 s. In these clips the snap is 7–11 s in (clip 3 at 8.8 s, clip 14 at 7.2 s, clip 24 at 10.1 s), so it says "No clear snap". With the window widened to 14 s (harness only) it found clip 3 and clip 14 correctly, but on 6 of 13 clips it picked a moment near 0 s, when players were still walking to the line.
- **Calibration proposed from the last clip** found nothing on any of the 12 other clips, even clip 14, whose framing is about 45 px from clip 3's. The search snaps each predicted crossing within a few dozen pixels, and the camera re-frames more than that between plays. A brute-force search over 2.5 yd shifts mostly found nothing too. When it did, it fitted only 4 crossings exactly, which is not a usable calibration.
- **Formation guess** matched the wrong formation on clip 3 and put 4 of 22 dots on players.

## Not done here

- #102 on 7 more clips. Each needs a hand calibration, and the camera-motion problem makes the result clear anyway.
- A tracked "after" median for #106. It needs a tracked play that saves, so it waits on in-clip camera following.
- Confirming the stadium's hash spacing.
