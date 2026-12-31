-- Agent access: a coach can connect their own AI agent (Claude, or any app that takes MCP
-- connectors) and it works as that coach, inside a much smaller set of rights.
-- Rollback (not applied by supabase db push): supabase/down/20261231210000_agent_access.sql
--
-- An agent signs in through Supabase Auth's OAuth server, so it holds a normal user token
-- with one extra claim, client_id. Without this migration that token could do everything
-- the coach can: publish, delete, invite, read player names. This file closes that first.
--
-- 1. Lock: a token with a client_id can call public.agent_* functions and nothing else.
--    api_gate.check_request runs before every Data API request (PostgREST pre-request). A
--    new table or function is closed to agents until someone names it agent_*. Storage does
--    not go through PostgREST, so storage.objects gets a restrictive policy. Auth refuses
--    agent tokens on the account endpoints by itself.
--    Requests without a client_id (the app, invites, the webhook) are not affected.
-- 2. Seats: agent_seats holds the coaches whose agents may connect. No seat, no access.
--    Only the service role writes it, so nothing turns on until a seat is added.
-- 3. Turning it off: a disconnected agent's session is gone from auth.sessions, and every
--    call checks that, so access ends at once and not when the token runs out.
-- 4. The agent_* functions are SECURITY INVOKER: the same row-level security as the app
--    decides what the coach can see and change. They hand back less than the app does
--    (jersey numbers and positions, never player names, notes or accounts), and they save
--    drafts only. There is no agent function that publishes, archives, deletes or invites.

begin;

-- ---------------------------------------------------------------- 1. The lock

-- The OAuth client behind this request, or null for a person using the app.
create function app.agent_client_id()
returns text
language sql
stable
set search_path = ''
as $$
  select nullif(auth.jwt() ->> 'client_id', '')
$$;

-- False once the coach disconnects the agent (or signs out everywhere).
create function app.agent_session_live()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select app.agent_client_id() is null or exists (
    select 1
    from auth.sessions s
    where s.id = (auth.jwt() ->> 'session_id')::uuid
      and s.user_id = auth.uid()
      and (s.not_after is null or s.not_after > pg_catalog.now())
  )
$$;

revoke all on function app.agent_client_id() from public, anon;
revoke all on function app.agent_session_live() from public, anon;
grant execute on function app.agent_client_id() to authenticated, service_role;
grant execute on function app.agent_session_live() to authenticated, service_role;

-- Its own schema, because every role runs this, anon has no rights on app, and a function
-- in public would show up as an API endpoint.
create schema api_gate;
revoke all on schema api_gate from public;
grant usage on schema api_gate to anon, authenticated, service_role;

create function api_gate.check_request()
returns void
language plpgsql
stable
set search_path = ''
as $$
declare
  claims text := nullif(pg_catalog.current_setting('request.jwt.claims', true), '');
begin
  if claims is null or nullif(claims::jsonb ->> 'client_id', '') is null then
    return;
  end if;
  if coalesce(pg_catalog.current_setting('request.path', true), '') !~ '^/rpc/agent_[a-z_]+$' then
    raise exception 'Agents can only use the Scheme HQ connector tools.' using errcode = '42501';
  end if;
  if app.agent_session_live() is not true then
    raise exception 'This agent was disconnected from Scheme HQ.' using errcode = '42501';
  end if;
end;
$$;

revoke all on function api_gate.check_request() from public;
grant execute on function api_gate.check_request() to anon, authenticated, service_role;

alter role authenticator set pgrst.db_pre_request = 'api_gate.check_request';
notify pgrst, 'reload config';

-- Stored play clips are for people. Restrictive, so it holds beside every other policy.
create policy agents_have_no_files on storage.objects
  as restrictive
  for all to authenticated
  using (app.agent_client_id() is null)
  with check (app.agent_client_id() is null);

-- ---------------------------------------------------------------- 2. Seats

create table public.agent_seats (
  team_id uuid not null,
  user_id uuid not null,
  created_at timestamptz not null default now(),
  -- Null has no end date.
  expires_at timestamptz,
  primary key (team_id, user_id),
  -- Leaving the team gives up the seat.
  foreign key (team_id, user_id)
    references public.memberships (team_id, user_id) on delete cascade
);

alter table public.agent_seats enable row level security;

create policy agent_seats_select on public.agent_seats
  for select to authenticated
  using (app.is_staff(team_id));

revoke all on table public.agent_seats from public, anon, authenticated;
grant select on table public.agent_seats to authenticated;
grant all on table public.agent_seats to service_role;

