-- Behind Our Behaviour — Stage 2A Production, Jobs, Scheduling & Publishing (STAGING ONLY)
-- Migration: 202612220002_stage2a_production_automation
--
-- IMPORTANT:
--   * Apply ONLY to an isolated staging Supabase/Postgres project after 202612220001.
--   * NEVER apply automatically from app startup or CI against production.
--   * Provides atomic job claiming, lock leasing, expired lock recovery, and schedule claiming.

-- 4. Production Packages, Scripts, Visuals, Narration, Renders, QC & Approvals
create table if not exists public.production_packages (
  id text primary key,
  story_id text not null,
  episode_id text,
  story_content_revision integer not null default 1,
  script_revision integer not null default 1,
  production_stage_state text not null default 'draft',
  approval_status text not null default 'pending_review',
  approval_scope text,
  approved_script_revision integer,
  approved_render_id text,
  payload jsonb not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_production_packages_story_updated
  on public.production_packages (story_id, updated_at desc);

create index if not exists idx_production_packages_approval_status
  on public.production_packages (approval_status, updated_at desc);

create table if not exists public.production_approvals (
  id text primary key,
  production_id text not null references public.production_packages(id) on delete cascade,
  from_status text not null,
  to_status text not null,
  script_revision integer not null,
  render_id text,
  notes text,
  actor jsonb not null,
  created_at timestamptz not null default now()
);

create index if not exists idx_production_approvals_prod_created
  on public.production_approvals (production_id, created_at desc);

create table if not exists public.visual_assets (
  id text primary key,
  story_id text not null,
  production_id text,
  scene_number integer not null default 1,
  asset_source text not null,
  is_ai_generated boolean not null default false,
  mime_type text not null,
  file_name text not null,
  bytes integer not null default 0,
  payload jsonb not null,
  created_at timestamptz not null default now()
);

create index if not exists idx_visual_assets_story_created
  on public.visual_assets (story_id, created_at desc);

create index if not exists idx_visual_assets_prod
  on public.visual_assets (production_id)
  where production_id is not null;

-- 5. Background Jobs & Concurrency Locks
create table if not exists public.background_jobs (
  id text primary key,
  job_key text not null,
  content_id text not null,
  operation text not null check (operation in ('collect', 'enrich', 'recover', 'evaluate')),
  profile_id text not null,
  status text not null check (status in ('queued', 'running', 'completed', 'failed')),
  retry_count integer not null default 0,
  max_retries integer not null default 2,
  next_retry_at timestamptz,
  lock_status text not null default 'released' check (lock_status in ('held', 'released')),
  lease_expires_at timestamptz,
  recovered_at timestamptz,
  payload jsonb not null,
  created_at timestamptz not null default now(),
  started_at timestamptz,
  completed_at timestamptz,
  updated_at timestamptz not null default now()
);

-- Prevents duplicate active (queued or running) jobs for the same job_key across restarts/workers
create unique index if not exists uq_background_jobs_active_key
  on public.background_jobs (job_key)
  where status in ('queued', 'running');

create index if not exists idx_background_jobs_status_retry
  on public.background_jobs (status, next_retry_at asc, created_at asc);

create index if not exists idx_background_jobs_lease_expiry
  on public.background_jobs (lease_expires_at asc)
  where status = 'running' and lease_expires_at is not null;

create table if not exists public.job_locks (
  lock_key text primary key,
  owner_job_id text not null references public.background_jobs(id) on delete cascade,
  acquired_at timestamptz not null default now(),
  lease_expires_at timestamptz
);

create index if not exists idx_job_locks_owner
  on public.job_locks (owner_job_id);

create index if not exists idx_job_locks_expiry
  on public.job_locks (lease_expires_at asc)
  where lease_expires_at is not null;

-- 6. Workflow Schedules & Run History
create table if not exists public.workflow_schedules (
  id text primary key,
  name text not null,
  action text not null check (action in ('production_pipeline', 'research_evaluate', 'analytics_digest')),
  target_id text not null,
  enabled boolean not null default true,
  interval_minutes integer,
  next_run_at timestamptz,
  last_run_at timestamptz,
  last_status text,
  run_count integer not null default 0,
  payload jsonb not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_workflow_schedules_due
  on public.workflow_schedules (enabled, next_run_at asc)
  where enabled = true and next_run_at is not null;

create table if not exists public.workflow_runs (
  id text primary key,
  schedule_id text references public.workflow_schedules(id) on delete set null,
  action text not null check (action in ('production_pipeline', 'research_evaluate', 'analytics_digest')),
  target_id text not null,
  status text not null check (status in ('queued', 'running', 'completed', 'failed')),
  retry_count integer not null default 0,
  max_retries integer not null default 1,
  result_production_id text,
  payload jsonb not null,
  created_at timestamptz not null default now(),
  started_at timestamptz,
  completed_at timestamptz,
  updated_at timestamptz not null default now()
);

create index if not exists idx_workflow_runs_status_created
  on public.workflow_runs (status, created_at desc);

create index if not exists idx_workflow_runs_schedule_created
  on public.workflow_runs (schedule_id, created_at desc)
  where schedule_id is not null;

-- 7. Publishing Records & Publication History
create table if not exists public.publish_records (
  id text primary key,
  production_id text not null references public.production_packages(id) on delete restrict,
  story_id text not null,
  platform text not null check (platform in ('youtube', 'tiktok', 'instagram', 'facebook', 'x')),
  mode text not null check (mode in ('manual_upload', 'auto_api')),
  status text not null check (status in (
    'ready_for_manual_upload',
    'manual_required',
    'simulated_dry_run',
    'manually_published',
    'failed'
  )),
  is_live_published boolean not null default false,
  attempt_count integer not null default 1,
  published_url text,
  payload jsonb not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_publish_records_production_updated
  on public.publish_records (production_id, updated_at desc);

create index if not exists idx_publish_records_platform_status
  on public.publish_records (platform, status);

create table if not exists public.publish_history (
  id text primary key,
  publish_id text not null references public.publish_records(id) on delete cascade,
  production_id text not null,
  platform text not null,
  from_status text,
  to_status text not null,
  attempt_count integer not null,
  note text,
  actor jsonb not null,
  created_at timestamptz not null default now()
);

create index if not exists idx_publish_history_publish_created
  on public.publish_history (publish_id, created_at desc);

-- Deny-by-default RLS for all Stage 2A automation/production tables.
alter table public.production_packages enable row level security;
alter table public.production_approvals enable row level security;
alter table public.visual_assets enable row level security;
alter table public.background_jobs enable row level security;
alter table public.job_locks enable row level security;
alter table public.workflow_schedules enable row level security;
alter table public.workflow_runs enable row level security;
alter table public.publish_records enable row level security;
alter table public.publish_history enable row level security;

-- Atomic RPC: release expired locks without touching live locks owned by active jobs.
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

-- Atomic RPC: claim a queued job for execution (prevents duplicate execution across workers).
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

-- Atomic RPC: claim due schedules and advance next_run_at so downtime never double-fires runs.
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
