-- Undoes 20261231210000_agent_access.sql. Turn the OAuth server off in Supabase Auth FIRST:
-- without the lock, a connected agent's token has every right its coach has.
begin;
alter role authenticator reset pgrst.db_pre_request;
notify pgrst, 'reload config';
drop policy agents_have_no_files on storage.objects;
drop function public.agent_save_answers(uuid, jsonb, boolean);
drop function public.agent_save_draft(uuid, uuid, int, text, jsonb, jsonb, text, jsonb, text, uuid);
drop function public.agent_roster(uuid);
drop function public.agent_formations(uuid);
drop function public.agent_drawing(uuid, text);
drop function public.agent_play(uuid);
drop function public.agent_playbook(uuid);
drop function public.agent_teams();
drop function app.require_agent(uuid);
drop function app.has_agent_seat(uuid);
drop table public.agent_seats;
commit;

-- PostgREST has to pick up the reset before the function goes, or every request fails.
select pg_sleep(2);

begin;
drop schema api_gate cascade;
drop function app.agent_session_live();
drop function app.agent_client_id();
commit;
