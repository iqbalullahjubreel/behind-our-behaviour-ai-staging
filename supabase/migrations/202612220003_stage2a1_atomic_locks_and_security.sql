-- Behind Our Behaviour — Stage 2A.1 Atomic Locks, RPC Security & Media Durability (STAGING ONLY)
-- Migration: 202612220003_stage2a1_atomic_locks_and_security
--
-- IMPORTANT:
--   * Apply ONLY to an isolated staging Supabase/Postgres project after 202612220002.
--   * NEVER apply automatically from app startup or CI against production.
--   * Replaces non-atomic check-then-act lock acquisition with advisory-locked transactions,
--     hardens all SECURITY DEFINER RPCs with safe search_path and service_role-only grants,
--     and adds durable object-storage metadata columns on visual_assets.

-- 1. Media durability columns on visual_assets (safe additive columns for staging upgrades)
alter table public.visual_assets
  add column if not exists object_key text,
  add column if not exists storage_provider text not null default 'local-fs',
  add column if not exists storage_durable boolean not null default false;

create index if not exists idx_visual_assets_object_key
  on public.visual_assets (object_key)
  where object_key is not null;

-- 2. Re-harden existing Stage 2A SECURITY DEFINER functions (idempotent for existing installs)
create or replace function public.release_expired_job_locks(p_now timestamptz default now())
returns integer
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_deleted integer := 0;
begin
  delete from public.job_locks
  where lease_expires_at is not null
    and lease_expires_at <= p_now;
  get diagnostics v_deleted = row_count;
  return v_deleted;
end;
$$;

revoke execute on function public.release_expired_job_locks(timestamptz) from public, anon, authenticated;
grant execute on function public.release_expired_job_locks(timestamptz) to service_role;

create or replace function public.claim_background_job(
  p_job_id text,
  p_lease_expires_at timestamptz,
  p_now timestamptz default now()
)
returns boolean
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_updated integer := 0;
begin
  update public.background_jobs
  set status = 'running',
      started_at = coalesce(started_at, p_now),
      next_retry_at = null,
      lease_expires_at = p_lease_expires_at,
      lock_status = 'held',
      updated_at = p_now
  where id = p_job_id
    and status = 'queued'
    and recovered_at is null
    and (next_retry_at is null or next_retry_at <= p_now);
  get diagnostics v_updated = row_count;
  return v_updated = 1;
end;
$$;

revoke execute on function public.claim_background_job(text, timestamptz, timestamptz) from public, anon, authenticated;
grant execute on function public.claim_background_job(text, timestamptz, timestamptz) to service_role;

create or replace function public.claim_due_schedules(p_now timestamptz default now())
returns setof public.workflow_schedules
language sql
security definer
set search_path = pg_catalog, public
as $$
  with due as (
    select id, interval_minutes
    from public.workflow_schedules
    where enabled = true
      and next_run_at is not null
      and next_run_at <= p_now
    for update skip locked
  )
  update public.workflow_schedules s
  set next_run_at = case
        when due.interval_minutes is not null and due.interval_minutes > 0
          then p_now + make_interval(mins => due.interval_minutes)
        else null
      end,
      enabled = case
        when due.interval_minutes is not null and due.interval_minutes > 0 then true
        else false
      end,
      updated_at = p_now
  from due
  where s.id = due.id
  returning s.*;
$$;

revoke execute on function public.claim_due_schedules(timestamptz) from public, anon, authenticated;
grant execute on function public.claim_due_schedules(timestamptz) to service_role;

-- 3. Atomic distributed lock acquisition RPC (zero partial writes, deterministic deadlock-free ordering)
create or replace function public.acquire_job_locks(
  p_owner_job_id text,
  p_lock_keys text[],
  p_lease_expires_at timestamptz default null,
  p_now timestamptz default now()
)
returns table (
  ok boolean,
  lock_key text,
  owner_job_id text
)
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_sorted_keys text[];
  v_key text;
  v_conflict_key text;
  v_conflict_owner text;
