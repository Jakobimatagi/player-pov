begin;
select plan(42);
set local search_path = public, extensions, auth;

-- Team A: 11 head coach with a seat, 12 offensive coordinator with a seat, 16 a coach with no
-- seat, 13 a player. Team B: 21 its head coach, with a seat.
create function pg_temp.make_user(uid uuid, email text)
returns void
language plpgsql
as $$
begin
  insert into auth.users (
    instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
    raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
    confirmation_token, email_change, email_change_token_new, recovery_token
  ) values (
    '00000000-0000-0000-0000-000000000000',
    uid, 'authenticated', 'authenticated', email,
    extensions.crypt('password1234', extensions.gen_salt('bf')),
    now(),
    '{"provider":"email","providers":["email"]}'::jsonb,
    jsonb_build_object('display_name', email),
    now(), now(), '', '', '', ''
  );
  -- One session each, with the same id as the user.
  insert into auth.sessions (id, user_id, created_at, updated_at) values (uid, uid, now(), now());
end;
$$;

-- Act as someone's agent, or as the person in the app.
create function pg_temp.agent(uid uuid) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object(
    'sub', uid, 'role', 'authenticated', 'client_id', 'an-agent', 'session_id', uid
  )::text, true);
$$;
create function pg_temp.person(uid uuid) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object(
    'sub', uid, 'role', 'authenticated', 'session_id', uid
  )::text, true);
$$;
create function pg_temp.path(p text) returns void language sql as $$
  select set_config('request.path', p, true);
$$;
create function pg_temp.save(play uuid, expected int, side text, folder uuid default null)
returns jsonb language sql as $$
  select public.agent_save_draft(
    'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb01', play, expected, 'Flood',
    jsonb_build_object('schemaVersion', 1, 'side', side, 'name', 'Flood'),
    '{"schemaVersion":1,"players":[{"id":"x","team":"offense"}]}',
    repeat('a', 64), '{"schemaVersion":1}', repeat('b', 64), folder
  );
$$;
grant execute on function pg_temp.agent(uuid), pg_temp.person(uuid), pg_temp.path(text),
  pg_temp.save(uuid, int, text, uuid) to authenticated;

do $$
begin
  perform pg_temp.make_user('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa11', 'hc@example.com');
  perform pg_temp.make_user('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa12', 'oc@example.com');
  perform pg_temp.make_user('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa16', 'coach@example.com');
  perform pg_temp.make_user('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa13', 'qb@example.com');
  perform pg_temp.make_user('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa21', 'hc-b@example.com');
end $$;

insert into public.teams (id, name, season_ends_on, created_by) values
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb01', 'Team A', '2026-12-31', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa11'),
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb02', 'Team B', '2026-12-31', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa21');
-- Paid plan for these fixtures; Starter limits are tested in plan_limits.test.sql.
do $paid$
declare
  r record;
  account uuid;
begin
  for r in select id from public.teams where billing_account_id is null loop
    insert into public.billing_accounts (plan, manual_until) values ('program', 'infinity')
    returning id into account;
    update public.teams set billing_account_id = account where id = r.id;
  end loop;
end $paid$;

insert into public.memberships (team_id, user_id, role, position, coordinates) values
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb01', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa11', 'head_coach', null, null),
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb01', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa12', 'coach', null, 'offense'),
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb01', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa16', 'coach', null, null),
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb01', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa13', 'player', 'QB', null),
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb02', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa21', 'head_coach', null, null);
insert into public.agent_seats (team_id, user_id) values
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb01', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa11'),
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb01', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa12'),
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb01', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa13'),
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb02', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa21');
insert into public.roster_players (team_id, name, jersey, position) values
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb01', 'Sam Secret', 7, 'QB');
insert into public.playbooks (id, team_id, name, side, created_by) values
  ('dddddddd-dddd-4ddd-8ddd-dddddddddd01', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb01', 'Base', 'offense', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa11'),
  ('dddddddd-dddd-4ddd-8ddd-dddddddddd02', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb02', 'Theirs', 'offense', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa21');

