begin;
select plan(11);
set local search_path = public, extensions;

-- Visitors add a finished day.
set local role anon;
select lives_ok(
  $$insert into public.daily_read_days (day, player, targets, points)
    values (current_date, 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa01',
            array['X', 'H', 'RB', 'away', 'sack'], array[200, 120, 65, 80, 0])$$,
  'anon can send a finished day'
);
select throws_ok(
  $$insert into public.daily_read_days (day, player, targets, points)
    values (current_date, 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa01',
            array['X', 'X', 'X', 'X', 'X'], array[0, 0, 0, 0, 0])$$,
  '23505',
  null,
  'the same player sends a day only once'
);
select throws_ok(
  $$insert into public.daily_read_days (day, player, targets, points)
    values (current_date - 5, 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa02',
            array['X', 'X', 'X', 'X', 'X'], array[0, 0, 0, 0, 0])$$,
  '42501',
  null,
  'an old day cannot be sent'
);
select throws_ok(
  $$insert into public.daily_read_days (day, player, targets, points)
    values (current_date, 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa03',
            array['X', 'X', 'X', 'X', 'QB'], array[0, 0, 0, 0, 0])$$,
  '23514',
  null,
  'an unknown target is refused'
);
select throws_ok(
  $$insert into public.daily_read_days (day, player, targets, points)
    values (current_date, 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa04',
            array['X', 'X', 'X', 'X', 'X'], array[0, 0, 0, 0, 900])$$,
  '23514',
  null,
  'points out of range are refused'
);
select throws_ok(
  $$select * from public.daily_read_days$$,
  '42501',
  null,
  'anon cannot read the rows back'
);

-- The totals add up.
select is(
  (select players from public.daily_read_stats where day = current_date),
  1,
  'one player counted'
);
select is(
  (select points_sum from public.daily_read_stats where day = current_date),
  465,
  'day points added'
);
select is(
  (select (snaps -> 0 ->> 'perfect')::int from public.daily_read_stats where day = current_date),
  1,
  'a 200 counts as perfect'
);
select is(
  (select (snaps -> 2 -> 'targets' ->> 'RB')::int from public.daily_read_stats where day = current_date),
  1,
  'throws counted by target'
);
reset role;

select ok(
  not has_function_privilege('anon', 'app.daily_read_tally()', 'EXECUTE'),
  'anon cannot run the tally function'
);

select * from finish();
rollback;
