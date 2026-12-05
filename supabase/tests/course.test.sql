begin;
select plan(22);
set local search_path = public, extensions, auth;

-- 11 bought the course; 12 bought it and was refunded; 13 never bought it; 14 is on a paid
-- Team plan without buying (the course is not part of any plan).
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
  perform pg_temp.make_user('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa14', 'teamplan@example.com');
end $$;

insert into public.billing_accounts (id, stripe_customer_id, plan, status, current_period_end) values
  ('eeeeeeee-eeee-4eee-8eee-eeeeeeeeee01', 'cus_A', 'team', 'active', '2027-11-22 12:00+00');
insert into public.teams (id, name, season_ends_on, created_by, billing_account_id) values
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb01', 'Team A', '2026-12-31', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa14',
   'eeeeeeee-eeee-4eee-8eee-eeeeeeeeee01');
insert into public.memberships (team_id, user_id, role, position) values
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb01', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa14', 'head_coach', null);

-- One free and one paid lesson of our own, so the test does not depend on the content.
insert into public.course_lessons (slug, module_position, module_title, position, title, summary, minutes, free, ready) values
  ('test-free', 99, 'Test', 1, 'Free one', 'Free', 1, true, true),
  ('test-paid', 99, 'Test', 2, 'Paid one', 'Paid', 1, false, true);
insert into public.course_lesson_bodies (slug, body) values
  ('test-free', 'free text'),
  ('test-paid', 'paid text');

-- The webhook's writes, as the service role.
set local role service_role;
select is(
  public.course_apply_purchase('evt_1', 'checkout.session.completed',
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa11', 'cs_1', 'pi_1', 'cus_1', 2900, 'usd'),
  'applied', 'a completed checkout records the purchase');
select is(
  public.course_apply_purchase('evt_1', 'checkout.session.completed',
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa11', 'cs_1', 'pi_1', 'cus_1', 2900, 'usd'),
  'duplicate', 'a retried event is a no-op');
select is(
  public.course_apply_purchase('evt_2', 'checkout.session.completed',
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa12', 'cs_2', 'pi_2', 'cus_2', 2900, 'usd'),
  'applied', 'a second buyer');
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
  $$select body from public.course_lesson_bodies where slug in ('test-free', 'test-paid')$$,
  $$values ('free text'::text)$$,
  'signed out: the free lesson text only'
);
select throws_ok(
  $$select public.course_access()$$,
  '42501', null,
  'signed out: course_access is for signed-in users'
);
reset role;

-- Never bought it.
set local role authenticated;
select pg_temp.login('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa13');
select results_eq(
  $$select body from public.course_lesson_bodies where slug in ('test-free', 'test-paid')$$,
  $$values ('free text'::text)$$,
  'without a purchase: the free lesson text only'
);
select is(public.course_access(), false, 'without a purchase: no access');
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
  $$insert into public.course_purchases (user_id, stripe_checkout_session)
    values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa13', 'cs_fake')$$,
  '42501', null,
  'nobody can record a purchase from the app'
);
select throws_ok(
  $$select public.course_apply_purchase('evt_x', 'x', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa13', 'cs_x', null, null, 0, 'usd')$$,
  '42501', null,
  'the webhook function is service role only'
);

-- A paid team plan does not include the course.
select pg_temp.login('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa14');
select is(public.course_access(), false, 'a Team plan does not include the course');

-- Refunded.
select pg_temp.login('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa12');
select is(public.course_access(), false, 'a refund takes access away');

-- Bought it.
select pg_temp.login('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa11');
select results_eq(
  $$select body from public.course_lesson_bodies where slug in ('test-free', 'test-paid') order by slug$$,
  $$values ('free text'::text), ('paid text'::text)$$,
  'a buyer reads every lesson'
);
select is(public.course_access(), true, 'a buyer has access');
select lives_ok(
  $$insert into public.course_progress (slug) values ('test-paid')$$,
  'a buyer can finish a paid lesson'
);
select results_eq(
  $$select slug from public.course_progress$$,
  $$values ('test-paid'::text)$$,
  'each user sees only their own progress'
);
select results_eq(
  $$select user_id::text, amount_total from public.course_purchases$$,
  $$values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa11'::text, 2900)$$,
  'a buyer sees only their own purchase'
);
select throws_ok(
  $$insert into public.course_lesson_bodies (slug, body) values ('test-free', 'x')$$,
  '42501', null,
  'nobody writes lessons from the app'
);
reset role;

select * from finish();
rollback;
