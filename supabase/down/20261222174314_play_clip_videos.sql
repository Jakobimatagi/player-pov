-- Rollback of 20261222174314_play_clip_videos.sql. Remove the bucket's objects with the
-- storage API first (the bucket can't be dropped while it holds objects).
begin;
drop policy if exists play_clips_select on storage.objects;
drop policy if exists play_clips_insert on storage.objects;
drop policy if exists play_clips_update on storage.objects;
drop policy if exists play_clips_delete on storage.objects;
drop function if exists app.clip_video_allowed(text);
delete from storage.buckets where id = 'play-clips';
commit;
