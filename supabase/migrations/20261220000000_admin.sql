-- Owner admin page (/admin): who may open it, and the database half of its numbers.
-- Rollback (not applied by supabase db push): supabase/down/20261220000000_admin.sql
--
-- 1. app.admins: the accounts that can open /admin. No client role can read or write it;
--    rows are added by hand in the SQL editor (never in a migration, so no account id or
--    email lands in the public repo):
--      insert into app.admins (user_id) select id from auth.users where email = '<owner email>';
-- 2. public.is_admin(): true when the caller is in app.admins. The app uses it only to pick
--    between the dashboard and a "Page not found" screen; the data below checks again.
-- 3. public.admin_overview(p_weeks): signups, teams, plays, plans and course sales for the
--    admin page. Refuses everyone not in app.admins (42501). Security definer, so it reads
--    across every team; it returns counts and sums only, never names or emails.
--    The admin-stats edge function calls it as the signed-in user, then adds Stripe numbers.

begin;

-- 1. Admins.
create table app.admins (
  user_id uuid primary key references auth.users on delete cascade,
  created_at timestamptz not null default now()
);
alter table app.admins enable row level security;
revoke all on app.admins from public, anon, authenticated;

-- 2. Is the caller an admin?
create function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from app.admins a where a.user_id = (select auth.uid()))
$$;
revoke all on function public.is_admin() from public, anon;
grant execute on function public.is_admin() to authenticated;

-- 3. The numbers.
create function public.admin_overview(p_weeks int default 12)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  weeks int := least(greatest(coalesce(p_weeks, 12), 1), 52);
  first_week date;
  result jsonb;
begin
  if not public.is_admin() then
    raise exception 'Admins only' using errcode = '42501';
  end if;

  first_week := (date_trunc('week', pg_catalog.now()) - make_interval(weeks => weeks - 1))::date;

  select jsonb_build_object(
    'generated_at', pg_catalog.now(),
    'totals', jsonb_build_object(
      'users', (select count(*) from auth.users),
      'users_30d', (
        select count(*) from auth.users u where u.created_at > pg_catalog.now() - interval '30 days'
      ),
      'head_coaches', (
        select count(distinct m.user_id) from public.memberships m where m.role = 'head_coach'
      ),
      'coaches', (
        select count(distinct m.user_id) from public.memberships m where m.role = 'coach'
      ),
      'players', (
        select count(distinct m.user_id) from public.memberships m where m.role = 'player'
      ),
      'teams', (select count(*) from public.teams),
      'plays', (select count(*) from public.plays p where p.archived_at is null),
      'published_plays', (
        select count(*) from public.plays p
        where p.archived_at is null and p.published_at is not null
      )
    ),
    'weekly', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'week', w.week,
        'signups', (
          select count(*) from auth.users u
          where u.created_at >= w.week and u.created_at < w.week + 7
        ),
        'teams', (
          select count(*) from public.teams t
          where t.created_at >= w.week and t.created_at < w.week + 7
        ),
        'plays', (
          select count(*) from public.plays p
          where p.created_at >= w.week and p.created_at < w.week + 7
        )
      ) order by w.week), '[]'::jsonb)
      from (
        select (first_week + i * 7) as week
        from generate_series(0, weeks - 1) as i
      ) w
    ),
    -- Every team's plan as the app sees it (Starter when nothing paid is running).
    'plans', (
      select coalesce(jsonb_object_agg(x.plan, x.teams), '{}'::jsonb)
      from (
        select app.plan_of(t.id) as plan, count(*) as teams
        from public.teams t
        group by 1
      ) x
    ),
    -- Paid plans set by hand (grandfathered teams, school invoices), still running.
    'manual_plans', (
      select count(*) from public.billing_accounts ba where ba.manual_until > pg_catalog.now()
    ),
    'courses', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'product', c.product,
        'sold', c.sold,
        'refunded', c.refunded,
        'amount', c.amount
      ) order by c.product), '[]'::jsonb)
      from (
        select
          cp.product,
          count(*) as sold,
          count(*) filter (where cp.refunded_at is not null) as refunded,
          coalesce(sum(cp.amount_total) filter (where cp.refunded_at is null), 0) as amount
        from public.course_purchases cp
        group by cp.product
      ) c
    )
  ) into result;

  return result;
end;
$$;
revoke all on function public.admin_overview(int) from public, anon;
grant execute on function public.admin_overview(int) to authenticated;

commit;
