-- The snap time on a clip, set by the coach on the chart page (issue #99).
-- Rollback (not applied by supabase db push): supabase/down/20261213120000_film_clip_snap.sql
--
-- snap_ms is a time inside the clip's own range, like start_ms and end_ms: for a clip from
-- a Hudl export it is the time in that play's clip files (each angle starts at 0). Null
-- until the coach sets it. Assisted tracking (#102) seeds players on this frame.
--
-- film_clips.play_id already links a clip to the play charted from it (20261207000000).

begin;

alter table public.film_clips
  add column snap_ms int,
  add constraint film_clips_snap_in_clip
    check (snap_ms is null or (snap_ms >= start_ms and snap_ms <= end_ms));

grant insert (snap_ms), update (snap_ms) on table public.film_clips to authenticated;

commit;