-- ---------------------------------------------------------------- The lock
select is(
  (select 'pgrst.db_pre_request=api_gate.check_request' = any (s.setconfig)
   from pg_db_role_setting s join pg_roles r on r.oid = s.setrole where r.rolname = 'authenticator'),
  true, 'every Data API request runs the check first'
);

set local role authenticated;
select pg_temp.agent('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa11');
select pg_temp.path('/rpc/agent_teams');
select lives_ok('select api_gate.check_request()', 'an agent can call an agent function');
select pg_temp.path('/roster_players');
select throws_ok('select api_gate.check_request()', '42501', null, 'not a table');
select pg_temp.path('/rpc/publish_play');
select throws_ok('select api_gate.check_request()', '42501', null, 'not another function');
select pg_temp.path('/rpc/agent_teams/../publish_play');
select throws_ok('select api_gate.check_request()', '42501', null, 'not a path that only starts right');
select pg_temp.path('');
select throws_ok('select api_gate.check_request()', '42501', null, 'not the API description');

select pg_temp.person('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa11');
select pg_temp.path('/rpc/publish_play');
select lives_ok('select api_gate.check_request()', 'a person in the app is not held back');
select is((select count(*)::int from public.agent_seats), 3, 'a coach sees their own team’s seats');
select throws_ok(
  $$insert into public.agent_seats (team_id, user_id)
    values ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb01', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa16')$$,
  '42501', null, 'a coach can’t give out a seat'
);
reset role;
set local role anon;
select set_config('request.jwt.claims', '{"role":"anon"}', true);
select lives_ok('select api_gate.check_request()', 'nor is someone who is not signed in');
select set_config('request.jwt.claims', '', true);
select lives_ok('select api_gate.check_request()', 'nor a request with no claims at all');
reset role;

insert into storage.buckets (id, name) values ('agent-test', 'agent-test');
insert into storage.objects (bucket_id, name) values ('agent-test', 'a.mp4');
create policy test_read_all on storage.objects for select to authenticated using (true);
set local role authenticated;
select pg_temp.person('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa11');
select is((select count(*)::int from storage.objects where bucket_id = 'agent-test'), 1, 'a person can read a file');
select pg_temp.agent('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa11');
select is((select count(*)::int from storage.objects where bucket_id = 'agent-test'), 0, 'an agent can’t');

-- ---------------------------------------------------------------- Who gets in
select is(public.agent_teams() -> 0 ->> 'agent_access', 'true', 'a seat turns access on');
select lives_ok($$select public.agent_playbook('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb01')$$, 'a seat reads the playbook');
select throws_ok($$select public.agent_playbook('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb02')$$, '42501', null, 'not another team’s');
select throws_ok($$select public.agent_roster('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb02')$$, '42501', null, 'nor its roster');
select throws_ok('select public.agent_playbook(null)', '42501', null, 'nor no team at all');
select throws_ok(
  $$select public.agent_drawing('dddddddd-dddd-4ddd-8ddd-dddddddddd02', 'x')$$,
  'P0002', null, 'another team’s folder looks like no folder'
);
select pg_temp.agent('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa16');
select is(public.agent_teams() -> 0 ->> 'agent_access', 'false', 'no seat, no access');
select throws_ok($$select public.agent_playbook('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb01')$$, 'PLAN1', null, 'and the refusal says why');
select pg_temp.agent('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa13');
select is(public.agent_teams(), '[]'::jsonb, 'a player’s agent finds no team');
select throws_ok($$select public.agent_playbook('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb01')$$, '42501', null, 'even with a seat');

