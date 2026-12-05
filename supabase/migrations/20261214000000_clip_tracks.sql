-- Player tracks charted from a film clip (issue #102, part of #97).
-- Rollback (not applied by supabase db push): supabase/down/20261214000000_clip_tracks.sql
--
-- The coach's browser calibrates the clip (pixels → field yards), seeds the 22 at the snap and
-- tracks them through the play. The video never leaves the coach's machine; only the result is
-- saved here, one row per clip:
--   - homography: the 3×3 image → field matrix, row-major, so the tracks can be re-projected
--     onto the clip when it is opened again.
--   - tracks: the compact track format from src/vision/trackStore.ts, at most 64 KB.
--
-- Who sees what: exactly film_clips. Staff on the clip's team read and write; a player reads the
-- tracks of a clip only when the play charted from it is assigned to him (app.can_view_play).
-- team_id must be the clip's own team; the guard checks it.

begin;

create table public.clip_tracks (
  clip_id uuid primary key references public.film_clips (id) on delete cascade,
  team_id uuid not null references public.teams on delete cascade,
  homography real[9] not null
    check (
      array_ndims(homography) = 1
      and cardinality(homography) = 9
      and array_position(homography, null) is null
    ),
  tracks jsonb not null
    check (jsonb_typeof(tracks) = 'object' and octet_length(tracks::text) <= 65536),
  created_by uuid references auth.users on delete set null,
  updated_at timestamptz not null default now()
);

create index clip_tracks_team_idx on public.clip_tracks (team_id);

-- team_id follows the clip, and clip, team and author never change.
create function app.guard_clip_tracks()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  clip_team uuid;
begin
  if tg_op = 'UPDATE' then
    if new.clip_id is distinct from old.clip_id
       or new.team_id is distinct from old.team_id
       or new.created_by is distinct from old.created_by then
      raise exception 'tracks stay on their clip' using errcode = '42501';
    end if;
  else
    select team_id into clip_team from public.film_clips where id = new.clip_id;
    if clip_team is distinct from new.team_id then
      raise exception 'clip is not on this team' using errcode = '23514';
    end if;
    if uid is not null then
      new.created_by := uid;
    end if;
  end if;
  new.updated_at := pg_catalog.now();
  return new;
end;
$$;

create trigger clip_tracks_guard
  before insert or update on public.clip_tracks
  for each row execute function app.guard_clip_tracks();

revoke all on function app.guard_clip_tracks() from public, anon, authenticated;

alter table public.clip_tracks enable row level security;

-- Same as clips_select on film_clips, read through the clip's play.
create policy clip_tracks_select on public.clip_tracks
  for select to authenticated
  using (
    app.is_staff(team_id)
    or exists (
      select 1
      from public.film_clips c
      where c.id = clip_id
        and c.play_id is not null
        and app.can_view_play(c.play_id)
    )
  );
create policy clip_tracks_insert on public.clip_tracks
  for insert to authenticated
  with check (app.is_staff(team_id));
create policy clip_tracks_update on public.clip_tracks
  for update to authenticated
  using (app.is_staff(team_id))
  with check (app.is_staff(team_id));
create policy clip_tracks_delete on public.clip_tracks
  for delete to authenticated
  using (app.is_staff(team_id));

revoke all on table public.clip_tracks from public, anon, authenticated;
grant select, delete on table public.clip_tracks to authenticated;
grant insert (clip_id, team_id, homography, tracks) on table public.clip_tracks to authenticated;
grant update (homography, tracks) on table public.clip_tracks to authenticated;
grant all on table public.clip_tracks to service_role;

commit;
