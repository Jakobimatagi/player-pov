-- clip_tracks (issue #102): same access as film_clips, team follows the clip, size limits.
begin;
select plan(28);
set local search_path = public, extensions, auth;

-- Team A: 11 head coach, 12 offensive coordinator, 15 defensive coordinator, 13 a QB with
-- an assigned book, 14 a WR with nothing assigned. Team B: 21 head coach.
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
end;
$$;

create function pg_temp.login(uid text)
returns void
language sql
as $$
  select set_config('request.jwt.claim.sub', uid, true);
  select set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
$$;
grant execute on function pg_temp.login(text) to authenticated;

-- The transcode worker: no signed-in user.
create function pg_temp.worker()
returns void
language sql
as $$
  select set_config('request.jwt.claim.sub', '', true);
  select set_config('request.jwt.claims', '{"role":"service_role"}', true);
$$;

do $$
begin
  perform pg_temp.make_user('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa11', 'hc@example.com');
  perform pg_temp.make_user('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa12', 'oc@example.com');
  perform pg_temp.make_user('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa15', 'dc@example.com');
  perform pg_temp.make_user('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa13', 'qb@example.com');
  perform pg_temp.make_user('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa14', 'wr@example.com');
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
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb01', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa15', 'coach', null, 'defense'),
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb01', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa13', 'player', 'QB', null),
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb01', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa14', 'player', 'WR', null),
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb02', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa21', 'head_coach', null, null);

-- Team A: a defense week folder (where film goes) and an offense book assigned to the QB
-- with one published play, P1. Team B: a folder, a play and a look.
insert into public.playbooks (id, team_id, name, side, created_by) values
  ('dddddddd-dddd-4ddd-8ddd-dddddddddd01', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb01', 'Week of Nov 23', 'defense',
   'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa11'),
  ('dddddddd-dddd-4ddd-8ddd-dddddddddd02', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb01', 'QB Install', 'offense',
   'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa11'),
  ('dddddddd-dddd-4ddd-8ddd-dddddddddd09', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb02', 'B folder', null,
   'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa21');
