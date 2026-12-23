# Behind Our Behaviour — Staging SQL Migrations

These migrations define the durable Supabase/Postgres schema for **staging only**:

1. `202612220001_stage2a_durable_core.sql`
   - Research queue, sources, papers, evaluations
   - Research dossiers and `research_dossier_reviews` history
   - Story projects, characters, episodes, and `story_reviews` history
2. `202612220002_stage2a_production_automation.sql`
   - Production packages and `production_approvals` history
   - Visual asset metadata (`visual_assets`)
   - Background jobs (`background_jobs`) with unique active-job index and lease expiry index
   - Execution locks (`job_locks`) and atomic RPCs (`release_expired_job_locks`, `claim_background_job`)
   - Workflow schedules (`workflow_schedules`), `workflow_runs`, and atomic `claim_due_schedules` RPC
   - Publishing records (`publish_records`) and `publish_history`
3. `202612220003_stage2a1_atomic_locks_and_security.sql`
   - Additive object-storage metadata columns on `visual_assets` (`object_key`, `storage_provider`, `storage_durable`)
   - Re-hardens all `SECURITY DEFINER` RPCs with `set search_path = pg_catalog, public`, revokes execution from `public, anon, authenticated`, and grants execution only to `service_role`
   - Adds atomic advisory-locked `acquire_job_locks` RPC (no partial writes, returns actual conflicting owner)
   - Adds atomic `claim_and_lock_background_job` RPC (locks + job status transition in one transaction)

## Safety rules

- Never run these migrations automatically during server startup or against production.
- Verify `STAGING_SUPABASE_VERIFIED=true`, `STAGING_SUPABASE_TARGET_ENV=staging`, and explicit staging host/ref matching before connecting the application.
- Apply migrations manually inside your isolated staging Supabase project via the Supabase CLI or SQL Editor.
- Every `SECURITY DEFINER` function must set `search_path = pg_catalog, public`, revoke execute from `public, anon, authenticated`, and grant execute only to `service_role`.
- When Supabase staging credentials are not configured, the application runs honestly in `in-memory` non-durable mode.
