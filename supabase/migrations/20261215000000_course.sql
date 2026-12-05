-- Football IQ, the in-app course.
-- Rollback (not applied by supabase db push): supabase/down/20261215000000_course.sql
--
-- 1. plans.features gains 'course'. Team and Program include it; Starter does not.
--    Grandfathered teams (manual_until) are on Team, so they get it too.
-- 2. course_lessons: the outline (module, title, summary, minutes, free, ready). Anyone can
--    read it, signed in or not, so the course page can show what is locked.
-- 3. course_lesson_bodies: the lesson text, one row per written lesson. A row is readable
--    when the lesson is free, or when the caller belongs to any team whose plan includes
--    the course. The text never reaches a browser that cannot read it, so the paywall is
--    the database and not the app.
-- 4. course_progress: lessons a user has finished. Each user reads and writes their own.
-- 5. public.course_access(): true when the caller can read every lesson. The app uses it
--    to choose between "Start" and the upgrade message.
--
-- Lesson rows come from course/football-iq/*.md through scripts/build-course.mjs, which
-- writes a separate content migration. Only migrations (the postgres role) write lessons.

begin;

-- 1. The course feature.
alter table public.plans drop constraint plans_features_check;
alter table public.plans add constraint plans_features_check
  check (features <@ array['homework', 'scout_packs', 'depth_chart', 'activity', 'film', 'course']);

update public.plans set features = features || array['course']
where id in ('team', 'program') and not ('course' = any(features));

-- True when the caller belongs to any team whose plan includes the course.
create function app.has_course()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.memberships m
    where m.user_id = (select auth.uid())
      and app.plan_allows(m.team_id, 'course')
  )
$$;

-- Anon may call it (it returns false) because the lesson-body policy runs it for anon too.
revoke all on function app.has_course() from public;
grant execute on function app.has_course() to anon, authenticated, service_role;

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

-- 5. Access.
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
grant execute on function public.course_access() to anon, authenticated, service_role;

-- RLS.
alter table public.course_lessons enable row level security;
alter table public.course_lesson_bodies enable row level security;
alter table public.course_progress enable row level security;

revoke all on public.course_lessons, public.course_lesson_bodies, public.course_progress
  from anon, authenticated;
grant select on public.course_lessons to anon, authenticated;
grant select on public.course_lesson_bodies to anon, authenticated;
grant select, insert, delete on public.course_progress to authenticated;

create policy course_lessons_read on public.course_lessons
  for select to anon, authenticated
  using (true);

create policy course_lesson_bodies_read on public.course_lesson_bodies
  for select to anon, authenticated
  using (
    exists (
      select 1 from public.course_lessons l
      where l.slug = course_lesson_bodies.slug and l.free
    )
    or (select app.has_course())
  );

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