insert into public.plays (id, team_id, name, side, current_version, published_at) values
  ('cccccccc-cccc-4ccc-8ccc-cccccccccc01', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb01', 'Their Mesh', 'offense', 1, now()),
  ('cccccccc-cccc-4ccc-8ccc-cccccccccc02', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb01', 'Their Power', 'offense', 1, now()),
  ('cccccccc-cccc-4ccc-8ccc-cccccccccc09', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb02', 'B play', 'offense', 1, now());
insert into public.scout_looks (id, team_id, side, name) values
  ('eeeeeeee-eeee-4eee-8eee-eeeeeeeeee01', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb01', 'defense', 'Cover 3'),
  ('eeeeeeee-eeee-4eee-8eee-eeeeeeeeee09', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb02', 'defense', 'B look');
insert into public.playbook_plays (playbook_id, play_id, sort) values
  ('dddddddd-dddd-4ddd-8ddd-dddddddddd02', 'cccccccc-cccc-4ccc-8ccc-cccccccccc01', 0);
insert into public.assignments (team_id, playbook_id, assignee_user, created_by) values
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb01', 'dddddddd-dddd-4ddd-8ddd-dddddddddd02',
   'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa13', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa11');

-- Film and clips, made by the worker. Team A: clips 1 and 2. Team B: clip 9.
select pg_temp.worker();
insert into public.film (id, team_id, title, size_bytes) values
  ('ffffffff-ffff-4fff-8fff-ffffffffff01', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb01', 'A game', 1000),
  ('ffffffff-ffff-4fff-8fff-ffffffffff09', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb02', 'B game', 1000);
insert into public.film_clips (id, team_id, film_id, play_number, start_ms, end_ms) values
  ('11111111-1111-4111-8111-111111111101', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb01',
   'ffffffff-ffff-4fff-8fff-ffffffffff01', 1, 1000, 8000),
  ('11111111-1111-4111-8111-111111111102', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb01',
   'ffffffff-ffff-4fff-8fff-ffffffffff01', 2, 9000, 16000),
  ('11111111-1111-4111-8111-111111111109', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb02',
   'ffffffff-ffff-4fff-8fff-ffffffffff09', 1, 1000, 8000);

select set_config('test.h', '{0.05,0,-10,0,0.1,-5,0,0.0001,1}', true);
select set_config('test.tracks', '{"v":1,"t0":0,"hz":10,"players":[]}', true);

set local role authenticated;

-- 1. Writing.
select pg_temp.login('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa12');
select lives_ok(
  $$insert into public.clip_tracks (clip_id, team_id, homography, tracks)
    values ('11111111-1111-4111-8111-111111111101', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb01',
            current_setting('test.h')::real[], current_setting('test.tracks')::jsonb)$$,
  'a coach saves tracks for a clip'
);
select results_eq(
  $$select created_by, cardinality(homography) from public.clip_tracks
    where clip_id = '11111111-1111-4111-8111-111111111101'$$,
  $$values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa12'::uuid, 9)$$,
  'the author is the signed-in coach'
);
select throws_ok(
  $$insert into public.clip_tracks (clip_id, team_id, homography, tracks)
    values ('11111111-1111-4111-8111-111111111101', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb01',
            current_setting('test.h')::real[], current_setting('test.tracks')::jsonb)$$,
  '23505', null,
  'one row per clip'
);
select lives_ok(
  $$insert into public.clip_tracks (clip_id, team_id, homography, tracks)
    values ('11111111-1111-4111-8111-111111111101', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb01',
            current_setting('test.h')::real[], '{"v":1,"t0":0,"hz":5,"players":[]}')
    on conflict (clip_id) do update set homography = excluded.homography, tracks = excluded.tracks$$,
  'saving again upserts'
);
select is(
  (select (tracks->>'hz')::int from public.clip_tracks
   where clip_id = '11111111-1111-4111-8111-111111111101'),
  5,
  'the upsert replaced the tracks'
);
select throws_ok(
  $$insert into public.clip_tracks (clip_id, team_id, homography, tracks)
    values ('11111111-1111-4111-8111-111111111102', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb01',
            '{1,0,0,0,1,0,0,0}', current_setting('test.tracks')::jsonb)$$,
  '23514', null,
  'a homography has 9 entries'
);
select throws_ok(
  $$insert into public.clip_tracks (clip_id, team_id, homography, tracks)
    values ('11111111-1111-4111-8111-111111111102', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb01',
            '{1,0,0,0,1,0,0,0,null}', current_setting('test.tracks')::jsonb)$$,
  '23514', null,
  'a homography has no empty entries'
);
select throws_ok(
  $$insert into public.clip_tracks (clip_id, team_id, homography, tracks)
    values ('11111111-1111-4111-8111-111111111102', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb01',
            '{{1,0,0},{0,1,0},{0,0,1}}', current_setting('test.tracks')::jsonb)$$,
  '23514', null,
  'a homography is a flat array'
);
select throws_ok(
  $$insert into public.clip_tracks (clip_id, team_id, homography, tracks)
    values ('11111111-1111-4111-8111-111111111102', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb01',
            current_setting('test.h')::real[], '[]')$$,
  '23514', null,
  'tracks are an object'
);
select throws_ok(
  $$insert into public.clip_tracks (clip_id, team_id, homography, tracks)
    values ('11111111-1111-4111-8111-111111111102', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb01',
            current_setting('test.h')::real[], jsonb_build_object('pad', repeat('x', 65536)))$$,
  '23514', null,
  'tracks are at most 64 KB'
);
select throws_ok(
  $$insert into public.clip_tracks (clip_id, team_id, homography, tracks)
    values ('11111111-1111-4111-8111-111111111109', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb01',
            current_setting('test.h')::real[], current_setting('test.tracks')::jsonb)$$,
  '23514', null,
  'tracks go on a clip of the same team'
);
select throws_ok(
  $$insert into public.clip_tracks (clip_id, team_id, homography, tracks)
    values ('11111111-1111-4111-8111-111111111109', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb02',
            current_setting('test.h')::real[], current_setting('test.tracks')::jsonb)$$,
  '42501', null,
  'a coach cannot save tracks for another team'
);
select throws_ok(
  $$update public.clip_tracks set team_id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb02'
    where clip_id = '11111111-1111-4111-8111-111111111101'$$,
  '42501', null,
  'team cannot change'
);
select throws_ok(
  $$update public.clip_tracks set clip_id = '11111111-1111-4111-8111-111111111102'
    where clip_id = '11111111-1111-4111-8111-111111111101'$$,
  '42501', null,
  'clip cannot change'
);

-- Another coach fixes the tracks; the author stays.
select pg_temp.login('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa15');
select lives_ok(
  $$update public.clip_tracks set tracks = current_setting('test.tracks')::jsonb
    where clip_id = '11111111-1111-4111-8111-111111111101'$$,
  'any coach on the team fixes tracks'
);
select results_eq(
  $$select created_by, (tracks->>'hz')::int from public.clip_tracks
    where clip_id = '11111111-1111-4111-8111-111111111101'$$,
  $$values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa12'::uuid, 10)$$,
  'the fix landed and the author stayed'
);
select lives_ok(
  $$insert into public.clip_tracks (clip_id, team_id, homography, tracks)
    values ('11111111-1111-4111-8111-111111111102', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb01',
            current_setting('test.h')::real[], current_setting('test.tracks')::jsonb)$$,
  'tracks for the second clip'
);
-- Clip 1 is where the assigned play was charted from.
select lives_ok(
  $$update public.film_clips set play_id = 'cccccccc-cccc-4ccc-8ccc-cccccccccc01'
    where id = '11111111-1111-4111-8111-111111111101'$$,
  'clip 1 links to the assigned play'
);

-- 2. Reading.
select pg_temp.login('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa11');
select is((select count(*)::int from public.clip_tracks), 2, 'the head coach reads every clip''s tracks');

select pg_temp.login('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa13');
select results_eq(
  $$select clip_id from public.clip_tracks$$,
  $$values ('11111111-1111-4111-8111-111111111101'::uuid)$$,
  'a player reads only the tracks of a clip whose play is assigned to him'
);
select throws_ok(
  $$insert into public.clip_tracks (clip_id, team_id, homography, tracks)
    values ('11111111-1111-4111-8111-111111111102', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb01',
            current_setting('test.h')::real[], current_setting('test.tracks')::jsonb)
    on conflict (clip_id) do nothing$$,
  '42501', null,
  'a player cannot save tracks'
);
update public.clip_tracks set tracks = '{"v":1,"t0":0,"hz":1,"players":[]}'
  where clip_id = '11111111-1111-4111-8111-111111111101';
delete from public.clip_tracks;

select pg_temp.login('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa14');
select is((select count(*)::int from public.clip_tracks), 0, 'a player with nothing assigned reads nothing');

select pg_temp.login('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa21');
select is((select count(*)::int from public.clip_tracks), 0, 'another team reads nothing');
delete from public.clip_tracks;
update public.clip_tracks set tracks = '{"v":1,"t0":0,"hz":1,"players":[]}';

select pg_temp.login('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa11');
select results_eq(
  $$select count(*)::int, min((tracks->>'hz')::int) from public.clip_tracks$$,
  $$values (2, 10)$$,
  'players and other teams changed and deleted nothing'
);

set local role anon;
select throws_ok($$select * from public.clip_tracks$$, '42501', null, 'anon has no access');
set local role authenticated;

-- 3. Deleting.
select pg_temp.login('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa12');
select lives_ok(
  $$delete from public.clip_tracks where clip_id = '11111111-1111-4111-8111-111111111102'$$,
  'a coach deletes tracks'
);
select lives_ok(
  $$delete from public.film_clips where id = '11111111-1111-4111-8111-111111111101'$$,
  'a coach deletes the clip'
);
select is((select count(*)::int from public.clip_tracks), 0, 'deleting a clip deletes its tracks');

select * from finish();
rollback;
