begin;
select plan(32);
set local search_path = public, extensions, auth;

-- 11 bought Football IQ; 12 bought it and was refunded; 13 never bought anything; 14 is a
-- head coach on a paid Team plan; 15 is a player on that Team plan; 16 is a player on a
-- Program plan; 17 bought the bundle. Team plans include every course for coaches, Program
-- plans for coaches and players.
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
  perform pg_temp.make_user('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa11', 'buyer@example.com');
  perform pg_temp.make_user('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa12', 'refunded@example.com');
  perform pg_temp.make_user('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa13', 'nobuy@example.com');
  perform pg_temp.make_user('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa14', 'teamcoach@example.com');
  perform pg_temp.make_user('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa15', 'teamplayer@example.com');
  perform pg_temp.make_user('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa16', 'programplayer@example.com');
  perform pg_temp.make_user('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa17', 'bundle@example.com');
end $$;

insert into public.billing_accounts (id, stripe_customer_id, plan, status, current_period_end) values
  ('eeeeeeee-eeee-4eee-8eee-eeeeeeeeee01', 'cus_A', 'team', 'active', '2027-11-22 12:00+00'),
  ('eeeeeeee-eeee-4eee-8eee-eeeeeeeeee02', 'cus_B', 'program', 'active', '2027-11-22 12:00+00');
insert into public.teams (id, name, season_ends_on, created_by, billing_account_id) values
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb01', 'Team A', '2026-12-31', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa14',
   'eeeeeeee-eeee-4eee-8eee-eeeeeeeeee01'),
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb02', 'Team B', '2026-12-31', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa14',
   'eeeeeeee-eeee-4eee-8eee-eeeeeeeeee02');
insert into public.memberships (team_id, user_id, role, position) values
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb01', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa14', 'head_coach', null),
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb01', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa15', 'player', null),
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb02', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa16', 'player', null);

-- A free and a paid lesson of our own in each course, so the test does not depend on the
-- content.
insert into public.course_lessons (slug, course, module_position, module_title, position, title, summary, minutes, free, ready) values
  ('test-free', 'football-iq', 99, 'Test', 1, 'Free one', 'Free', 1, true, true),
  ('test-paid', 'football-iq', 99, 'Test', 2, 'Paid one', 'Paid', 1, false, true),
  ('test-fun-free', 'football-fundamentals', 99, 'Test', 1, 'Free two', 'Free', 1, true, true),
  ('test-fun-paid', 'football-fundamentals', 99, 'Test', 2, 'Paid two', 'Paid', 1, false, true);
insert into public.course_lesson_bodies (slug, body) values
  ('test-free', 'free text'),
  ('test-paid', 'paid text'),
  ('test-fun-free', 'free fundamentals'),
  ('test-fun-paid', 'paid fundamentals');

create function pg_temp.bodies()
returns setof text
language sql
as $$
  select body from public.course_lesson_bodies
  where slug in ('test-free', 'test-paid', 'test-fun-free', 'test-fun-paid')
  order by body
$$;
grant execute on function pg_temp.bodies() to anon, authenticated;

select is(
  (select array_agg(id order by position) from public.courses),
  array['football-iq', 'football-fundamentals'],
  'both courses are in the catalog, in order'
);

