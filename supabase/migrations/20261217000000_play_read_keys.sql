-- QB read keys: for an offense play, the coach's answer to "where does the ball go?"
-- against each coverage. The read game grades a player's throw against it.
-- Rollback (not applied by supabase db push): supabase/down/20261217000000_play_read_keys.sql

begin;

create table public.play_read_keys (
  play_id uuid not null references public.plays on delete cascade,
  coverage text not null check (coverage in ('cover0', 'cover1', 'cover2', 'cover3', 'cover4')),
  -- The play's player id for the receiver the ball goes to.
  throw_to text not null check (length(throw_to) between 1 and 32),
  note text check (length(note) <= 280),
  team_id uuid not null references public.teams on delete cascade,
  updated_by uuid default auth.uid() references auth.users on delete set null,
  updated_at timestamptz not null default now(),
  primary key (play_id, coverage)
);

-- Stamps the team from the play and rejects a receiver the play does not have on offense.
create function app.stamp_play_read_key()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  play_team uuid;
  compiled jsonb;
  slot_team text;
begin
  select pl.team_id, pv.compiled into play_team, compiled
  from public.plays pl
  left join public.play_versions pv
    on pv.play_id = pl.id and pv.version = pl.current_version
  where pl.id = new.play_id;
  if play_team is null then
    raise exception 'play not found' using errcode = '23503';
  end if;
  select p ->> 'team' into slot_team
  from jsonb_array_elements(coalesce(compiled -> 'players', '[]'::jsonb)) p
  where p ->> 'id' = new.throw_to
  limit 1;
  if slot_team is distinct from 'offense' then
    raise exception 'this play has no receiver %', new.throw_to using errcode = '23514';
  end if;
  new.team_id := play_team;
  new.updated_by := auth.uid();
  new.updated_at := pg_catalog.now();
  return new;
end;
$$;

create trigger play_read_keys_stamp
  before insert or update on public.play_read_keys
  for each row execute function app.stamp_play_read_key();

revoke all on function app.stamp_play_read_key() from public, anon, authenticated, service_role;

alter table public.play_read_keys enable row level security;

-- Whoever can read the play reads its keys; offense staff write them.
create policy read_keys_select on public.play_read_keys
  for select to authenticated
  using (app.can_view_play(play_id) or app.is_staff(team_id));
create policy read_keys_insert on public.play_read_keys
  for insert to authenticated
  with check (app.is_staff(team_id) and app.can_edit_side(team_id, 'offense'));
create policy read_keys_update on public.play_read_keys
  for update to authenticated
  using (app.is_staff(team_id) and app.can_edit_side(team_id, 'offense'))
  with check (app.is_staff(team_id) and app.can_edit_side(team_id, 'offense'));
create policy read_keys_delete on public.play_read_keys
  for delete to authenticated
  using (app.is_staff(team_id) and app.can_edit_side(team_id, 'offense'));

revoke all on table public.play_read_keys from public, anon, authenticated;
grant select, insert, delete on table public.play_read_keys to authenticated;
grant update (throw_to, note) on table public.play_read_keys to authenticated;
grant all on table public.play_read_keys to service_role;

commit;
