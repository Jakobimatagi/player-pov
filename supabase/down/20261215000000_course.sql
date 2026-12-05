-- Rollback for 20261215000000_course.sql (and the content migrations that fill it).

begin;

drop table if exists public.course_progress;
drop table if exists public.course_lesson_bodies;
drop table if exists public.course_lessons;
drop function if exists public.course_access();
drop function if exists app.has_course();

update public.plans set features = array_remove(features, 'course');
alter table public.plans drop constraint plans_features_check;
alter table public.plans add constraint plans_features_check
  check (features <@ array['homework', 'scout_packs', 'depth_chart', 'activity', 'film']);

commit;