-- The webhook's writes, as the service role.
set local role service_role;
select is(
  public.course_apply_purchase('evt_1', 'checkout.session.completed',
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa11', 'football_iq', 'cs_1', 'pi_1', 'cus_1', 2900, 'usd'),
  'applied', 'a completed checkout records the purchase');
select is(
  public.course_apply_purchase('evt_1', 'checkout.session.completed',
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa11', 'football_iq', 'cs_1', 'pi_1', 'cus_1', 2900, 'usd'),
  'duplicate', 'a retried event is a no-op');
select is(
  public.course_apply_purchase('evt_2', 'checkout.session.completed',
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa12', 'football_iq', 'cs_2', 'pi_2', 'cus_2', 2900, 'usd'),
  'applied', 'a second buyer');
select is(
  public.course_apply_purchase('evt_5', 'checkout.session.completed',
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa17', 'courses_bundle', 'cs_5', 'pi_5', 'cus_5', 4500, 'usd'),
  'applied', 'a bundle buyer');
select is(
  public.course_apply_purchase('evt_6', 'checkout.session.completed',
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa13', 'something_else', 'cs_6', 'pi_6', 'cus_6', 100, 'usd'),
  'unknown_product', 'an unknown product records nothing');
select is(public.course_apply_refund('evt_3', 'charge.refunded', 'pi_2'), 'refunded',
  'a full refund is recorded');
select is(public.course_apply_refund('evt_4', 'charge.refunded', 'pi_nope'), 'unknown_payment',
  'a refund for another payment changes nothing');
reset role;

-- Signed out.
set local role anon;
select isnt_empty(
  $$select 1 from public.course_lessons where slug = 'test-paid'$$,
  'anyone can read the outline, locked lessons included'
);
select results_eq(
  $$select * from pg_temp.bodies()$$,
  $$values ('free fundamentals'::text), ('free text'::text)$$,
  'signed out: the free lesson text only'
);
select throws_ok(
  $$select public.course_access()$$,
  '42501', null,
  'signed out: course_access is for signed-in users'
);
reset role;

-- Never bought anything.
set local role authenticated;
select pg_temp.login('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa13');
select results_eq(
  $$select * from pg_temp.bodies()$$,
  $$values ('free fundamentals'::text), ('free text'::text)$$,
  'without a purchase: the free lesson text only'
);
select is(public.course_access(), '{}'::text[], 'without a purchase: no courses');
select lives_ok(
  $$insert into public.course_progress (slug) values ('test-free')$$,
  'anyone signed in can finish a free lesson'
);
select throws_ok(
  $$insert into public.course_progress (slug) values ('test-paid')$$,
  '42501', null,
  'a locked lesson cannot be finished without a purchase'
);
select throws_ok(
  $$insert into public.course_purchases (user_id, product, stripe_checkout_session)
    values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa13', 'courses_bundle', 'cs_fake')$$,
  '42501', null,
  'nobody can record a purchase from the app'
);
select throws_ok(
  $$select public.course_apply_purchase('evt_x', 'x', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa13', 'courses_bundle', 'cs_x', null, null, 0, 'usd')$$,
  '42501', null,
  'the webhook function is service role only'
);

-- Plans.
select pg_temp.login('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa14');
select is(public.course_access(), array['football-iq', 'football-fundamentals'],
  'a coach on a Team plan has every course');
select results_eq(
  $$select count(*)::int from pg_temp.bodies()$$,
  $$values (4)$$,
  'a coach on a Team plan reads every lesson'
);
select pg_temp.login('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa15');
select is(public.course_access(), '{}'::text[], 'a player on a Team plan buys courses themselves');
select pg_temp.login('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa16');
select is(public.course_access(), array['football-iq', 'football-fundamentals'],
  'a player on a Program plan has every course');
select lives_ok(
  $$insert into public.course_progress (slug) values ('test-fun-paid')$$,
  'a player on a Program plan can finish a paid lesson'
);

-- Refunded.
select pg_temp.login('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa12');
select is(public.course_access(), '{}'::text[], 'a refund takes access away');

-- Bought the bundle.
select pg_temp.login('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa17');
select is(public.course_access(), array['football-iq', 'football-fundamentals'],
  'the bundle unlocks every course');

-- Bought Football IQ.
select pg_temp.login('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa11');
select results_eq(
  $$select * from pg_temp.bodies()$$,
  $$values ('free fundamentals'::text), ('free text'::text), ('paid text'::text)$$,
  'a Football IQ buyer reads Football IQ, not the other course'
);
select is(public.course_access(), array['football-iq'], 'a Football IQ buyer has that course');
select lives_ok(
  $$insert into public.course_progress (slug) values ('test-paid')$$,
  'a buyer can finish a paid lesson'
);
select throws_ok(
  $$insert into public.course_progress (slug) values ('test-fun-paid')$$,
  '42501', null,
  'a buyer cannot finish a locked lesson of the other course'
);
select results_eq(
  $$select slug from public.course_progress$$,
  $$values ('test-paid'::text)$$,
  'each user sees only their own progress'
);
select results_eq(
  $$select user_id::text, product, amount_total from public.course_purchases$$,
  $$values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa11'::text, 'football_iq'::text, 2900)$$,
  'a buyer sees only their own purchase'
);
select throws_ok(
  $$insert into public.course_lesson_bodies (slug, body) values ('test-free', 'x')$$,
  '42501', null,
  'nobody writes lessons from the app'
);
select throws_ok(
  $$insert into public.courses (id, position, title, tagline) values ('x', 9, 'x', 'x')$$,
  '42501', null,
  'nobody writes courses from the app'
);
reset role;

select * from finish();
rollback;
