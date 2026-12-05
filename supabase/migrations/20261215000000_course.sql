-- Football IQ, the in-app course, sold as a one-time purchase per person.
-- Rollback (not applied by supabase db push): supabase/down/20261215000000_course.sql
--
-- 1. course_purchases: one row per buyer, written only by the stripe-webhook function when
--    a Stripe Checkout payment for the course completes. A full refund sets refunded_at,
--    which takes access away. The course is not part of any team plan: a player, parent or
--    coach buys it for their own account, with or without a team.
-- 2. course_lessons: the outline (module, title, summary, minutes, free, ready). Anyone can
--    read it, signed in or not, so the course page can show what is locked.
-- 3. course_lesson_bodies: the lesson text, one row per written lesson. A row is readable
--    when the lesson is free, or when the caller has bought the course. The text never
--    reaches a browser that cannot read it, so the paywall is the database and not the app.
-- 4. course_progress: lessons a user has finished. Each user reads and writes their own.
-- 5. public.course_access(): true when the caller can read every lesson. The app uses it
--    to choose between "Start" and the Buy button.
-- 6. public.course_apply_purchase / course_apply_refund: the webhook's writes. Each records
--    the Stripe event id first, so a retried event is a no-op. Service role only.
--
-- Lesson rows come from course/football-iq/*.md through scripts/build-course.mjs, which
-- writes a separate content migration. Only migrations (the postgres role) write lessons.

begin;

-- 1. Purchases.
create table public.course_purchases (
  user_id uuid primary key references auth.users on delete cascade,
  stripe_checkout_session text not null unique,
  stripe_payment_intent text unique,
  stripe_customer text,
  amount_total int,
  currency text,
  purchased_at timestamptz not null default now(),
  refunded_at timestamptz
);

-- True when the caller has bought the course and it has not been refunded.
create function app.has_course()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.course_purchases p
    where p.user_id = (select auth.uid()) and p.refunded_at is null
  )
$$;

-- Not for anon: no security definer function is (supabase/tests/anon_rpc.test.sql). The
-- lesson-body policy that calls it applies to signed-in users only.
revoke all on function app.has_course() from public;
grant execute on function app.has_course() to authenticated, service_role;

-- 2. The outline.
create table public.course_lessons (
  slug text primary key check (slug ~ '^[a-z0-9-]+$'),
  module_position int not null check (module_position > 0),
  module_title text not null,
  position int not null check (position > 0),
  title text not null,
  summary text not null,
  minutes int not null check (minutes > 0),
  -- Readable without a paid plan: the preview.
  free boolean not null default false,
  -- False while the lesson is outlined but not written; the app shows "Coming soon".
  ready boolean not null default false,
  -- Deferred so a content migration can reorder lessons in one transaction.
  unique (module_position, position) deferrable initially deferred
);

-- 3. The text.
create table public.course_lesson_bodies (
  slug text primary key references public.course_lessons on delete cascade,
  body text not null
);

-- 4. Progress.
create table public.course_progress (
  user_id uuid not null references auth.users on delete cascade default auth.uid(),
  slug text not null references public.course_lessons on delete cascade,
  completed_at timestamptz not null default now(),
  primary key (user_id, slug)
);

-- 5. Access. Signed-in users only; the app answers false without calling it when signed out.
create function public.course_access()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(app.has_course(), false)
$$;

revoke all on function public.course_access() from public;
grant execute on function public.course_access() to authenticated, service_role;

-- 6. Webhook writes.
create function public.course_apply_purchase(
  p_event_id text,
  p_event_type text,
  p_user uuid,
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
  if not exists (select 1 from auth.users where id = p_user) then
    return 'unknown_user';
  end if;

  -- A second paid checkout for the same person (two tabs) keeps the first purchase row but
  -- restores access if it had been refunded. The extra payment is refunded by hand.
  insert into public.course_purchases
    (user_id, stripe_checkout_session, stripe_payment_intent, stripe_customer, amount_total, currency)
  values (p_user, p_session, p_payment_intent, p_customer, p_amount, p_currency)
  on conflict (user_id) do update set refunded_at = null
    where public.course_purchases.stripe_checkout_session = excluded.stripe_checkout_session
       or public.course_purchases.refunded_at is not null;
  return 'applied';
end;
$$;

create function public.course_apply_refund(p_event_id text, p_event_type text, p_payment_intent text)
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
  update public.course_purchases set refunded_at = pg_catalog.now()
  where stripe_payment_intent = p_payment_intent and refunded_at is null;
  return case when found then 'refunded' else 'unknown_payment' end;
end;
$$;

revoke all on function public.course_apply_purchase(text, text, uuid, text, text, text, int, text)
  from public, anon, authenticated;
revoke all on function public.course_apply_refund(text, text, text) from public, anon, authenticated;
grant execute on function public.course_apply_purchase(text, text, uuid, text, text, text, int, text)
  to service_role;
grant execute on function public.course_apply_refund(text, text, text) to service_role;

-- RLS.
alter table public.course_purchases enable row level security;
alter table public.course_lessons enable row level security;
alter table public.course_lesson_bodies enable row level security;
alter table public.course_progress enable row level security;

revoke all on public.course_purchases, public.course_lessons, public.course_lesson_bodies,
  public.course_progress from anon, authenticated;
grant select on public.course_purchases to authenticated;
grant select on public.course_lessons to anon, authenticated;
grant select on public.course_lesson_bodies to anon, authenticated;
grant select, insert, delete on public.course_progress to authenticated;

create policy course_purchases_own_read on public.course_purchases
  for select to authenticated
  using (user_id = (select auth.uid()));

create policy course_lessons_read on public.course_lessons
  for select to anon, authenticated
  using (true);

create policy course_lesson_bodies_free_read on public.course_lesson_bodies
  for select to anon, authenticated
  using (
    exists (
      select 1 from public.course_lessons l
      where l.slug = course_lesson_bodies.slug and l.free
    )
  );

create policy course_lesson_bodies_buyer_read on public.course_lesson_bodies
  for select to authenticated
  using ((select app.has_course()));

create policy course_progress_own_read on public.course_progress
  for select to authenticated
  using (user_id = (select auth.uid()));

-- Finishing a locked lesson needs access to it; a free one does not.
create policy course_progress_own_insert on public.course_progress
  for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and (
      exists (select 1 from public.course_lessons l where l.slug = course_progress.slug and l.free)
      or (select app.has_course())
    )
  );

create policy course_progress_own_delete on public.course_progress
  for delete to authenticated
  using (user_id = (select auth.uid()));

commit;
