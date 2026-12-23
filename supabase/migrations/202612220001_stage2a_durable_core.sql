-- Behind Our Behaviour — Stage 2A Durable Storage Core Schema (STAGING ONLY)
-- Migration: 202612220001_stage2a_durable_core
--
-- IMPORTANT:
--   * Apply ONLY to an isolated staging Supabase/Postgres project.
--   * NEVER apply automatically from app startup or CI against production.
--   * Uses explicit RLS deny-by-default; server uses isolated staging service key.

create extension if not exists pgcrypto;

-- 1. Research Queue & Sources (preserves Stage 1A-1F contracts)
create table if not exists public.content_queue (
  id uuid primary key default gen_random_uuid(),
  topic text not null,
  topic_profile_id text not null default 'procrastination',
  status text not null default 'queued'
    check (status in ('queued', 'researching', 'completed', 'failed')),
  research_notes text,
  error_message text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_content_queue_status_created
  on public.content_queue (status, created_at asc);

create table if not exists public.research_sources (
  id uuid primary key default gen_random_uuid(),
  content_id uuid not null references public.content_queue(id) on delete cascade,
  source_provider text not null check (source_provider in ('openalex', 'crossref')),
  source_type text not null,
  title text not null,
  authors jsonb not null default '[]'::jsonb,
  publication_year integer,
  publication_name text,
  doi text,
  source_url text not null,
  evidence_note text not null default '',
  source_metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  constraint uq_research_sources_provider_url unique (content_id, source_provider, source_url)
);

create index if not exists idx_research_sources_content_doi
  on public.research_sources (content_id, lower(doi))
  where doi is not null;

create table if not exists public.research_papers (
  id text primary key,
  content_id uuid not null references public.content_queue(id) on delete cascade,
  title text not null,
  doi text,
  abstract text,
  authors jsonb not null default '[]'::jsonb,
  publication_year integer,
  publication_name text,
  source_url text,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_research_papers_content_title
  on public.research_papers (content_id, title);

create table if not exists public.research_evaluations (
  paper_id text primary key references public.research_papers(id) on delete cascade,
  screening_status text not null default 'pending'
    check (screening_status in ('pending', 'relevant', 'uncertain', 'irrelevant')),
  relevance_score numeric,
  screening_reason text,
  evaluator_version text,
  evaluated_at timestamptz
);

create index if not exists idx_research_evaluations_status
  on public.research_evaluations (screening_status);

-- 2. Research Dossiers & Review History (Stage 1G)
create table if not exists public.research_dossiers (
  id text primary key,
  content_id text not null,
  topic text not null,
  topic_profile_id text not null,
  review_status text not null default 'draft'
    check (review_status in ('draft', 'reviewed')),
  review_notes text,
  reviewed_by jsonb,
  reviewed_at timestamptz,
  payload jsonb not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_research_dossiers_content_created
  on public.research_dossiers (content_id, created_at desc);

create index if not exists idx_research_dossiers_review_status
  on public.research_dossiers (review_status, updated_at desc);

create table if not exists public.research_dossier_reviews (
  id text primary key,
  dossier_id text not null references public.research_dossiers(id) on delete cascade,
  from_status text,
  to_status text not null check (to_status in ('draft', 'reviewed')),
  review_notes text,
  actor jsonb not null,
  created_at timestamptz not null default now()
);

create index if not exists idx_research_dossier_reviews_dossier_created
  on public.research_dossier_reviews (dossier_id, created_at desc);

-- 3. Story Projects, Characters, Episodes, Continuity & Review History (Stage 1H)
create table if not exists public.story_projects (
  id text primary key,
  title text not null,
  genre text not null,
  classification text not null
    check (classification in ('fictional', 'documented_real', 'inspired_by_real_events')),
  structure_type text not null
    check (structure_type in ('standalone', 'series')),
  workflow_status text not null
    check (workflow_status in ('draft', 'under_review', 'approved', 'archived')),
  content_revision integer not null default 1,
  script_production_eligible boolean not null default false,
  payload jsonb not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_story_projects_status_updated
  on public.story_projects (workflow_status, updated_at desc);

create index if not exists idx_story_projects_genre
  on public.story_projects (genre);

create table if not exists public.story_characters (
  id text primary key,
  story_id text not null references public.story_projects(id) on delete cascade,
  name text not null,
  role text,
  visual_appearance text,
  is_fictionalized boolean not null default false,
  payload jsonb not null,
  updated_at timestamptz not null default now()
);

create index if not exists idx_story_characters_story
  on public.story_characters (story_id);

create table if not exists public.story_episodes (
  id text primary key,
  story_id text not null references public.story_projects(id) on delete cascade,
  episode_number integer not null,
  title text not null,
  status text not null default 'planned',
  payload jsonb not null,
  updated_at timestamptz not null default now(),
  constraint uq_story_episodes_number unique (story_id, episode_number)
);

create table if not exists public.story_reviews (
  id text primary key,
  story_id text not null references public.story_projects(id) on delete cascade,
  from_status text,
  to_status text not null,
  content_revision integer not null,
  notes text,
  actor jsonb not null,
  created_at timestamptz not null default now()
);

create index if not exists idx_story_reviews_story_created
  on public.story_reviews (story_id, created_at desc);

-- Deny-by-default RLS for all Stage 2A core tables (service role bypasses RLS).
alter table public.content_queue enable row level security;
alter table public.research_sources enable row level security;
alter table public.research_papers enable row level security;
alter table public.research_evaluations enable row level security;
alter table public.research_dossiers enable row level security;
alter table public.research_dossier_reviews enable row level security;
alter table public.story_projects enable row level security;
alter table public.story_characters enable row level security;
alter table public.story_episodes enable row level security;
alter table public.story_reviews enable row level security;