-- ---------------------------------------------------------------- What comes back
select pg_temp.agent('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa11');
select is(
  public.agent_roster('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb01') -> 'players' -> 0,
  '{"jersey": 7, "position": "QB", "also_plays": []}'::jsonb,
  'a player is a number and a position'
);
select unalike(
  public.agent_roster('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb01')::text, '%Secret%', 'never a name'
);

-- ---------------------------------------------------------------- What it can save
select set_config('test.play', pg_temp.save(null, null, 'offense', 'dddddddd-dddd-4ddd-8ddd-dddddddddd01') ->> 'play_id', true);
select is(
  (select published_at is null and created_by = auth.uid() from public.plays where id = current_setting('test.play')::uuid),
  true, 'a new play is a draft, under the coach’s name'
);
select is(
  (select count(*)::int from public.playbook_plays where play_id = current_setting('test.play')::uuid),
  1, 'in the folder they asked for'
);
select is(
  (select compiler_version from public.play_versions where play_id = current_setting('test.play')::uuid),
  'agent', 'marked as an agent’s work'
);
select throws_ok(
  $$select pg_temp.save(null, null, 'offense', 'dddddddd-dddd-4ddd-8ddd-dddddddddd02')$$,
  'P0002', null, 'not into another team’s folder'
);
select is((pg_temp.save(current_setting('test.play')::uuid, 1, 'offense') ->> 'version')::int, 2, 'a draft takes a new version');
select throws_ok($$select pg_temp.save(current_setting('test.play')::uuid, 1, 'offense')$$, null, null, 'an old version number is refused');
select throws_ok($$select pg_temp.save(current_setting('test.play')::uuid, 2, 'defense')$$, '22023', null, 'a play can’t switch sides');

select pg_temp.agent('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa12');
select throws_ok($$select pg_temp.save(null, null, 'defense')$$, '42501', null, 'an offensive coordinator’s agent can’t write defense');

select pg_temp.agent('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa11');
select is(
  public.agent_save_answers(current_setting('test.play')::uuid, '[{"slot":"x","alignment":"Numbers"}]') ->> 'positions_saved',
  '1', 'answers save on a draft'
);
select is(
  public.agent_save_answers(current_setting('test.play')::uuid, '[{"slot":"x","alignment":"Hash","react":"Sit"}]') -> 'kept',
  '["x.alignment"]'::jsonb, 'and never write over what is there'
);
select is(
  (select alignment || '/' || react from public.position_rules where play_id = current_setting('test.play')::uuid and slot = 'x'),
  'Numbers/Sit', 'but fill the blanks'
);
select lives_ok(
  $$select public.agent_save_answers(current_setting('test.play')::uuid, '[{"slot":"x","alignment":"Hash"}]', true)$$,
  'unless told to replace'
);

reset role;
update public.plays set published_at = now() where id = current_setting('test.play')::uuid;
set local role authenticated;
select throws_ok($$select pg_temp.save(current_setting('test.play')::uuid, 2, 'offense')$$, '42501', null, 'a published play is closed');
select throws_ok(
  $$select public.agent_save_answers(current_setting('test.play')::uuid, '[{"slot":"x","react":"Go"}]', true)$$,
  '42501', null, 'and so are its answers'
);

-- ---------------------------------------------------------------- Turning it off
reset role;
update public.agent_seats set expires_at = now() - interval '1 minute'
where user_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa11';
set local role authenticated;
select throws_ok($$select public.agent_playbook('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb01')$$, 'PLAN1', null, 'a seat that ran out is no seat');
reset role;
update public.agent_seats set expires_at = null;
delete from auth.sessions where user_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa11';
set local role authenticated;
select pg_temp.path('/rpc/agent_playbook');
select throws_ok('select api_gate.check_request()', '42501', null, 'a disconnected agent is stopped at the door');
reset role;
delete from public.memberships where user_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa12';
select is(
  (select count(*)::int from public.agent_seats where user_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa12'),
  0, 'leaving the team gives up the seat'
);

select * from finish();
rollback;
