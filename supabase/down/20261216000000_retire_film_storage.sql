-- Rollback for 20261216000000_retire_film_storage.sql: restores the schema of
-- 20261213000000_film_local_clips.sql (storage columns, quota, film add-on, player access,
-- the film-storage access helpers). It does not restore any video.
--
-- Data: a 'hudl_export' film goes back to status 'local'. An 'upload' film comes back with
-- its storage key rebuilt (<team_id>/<film_id>/original), size_bytes 1 (the real size was
-- dropped) and status 'failed', so its rows and clips survive but nothing tries to stream
-- it. Each team's film quota is reset from its effective plan, with no add-on blocks.

begin;

-- 6. Quota and the film add-on.
alter table public.billing_accounts
  add column extra_film_blocks int not null default 0 check (extra_film_blocks >= 0);

alter table public.plans
  add column film_bytes_per_team bigint not null default 0 check (film_bytes_per_team >= 0);
update public.plans set film_bytes_per_team = case id when 'starter' then 0 else 10737418240 end;
alter table public.plans alter column film_bytes_per_team drop default;

alter table public.teams
  add column film_quota_bytes bigint not null default 10737418240
  check (film_quota_bytes >= 0);
update public.teams tm set film_quota_bytes = p.film_bytes_per_team
from public.plans p
where p.id = app.plan_of(tm.id);

