-- Daily Read results, for "how did everyone else do" on the public game at /daily.
-- Each finished day sends one row: the day, a random id the browser keeps (it names no one),
-- whom the ball went to on each of the five snaps and the points. Visitors can add a row but
-- can never read one back. A trigger adds every row into daily_read_stats, a single row of
-- totals per day, and that table is the only thing the page reads.
-- Rollback (not applied by supabase db push): supabase/down/20261218000000_daily_read_results.sql

begin;

create table public.daily_read_days (
  day date not null,
  player uuid not null,
  targets text[] not null,
  points smallint[] not null,
  created_at timestamptz not null default now(),
  primary key (day, player),
  constraint daily_read_days_five check (cardinality(targets) = 5 and cardinality(points) = 5),
  constraint daily_read_days_targets check (
    targets <@ array['X', 'H', 'Y', 'Z', 'RB', 'away', 'sack']::text[]
  ),
  constraint daily_read_days_points check (-40 <= all (points) and 200 >= all (points))
);

create table public.daily_read_stats (
  day date primary key,
  players integer not null default 0,
  points_sum integer not null default 0,
  -- Day points in buckets of 20, keyed from -200: bucket 0 is -200 to -181.
  histogram jsonb not null default '{}'::jsonb,
  -- One entry per snap: players, perfect (scored 200) and throws by target.
  snaps jsonb not null
);

create function app.daily_read_tally()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  day_points integer := 0;
  bucket text;
  tally jsonb;
  entry jsonb;
  i integer;
begin
  for i in 1..5 loop
    day_points := day_points + new.points[i];
  end loop;
  bucket := (floor((day_points + 200) / 20.0))::integer::text;

  insert into public.daily_read_stats (day, snaps)
  values (
    new.day,
    (select jsonb_agg(jsonb_build_object('players', 0, 'perfect', 0, 'targets', '{}'::jsonb))
     from generate_series(1, 5))
  )
  on conflict (day) do nothing;

  select s.snaps into tally from public.daily_read_stats s where s.day = new.day for update;

  for i in 1..5 loop
    entry := tally -> (i - 1);
    tally := jsonb_set(
      tally,
      array[(i - 1)::text],
      jsonb_build_object(
        'players', (entry ->> 'players')::integer + 1,
        'perfect', (entry ->> 'perfect')::integer + case when new.points[i] >= 200 then 1 else 0 end,
        'targets', (entry -> 'targets') || jsonb_build_object(
          new.targets[i],
          coalesce((entry -> 'targets' ->> new.targets[i])::integer, 0) + 1
        )
      )
    );
  end loop;

  update public.daily_read_stats s
  set players = s.players + 1,
      points_sum = s.points_sum + day_points,
      histogram = s.histogram || jsonb_build_object(
        bucket, coalesce((s.histogram ->> bucket)::integer, 0) + 1
      ),
      snaps = tally
  where s.day = new.day;

  return null;
end;
$$;

revoke all on function app.daily_read_tally() from public, anon, authenticated, service_role;

create trigger daily_read_days_tally
  after insert on public.daily_read_days
  for each row execute function app.daily_read_tally();

alter table public.daily_read_days enable row level security;
alter table public.daily_read_stats enable row level security;

revoke all on public.daily_read_days from anon, authenticated;
revoke all on public.daily_read_stats from anon, authenticated;
grant insert (day, player, targets, points) on public.daily_read_days to anon, authenticated;
grant select on public.daily_read_stats to anon, authenticated;

-- Only today's game can be sent (a day either side, for time zones). No select policy:
-- rows go in and are never read back.
create policy daily_read_days_insert on public.daily_read_days
  for insert to anon, authenticated
  with check (day between current_date - 1 and current_date + 1);

create policy daily_read_stats_read on public.daily_read_stats
  for select to anon, authenticated
  using (true);

commit;
