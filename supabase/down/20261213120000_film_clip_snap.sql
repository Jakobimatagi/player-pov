-- Rollback for 20261213120000_film_clip_snap.sql: clips forget their snap time.

begin;

revoke insert (snap_ms), update (snap_ms) on table public.film_clips from authenticated;
alter table public.film_clips drop constraint if exists film_clips_snap_in_clip;
alter table public.film_clips drop column if exists snap_ms;

commit;