begin
  if p_owner_job_id is null or pg_catalog.btrim(p_owner_job_id) = '' then
    raise exception 'p_owner_job_id must be a non-empty text identifier';
  end if;

  if p_lock_keys is null or pg_catalog.array_length(p_lock_keys, 1) is null then
    return query select true, null::text, p_owner_job_id;
    return;
  end if;

  select pg_catalog.array_agg(distinct k order by k)
  into v_sorted_keys
  from pg_catalog.unnest(p_lock_keys) as k
  where k is not null and pg_catalog.btrim(k) <> '';

  if v_sorted_keys is null or pg_catalog.array_length(v_sorted_keys, 1) is null then
    return query select true, null::text, p_owner_job_id;
    return;
  end if;

  -- Acquire transaction-scoped advisory locks in deterministic sorted order to prevent races and deadlocks.
  foreach v_key in array v_sorted_keys loop
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_key, 0));
  end loop;

  -- Clear expired locks for the requested keys inside the protected critical section.
  delete from public.job_locks jl
  where jl.lock_key = any(v_sorted_keys)
    and jl.lease_expires_at is not null
    and jl.lease_expires_at <= p_now;

  -- Reject atomically if any requested lock is actively owned by another job (no partial writes).
  select jl.lock_key, jl.owner_job_id
  into v_conflict_key, v_conflict_owner
  from public.job_locks jl
  where jl.lock_key = any(v_sorted_keys)
    and jl.owner_job_id <> p_owner_job_id
  order by jl.lock_key
  limit 1;

  if v_conflict_key is not null then
    return query select false, v_conflict_key, v_conflict_owner;
    return;
  end if;

  -- Acquire or renew all requested locks atomically.
  foreach v_key in array v_sorted_keys loop
    insert into public.job_locks (lock_key, owner_job_id, acquired_at, lease_expires_at)
    values (v_key, p_owner_job_id, p_now, p_lease_expires_at)
    on conflict (lock_key) do update
      set lease_expires_at = excluded.lease_expires_at
      where public.job_locks.owner_job_id = excluded.owner_job_id;
  end loop;

  return query select true, null::text, p_owner_job_id;
end;
$$;

revoke execute on function public.acquire_job_locks(text, text[], timestamptz, timestamptz) from public, anon, authenticated;
grant execute on function public.acquire_job_locks(text, text[], timestamptz, timestamptz) to service_role;

-- 4. Atomic job claim + lock acquisition RPC (prevents inconsistent job/lock ownership)
create or replace function public.claim_and_lock_background_job(
  p_job_id text,
  p_lock_keys text[],
  p_lease_expires_at timestamptz,
  p_now timestamptz default now()
)
returns table (
  claimed boolean,
  conflict_lock_key text,
  conflict_owner_job_id text
)
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_job public.background_jobs%rowtype;
  v_lock_ok boolean;
  v_conflict_key text;
  v_conflict_owner text;
begin
  select *
  into v_job
  from public.background_jobs
  where id = p_job_id
  for update;

  if not found then
    return query select false, null::text, null::text;
    return;
  end if;

  if v_job.status <> 'queued'
     or v_job.recovered_at is not null
     or (v_job.next_retry_at is not null and v_job.next_retry_at > p_now) then
    return query select false, null::text, null::text;
    return;
  end if;

  select a.ok, a.lock_key, a.owner_job_id
  into v_lock_ok, v_conflict_key, v_conflict_owner
  from public.acquire_job_locks(p_job_id, p_lock_keys, p_lease_expires_at, p_now) as a
  limit 1;

  if not coalesce(v_lock_ok, false) then
    return query select false, v_conflict_key, v_conflict_owner;
    return;
  end if;

  update public.background_jobs
  set status = 'running',
      started_at = coalesce(started_at, p_now),
      next_retry_at = null,
      lease_expires_at = p_lease_expires_at,
      lock_status = 'held',
      updated_at = p_now
  where id = p_job_id;

  return query select true, null::text, null::text;
end;
$$;

revoke execute on function public.claim_and_lock_background_job(text, text[], timestamptz, timestamptz) from public, anon, authenticated;
grant execute on function public.claim_and_lock_background_job(text, text[], timestamptz, timestamptz) to service_role;