drop function public.billing_apply_subscription(
  text, text, timestamptz, uuid, text, text, text, text, timestamptz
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
  p_period_end timestamptz,
  p_film_blocks int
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
    extra_film_blocks = p_film_blocks,
    stripe_event_at = p_event_at,
    updated_at = pg_catalog.now()
  where id = acct.id;

  update public.teams tm set film_quota_bytes = p.film_bytes_per_team
    + case when p.id = 'starter' then 0 else p_film_blocks::bigint * 53687091200 end
  from public.plans p
  where tm.billing_account_id = acct.id and p.id = app.plan_of(tm.id);

  return 'applied';
end;
$$;

revoke all on function public.billing_apply_subscription(
  text, text, timestamptz, uuid, text, text, text, text, timestamptz, int
) from public, anon, authenticated;
grant execute on function public.billing_apply_subscription(
  text, text, timestamptz, uuid, text, text, text, text, timestamptz, int
) to service_role;


-- 3-5. Storage columns, status and source, with the guard of 20261213000000_film_local_clips.sql.
create or replace function app.guard_film()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  folder_team uuid;
  quota bigint;
  used bigint;
begin
  if new.folder_id is not null then
    select team_id into folder_team from public.playbooks where id = new.folder_id;
    if folder_team is distinct from new.team_id then
      raise exception 'folder is not on this team' using errcode = '23514';
    end if;
  end if;

  if tg_op = 'INSERT' then
    if uid is not null then
      new.created_by := uid;
    end if;
    if new.source = 'hudl_export' then
      new.storage_key := null;
      new.size_bytes := null;
      new.proxy_key := null;
      new.duration_ms := null;
      new.status := 'local';
      return new;
    end if;
    new.storage_key := new.team_id || '/' || new.id || '/original';
    if uid is not null then
      new.status := 'uploading';
      new.proxy_key := null;
      new.duration_ms := null;
    end if;
    if new.size_bytes is null or new.size_bytes <= 0 or new.size_bytes > 21474836480 then
      raise exception 'one film file is at most 20 GiB' using errcode = '23514';
    end if;
    select film_quota_bytes into quota from public.teams where id = new.team_id for update;
    select coalesce(sum(size_bytes), 0) into used from public.film where team_id = new.team_id;
    if used + new.size_bytes > quota then
      raise exception 'team film storage is full (% of % bytes used)', used, quota
        using errcode = '53400';
    end if;
  else
    if new.id is distinct from old.id
       or new.team_id is distinct from old.team_id
       or new.source is distinct from old.source
       or new.storage_key is distinct from old.storage_key
       or new.size_bytes is distinct from old.size_bytes
       or new.created_by is distinct from old.created_by then
      raise exception 'team, source, file and uploader cannot change' using errcode = '42501';
    end if;
    if uid is not null then
      if new.proxy_key is distinct from old.proxy_key
         or new.duration_ms is distinct from old.duration_ms then
        raise exception 'only the video worker sets the proxy and duration'
          using errcode = '42501';
      end if;
      if new.status is distinct from old.status
         and not (old.status = 'uploading' and new.status = 'processing') then
        raise exception 'a coach only marks an upload as finished' using errcode = '42501';
      end if;
    end if;
    new.updated_at := pg_catalog.now();
  end if;
  return new;
end;
$$;

alter table public.film alter column source set default 'upload';

alter table public.film add column size_bytes bigint;
alter table public.film add column storage_key text;
alter table public.film add column proxy_key text;

-- Filled in with the guard off: it would refuse setting the file columns on an update.
alter table public.film disable trigger film_guard;
alter table public.film drop constraint film_status_check;
update public.film set status = 'local' where source = 'hudl_export';
update public.film
  set status = 'failed',
      size_bytes = 1,
      storage_key = team_id || '/' || id || '/original'
  where source = 'upload';
alter table public.film enable trigger film_guard;

alter table public.film alter column status set default 'uploading';
alter table public.film add constraint film_status_check
  check (status in ('uploading', 'processing', 'ready', 'failed', 'local'));
alter table public.film add constraint film_size_bytes_check
  check (size_bytes is null or (size_bytes > 0 and size_bytes <= 21474836480));
alter table public.film add constraint film_storage_key_key unique (storage_key);
alter table public.film add constraint film_proxy_key_key unique (proxy_key);
alter table public.film add constraint film_check
  check (status <> 'ready' or (proxy_key is not null and duration_ms is not null));
alter table public.film add constraint film_source_shape check (
  case source
    when 'upload' then
      size_bytes is not null and storage_key is not null and status <> 'local'
    else
      size_bytes is null and storage_key is null and proxy_key is null and status = 'local'
  end
);

grant insert (size_bytes) on table public.film to authenticated;

create function app.guard_film_delete()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.source <> 'hudl_export' and auth.uid() is not null then
    raise exception 'uploaded film is deleted through the film-storage function'
      using errcode = '42501';
  end if;
  return old;
end;
$$;

create trigger film_guard_delete
  before delete on public.film
  for each row execute function app.guard_film_delete();

revoke all on function app.guard_film_delete() from public, anon, authenticated;

-- 2. Players read film and clips behind an assigned play again.
create function app.can_view_film(f uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.film fm
    where fm.id = f
      and (
        app.is_staff(fm.team_id)
        or exists (
          select 1
          from public.film_clips c
          where c.film_id = fm.id
            and c.team_id = fm.team_id
            and c.play_id is not null
            and app.can_view_play(c.play_id)
        )
      )
  )
$$;

revoke all on function app.can_view_film(uuid) from public, anon;
grant execute on function app.can_view_film(uuid) to authenticated, service_role;

drop policy film_select on public.film;
create policy film_select on public.film
  for select to authenticated
  using (app.can_view_film(id));

drop policy clips_select on public.film_clips;
create policy clips_select on public.film_clips
  for select to authenticated
  using (app.is_staff(team_id) or (play_id is not null and app.can_view_play(play_id)));

drop policy clip_tracks_select on public.clip_tracks;
create policy clip_tracks_select on public.clip_tracks
  for select to authenticated
  using (
    app.is_staff(team_id)
    or exists (
      select 1
      from public.film_clips c
      where c.id = clip_id
        and c.play_id is not null
        and app.can_view_play(c.play_id)
    )
  );

-- 1. Object access for the film-storage function.
create function app.film_of_object(obj text)
returns public.film
language sql
stable
security definer
set search_path = ''
as $$
  select fm.*
  from public.film fm
  where split_part(obj, '/', 1) ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    and split_part(obj, '/', 2) ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    and fm.id = split_part(obj, '/', 2)::uuid
    and fm.team_id = split_part(obj, '/', 1)::uuid
$$;

create function app.can_read_film_object(obj text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((
    select app.is_staff(fm.team_id)
      or (
        (obj = fm.proxy_key or obj like fm.team_id || '/' || fm.id || '/thumbs/%')
        and app.can_view_film(fm.id)
      )
    from app.film_of_object(obj) fm
    where fm.id is not null
  ), false)
$$;

create function app.can_upload_film_object(obj text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((
    select fm.status = 'uploading'
      and obj = fm.storage_key
      and app.can_write_film(fm.team_id, fm.folder_id)
    from app.film_of_object(obj) fm
    where fm.id is not null
  ), false)
$$;

create function app.can_delete_film_object(obj text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((
    select app.can_write_film(fm.team_id, fm.folder_id)
    from app.film_of_object(obj) fm
    where fm.id is not null
  ), false)
$$;

revoke all on function app.film_of_object(text) from public, anon, authenticated;
revoke all on function app.can_read_film_object(text) from public, anon;
revoke all on function app.can_upload_film_object(text) from public, anon;
revoke all on function app.can_delete_film_object(text) from public, anon;
grant execute on function app.film_of_object(text) to service_role;
grant execute on function app.can_read_film_object(text) to authenticated, service_role;
grant execute on function app.can_upload_film_object(text) to authenticated, service_role;
grant execute on function app.can_delete_film_object(text) to authenticated, service_role;

create function public.film_object_allowed(p_key text, p_action text)
returns boolean
language sql
stable
security invoker
set search_path = ''
as $$
  select case p_action
    when 'read' then app.can_read_film_object(p_key)
    when 'upload' then app.can_upload_film_object(p_key)
    when 'delete' then app.can_delete_film_object(p_key)
    else false
  end
$$;

revoke all on function public.film_object_allowed(text, text) from public, anon;
grant execute on function public.film_object_allowed(text, text) to authenticated, service_role;

-- The billing view sums film.size_bytes, so it comes back after the column.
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
  film_used bigint,
  film_quota bigint,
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
    (select coalesce(sum(f.size_bytes), 0)::bigint from public.film f where f.team_id = tm.id),
    tm.film_quota_bytes,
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