create function app.has_agent_seat(t uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(app.is_staff(t), false) and exists (
    select 1
    from public.agent_seats s
    where s.team_id = t
      and s.user_id = auth.uid()
      and (s.expires_at is null or s.expires_at > pg_catalog.now())
  )
$$;

revoke all on function app.has_agent_seat(uuid) from public, anon;
grant execute on function app.has_agent_seat(uuid) to authenticated, service_role;

-- Every agent_* function that touches a team starts here.
create function app.require_agent(t uuid)
returns void
language plpgsql
stable
set search_path = ''
as $$
begin
  -- "is not true", because these answer null for a team the caller isn't on.
  if app.is_staff(t) is not true then
    raise exception 'You are not a coach on that team.' using errcode = '42501';
  end if;
  if app.has_agent_seat(t) is not true then
    raise exception 'Agent access is not turned on for you on this team.'
      using errcode = 'PLAN1', hint = 'agent_seat';
  end if;
  if app.agent_session_live() is not true then
    raise exception 'This agent was disconnected from Scheme HQ.' using errcode = '42501';
  end if;
end;
$$;

revoke all on function app.require_agent(uuid) from public, anon;
grant execute on function app.require_agent(uuid) to authenticated, service_role;

-- ---------------------------------------------------------------- 3. What an agent can read

-- The teams this coach is on staff for. Works without a seat, so an agent can say why
-- nothing else does.
create function public.agent_teams()
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'team_id', t.id,
    'name', t.name,
    'season', t.season,
    'role', m.role,
    'coordinates', m.coordinates,
    'agent_access', app.has_agent_seat(t.id),
    'can_edit_offense', app.can_edit_side(t.id, 'offense'),
    'can_edit_defense', app.can_edit_side(t.id, 'defense')
  ) order by t.name), '[]'::jsonb)
  from public.memberships m
  join public.teams t on t.id = m.team_id
  where m.user_id = auth.uid()
    and m.role in ('head_coach'::public.team_role, 'coach'::public.team_role)
$$;

-- Folders, saved plays and drawings. Names and states only, no play contents.
create function public.agent_playbook(p_team uuid)
returns jsonb
language plpgsql
stable
security invoker
set search_path = ''
as $$
begin
  perform app.require_agent(p_team);
  return jsonb_build_object(
    'folders', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', b.id, 'name', b.name, 'parent_id', b.parent_id, 'kind', b.kind,
        'side', app.book_side(b.id), 'base_formation', b.base_formation
      ) order by b.name, b.id)
      from public.playbooks b
      where b.team_id = p_team and b.archived_at is null
    ), '[]'::jsonb),
    'plays', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', pl.id, 'name', pl.name, 'side', pl.side, 'version', pl.current_version,
        'state', case when pl.published_at is null then 'draft' else 'published' end,
        'folder_ids', coalesce((
          select jsonb_agg(pp.playbook_id order by pp.playbook_id)
          from public.playbook_plays pp where pp.play_id = pl.id
        ), '[]'::jsonb)
      ) order by pl.name, pl.id)
      from public.plays pl
      where pl.team_id = p_team and pl.archived_at is null
    ), '[]'::jsonb),
    'drawings', coalesce((
      select jsonb_agg(jsonb_build_object(
        'folder_id', b.id, 'drawing_id', d.value ->> 'id', 'name', d.value ->> 'name'
      ) order by b.name, b.id, d.ordinality)
      from public.playbooks b
      join public.playbook_scripts s on s.playbook_id = b.id
      cross join lateral jsonb_array_elements(
        case when jsonb_typeof(s.script -> 'plays') = 'array' then s.script -> 'plays' else '[]'::jsonb end
      ) with ordinality as d(value, ordinality)
      where b.team_id = p_team and b.archived_at is null
    ), '[]'::jsonb)
  );
end;
$$;

-- One saved play at its current version, its look and the positions' answers.
create function public.agent_play(p_play uuid)
returns jsonb
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  pl public.plays;
begin
  select * into pl from public.plays where id = p_play and archived_at is null;
  if pl.id is null then
    raise exception 'No play with that id.' using errcode = 'P0002';
  end if;
  perform app.require_agent(pl.team_id);
  return jsonb_build_object(
    'id', pl.id, 'team_id', pl.team_id, 'name', pl.name, 'side', pl.side,
    'version', pl.current_version,
    'state', case when pl.published_at is null then 'draft' else 'published' end,
    'source', (
      select v.source from public.play_versions v
      where v.play_id = pl.id and v.version = pl.current_version
    ),
    'look', (
      select v.source from public.scout_looks l
      join public.scout_look_versions v on v.look_id = l.id and v.version = l.current_version
      where l.id = pl.default_look_id
    ),
    'answers', coalesce((
      select jsonb_agg(jsonb_build_object(
        'slot', r.slot, 'side', r.side, 'alignment', r.alignment, 'assignment', r.assignment,
        'adjustment', r.adjustment, 'key_read', r.key_read, 'recognize', r.recognize,
        'react', r.react, 'notes', r.notes
      ) order by r.slot)
      from public.position_rules r where r.play_id = pl.id
    ), '[]'::jsonb)
  );
