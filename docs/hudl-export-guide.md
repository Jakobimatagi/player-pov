# Coach guide: chart plays from a Hudl export

> **Draft.** The Scheme HQ side (sections 2 and 3) is done: it describes the app as merged (#98 in PR #107, #99) and has screenshots from a local run. The Hudl side (section 1) follows Hudl's download options as we understand them. Before sending this to coaches, check those steps against Hudl's current site and add the owner's screenshots of them.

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

1. Sign in on a laptop or desktop and open **Chart from film** in the sidebar.
2. Drag the zip (or the unzipped folder) onto the page, or press **Choose zip** or **Choose folder**.

   ![The Chart from film page before an export is opened](screenshots/hudl-guide/01-open-export.png)

3. Scheme HQ lists the plays it found, with each play's situation, formation and angles, and flags:
   - clips with no breakdown row,
   - breakdown rows with no clip,
   - two files for the same play and angle.
4. Give the game a name (opponent and date are optional) and press **Save** (the button shows how many plays, for example **Save 205 plays**). Only the breakdown and a fingerprint of each clip are saved.
5. Opening the same export again says it is already saved, shows every play as **Saved**, and adds nothing twice. New plays in it are added.

   ![The plays of a saved export, ready to chart](screenshots/hudl-guide/02-saved-plays.png)

## 3. Chart a play

1. Press **Chart these plays**. The page has three columns: the plays (filter by side, down or formation), the clip, and the play editor.
2. If you reloaded the page or are on another computer, the clip column asks for the export again. Drop the same zip or folder; nothing is uploaded.

   ![The chart page asking for the export again](screenshots/hudl-guide/03-chart-page.png)

3. Step to the snap (`,` and `.` move one frame) and press **Set snap**. Switch between **Wide** and **End Zone** if both are there.
4. In the editor, drag players to where they lined up (**Move**). Pick **Route**, tap a player, then tap the field for each point of his route. Tap clear of other players: a tap near one selects him.
5. Press **Save play**. It lands in your playbook, ready for players in 3D, and the clip shows as charted.

   ![A play charted in the editor](screenshots/hudl-guide/04-editor-routes.png)

**Track this play** (under the clip) can draw the play for you: you calibrate the field, tap the ball, line up the dots, and it follows the players. On real Hudl film it is not ready yet, because the camera follows the ball and the tracks drift once it moves. Chart by hand for now.

## What gets saved

| Saved to Scheme HQ                               | Stays on your computer |
| ------------------------------------------------ | ---------------------- |
| The game details                                 | The video files        |
| Each play's breakdown row (down, distance, etc.) | The zip                |
| A fingerprint of each clip file, to recognise it |                        |
| The play you draw                                |                        |

Because the video stays on your computer, keep the export somewhere you can find it. To chart more plays from a game later, open the same export again.
