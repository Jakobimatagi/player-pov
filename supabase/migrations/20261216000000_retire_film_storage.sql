-- Retire film storage (issues #97 phase 4, #104).
-- Rollback (not applied by supabase db push): supabase/down/20261216000000_retire_film_storage.sql
--
-- Scheme HQ no longer stores game video. A coach charts plays from a Hudl export that stays
-- on their computer (20261213000000_film_local_clips.sql); only rows, tracks and compiled
-- plays reach Supabase. This removes everything the R2 upload path needed:
--
-- 1. The object-access helpers the film-storage Edge Function called
--    (public.film_object_allowed and app.*_film_object) are dropped. The function itself is
--    deleted from the repo and must be undeployed by hand (see the PR checklist).
-- 2. Players no longer read film or clips. They learn from the 3D play they are assigned,
--    never from game video, so film and film_clips are staff only and app.can_view_film
--    goes. clip_tracks (20261214000000) is staff only too: its player path went through
--    film_clips, which players can no longer read.
-- 3. film.storage_key, proxy_key and size_bytes are dropped. Every film is now deleted with
--    a plain delete by whoever can edit it; the film_guard_delete trigger goes.
-- 4. film.status is 'charting' or 'done'. Every existing film becomes 'charting'.
-- 5. film.source stays as a record of where a game came from. 'upload' marks a game whose
--    video was stored before this migration: its rows, clips and play links stay, its video
--    is gone. New film is 'hudl_export' only.
-- 6. The film quota goes: teams.film_quota_bytes, plans.film_bytes_per_team,
--    billing_accounts.extra_film_blocks (the 50 GB film add-on), and the film_used and
--    film_quota columns of public.team_billing. billing_apply_subscription loses
--    p_film_blocks, so the stripe-webhook function must be redeployed with this release.
--    The 'film' plan feature stays: charting game film is still a paid feature.
--
-- Before applying: give teams with stored film their download window and back up the film
-- rows (see the PR checklist). The R2 objects are not touched by this migration.

begin;

-- 1. Object access.
drop function if exists public.film_object_allowed(text, text);
drop function if exists app.can_delete_film_object(text);
drop function if exists app.can_upload_film_object(text);
drop function if exists app.can_read_film_object(text);
drop function if exists app.film_of_object(text);

-- 2. Staff only.
drop policy film_select on public.film;
create policy film_select on public.film
  for select to authenticated
  using (app.is_staff(team_id));

drop policy clips_select on public.film_clips;
create policy clips_select on public.film_clips
  for select to authenticated
  using (app.is_staff(team_id));

drop policy clip_tracks_select on public.clip_tracks;
create policy clip_tracks_select on public.clip_tracks
  for select to authenticated
  using (app.is_staff(team_id));

drop function app.can_view_film(uuid);

-- The film guard without size, keys or quota. It is replaced before the columns go, since
-- the old one reads them on every update. A coach moves a film between charting and done.
create or replace function app.guard_film()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  folder_team uuid;
begin
  if new.folder_id is not null then
    select team_id into folder_team from public.playbooks where id = new.folder_id;
    if folder_team is distinct from new.team_id then
      raise exception 'folder is not on this team' using errcode = '23514';
    end if;
  end if;

  if tg_op = 'INSERT' then
    if new.source <> 'hudl_export' then
      raise exception 'film is no longer uploaded; import a Hudl export instead'
        using errcode = '23514';
    end if;
    if uid is not null then
      new.created_by := uid;
      new.status := 'charting';
      new.duration_ms := null;
    end if;
  else
    if new.id is distinct from old.id
       or new.team_id is distinct from old.team_id
       or new.source is distinct from old.source
       or new.created_by is distinct from old.created_by then
      raise exception 'team, source and creator cannot change' using errcode = '42501';
    end if;
    if uid is not null and new.duration_ms is distinct from old.duration_ms then
      raise exception 'a coach does not set the film length' using errcode = '42501';
    end if;
    new.updated_at := pg_catalog.now();
  end if;
  return new;
end;
$$;

-- 3. Storage columns and the delete guard.
drop trigger film_guard_delete on public.film;
drop function app.guard_film_delete();

alter table public.film drop constraint film_source_shape;
alter table public.film drop constraint film_size_bytes_check;
-- status <> 'ready' or (proxy_key is not null and duration_ms is not null)
alter table public.film drop constraint if exists film_check;
alter table public.film drop column storage_key;
alter table public.film drop column proxy_key;
alter table public.film drop column size_bytes;

-- 4. Status.
alter table public.film drop constraint film_status_check;
update public.film set status = 'charting';
alter table public.film alter column status set default 'charting';
alter table public.film add constraint film_status_check
  check (status in ('charting', 'done'));

-- 5. New film comes from an export.
alter table public.film alter column source set default 'hudl_export';

-- 6. Quota, add-on and billing view.
alter table public.teams drop column film_quota_bytes;
alter table public.plans drop column film_bytes_per_team;
alter table public.billing_accounts drop column extra_film_blocks;

drop function public.billing_apply_subscription(
  text, text, timestamptz, uuid, text, text, text, text, timestamptz, int
);
create function public.billing_apply_subscription(
  p_event_id text,
  p_event_type text,
  p_event_at timestamptz,
  p_account uuid,
  p_customer text,
  p_subscription text,
  p_plan text,
  p_status text,
  p_period_end timestamptz
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  acct public.billing_accounts;
begin
  insert into public.stripe_events (id, type) values (p_event_id, p_event_type)
  on conflict (id) do nothing;
  if not found then
    return 'duplicate';
  end if;

  -- The account id rides in the subscription's metadata. Fall back to the Stripe ids.
  select * into acct from public.billing_accounts where id = p_account for update;
  if not found then
    select * into acct from public.billing_accounts
    where stripe_subscription_id = p_subscription for update;
  end if;
  if not found then
    select * into acct from public.billing_accounts
    where stripe_customer_id = p_customer for update;
  end if;
  if not found then
    return 'unknown_account';
  end if;

  if acct.stripe_event_at is not null and acct.stripe_event_at > p_event_at then
    return 'stale';
  end if;

  update public.billing_accounts set
    stripe_customer_id = coalesce(p_customer, stripe_customer_id),
    stripe_subscription_id = p_subscription,
    plan = p_plan,
    status = p_status,
    current_period_end = p_period_end,
    past_due_since = case
      when p_status = 'past_due' then coalesce(case when status = 'past_due' then past_due_since end, p_event_at)
    end,
    stripe_event_at = p_event_at,
    updated_at = pg_catalog.now()
  where id = acct.id;

  return 'applied';
end;
$$;

revoke all on function public.billing_apply_subscription(
  text, text, timestamptz, uuid, text, text, text, text, timestamptz
) from public, anon, authenticated;
grant execute on function public.billing_apply_subscription(
  text, text, timestamptz, uuid, text, text, text, text, timestamptz
) to service_role;

drop function public.team_billing(uuid);
create function public.team_billing(p_team uuid)
returns table (
  plan text,
  max_coaches int,
  max_players int,
  max_plays int,
  features text[],
  coaches int,
  players int,
  plays int,
  is_head_coach boolean,
  status text,
  renews_at timestamptz,
  past_due_since timestamptz,
  has_customer boolean,
  manual_until timestamptz
)
language sql
stable
security definer
set search_path = ''
as $$
  select
    p.id,
    p.max_coaches,
    p.max_players,
    p.max_plays,
    p.features,
    (select count(*)::int from public.memberships m
     where m.team_id = tm.id and m.role in ('head_coach', 'coach')),
    (select count(*)::int from public.memberships m
     where m.team_id = tm.id and m.role = 'player'),
    (select count(*)::int from public.plays pl
     where pl.team_id = tm.id and pl.archived_at is null),
    app.is_head_coach(tm.id),
    case when app.is_head_coach(tm.id) then ba.status end,
    case when app.is_head_coach(tm.id) then ba.current_period_end end,
    case when app.is_head_coach(tm.id) then ba.past_due_since end,
    case when app.is_head_coach(tm.id) then ba.stripe_customer_id is not null end,
    case when app.is_head_coach(tm.id) then ba.manual_until end
  from public.teams tm
  join public.plans p on p.id = app.plan_of(tm.id)
  left join public.billing_accounts ba on ba.id = tm.billing_account_id
  where tm.id = p_team and app.is_staff(tm.id)
$$;

revoke all on function public.team_billing(uuid) from public, anon;
grant execute on function public.team_billing(uuid) to authenticated, service_role;

commit;