end;
$$;

-- One drawing from a playbook's practice script.
create function public.agent_drawing(p_folder uuid, p_drawing text)
returns jsonb
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  v_team uuid;
  v_out jsonb;
begin
  select team_id into v_team from public.playbooks where id = p_folder and archived_at is null;
  if v_team is null then
    raise exception 'No playbook folder with that id.' using errcode = 'P0002';
  end if;
  perform app.require_agent(v_team);
  select d into v_out
  from public.playbook_scripts s
  cross join lateral jsonb_array_elements(
    case when jsonb_typeof(s.script -> 'plays') = 'array' then s.script -> 'plays' else '[]'::jsonb end
  ) d
  where s.playbook_id = p_folder and d ->> 'id' = p_drawing
  limit 1;
  if v_out is null then
    raise exception 'No drawing with that id in this folder.' using errcode = 'P0002';
  end if;
  return v_out;
end;
$$;

-- The team's own saved formations.
create function public.agent_formations(p_team uuid)
returns jsonb
language plpgsql
stable
security invoker
set search_path = ''
as $$
begin
  perform app.require_agent(p_team);
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', f.id, 'name', f.name, 'side', f.side, 'spots', f.spots
    ) order by f.side desc, f.name)
    from public.formation_templates f
    where f.team_id = p_team and f.archived_at is null
  ), '[]'::jsonb);
end;
$$;

-- Who plays where, by jersey number. Players are minors, so no names, notes, grades,
-- sizes or account ids leave here: an agent does not need them to write a play.
create function public.agent_roster(p_team uuid)
returns jsonb
language plpgsql
stable
security invoker
set search_path = ''
as $$
begin
  perform app.require_agent(p_team);
  return jsonb_build_object(
    'players', coalesce((
      select jsonb_agg(jsonb_build_object(
        'jersey', r.jersey, 'position', r.position, 'also_plays', r.alt_positions
      ) order by r.jersey)
      from public.roster_players r
      where r.team_id = p_team and r.jersey is not null
    ), '[]'::jsonb),
    'without_jersey', (
      select count(*) from public.roster_players r
      where r.team_id = p_team and r.jersey is null
    ),
    'depth_chart', coalesce((
      select jsonb_agg(jsonb_build_object('slot', d.slot, 'rank', d.rank, 'jersey', r.jersey)
        order by d.slot, d.rank)
      from public.depth_chart d
      join public.roster_players r on r.team_id = d.team_id and r.id = d.roster_player_id
      where d.team_id = p_team
    ), '[]'::jsonb)
  );
end;
$$;

-- ---------------------------------------------------------------- 4. What an agent can save

