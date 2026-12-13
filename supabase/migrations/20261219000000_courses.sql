-- More than one course, sold one at a time or as a bundle, and included in team plans.
-- Rollback (not applied by supabase db push): supabase/down/20261219000000_courses.sql
--
-- 1. courses: one row per course (Football IQ, Football Fundamentals), in catalog order.
--    Anyone can read it. Content migrations from scripts/build-course.mjs write it.
-- 2. course_lessons.course: the course each lesson belongs to. Slugs stay unique across all
--    courses, so /learn/<course>/<slug> and progress rows need no course column.
-- 3. course_purchases.product: what was bought. A course on its own is its id with dashes
--    as underscores (football_iq, football_fundamentals); courses_bundle is every course.
--    A buyer can hold one row per product.
-- 4. app.has_course(course): true when the caller bought that course or the bundle (not
--    refunded), or a team plan includes the courses for them: every coach on a Team or
--    Program plan, and every player on a Program plan.
-- 5. public.course_access(): the ids of the courses the caller can read in full, for the
--    app to pick "Start" or the Buy buttons. It replaces the old boolean version.
-- 6. public.course_apply_purchase gains p_product; the webhook passes Stripe's
--    metadata.product. Refunds still match on the payment intent.

begin;

-- 1. Courses.
create table public.courses (
  id text primary key check (id ~ '^[a-z0-9-]+$'),
  position int not null check (position > 0),
  title text not null,
  tagline text not null,
  -- Deferred so a content migration can reorder courses in one transaction.
  unique (position) deferrable initially deferred
);

insert into public.courses (id, position, title, tagline) values
  ('football-iq', 1, 'Football IQ',
   'Learn the language your coaches use, so the playbook makes sense the first time.');

alter table public.courses enable row level security;
revoke all on public.courses from anon, authenticated;
grant select on public.courses to anon, authenticated;
create policy courses_read on public.courses for select to anon, authenticated using (true);

-- 2. Lessons belong to a course. Every lesson so far is Football IQ.
alter table public.course_lessons
  add column course text not null default 'football-iq' references public.courses on delete cascade;
alter table public.course_lessons alter column course drop default;
alter table public.course_lessons drop constraint course_lessons_module_position_position_key;
alter table public.course_lessons
  add constraint course_lessons_course_module_position_position_key
  unique (course, module_position, position) deferrable initially deferred;

-- 3. Purchases by product. Every purchase so far is Football IQ.
alter table public.course_purchases
  add column product text not null default 'football_iq'
  check (product in ('football_iq', 'football_fundamentals', 'courses_bundle'));
alter table public.course_purchases alter column product drop default;
alter table public.course_purchases drop constraint course_purchases_pkey;
alter table public.course_purchases add primary key (user_id, product);

-- 4. Access. The old policies call the old app.has_course(), so they go first.
drop policy course_lesson_bodies_buyer_read on public.course_lesson_bodies;
drop policy course_progress_own_insert on public.course_progress;
drop function public.course_access();
drop function app.has_course();

-- Coaches on a Team or Program plan, and players on a Program plan, get every course.
create function app.plan_includes_courses()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.memberships m
    where m.user_id = (select auth.uid())
      and case app.plan_of(m.team_id)
        when 'program' then true
        when 'team' then m.role in ('head_coach', 'coach')
        else false
      end
  )
$$;

create function app.has_course(p_course text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select app.plan_includes_courses() or exists (
    select 1 from public.course_purchases p
    where p.user_id = (select auth.uid())
      and p.refunded_at is null
      and p.product in (pg_catalog.replace(p_course, '-', '_'), 'courses_bundle')
  )
$$;

-- Not for anon: no security definer function is (supabase/tests/anon_rpc.test.sql).
revoke all on function app.plan_includes_courses() from public;
revoke all on function app.has_course(text) from public;
grant execute on function app.plan_includes_courses() to authenticated, service_role;
grant execute on function app.has_course(text) to authenticated, service_role;

create policy course_lesson_bodies_buyer_read on public.course_lesson_bodies
  for select to authenticated
  using (
    exists (
      select 1 from public.course_lessons l
      where l.slug = course_lesson_bodies.slug and (select app.has_course(l.course))
    )
  );

-- Finishing a locked lesson needs access to its course; a free one does not.
create policy course_progress_own_insert on public.course_progress
  for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and exists (
      select 1 from public.course_lessons l
      where l.slug = course_progress.slug and (l.free or (select app.has_course(l.course)))
    )
  );

-- 5. The courses the caller can read in full, in catalog order. Signed-in users only.
create function public.course_access()
returns text[]
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(pg_catalog.array_agg(c.id order by c.position), '{}'::text[])
  from public.courses c
  where app.has_course(c.id)
$$;

revoke all on function public.course_access() from public;
grant execute on function public.course_access() to authenticated, service_role;

-- 6. Webhook writes, now with the product.
drop function public.course_apply_purchase(text, text, uuid, text, text, text, int, text);

create function public.course_apply_purchase(
  p_event_id text,
  p_event_type text,
  p_user uuid,
  p_product text,
  p_session text,
  p_payment_intent text,
  p_customer text,
  p_amount int,
  p_currency text
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.stripe_events (id, type) values (p_event_id, p_event_type)
  on conflict (id) do nothing;
  if not found then
    return 'duplicate';
  end if;
  if p_product not in ('football_iq', 'football_fundamentals', 'courses_bundle') then
    return 'unknown_product';
  end if;
  if not exists (select 1 from auth.users where id = p_user) then
    return 'unknown_user';
  end if;

  -- A second paid checkout for the same product (two tabs) keeps the first purchase row but
  -- restores access if it had been refunded. The extra payment is refunded by hand.
  insert into public.course_purchases
    (user_id, product, stripe_checkout_session, stripe_payment_intent, stripe_customer,
     amount_total, currency)
  values (p_user, p_product, p_session, p_payment_intent, p_customer, p_amount, p_currency)
  on conflict (user_id, product) do update set refunded_at = null
    where public.course_purchases.stripe_checkout_session = excluded.stripe_checkout_session
       or public.course_purchases.refunded_at is not null;
  return 'applied';
end;
$$;

revoke all on function public.course_apply_purchase(text, text, uuid, text, text, text, text, int, text)
  from public, anon, authenticated;
grant execute on function public.course_apply_purchase(text, text, uuid, text, text, text, text, int, text)
  to service_role;

commit;
