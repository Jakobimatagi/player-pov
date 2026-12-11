-- Rollback for supabase/migrations/20261217000000_play_read_keys.sql
begin;
drop table if exists public.play_read_keys;
drop function if exists app.stamp_play_read_key();
commit;
