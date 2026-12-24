-- roster_public: signed-in users get SELECT and nothing else.
-- Rollback (not applied by supabase db push): supabase/down/20261223180000_roster_public_grants.sql
--
-- 20261015120000_identity.sql revoked roster_public from public and anon and granted
-- SELECT to authenticated. Supabase's default privileges had already given authenticated
-- every table privilege on new relations, and that grant was never revoked, so prod shows
-- authenticated with INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES and TRIGGER on the view.
-- The view joins two tables, so Postgres refuses writes through it today, but the grants
-- should match what the identity migration meant. The view stays security definer on purpose
-- (see 20261023000000_revoke_anon_rpc.sql): it shows teammates' names, positions and roles,
-- filtered by app.is_member, and never emails.

begin;

revoke all on table public.roster_public from public, anon, authenticated;
grant select on table public.roster_public to authenticated;

commit;
