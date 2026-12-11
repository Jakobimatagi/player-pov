-- Rollback for supabase/migrations/20261218000000_daily_read_results.sql
begin;
drop table if exists public.daily_read_days;
drop table if exists public.daily_read_stats;
drop function if exists app.daily_read_tally();
commit;
