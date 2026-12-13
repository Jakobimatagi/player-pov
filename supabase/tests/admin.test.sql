begin;
select plan(9);
set local search_path = public, extensions, auth;

-- 31 is the owner (in app.admins), 32 is an ordinary coach.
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

select pg_temp.make_user('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa31', 'owner@example.com');
select pg_temp.make_user('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa32', 'coach@example.com');
insert into app.admins (user_id) values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa31');

select ok(
  not has_function_privilege('anon', 'public.admin_overview(int)', 'EXECUTE'),
  'anon cannot call admin_overview'
);
select ok(
  not has_function_privilege('anon', 'public.is_admin()', 'EXECUTE'),
  'anon cannot call is_admin'
);
select ok(
  not has_table_privilege('authenticated', 'app.admins', 'SELECT')
    and not has_table_privilege('authenticated', 'app.admins', 'INSERT'),
  'signed-in users cannot read or add admins'
);

set local role authenticated;

select pg_temp.login('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa32');
select is(public.is_admin(), false, 'an ordinary coach is not an admin');
select throws_ok(
  $$select public.admin_overview(12)$$,
  '42501', 'Admins only',
  'an ordinary coach is refused the admin numbers'
);

select pg_temp.login('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa31');
select is(public.is_admin(), true, 'the owner is an admin');
select ok(
  public.admin_overview(12) ?& array['totals', 'weekly', 'plans', 'manual_plans', 'courses'],
  'the owner gets every section'
);
select is(
  jsonb_array_length(public.admin_overview(8) -> 'weekly'),
  8,
  'one row per week asked for'
);
select ok(
  (public.admin_overview(12) -> 'totals' ->> 'users')::int >= 2,
  'totals count every account'
);

reset role;
select * from finish();
rollback;
