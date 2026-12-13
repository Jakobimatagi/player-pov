-- Rollback for 20261219000000_courses.sql. Lessons and purchases of any course other than
-- Football IQ are deleted, and plans stop including the course.

begin;

delete from public.course_lessons where course <> 'football-iq';
delete from public.course_purchases where product <> 'football_iq';

drop function if exists public.course_apply_purchase(text, text, uuid, text, text, text, text, int, text);
drop policy if exists course_lesson_bodies_buyer_read on public.course_lesson_bodies;
drop policy if exists course_progress_own_insert on public.course_progress;
drop function if exists public.course_access();
drop function if exists app.has_course(text);
drop function if exists app.plan_includes_courses();

alter table public.course_purchases drop constraint course_purchases_pkey;
alter table public.course_purchases add primary key (user_id);
alter table public.course_purchases drop column product;

alter table public.course_lessons drop constraint course_lessons_course_module_position_position_key;
alter table public.course_lessons
  add constraint course_lessons_module_position_position_key
  unique (module_position, position) deferrable initially deferred;
alter table public.course_lessons drop column course;
drop table public.courses;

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
revoke all on function app.has_course() from public;
grant execute on function app.has_course() to authenticated, service_role;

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

create policy course_lesson_bodies_buyer_read on public.course_lesson_bodies
  for select to authenticated
  using ((select app.has_course()));

create policy course_progress_own_insert on public.course_progress
  for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and (
      exists (select 1 from public.course_lessons l where l.slug = course_progress.slug and l.free)
      or (select app.has_course())
    )
  );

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
  insert into public.course_purchases
    (user_id, stripe_checkout_session, stripe_payment_intent, stripe_customer, amount_total, currency)
  values (p_user, p_session, p_payment_intent, p_customer, p_amount, p_currency)
  on conflict (user_id) do update set refunded_at = null
    where public.course_purchases.stripe_checkout_session = excluded.stripe_checkout_session
       or public.course_purchases.refunded_at is not null;
  return 'applied';
end;
$$;
revoke all on function public.course_apply_purchase(text, text, uuid, text, text, text, int, text)
  from public, anon, authenticated;
grant execute on function public.course_apply_purchase(text, text, uuid, text, text, text, int, text)
  to service_role;

commit;
