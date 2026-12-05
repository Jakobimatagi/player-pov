-- Rollback for 20261215000000_course.sql (and the content migrations that fill it).

begin;

drop function if exists public.course_apply_refund(text, text, text);
drop function if exists public.course_apply_purchase(text, text, uuid, text, text, text, int, text);
drop table if exists public.course_progress;
drop table if exists public.course_lesson_bodies;
drop table if exists public.course_lessons;
drop function if exists public.course_access();
drop function if exists app.has_course();
drop table if exists public.course_purchases;

commit;
