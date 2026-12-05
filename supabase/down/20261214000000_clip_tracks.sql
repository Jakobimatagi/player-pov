-- Rollback for 20261214000000_clip_tracks.sql: no saved player tracks.

begin;

drop table if exists public.clip_tracks;
drop function if exists app.guard_clip_tracks();

commit;
