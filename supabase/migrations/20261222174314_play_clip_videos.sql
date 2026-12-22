-- Store the cut play clips with the charted plays (one-week tracking test follow-up).
-- Rollback (not applied by supabase db push): supabase/down/20261222174314_play_clip_videos.sql
--
-- A coach drops a whole game on /chart/cut. The page cuts it into one short clip per play on
-- the coach's computer and saves the plays as a game (film + film_clips, as for a Hudl export).
-- This migration lets the browser also upload each cut play clip, so the staff can watch the
-- play beside its chart from any computer. The full game is never uploaded: only the clips the
-- coach kept, each a few seconds long.
--
-- Storage: a private bucket, play-clips. One object per clip, named
--   <team_id>/<clip_id>.mp4
-- Staff of that team (head coach and coaches) read, add, replace and remove it, and only for a
-- clip that is really on that team. Players and other teams can't see it. Video is read through
-- short-lived signed URLs.
--
-- Size: 50 MB per clip, the Supabase free plan's upload limit. A play clip is 5 to 20 MB.
-- Deleting a clip row leaves its object behind; clean those up with the storage API.

begin;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('play-clips', 'play-clips', false, 52428800, array['video/mp4'])
on conflict (id) do nothing;

-- True when object_name is <team_id>/<clip_id>.mp4, the caller is staff on that team and the
-- clip is on that team.
create function app.clip_video_allowed(object_name text)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  parts text[] := pg_catalog.string_to_array(object_name, '/');
  team uuid;
  clip uuid;
begin
  if pg_catalog.array_length(parts, 1) is distinct from 2
     or parts[1] !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     or parts[2] !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.mp4$' then
    return false;
  end if;
  team := parts[1]::uuid;
  clip := pg_catalog.left(parts[2], 36)::uuid;
  return app.is_staff(team)
    and exists (select 1 from public.film_clips c where c.id = clip and c.team_id = team);
end;
$$;

revoke all on function app.clip_video_allowed(text) from public, anon;
grant execute on function app.clip_video_allowed(text) to authenticated, service_role;

create policy play_clips_select on storage.objects
  for select to authenticated
  using (bucket_id = 'play-clips' and app.clip_video_allowed(name));

create policy play_clips_insert on storage.objects
  for insert to authenticated
  with check (bucket_id = 'play-clips' and app.clip_video_allowed(name));

create policy play_clips_update on storage.objects
  for update to authenticated
  using (bucket_id = 'play-clips' and app.clip_video_allowed(name))
  with check (bucket_id = 'play-clips' and app.clip_video_allowed(name));

create policy play_clips_delete on storage.objects
  for delete to authenticated
  using (bucket_id = 'play-clips' and app.clip_video_allowed(name));

commit;
