# Game film

Scheme HQ does not store game video. A coach opens a Hudl export on **Chart plays** (`/chart`); the clips are read in the browser and stay on the coach's computer. Only the game row, one clip row per play (breakdown fields and tags), each clip file's fingerprint and, later, the charted play reach Supabase (epic #97).

| Piece          | Where                                                                                                                                                                                 |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Tables and RLS | `supabase/migrations/20261207000000_film.sql`, `20261213000000_film_local_clips.sql`, `20261215000000_retire_film_storage.sql`; `supabase/tests/film.test.sql`, `film_local.test.sql` |
| Game film page | `/film` (`src/film/FilmPage.tsx`), in the coach nav under Playbook                                                                                                                    |
| Import page    | `/chart` (`src/film/ChartImportPage.tsx`, `src/data/filmImport.ts`)                                                                                                                   |
| Browser side   | `src/data/film.ts` (list, delete, pack weeks)                                                                                                                                         |

## Stored video, retired (#104)

Until #104 a coach uploaded one video per game to a Cloudflare R2 bucket through the `film-storage` Edge Function, with a per-team quota (`teams.film_quota_bytes`) and a 50 GB film add-on. Migration `20261215000000_retire_film_storage.sql` removed all of it: the storage columns (`storage_key`, `proxy_key`, `size_bytes`), the quota and add-on, the object-access functions and the player read path. A game uploaded before then keeps `source = 'upload'`, its clips and its play links; its video is gone. New film can only come from an export.

## Limits

- A film holds at most 500 clips, each at most 10 minutes. If the service role has set the film's `duration_ms`, a clip ends inside it.
- On an export game each play number appears once.
- `status` is `charting` or `done`; a coach who can edit the film sets it.

## Who can do what

| Action                                    | Who                                                                                |
| ----------------------------------------- | ---------------------------------------------------------------------------------- |
| Read film and clips                       | Every coach on the team                                                            |
| Add, rename, refile, set status or delete | A coach with edit rights on its folder (side rules, or a scout task on the folder) |
| Set `duration_ms`                         | Service role only                                                                  |
| Mark, edit and delete clips               | Every coach on the team                                                            |
| Read clip file names and fingerprints     | Every coach on the team                                                            |
| Read film, clips or files                 | Never a player: players learn from the 3D play they are assigned                   |
| Anything on another team's film           | Nobody                                                                             |

## Scenario 1 — Mark plays

**Preconditions:** A game saved from an export (Scenario 6).

**Steps:** As any coach, insert or edit clips with `play_number`, `start_ms`, `end_ms`, and some of side, down, distance, formation and coverage.

**Expected:**

- Clips save. `end_ms` at or before `start_ms` is refused. A second clip with the same play number is refused (`play <n> is already on this film`).
- Linking a clip to another team's film, play or scout look is refused (foreign key violation).
- Moving a clip to another film is refused (`a clip stays on its film`).
- Inserting a `film` row with `source = 'upload'` is refused (`film is no longer uploaded; import a Hudl export instead`).

## Scenario 2 — Players never see film

**Preconditions:** Scenario 1 done. One player has a published play assigned to them, and a coach has linked a clip's `play_id` to it.

**Steps:** As that player, select from `film`, `film_clips` and `film_clip_files`, and open `/film`.

**Expected:** No rows from any of them. The player still sees the assigned play in 3D. `/film` sends them to Home.

## Scenario 3 — Delete and other teams

**Steps:**

1. Signed in as Team B's head coach, select and delete Team A's film.
2. As the OC, delete a game filed in a defense week folder.
3. As Team A's head coach, delete it from `/film` (trash button, then **Delete for good**).

**Expected:** Steps 1 and 2 see or change nothing. Step 3 removes the game, its clips and its clip files. The clips on the coach's computer are not touched.

## Scenario 4 — Game film page, no backend

**Preconditions:** `VITE_SUPABASE_URL` unset. Open `/film`.

**Expected:**

- The coach nav shows **Game film** under Playbook, lit on this page.
- The note reads `Example film. Connect a backend and sign in as a coach to add your own.`
- **Add a game** explains that clips stay on your computer and links to `/chart` with **Open a Hudl export**. There is no file input, upload or storage meter.
- **Team film** lists Lincoln at Central (`Charting`) and Week 11 vs Eastside (`Done`), each with **Open export**, and Scrimmage end zone with `the video is no longer available here`.
- At 375px wide there is no sideways scroll, and every button is reachable.

## Scenario 5 — Hudl export format

Hudl clips are read in the coach's browser and never uploaded. Only the breakdown tags, and later the charted play, are saved. Each clip in an export is already one play, so nothing is joined or marked by time.

**Export format.** A zip holds:

- One video per play per angle, named `<Angle> - Clip <number>.mp4` (MOV and M4V also occur), for example `Wide - Clip 001.mp4` and `End Zone - Clip 001.mp4`. Leading zeros don't matter. An angle may be missing for some plays.
- `breakdown.xlsx`: one row per play. `PLAY #` equals the clip number.

**Breakdown columns** (`src/film/hudlBreakdown.ts`) fill the `film_clips` columns: `ODK` → side (O offense, D defense, K kick; any other letter is kept as the tag `odk`), `QTR`, `DN`, `DIST`, `HASH`, `YARD LN` (Hudl's -50 is stored as 50), `PERSONNEL`, `OFF FORM` → formation, `DEF FRONT` (else `MR FRONT`) → front, `COVERAGE` (else `MR COV (1)`) → coverage, `RESULT`, `GN/LS`. Every other filled column goes into `tags`, keyed in snake case and kept under 4 KB. A value the table's checks would refuse is left blank. The module takes the sheet's XML strings and has no Node-only imports, so it runs in the browser.

**Grouping** (`src/film/hudlExport.ts`) turns the export's file names into plays: clip number → each angle's file. It reports clips with no breakdown row, breakdown rows with no clip, and two files for the same angle and play. Hidden files and `__MACOSX` are skipped. It reads names only.

**Expected**, on the Mountain Ridge vs Corner Canyon export (205 Wide clips, 203 End Zone clips, 205 breakdown rows): 205 plays, angles End Zone and Wide, no clips without a row, no rows without a clip, no duplicates. Plays 45 and 95 have only Wide.

## Scenario 6 — Import a Hudl export on `/chart` (#98)

The coach opens **Chart plays** and drops the export zip or its folder (or uses **Choose zip** / **Choose folder**). Nothing video is uploaded. The browser reads the zip, groups the clips into plays, reads the breakdown, and saves only the game, each play's breakdown fields and each clip file's fingerprint.

**Reading the zip** (`src/film/zipReader.ts`) uses no library: the central directory is parsed from the end of the file and each entry is a slice of the picked `File`, so a stored clip costs nothing to open. Deflated entries (the xlsx parts, or a zip made with compression) are inflated with `DecompressionStream('deflate-raw')`. Zip64 is handled, so exports over 4 GB work. A dropped or picked folder skips the zip step. `src/film/exportFiles.ts` hides the difference and reads `breakdown.xlsx` (the first sheet the workbook lists, and the shared strings) with the same reader.

**Per clip** (`src/film/clipFile.ts`, `src/film/hudlImport.ts`), four at a time: the fingerprint is the size plus a SHA-256 of the first and last MiB (the whole file at 2 MiB or less), and the length comes from the MP4 movie header (`moov` → `mvhd`), found by walking the top-level box headers, so only a few KB beyond the fingerprint are read. A clip with no readable header falls back to a `<video>` element; one whose length still can't be read is listed and not saved.

**How it is stored** (migration `20261213000000_film_local_clips.sql`):

- The game is a `film` row with `source = 'hudl_export'` and `status = 'charting'` (`local` before #104). It has no file, size or storage key, and its editor deletes it directly.
- Each play is one `film_clips` row. Because a play is its own file per angle, `start_ms`/`end_ms` are a time range **inside that play's clips**: 0 to the longest angle's length at import, which charting (#99) can trim. A local game holds each play number once.
- The clip files are rows of `film_clip_files`: clip, angle, path inside the export, size and SHA-256. We chose a table over a `clip_file` column because a play has a file per angle and later tracking (#100+) works per angle. Staff only; players never see file names.

**Re-opening the same export** looks up a sample of up to 40 fingerprints across the export, takes the game most of them belong to, then matches every play by fingerprint: a matched play is left alone (a new angle is added to it), a new play is added, and a play whose number is already saved from different clips is listed and left alone. A partly saved import finishes when the export is opened again.

**Shown on screen:** plays, clips and angles; clips with no breakdown row (saved with only their play number); breakdown rows with no clip (not saved); two files for one angle and play; breakdown rows that repeat a play number or have none; clips whose length couldn't be read; and, once checked against Supabase, whether the export is already saved and each play's status (Saved, New, Differs from saved).

**Expected**, on the 205-play test export (Wide for every play, End Zone missing on 45 and 95):

1. The first import creates one game, 205 `film_clips` rows with the breakdown fields, and 408 `film_clip_files` rows, through RLS as a coach (`supabase/tests/film_local.test.sql`, `tests/hudl-import-save.test.ts`).
2. Opening the same zip again says it is already saved, shows every play as Saved, and writes nothing.
3. The devtools network tab shows no request carrying video bytes; the largest is a batch of 100 plays' metadata. Without a backend, reading the export makes no requests at all.

**Next:** chart each play beside its clip (#99).
