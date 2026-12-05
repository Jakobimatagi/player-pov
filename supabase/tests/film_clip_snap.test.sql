begin;
select plan(11);
set local search_path = public, extensions, auth;

-- Snap time and charted play on a clip (20261213120000_film_clip_snap.sql). Team A: 11 head
-- coach, 12 offensive coordinator, 13 QB. Team B: 21 head coach.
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

do $$
begin
  perform pg_temp.make_user('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa11', 'hc@example.com');
  perform pg_temp.make_user('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa12', 'oc@example.com');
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
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb01', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa13', 'player', 'QB', null),
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb02', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa21', 'head_coach', null, null);

insert into public.plays (id, team_id, name, side, current_version) values
  ('cccccccc-cccc-4ccc-8ccc-cccccccccc01', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb01', 'Charted', 'offense', 1),
  ('cccccccc-cccc-4ccc-8ccc-cccccccccc09', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb02', 'B play', 'offense', 1);

set local role authenticated;

-- A Hudl export game with one play, 0 to 6 seconds.
select pg_temp.login('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa12');
insert into public.film (team_id, title, source, created_by)
values ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb01', 'Export game', 'hudl_export',
        'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa12');
select set_config('test.film', (select id::text from public.film where title = 'Export game'), true);
insert into public.film_clips (team_id, film_id, play_number, start_ms, end_ms)
values ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb01', current_setting('test.film')::uuid, 1, 0, 6000);
select set_config('test.clip',
  (select id::text from public.film_clips where play_number = 1), true);

-- 1. The column, empty until set.
select has_column('public', 'film_clips', 'snap_ms', 'film_clips has a snap time');
select is(
  (select snap_ms from public.film_clips where id = current_setting('test.clip')::uuid),
  null::int,
  'a clip has no snap until the coach sets one'
);

-- 2. A coach sets the snap inside the clip and links the charted play.
select lives_ok(
  $$update public.film_clips
      set snap_ms = 1234, play_id = 'cccccccc-cccc-4ccc-8ccc-cccccccccc01'
    where id = current_setting('test.clip')::uuid$$,
  'a coach sets the snap and links the play charted from the clip'
);
select results_eq(
  $$select snap_ms, play_id from public.film_clips
    where id = current_setting('test.clip')::uuid$$,
  $$values (1234, 'cccccccc-cccc-4ccc-8ccc-cccccccccc01'::uuid)$$,
  'the snap and the play are saved on the clip'
);

-- 3. The snap stays inside the clip.
select throws_ok(
  $$update public.film_clips set snap_ms = 6001
    where id = current_setting('test.clip')::uuid$$,
  '23514', null,
  'a snap after the clip ends is refused'
);
select throws_ok(
  $$update public.film_clips set snap_ms = -1
    where id = current_setting('test.clip')::uuid$$,
  '23514', null,
  'a snap before the clip starts is refused'
);
select lives_ok(
  $$insert into public.film_clips (team_id, film_id, play_number, start_ms, end_ms, snap_ms)
    values ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb01', current_setting('test.film')::uuid,
            2, 0, 4000, 900)$$,
  'a clip can be added with its snap'
);

-- 4. Another team's play cannot be linked.
select throws_ok(
  $$update public.film_clips set play_id = 'cccccccc-cccc-4ccc-8ccc-cccccccccc09'
    where id = current_setting('test.clip')::uuid$$,
  '23503', null,
  'a clip cannot link another team''s play'
);

-- 5. Players and other teams cannot move the snap.
select pg_temp.login('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa13');
update public.film_clips set snap_ms = 10 where id = current_setting('test.clip')::uuid;
select pg_temp.login('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa21');
update public.film_clips set snap_ms = 20 where id = current_setting('test.clip')::uuid;
select pg_temp.login('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa11');
select is(
  (select snap_ms from public.film_clips where id = current_setting('test.clip')::uuid),
  1234,
  'a player and another team''s coach leave the snap alone'
);

-- 6. Clearing works, and deleting the play unlinks the clip.
select lives_ok(
  $$update public.film_clips set snap_ms = null
    where id = current_setting('test.clip')::uuid$$,
  'the head coach clears the snap'
);
reset role;
delete from public.plays where id = 'cccccccc-cccc-4ccc-8ccc-cccccccccc01';
select is(
  (select play_id from public.film_clips where id = current_setting('test.clip')::uuid),
  null::uuid,
  'deleting the charted play unlinks the clip'
);

select * from finish();
rollback;