-- A new draft, or a new version of a draft. Published plays are refused: a new version of
-- one would reach players at once, and publishing is the coach's to do.
create function public.agent_save_draft(
  p_team uuid,
  p_play uuid,
  p_expected int,
  p_name text,
  p_source jsonb,
  p_compiled jsonb,
  p_checksum text,
  p_look_source jsonb,
  p_look_checksum text,
  p_folder uuid default null
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_side text := coalesce(p_source ->> 'side', 'offense');
  pl public.plays;
  v_look uuid;
  v_look_version int;
  v_book_team uuid;
  v_saved record;
begin
  perform app.require_agent(p_team);
  if app.can_edit_side(p_team, v_side) is not true then
    raise exception 'You can’t change % plays on this team.', v_side using errcode = '42501';
  end if;
  if p_play is not null then
    -- Locked until the save lands, so a play can't be published in between.
    select * into pl from public.plays
    where id = p_play and team_id = p_team and archived_at is null
    for update;
    if pl.id is null then
      raise exception 'No play with that id.' using errcode = 'P0002';
    end if;
    if pl.published_at is not null then
      raise exception 'That play is published to players. Unpublish it in Scheme HQ first, or save a copy.'
        using errcode = '42501';
    end if;
    if pl.side is distinct from v_side then
      raise exception 'A play can’t switch sides. Save a new one.' using errcode = '22023';
    end if;
    -- Keep the play's own look. One that another play also uses is left alone, and this
    -- play gets its own.
    select l.id, l.current_version into v_look, v_look_version
    from public.scout_looks l
    where l.id = pl.default_look_id
      and not exists (
        select 1 from public.plays other where other.default_look_id = l.id and other.id <> pl.id
      )
      and not exists (select 1 from public.scout_package_looks k where k.look_id = l.id);
  end if;
  if p_folder is not null then
    select team_id into v_book_team from public.playbooks
    where id = p_folder and archived_at is null;
    if v_book_team is distinct from p_team then
      raise exception 'No playbook folder with that id.' using errcode = 'P0002';
    end if;
    if app.can_edit_side(p_team, app.book_side(p_folder)) is not true then
      raise exception 'You can’t add plays to that folder.' using errcode = '42501';
    end if;
  end if;

  select * into v_saved from public.save_play_version(
    p_team, p_play, p_expected, p_name, p_source, p_compiled, p_checksum, 'agent',
    v_look, v_look_version, p_look_source, p_look_checksum
  );

  if p_folder is not null then
    insert into public.playbook_plays (playbook_id, play_id, sort)
    values (p_folder, v_saved.play_id, 0)
    on conflict (playbook_id, play_id) do nothing;
  end if;
  return jsonb_build_object('play_id', v_saved.play_id, 'version', v_saved.version, 'state', 'draft');
end;
$$;

-- The 3 A's and 3 R's on a draft. Fills blanks; an answer someone already wrote changes only
-- when p_replace is true. Returns what was kept, as "slot.field".
create function public.agent_save_answers(p_play uuid, p_answers jsonb, p_replace boolean default false)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  pl public.plays;
  old public.position_rules;
  a jsonb;
  f text;
  v_new text;
  v_old text;
  v_fields text[] := array['alignment','assignment','adjustment','key_read','recognize','react','notes'];
  v_row jsonb;
  v_kept text[] := '{}';
  v_saved int := 0;
begin
  select * into pl from public.plays where id = p_play and archived_at is null for update;
  if pl.id is null then
    raise exception 'No play with that id.' using errcode = 'P0002';
  end if;
  perform app.require_agent(pl.team_id);
  if pl.published_at is not null then
    raise exception 'That play is published to players. Unpublish it in Scheme HQ first.'
      using errcode = '42501';
  end if;
  if jsonb_typeof(p_answers) is distinct from 'array' or jsonb_array_length(p_answers) > 22 then
    raise exception 'Send a list of up to 22 positions.' using errcode = '22023';
  end if;
  for a in select value from jsonb_array_elements(p_answers) loop
    select * into old from public.position_rules where play_id = p_play and slot = a ->> 'slot';
    v_row := '{}'::jsonb;
    foreach f in array v_fields loop
      v_new := nullif(btrim(a ->> f), '');
      v_old := nullif(btrim(to_jsonb(old) ->> f), '');
      if v_new is not null and v_old is not null and v_new <> v_old and not p_replace then
        v_kept := v_kept || ((a ->> 'slot') || '.' || f);
        v_new := v_old;
      end if;
      v_row := v_row || jsonb_build_object(f, coalesce(v_new, v_old));
    end loop;
    insert into public.position_rules as r
      (play_id, slot, team_id, side, alignment, assignment, adjustment, key_read, recognize, react, notes)
    values (
      p_play, a ->> 'slot', pl.team_id, pl.side,
      v_row ->> 'alignment', v_row ->> 'assignment', v_row ->> 'adjustment',
      v_row ->> 'key_read', v_row ->> 'recognize', v_row ->> 'react', v_row ->> 'notes'
    )
    on conflict (play_id, slot) do update set
      alignment = excluded.alignment, assignment = excluded.assignment,
      adjustment = excluded.adjustment, key_read = excluded.key_read,
      recognize = excluded.recognize, react = excluded.react, notes = excluded.notes;
    v_saved := v_saved + 1;
  end loop;
  return jsonb_build_object('positions_saved', v_saved, 'kept', to_jsonb(v_kept));
end;
$$;

do $$
declare
  fn text;
begin
  foreach fn in array array[
    'public.agent_teams()',
    'public.agent_playbook(uuid)',
    'public.agent_play(uuid)',
    'public.agent_drawing(uuid, text)',
    'public.agent_formations(uuid)',
    'public.agent_roster(uuid)',
    'public.agent_save_draft(uuid, uuid, int, text, jsonb, jsonb, text, jsonb, text, uuid)',
    'public.agent_save_answers(uuid, jsonb, boolean)'
  ] loop
    execute format('revoke all on function %s from public, anon', fn);
    execute format('grant execute on function %s to authenticated', fn);
  end loop;
end $$;

commit;
