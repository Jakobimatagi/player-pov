begin;
select plan(14);
set local search_path = public, extensions, auth;

-- Team A on an active Team subscription: 11 head coach, 13 player.
-- Team B on Starter: 21 head coach, 23 player.
-- Team C grandfathered on a manual Team plan: 31 coach.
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
  perform pg_temp.make_user('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa11', 'hc-a@example.com');
  perform pg_temp.make_user('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa13', 'player-a@example.com');
  perform pg_temp.make_user('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa21', 'hc-b@example.com');
  perform pg_temp.make_user('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa23', 'player-b@example.com');
  perform pg_temp.make_user('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa31', 'coach-c@example.com');
end $$;

insert into public.billing_accounts (id, stripe_customer_id, plan, status, current_period_end) values
  ('eeeeeeee-eeee-4eee-8eee-eeeeeeeeee01', 'cus_A', 'team', 'active', '2027-11-22 12:00+00');
insert into public.billing_accounts (id, plan, manual_until) values
  ('eeeeeeee-eeee-4eee-8eee-eeeeeeeeee03', 'team', now() + interval '30 days');
insert into public.teams (id, name, season_ends_on, created_by, billing_account_id) values
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb01', 'Team A', '2026-12-31', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa11',
   'eeeeeeee-eeee-4eee-8eee-eeeeeeeeee01'),
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb02', 'Team B', '2026-12-31', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa21', null),
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb03', 'Team C', '2026-12-31', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa31',
   'eeeeeeee-eeee-4eee-8eee-eeeeeeeeee03');
insert into public.memberships (team_id, user_id, role, position) values
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb01', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa11', 'head_coach', null),
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb01', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa13', 'player', 'QB'),
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb02', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa21', 'head_coach', null),
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb02', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa23', 'player', 'WR'),
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb03', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa31', 'head_coach', null);

-- One free and one paid lesson of our own, so the test does not depend on the content.
insert into public.course_lessons (slug, module_position, module_title, position, title, summary, minutes, free, ready) values
  ('test-free', 99, 'Test', 1, 'Free one', 'Free', 1, true, true),
  ('test-paid', 99, 'Test', 2, 'Paid one', 'Paid', 1, false, true);
insert into public.course_lesson_bodies (slug, body) values
  ('test-free', 'free text'),
  ('test-paid', 'paid text');

select results_eq(
  $$select id, 'course' = any(features) from public.plans order by id$$,
  $$values ('program'::text, true), ('starter'::text, false), ('team'::text, true)$$,
  'Team and Program include the course; Starter does not'
);

-- Signed out.
set local role anon;
select isnt_empty(
  $$select 1 from public.course_lessons where slug = 'test-paid'$$,
  'anyone can read the outline, locked lessons included'
);
select results_eq(
  $$select body from public.course_lesson_bodies where slug in ('test-free', 'test-paid')$$,
  $$values ('free text'::text)$$,
  'signed out: the free lesson text only'
);
select is(public.course_access(), false, 'signed out: no access');
reset role;

-- Starter team.
set local role authenticated;
select pg_temp.login('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa23');
select results_eq(
  $$select body from public.course_lesson_bodies where slug in ('test-free', 'test-paid')$$,
  $$values ('free text'::text)$$,
  'a Starter player reads the free lesson only'
);
select is(public.course_access(), false, 'a Starter player has no access');
select lives_ok(
  $$insert into public.course_progress (slug) values ('test-free')$$,
  'a Starter player can finish a free lesson'
);
select throws_ok(
  $$insert into public.course_progress (slug) values ('test-paid')$$,
  '42501', null,
  'a Starter player cannot finish a locked lesson'
);

-- Paid team: players get the course too, not just coaches.
select pg_temp.login('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa13');
select results_eq(
  $$select body from public.course_lesson_bodies where slug in ('test-free', 'test-paid') order by slug$$,
  $$values ('free text'::text), ('paid text'::text)$$,
  'a player on a Team plan reads every lesson'
);
select is(public.course_access(), true, 'a player on a Team plan has access');
select lives_ok(
  $$insert into public.course_progress (slug) values ('test-paid')$$,
  'a player on a Team plan can finish a paid lesson'
);
select results_eq(
  $$select slug from public.course_progress$$,
  $$values ('test-paid'::text)$$,
  'each user sees only their own progress'
);

-- Grandfathered team.
select pg_temp.login('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa31');
select is(public.course_access(), true, 'a grandfathered team has access');

reset role;
set local role authenticated;
select pg_temp.login('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa11');
select throws_ok(
  $$insert into public.course_lesson_bodies (slug, body) values ('test-free', 'x')$$,
  '42501', null,
  'nobody writes lessons from the app'
);
reset role;

select * from finish();
rollback;
