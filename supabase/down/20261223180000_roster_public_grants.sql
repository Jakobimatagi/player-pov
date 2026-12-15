-- Rolls back supabase/migrations/20261223180000_roster_public_grants.sql.
-- Not a migration: supabase db push does not apply this file.

begin;

grant insert, update, delete, truncate, references, trigger on table public.roster_public to authenticated;

commit;
