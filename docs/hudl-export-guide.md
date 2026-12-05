# Coach guide: chart plays from a Hudl export

> **Draft.** Charting from a Hudl export ships with #98 (open export on `/chart`, PR #107) and #99 (chart a play beside its clip). Until both are merged this guide describes the planned flow. Screenshots of the Scheme HQ side are added when #107 merges. The Hudl steps follow Hudl's download options as we understand them; check them against Hudl's current site and add screenshots before sending this to coaches.

Keep Hudl for your film. Scheme HQ turns the plays on it into plays your players learn in 3D. Your video stays on your computer: Scheme HQ reads it in your browser and saves only the plays you chart.

## 1. Download the game from Hudl

1. Open the game in Hudl.
2. Choose **Download**, and pick the option that downloads **individual clips** (one file per play), not one long video.
3. Include the **breakdown data** so the download has `breakdown.xlsx`. Its `PLAY #` column is how Scheme HQ matches each row to its clip.
4. Save the zip somewhere on your computer. You can leave it zipped.

What a good export looks like:

- One clip per play per angle, named like `Wide - Clip 001.mp4` and `End Zone - Clip 001.mp4`.
- One `breakdown.xlsx`.

Exports are big (a game with two angles can be several GB). That's fine: nothing is uploaded.

## 2. Drop it into Scheme HQ

1. Sign in on a laptop or desktop and open **Chart plays**.
2. Drag the zip (or the unzipped folder) onto the page, or use **Open export**.
3. Scheme HQ lists the plays it found, with the angles for each, and flags:
   - clips with no breakdown row,
   - breakdown rows with no clip,
   - duplicate files.
4. Opening the same export again picks up where you left off and adds nothing twice.

## 3. Chart a play

Pick a play. Its clip plays beside the editor while you draw the play. Save it and it lands in your playbook, ready for players in 3D.

## What gets saved

| Saved to Scheme HQ                               | Stays on your computer |
| ------------------------------------------------ | ---------------------- |
| The game details                                 | The video files        |
| Each play's breakdown row (down, distance, etc.) | The zip                |
| A fingerprint of each clip file, to recognise it |                        |
| The play you draw                                |                        |

Because the video stays on your computer, keep the export somewhere you can find it. To chart more plays from a game later, open the same export again.
