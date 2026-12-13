-- Rollback for 20261220000000_admin.sql. Removes the admin list and the admin numbers.

begin;

drop function if exists public.admin_overview(int);
drop function if exists public.is_admin();
drop table if exists app.admins;

commit;
