import { randomUUID } from 'node:crypto';
import { getServerConfig } from './config.js';
import type { DossierActor, DossierReviewStatus, ResearchDossier } from './dossier.js';
import { logEvent } from './logger.js';
import { getMediaStorageStatus, type MediaStorageStatus } from './mediaStorage.js';
import type { ProductionPackage } from './production.js';
import type { PublishRecord, PublishStatus } from './publishing.js';
import type { WorkflowRun, WorkflowSchedule } from './scheduler.js';
import type { StoryProject } from './stories.js';
import type { VisualAssetRecord } from './visualAssets.js';
import type { BackgroundJob } from './jobs.js';

export type PersistenceMode = 'in-memory' | 'supabase-postgres';

export const STAGE_2A_SCHEMA_VERSION = '202612220003';

export const DURABLE_DOMAINS = [
  'stories_continuity',
  'research_dossiers',
  'productions_approvals',
  'background_jobs_locks',
  'schedules_runs',
  'publishing_history',
] as const;

export type DurableDomain = (typeof DURABLE_DOMAINS)[number];

export interface DossierReviewHistoryEntry {
  id: string;
  dossier_id: string;
  from_status: DossierReviewStatus | null;
  to_status: DossierReviewStatus;
  review_notes: string | null;
  actor: DossierActor;
  created_at: string;
}

export interface PublishHistoryEntry {
  id: string;
  publish_id: string;
  production_id: string;
  platform: string;
  from_status: PublishStatus | null;
  to_status: PublishStatus;
  attempt_count: number;
  note: string | null;
  actor: { userId: string; role: string };
  created_at: string;
}

export interface JobLockRecord {
  key: string;
  ownerJobId: string;
  acquiredAt: string;
  leaseExpiresAt: string | null;
}

export interface RecoverySummary {
  recoveredAt: string;
  persistenceMode: PersistenceMode;
  durable: boolean;
  hydratedCounts: {
    dossiers: number;
    stories: number;
    visualAssets: number;
    productions: number;
    jobs: number;
    locks: number;
    schedules: number;
    workflowRuns: number;
    publishRecords: number;
  };
  expiredLocksReleased: number;
  staleJobsRecovered: number;
  jobsRequeued: number;
  jobsFailedAfterExhaustion: number;
  queuedJobsScheduled: number;
  workflowRunsRequeued: number;
  workflowRunsFailed: number;
  dueSchedulesTriggered: number;
  missedSchedulesDetected: number;
  completedWorkSkipped: number;
}

export interface RepositoryWriteErrorRecord {
  timestamp: string;
  context: string;
  message: string;
}

export interface WriteHealthStatus {
  pendingCount: number;
  failureCount: number;
  lastFailureAt: string | null;
  lastError: string | null;
  recentErrors: RepositoryWriteErrorRecord[];
}

export interface StorageStatus {
  mode: PersistenceMode;
  durable: boolean;
  configured: boolean;
  liveVerified: boolean;
  schemaVersion: string;
  appEnv: string;
  nonDurableWarning: string | null;
  managedDomains: readonly DurableDomain[];
  lastHydratedAt: string | null;
  lastRecoverySummary: RecoverySummary | null;
  mediaStorage: MediaStorageStatus;
  writeHealth: WriteHealthStatus;
}

export interface InMemoryStorageSnapshot {
  dossiers: ResearchDossier[];
  dossierReviews: DossierReviewHistoryEntry[];
  stories: StoryProject[];
  productions: ProductionPackage[];
  visualAssets: VisualAssetRecord[];
  jobs: BackgroundJob[];
  jobLocks: JobLockRecord[];
  schedules: WorkflowSchedule[];
  workflowRuns: WorkflowRun[];
  publishRecords: PublishRecord[];
  publishHistory: PublishHistoryEntry[];
}

export interface StorageRepository {
  readonly mode: PersistenceMode;
  readonly durable: boolean;

  // Dossiers & review history
  listDossiers(contentId?: string): Promise<ResearchDossier[]>;
  getDossier(dossierId: string): Promise<ResearchDossier | null>;
  saveDossier(dossier: ResearchDossier): Promise<ResearchDossier>;
  appendDossierReview(entry: DossierReviewHistoryEntry): Promise<DossierReviewHistoryEntry>;
  listDossierReviewHistory(dossierId: string): Promise<DossierReviewHistoryEntry[]>;

  // Stories (characters, episodes, bible, continuity, reviews live on aggregate + normalized migration tables)
  listStories(): Promise<StoryProject[]>;
  getStory(storyId: string): Promise<StoryProject | null>;
  saveStory(story: StoryProject): Promise<StoryProject>;
  deleteStory(storyId: string): Promise<boolean>;

  // Productions, scripts, visuals metadata, narration metadata, renders, QC & approvals
  listProductions(filters?: { storyId?: string }): Promise<ProductionPackage[]>;
  getProduction(productionId: string): Promise<ProductionPackage | null>;
  saveProduction(production: ProductionPackage): Promise<ProductionPackage>;
  deleteProduction(productionId: string): Promise<boolean>;

  // Visual asset library metadata
  listVisualAssets(filters?: {
    storyId?: string;
    productionId?: string;
    assetSource?: string;
  }): Promise<VisualAssetRecord[]>;
  getVisualAsset(assetId: string): Promise<VisualAssetRecord | null>;
  saveVisualAsset(asset: VisualAssetRecord): Promise<VisualAssetRecord>;
  deleteVisualAsset(assetId: string): Promise<boolean>;

  // Background jobs & execution locks
  listJobs(): Promise<BackgroundJob[]>;
  getJob(jobId: string): Promise<BackgroundJob | null>;
  saveJob(job: BackgroundJob): Promise<BackgroundJob>;
  listJobLocks(): Promise<JobLockRecord[]>;
  acquireLocks(
    ownerJobId: string,
    lockKeys: string[],
    leaseExpiresAt: string | null,
    nowMs?: number,
  ): Promise<{ ok: true } | { ok: false; lockKey: string; ownerJobId: string }>;
  releaseLock(key: string, ownerJobId: string): Promise<boolean>;
  releaseLocksForJob(ownerJobId: string): Promise<number>;
  releaseExpiredLocks(nowMs?: number): Promise<JobLockRecord[]>;
  claimJobForExecution(
    jobId: string,
    leaseExpiresAt: string,
    nowMs?: number,
  ): Promise<boolean>;

  // Workflow schedules & run history
  listSchedules(): Promise<WorkflowSchedule[]>;
  getSchedule(scheduleId: string): Promise<WorkflowSchedule | null>;
  saveSchedule(schedule: WorkflowSchedule): Promise<WorkflowSchedule>;
  deleteSchedule(scheduleId: string): Promise<boolean>;
  claimDueSchedules(nowMs?: number): Promise<WorkflowSchedule[]>;
  listWorkflowRuns(): Promise<WorkflowRun[]>;
  getWorkflowRun(runId: string): Promise<WorkflowRun | null>;
  saveWorkflowRun(run: WorkflowRun): Promise<WorkflowRun>;

  // Publishing records & publication history
  listPublishRecords(filters?: {
    productionId?: string;
    platform?: string;
  }): Promise<PublishRecord[]>;
  getPublishRecord(publishId: string): Promise<PublishRecord | null>;
  savePublishRecord(record: PublishRecord): Promise<PublishRecord>;
  appendPublishHistory(entry: PublishHistoryEntry): Promise<PublishHistoryEntry>;
  listPublishHistory(publishId: string): Promise<PublishHistoryEntry[]>;

  clearAllForTests(): Promise<void>;
}

function scrubSecretFromError(raw: string, secret?: string): string {
  let out = String(raw || '');
  if (secret && secret.length >= 4) {
    out = out.split(secret).join('[REDACTED]');
  }
  return out
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [REDACTED]')
    .replace(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, '[REDACTED_JWT]');
}

/**
 * In-memory repository for offline tests and default unconfigured staging mode.
 * Explicitly non-durable — exposes snapshot export/import strictly to simulate restarts in tests.
 */
export class InMemoryStorageRepository implements StorageRepository {
  readonly mode: PersistenceMode = 'in-memory';
  readonly durable = false;

  private readonly dossiers = new Map<string, ResearchDossier>();
  private readonly dossierReviews = new Map<string, DossierReviewHistoryEntry[]>();
  private readonly stories = new Map<string, StoryProject>();
  private readonly productions = new Map<string, ProductionPackage>();
  private readonly visualAssets = new Map<string, VisualAssetRecord>();
  private readonly jobs = new Map<string, BackgroundJob>();
  private readonly jobLocks = new Map<string, JobLockRecord>();
  private readonly schedules = new Map<string, WorkflowSchedule>();
  private readonly workflowRuns = new Map<string, WorkflowRun>();
  private readonly publishRecords = new Map<string, PublishRecord>();
  private readonly publishHistory = new Map<string, PublishHistoryEntry[]>();

  exportSnapshot(): InMemoryStorageSnapshot {
    return structuredClone({
      dossiers: Array.from(this.dossiers.values()),
      dossierReviews: Array.from(this.dossierReviews.values()).flat(),
      stories: Array.from(this.stories.values()),
      productions: Array.from(this.productions.values()),
      visualAssets: Array.from(this.visualAssets.values()),
      jobs: Array.from(this.jobs.values()),
      jobLocks: Array.from(this.jobLocks.values()),
      schedules: Array.from(this.schedules.values()),
      workflowRuns: Array.from(this.workflowRuns.values()),
      publishRecords: Array.from(this.publishRecords.values()),
      publishHistory: Array.from(this.publishHistory.values()).flat(),
    });
  }

  importSnapshot(snapshot: InMemoryStorageSnapshot): void {
    this.dossiers.clear();
    this.dossierReviews.clear();
    this.stories.clear();
    this.productions.clear();
    this.visualAssets.clear();
    this.jobs.clear();
    this.jobLocks.clear();
    this.schedules.clear();
    this.workflowRuns.clear();
    this.publishRecords.clear();
    this.publishHistory.clear();

    for (const d of snapshot.dossiers) this.dossiers.set(d.id, structuredClone(d));
    for (const r of snapshot.dossierReviews) {
      const list = this.dossierReviews.get(r.dossier_id) ?? [];
      list.push(structuredClone(r));
      this.dossierReviews.set(r.dossier_id, list);
    }
    for (const s of snapshot.stories) this.stories.set(s.id, structuredClone(s));
    for (const p of snapshot.productions) this.productions.set(p.id, structuredClone(p));
    for (const a of snapshot.visualAssets) this.visualAssets.set(a.id, structuredClone(a));
    for (const j of snapshot.jobs) this.jobs.set(j.id, structuredClone(j));
    for (const l of snapshot.jobLocks) this.jobLocks.set(l.key, structuredClone(l));
    for (const sc of snapshot.schedules) this.schedules.set(sc.id, structuredClone(sc));
    for (const wr of snapshot.workflowRuns) this.workflowRuns.set(wr.id, structuredClone(wr));
    for (const pr of snapshot.publishRecords) this.publishRecords.set(pr.id, structuredClone(pr));
    for (const ph of snapshot.publishHistory) {
      const list = this.publishHistory.get(ph.publish_id) ?? [];
      list.push(structuredClone(ph));
      this.publishHistory.set(ph.publish_id, list);
    }
  }

  async listDossiers(contentId?: string): Promise<ResearchDossier[]> {
    const items = Array.from(this.dossiers.values());
    const filtered = contentId ? items.filter((d) => d.content_id === contentId) : items;
    return filtered
      .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))
      .map((d) => structuredClone(d));
  }

  async getDossier(dossierId: string): Promise<ResearchDossier | null> {
    const found = this.dossiers.get(dossierId);
    return found ? structuredClone(found) : null;
  }

  async saveDossier(dossier: ResearchDossier): Promise<ResearchDossier> {
    this.dossiers.set(dossier.id, structuredClone(dossier));
    return structuredClone(dossier);
  }

  async appendDossierReview(entry: DossierReviewHistoryEntry): Promise<DossierReviewHistoryEntry> {
    const list = this.dossierReviews.get(entry.dossier_id) ?? [];
    list.push(structuredClone(entry));
    this.dossierReviews.set(entry.dossier_id, list);
    return structuredClone(entry);
  }

  async listDossierReviewHistory(dossierId: string): Promise<DossierReviewHistoryEntry[]> {
    const list = this.dossierReviews.get(dossierId) ?? [];
    return [...list]
      .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))
      .map((e) => structuredClone(e));
  }

  async listStories(): Promise<StoryProject[]> {
    return Array.from(this.stories.values())
      .sort((a, b) => Date.parse(b.updated_at) - Date.parse(a.updated_at))
      .map((s) => structuredClone(s));
  }

  async getStory(storyId: string): Promise<StoryProject | null> {
    const found = this.stories.get(storyId);
    return found ? structuredClone(found) : null;
  }

  async saveStory(story: StoryProject): Promise<StoryProject> {
    this.stories.set(story.id, structuredClone(story));
    return structuredClone(story);
  }

  async deleteStory(storyId: string): Promise<boolean> {
    return this.stories.delete(storyId);
  }

  async listProductions(filters?: { storyId?: string }): Promise<ProductionPackage[]> {
    const list = Array.from(this.productions.values());
    const filtered = filters?.storyId ? list.filter((p) => p.story_id === filters.storyId) : list;
    return filtered
      .sort((a, b) => Date.parse(b.updated_at) - Date.parse(a.updated_at))
      .map((p) => structuredClone(p));
  }

  async getProduction(productionId: string): Promise<ProductionPackage | null> {
    const found = this.productions.get(productionId);
    return found ? structuredClone(found) : null;
  }

  async saveProduction(production: ProductionPackage): Promise<ProductionPackage> {
    this.productions.set(production.id, structuredClone(production));
    return structuredClone(production);
  }

  async deleteProduction(productionId: string): Promise<boolean> {
    return this.productions.delete(productionId);
  }

  async listVisualAssets(filters?: {
    storyId?: string;
    productionId?: string;
    assetSource?: string;
  }): Promise<VisualAssetRecord[]> {
    return Array.from(this.visualAssets.values())
      .filter((a) => {
        if (filters?.storyId && a.story_id !== filters.storyId) return false;
        if (filters?.productionId && a.production_id !== filters.productionId) return false;
        if (filters?.assetSource && a.asset_source !== filters.assetSource) return false;
        return true;
      })
      .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))
      .map((a) => structuredClone(a));
  }

  async getVisualAsset(assetId: string): Promise<VisualAssetRecord | null> {
    const found = this.visualAssets.get(assetId);
    return found ? structuredClone(found) : null;
  }

  async saveVisualAsset(asset: VisualAssetRecord): Promise<VisualAssetRecord> {
    this.visualAssets.set(asset.id, structuredClone(asset));
    return structuredClone(asset);
  }

  async deleteVisualAsset(assetId: string): Promise<boolean> {
    return this.visualAssets.delete(assetId);
  }

  async listJobs(): Promise<BackgroundJob[]> {
    return Array.from(this.jobs.values())
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
      .map((j) => structuredClone(j));
  }

  async getJob(jobId: string): Promise<BackgroundJob | null> {
    const found = this.jobs.get(jobId);
    return found ? structuredClone(found) : null;
  }

  async saveJob(job: BackgroundJob): Promise<BackgroundJob> {
    this.jobs.set(job.id, structuredClone(job));
    return structuredClone(job);
  }

  async listJobLocks(): Promise<JobLockRecord[]> {
    return Array.from(this.jobLocks.values()).map((l) => structuredClone(l));
  }

  async acquireLocks(
    ownerJobId: string,
    lockKeys: string[],
    leaseExpiresAt: string | null,
    nowMs = Date.now(),
  ): Promise<{ ok: true } | { ok: false; lockKey: string; ownerJobId: string }> {
    await this.releaseExpiredLocks(nowMs);
    for (const key of lockKeys) {
      const existing = this.jobLocks.get(key);
      if (existing && existing.ownerJobId !== ownerJobId) {
        return { ok: false, lockKey: key, ownerJobId: existing.ownerJobId };
      }
    }
    const acquiredAt = new Date(nowMs).toISOString();
    for (const key of lockKeys) {
      const existing = this.jobLocks.get(key);
      this.jobLocks.set(key, {
        key,
        ownerJobId,
        acquiredAt: existing?.ownerJobId === ownerJobId ? existing.acquiredAt : acquiredAt,
        leaseExpiresAt,
      });
    }
    return { ok: true };
  }

  async releaseLock(key: string, ownerJobId: string): Promise<boolean> {
    const existing = this.jobLocks.get(key);
    if (!existing || existing.ownerJobId !== ownerJobId) return false;
    this.jobLocks.delete(key);
    return true;
  }

  async releaseLocksForJob(ownerJobId: string): Promise<number> {
    let released = 0;
    for (const [key, entry] of this.jobLocks.entries()) {
      if (entry.ownerJobId === ownerJobId) {
        this.jobLocks.delete(key);
        released += 1;
      }
    }
    return released;
  }

  async releaseExpiredLocks(nowMs = Date.now()): Promise<JobLockRecord[]> {
    const removed: JobLockRecord[] = [];
    for (const [key, entry] of this.jobLocks.entries()) {
      if (!entry.leaseExpiresAt) continue;
      const expiryMs = Date.parse(entry.leaseExpiresAt);
      if (Number.isFinite(expiryMs) && expiryMs <= nowMs) {
        this.jobLocks.delete(key);
        removed.push(structuredClone(entry));
      }
    }
    return removed;
  }

  async claimJobForExecution(
    jobId: string,
    leaseExpiresAt: string,
    nowMs = Date.now(),
  ): Promise<boolean> {
    await this.releaseExpiredLocks(nowMs);
    const job = this.jobs.get(jobId);
    if (!job) return false;
    if (job.status !== 'queued' || job.recoveredAt !== null) return false;
    if (job.nextRetryAt) {
      const retryMs = Date.parse(job.nextRetryAt);
      if (Number.isFinite(retryMs) && retryMs > nowMs) return false;
    }

    // Atomically verify/acquire all required locks before transitioning job status so ownership never diverges.
    const lockKeys = Array.from(new Set(job.lockKeys.filter(Boolean))).sort();
    for (const key of lockKeys) {
      const existing = this.jobLocks.get(key);
      if (existing && existing.ownerJobId !== jobId) {
        return false;
      }
    }

    const nowIso = new Date(nowMs).toISOString();
    for (const key of lockKeys) {
      const existing = this.jobLocks.get(key);
      this.jobLocks.set(key, {
        key,
        ownerJobId: jobId,
        acquiredAt: existing?.ownerJobId === jobId ? existing.acquiredAt : nowIso,
        leaseExpiresAt,
      });
    }

    job.status = 'running';
    if (!job.startedAt) job.startedAt = nowIso;
    job.nextRetryAt = null;
    job.leaseExpiresAt = leaseExpiresAt;
    job.lockStatus = 'held';
    this.jobs.set(job.id, structuredClone(job));
    return true;
  }

  async listSchedules(): Promise<WorkflowSchedule[]> {
    return Array.from(this.schedules.values())
      .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))
      .map((s) => structuredClone(s));
  }

  async getSchedule(scheduleId: string): Promise<WorkflowSchedule | null> {
    const found = this.schedules.get(scheduleId);
    return found ? structuredClone(found) : null;
  }

  async saveSchedule(schedule: WorkflowSchedule): Promise<WorkflowSchedule> {
    this.schedules.set(schedule.id, structuredClone(schedule));
    return structuredClone(schedule);
  }

  async deleteSchedule(scheduleId: string): Promise<boolean> {
    return this.schedules.delete(scheduleId);
  }

  async claimDueSchedules(nowMs = Date.now()): Promise<WorkflowSchedule[]> {
    const claimed: WorkflowSchedule[] = [];
    for (const sched of this.schedules.values()) {
      if (!sched.enabled || !sched.next_run_at) continue;
      const dueMs = Date.parse(sched.next_run_at);
      if (!Number.isFinite(dueMs) || dueMs > nowMs) continue;
      const claimedCopy = structuredClone(sched);
      sched.next_run_at = sched.interval_minutes
        ? new Date(nowMs + sched.interval_minutes * 60_000).toISOString()
        : null;
      if (!sched.interval_minutes) {
        sched.enabled = false;
      }
      sched.updated_at = new Date(nowMs).toISOString();
      claimed.push(claimedCopy);
    }
    return claimed;
  }

  async listWorkflowRuns(): Promise<WorkflowRun[]> {
    return Array.from(this.workflowRuns.values())
      .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))
      .map((r) => structuredClone(r));
  }

  async getWorkflowRun(runId: string): Promise<WorkflowRun | null> {
    const found = this.workflowRuns.get(runId);
    return found ? structuredClone(found) : null;
  }

  async saveWorkflowRun(run: WorkflowRun): Promise<WorkflowRun> {
    this.workflowRuns.set(run.id, structuredClone(run));
    return structuredClone(run);
  }

  async listPublishRecords(filters?: {
    productionId?: string;
    platform?: string;
  }): Promise<PublishRecord[]> {
    return Array.from(this.publishRecords.values())
      .filter((r) => {
        if (filters?.productionId && r.production_id !== filters.productionId) return false;
        if (filters?.platform && r.platform !== filters.platform) return false;
        return true;
      })
      .sort((a, b) => Date.parse(b.updated_at) - Date.parse(a.updated_at))
      .map((r) => structuredClone(r));
  }

  async getPublishRecord(publishId: string): Promise<PublishRecord | null> {
    const found = this.publishRecords.get(publishId);
    return found ? structuredClone(found) : null;
  }

  async savePublishRecord(record: PublishRecord): Promise<PublishRecord> {
    this.publishRecords.set(record.id, structuredClone(record));
    return structuredClone(record);
  }

  async appendPublishHistory(entry: PublishHistoryEntry): Promise<PublishHistoryEntry> {
    const list = this.publishHistory.get(entry.publish_id) ?? [];
    list.push(structuredClone(entry));
    this.publishHistory.set(entry.publish_id, list);
    return structuredClone(entry);
  }

  async listPublishHistory(publishId: string): Promise<PublishHistoryEntry[]> {
    const list = this.publishHistory.get(publishId) ?? [];
    return list
      .map((entry, index) => ({ entry, index }))
      .sort(
        (a, b) =>
          Date.parse(b.entry.created_at) - Date.parse(a.entry.created_at) ||
          b.index - a.index,
      )
      .map(({ entry }) => structuredClone(entry));
  }

  async clearAllForTests(): Promise<void> {
    this.dossiers.clear();
    this.dossierReviews.clear();
    this.stories.clear();
    this.productions.clear();
    this.visualAssets.clear();
    this.jobs.clear();
    this.jobLocks.clear();
    this.schedules.clear();
    this.workflowRuns.clear();
    this.publishRecords.clear();
    this.publishHistory.clear();
  }
}

/**
 * Supabase/Postgres repository backed by PostgREST + versioned Stage 2A staging migrations.
 * All query filters are encoded via URLSearchParams (parameterized by PostgREST).
 * Never runs automatically against production; guarded by assertStagingSupabaseSafe() in config.ts.
 */
export class SupabaseStorageRepository implements StorageRepository {
  readonly mode: PersistenceMode = 'supabase-postgres';
  readonly durable = true;
  private liveVerified = false;

  isLiveVerified(): boolean {
    return this.liveVerified;
  }

  private async request<T>(
    method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
    path: string,
    params?: Record<string, string>,
    body?: unknown,
    extraHeaders?: Record<string, string>,
  ): Promise<T> {
    const cfg = getServerConfig();
    if (!cfg.supabaseConfigured || !cfg.supabaseUrl || !cfg.supabaseSecretKey) {
      throw new Error('Staging Supabase persistence is not configured.');
    }
    const qs = params ? `?${new URLSearchParams(params).toString()}` : '';
    const url = `${cfg.supabaseUrl}/rest/v1/${path}${qs}`;
    let response: Response;
    try {
      response = await fetch(url, {
        method,
        headers: {
          apikey: cfg.supabaseSecretKey,
          Authorization: `Bearer ${cfg.supabaseSecretKey}`,
          'Content-Type': 'application/json',
          Accept: 'application/json',
          ...extraHeaders,
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(15_000),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Network error';
      throw new Error(`Supabase storage request failed: ${scrubSecretFromError(msg, cfg.supabaseSecretKey)}`);
    }

    const text = await response.text();
    if (!response.ok) {
      throw new Error(
        `Supabase storage request failed (HTTP ${response.status}): ${scrubSecretFromError(text, cfg.supabaseSecretKey).slice(0, 240)}`,
      );
    }
    this.liveVerified = true;
    return (text ? JSON.parse(text) : null) as T;
  }

  async listDossiers(contentId?: string): Promise<ResearchDossier[]> {
    const params: Record<string, string> = {
      select: 'payload',
      order: 'created_at.desc',
      limit: '500',
    };
    if (contentId) params.content_id = `eq.${contentId}`;
    const rows = await this.request<Array<{ payload: ResearchDossier }>>('GET', 'research_dossiers', params);
    return rows.map((r) => r.payload);
  }

  async getDossier(dossierId: string): Promise<ResearchDossier | null> {
    const rows = await this.request<Array<{ payload: ResearchDossier }>>('GET', 'research_dossiers', {
      select: 'payload',
      id: `eq.${dossierId}`,
      limit: '1',
    });
    return rows[0]?.payload ?? null;
  }

  async saveDossier(dossier: ResearchDossier): Promise<ResearchDossier> {
    await this.request(
      'POST',
      'research_dossiers',
      { on_conflict: 'id' },
      {
        id: dossier.id,
        content_id: dossier.content_id,
        topic: dossier.topic,
        topic_profile_id: dossier.topic_profile_id,
        review_status: dossier.review_status,
        review_notes: dossier.review_notes,
        reviewed_by: dossier.reviewed_by,
        reviewed_at: dossier.reviewed_at,
        payload: dossier,
        created_at: dossier.created_at,
        updated_at: dossier.updated_at,
      },
      { Prefer: 'resolution=merge-duplicates,return=minimal' },
    );
    return structuredClone(dossier);
  }

  async appendDossierReview(entry: DossierReviewHistoryEntry): Promise<DossierReviewHistoryEntry> {
    await this.request('POST', 'research_dossier_reviews', undefined, entry, {
      Prefer: 'return=minimal',
    });
    return structuredClone(entry);
  }

  async listDossierReviewHistory(dossierId: string): Promise<DossierReviewHistoryEntry[]> {
    return this.request<DossierReviewHistoryEntry[]>('GET', 'research_dossier_reviews', {
      select: 'id,dossier_id,from_status,to_status,review_notes,actor,created_at',
      dossier_id: `eq.${dossierId}`,
      order: 'created_at.desc',
      limit: '200',
    });
  }

  async listStories(): Promise<StoryProject[]> {
    const rows = await this.request<Array<{ payload: StoryProject }>>('GET', 'story_projects', {
      select: 'payload',
      order: 'updated_at.desc',
      limit: '500',
    });
    return rows.map((r) => r.payload);
  }

  async getStory(storyId: string): Promise<StoryProject | null> {
    const rows = await this.request<Array<{ payload: StoryProject }>>('GET', 'story_projects', {
      select: 'payload',
      id: `eq.${storyId}`,
      limit: '1',
    });
    return rows[0]?.payload ?? null;
  }

  async saveStory(story: StoryProject): Promise<StoryProject> {
    await this.request(
      'POST',
      'story_projects',
      { on_conflict: 'id' },
      {
        id: story.id,
        title: story.title,
        genre: story.genre,
        classification: story.classification,
        structure_type: story.structure_type,
        workflow_status: story.workflow_status,
        content_revision: story.content_revision,
        script_production_eligible: story.script_production_eligible,
        payload: story,
        created_at: story.created_at,
        updated_at: story.updated_at,
      },
      { Prefer: 'resolution=merge-duplicates,return=minimal' },
    );

    if (story.characters.length > 0) {
      await this.request(
        'POST',
        'story_characters',
        { on_conflict: 'id' },
        story.characters.map((c) => ({
          id: c.id,
          story_id: story.id,
          name: c.name,
          role: null,
          visual_appearance: c.visual_appearance ?? null,
          is_fictionalized: Boolean(c.is_fictionalized),
          payload: c,
          updated_at: story.updated_at,
        })),
        { Prefer: 'resolution=merge-duplicates,return=minimal' },
      );
    }

    if (story.episodes.length > 0) {
      await this.request(
        'POST',
        'story_episodes',
        { on_conflict: 'id' },
        story.episodes.map((e) => ({
          id: e.id,
          story_id: story.id,
          episode_number: e.episode_number,
          title: e.title,
          status: 'planned',
          payload: e,
          updated_at: story.updated_at,
        })),
        { Prefer: 'resolution=merge-duplicates,return=minimal' },
      );
    }

    return structuredClone(story);
  }

  async deleteStory(storyId: string): Promise<boolean> {
    await this.request('DELETE', 'story_projects', { id: `eq.${storyId}` });
    return true;
  }

  async listProductions(filters?: { storyId?: string }): Promise<ProductionPackage[]> {
    const params: Record<string, string> = {
      select: 'payload',
      order: 'updated_at.desc',
      limit: '500',
    };
    if (filters?.storyId) params.story_id = `eq.${filters.storyId}`;
    const rows = await this.request<Array<{ payload: ProductionPackage }>>('GET', 'production_packages', params);
    return rows.map((r) => r.payload);
  }

  async getProduction(productionId: string): Promise<ProductionPackage | null> {
    const rows = await this.request<Array<{ payload: ProductionPackage }>>('GET', 'production_packages', {
      select: 'payload',
      id: `eq.${productionId}`,
      limit: '1',
    });
    return rows[0]?.payload ?? null;
  }

  async saveProduction(production: ProductionPackage): Promise<ProductionPackage> {
    await this.request(
      'POST',
      'production_packages',
      { on_conflict: 'id' },
      {
        id: production.id,
        story_id: production.story_id,
        episode_id: production.episode_id,
        story_content_revision: production.story_content_revision,
        script_revision: production.script.revision,
        production_stage_state: production.production_stage_state,
        approval_status: production.approval.status,
        approval_scope: production.approval.approval_scope,
        approved_script_revision: production.approval.approved_script_revision,
        approved_render_id: production.approval.approved_render_id,
        payload: production,
        created_at: production.created_at,
        updated_at: production.updated_at,
      },
      { Prefer: 'resolution=merge-duplicates,return=minimal' },
    );

    if (production.approval.history.length > 0) {
      await this.request(
        'POST',
        'production_approvals',
        { on_conflict: 'id' },
        production.approval.history.map((h) => ({
          id: h.id,
          production_id: production.id,
          from_status: h.from_status,
          to_status: h.to_status,
          script_revision: h.script_revision,
          render_id: h.render_id,
          notes: h.notes,
          actor: h.actor,
          created_at: h.timestamp,
        })),
        { Prefer: 'resolution=ignore-duplicates,return=minimal' },
      );
    }

    return structuredClone(production);
  }

  async deleteProduction(productionId: string): Promise<boolean> {
    await this.request('DELETE', 'production_packages', { id: `eq.${productionId}` });
    return true;
  }

  async listVisualAssets(filters?: {
    storyId?: string;
    productionId?: string;
    assetSource?: string;
  }): Promise<VisualAssetRecord[]> {
    const params: Record<string, string> = {
      select: 'payload',
      order: 'created_at.desc',
      limit: '1000',
    };
    if (filters?.storyId) params.story_id = `eq.${filters.storyId}`;
    if (filters?.productionId) params.production_id = `eq.${filters.productionId}`;
    if (filters?.assetSource) params.asset_source = `eq.${filters.assetSource}`;
    const rows = await this.request<Array<{ payload: VisualAssetRecord }>>('GET', 'visual_assets', params);
    return rows.map((r) => r.payload);
  }

  async getVisualAsset(assetId: string): Promise<VisualAssetRecord | null> {
    const rows = await this.request<Array<{ payload: VisualAssetRecord }>>('GET', 'visual_assets', {
      select: 'payload',
      id: `eq.${assetId}`,
      limit: '1',
    });
    return rows[0]?.payload ?? null;
  }

  async saveVisualAsset(asset: VisualAssetRecord): Promise<VisualAssetRecord> {
    await this.request(
      'POST',
      'visual_assets',
      { on_conflict: 'id' },
      {
        id: asset.id,
        story_id: asset.story_id,
        production_id: asset.production_id,
        scene_number: asset.scene_number,
        asset_source: asset.asset_source,
        is_ai_generated: asset.is_ai_generated,
        mime_type: asset.mime_type,
        file_name: asset.file_name,
        bytes: asset.bytes,
        object_key: asset.object_key ?? null,
        storage_provider: asset.storage_provider ?? 'local-fs',
        storage_durable: asset.storage_durable ?? false,
        payload: asset,
        created_at: asset.created_at,
      },
      { Prefer: 'resolution=merge-duplicates,return=minimal' },
    );
    return structuredClone(asset);
  }

  async deleteVisualAsset(assetId: string): Promise<boolean> {
    await this.request('DELETE', 'visual_assets', { id: `eq.${assetId}` });
    return true;
  }

  async listJobs(): Promise<BackgroundJob[]> {
    const rows = await this.request<Array<{ payload: BackgroundJob }>>('GET', 'background_jobs', {
      select: 'payload',
      order: 'created_at.desc',
      limit: '500',
    });
    return rows.map((r) => r.payload);
  }

  async getJob(jobId: string): Promise<BackgroundJob | null> {
    const rows = await this.request<Array<{ payload: BackgroundJob }>>('GET', 'background_jobs', {
      select: 'payload',
      id: `eq.${jobId}`,
      limit: '1',
    });
    return rows[0]?.payload ?? null;
  }

  async saveJob(job: BackgroundJob): Promise<BackgroundJob> {
    await this.request(
      'POST',
      'background_jobs',
      { on_conflict: 'id' },
      {
        id: job.id,
        job_key: job.jobKey,
        content_id: job.contentId,
        operation: job.operation,
        profile_id: job.profileId,
        status: job.status,
        retry_count: job.retryCount,
        max_retries: job.maxRetries,
        next_retry_at: job.nextRetryAt,
        lock_status: job.lockStatus,
        lease_expires_at: job.leaseExpiresAt,
        recovered_at: job.recoveredAt,
        payload: job,
        created_at: job.createdAt,
        started_at: job.startedAt,
        completed_at: job.completedAt,
        updated_at: new Date().toISOString(),
      },
      { Prefer: 'resolution=merge-duplicates,return=minimal' },
    );
    return structuredClone(job);
  }

  async listJobLocks(): Promise<JobLockRecord[]> {
    const rows = await this.request<
      Array<{
        lock_key: string;
        owner_job_id: string;
        acquired_at: string;
        lease_expires_at: string | null;
      }>
    >('GET', 'job_locks', {
      select: 'lock_key,owner_job_id,acquired_at,lease_expires_at',
      limit: '500',
    });
    return rows.map((r) => ({
      key: r.lock_key,
      ownerJobId: r.owner_job_id,
      acquiredAt: r.acquired_at,
      leaseExpiresAt: r.lease_expires_at,
    }));
  }

  async acquireLocks(
    ownerJobId: string,
    lockKeys: string[],
    leaseExpiresAt: string | null,
    nowMs = Date.now(),
  ): Promise<{ ok: true } | { ok: false; lockKey: string; ownerJobId: string }> {
    const uniqueSortedKeys = Array.from(new Set(lockKeys.filter(Boolean))).sort();
    if (uniqueSortedKeys.length === 0) {
      return { ok: true };
    }

    const res = await this.request<
      Array<{ ok: boolean; lock_key: string | null; owner_job_id: string | null }>
    >('POST', 'rpc/acquire_job_locks', undefined, {
      p_owner_job_id: ownerJobId,
      p_lock_keys: uniqueSortedKeys,
      p_lease_expires_at: leaseExpiresAt,
      p_now: new Date(nowMs).toISOString(),
    });

    const row = Array.isArray(res) ? res[0] : undefined;
    if (!row || typeof row.ok !== 'boolean') {
      throw new Error('Atomic acquire_job_locks RPC returned an unexpected response.');
    }

    if (row.ok) {
      return { ok: true };
    }

    if (!row.lock_key || !row.owner_job_id) {
      throw new Error('Atomic acquire_job_locks RPC reported conflict without conflicting owner details.');
    }

    return {
      ok: false,
      lockKey: row.lock_key,
      ownerJobId: row.owner_job_id,
    };
  }

  async releaseLock(key: string, ownerJobId: string): Promise<boolean> {
    await this.request('DELETE', 'job_locks', {
      lock_key: `eq.${key}`,
      owner_job_id: `eq.${ownerJobId}`,
    });
    return true;
  }

  async releaseLocksForJob(ownerJobId: string): Promise<number> {
    const existing = await this.listJobLocks();
    const owned = existing.filter((l) => l.ownerJobId === ownerJobId).length;
    await this.request('DELETE', 'job_locks', { owner_job_id: `eq.${ownerJobId}` });
    return owned;
  }

  async releaseExpiredLocks(nowMs = Date.now()): Promise<JobLockRecord[]> {
    const nowIso = new Date(nowMs).toISOString();
    const existing = await this.listJobLocks();
    const expired = existing.filter((l) => {
      if (!l.leaseExpiresAt) return false;
      const ms = Date.parse(l.leaseExpiresAt);
      return Number.isFinite(ms) && ms <= nowMs;
    });
    if (expired.length > 0) {
      await this.request('POST', 'rpc/release_expired_job_locks', undefined, { p_now: nowIso });
    }
    return expired;
  }

  async claimJobForExecution(
    jobId: string,
    leaseExpiresAt: string,
    nowMs = Date.now(),
  ): Promise<boolean> {
    const job = await this.getJob(jobId);
    if (!job) return false;
    const uniqueSortedKeys = Array.from(new Set(job.lockKeys.filter(Boolean))).sort();

    const res = await this.request<
      Array<{
        claimed: boolean;
        conflict_lock_key: string | null;
        conflict_owner_job_id: string | null;
      }>
    >('POST', 'rpc/claim_and_lock_background_job', undefined, {
      p_job_id: jobId,
      p_lock_keys: uniqueSortedKeys,
      p_lease_expires_at: leaseExpiresAt,
      p_now: new Date(nowMs).toISOString(),
    });

    const row = Array.isArray(res) ? res[0] : undefined;
    if (!row || typeof row.claimed !== 'boolean') {
      throw new Error('Atomic claim_and_lock_background_job RPC returned an unexpected response.');
    }
    return row.claimed === true;
  }

  async listSchedules(): Promise<WorkflowSchedule[]> {
    const rows = await this.request<Array<{ payload: WorkflowSchedule }>>('GET', 'workflow_schedules', {
      select: 'payload',
      order: 'created_at.desc',
      limit: '200',
    });
    return rows.map((r) => r.payload);
  }

  async getSchedule(scheduleId: string): Promise<WorkflowSchedule | null> {
    const rows = await this.request<Array<{ payload: WorkflowSchedule }>>('GET', 'workflow_schedules', {
      select: 'payload',
      id: `eq.${scheduleId}`,
      limit: '1',
    });
    return rows[0]?.payload ?? null;
  }

  async saveSchedule(schedule: WorkflowSchedule): Promise<WorkflowSchedule> {
    await this.request(
      'POST',
      'workflow_schedules',
      { on_conflict: 'id' },
      {
        id: schedule.id,
        name: schedule.name,
        action: schedule.action,
        target_id: schedule.target_id,
        enabled: schedule.enabled,
        interval_minutes: schedule.interval_minutes,
        next_run_at: schedule.next_run_at,
        last_run_at: schedule.last_run_at,
        last_status: schedule.last_status,
        run_count: schedule.run_count,
        payload: schedule,
        created_at: schedule.created_at,
        updated_at: schedule.updated_at,
      },
      { Prefer: 'resolution=merge-duplicates,return=minimal' },
    );
    return structuredClone(schedule);
  }

  async deleteSchedule(scheduleId: string): Promise<boolean> {
    await this.request('DELETE', 'workflow_schedules', { id: `eq.${scheduleId}` });
    return true;
  }

  async claimDueSchedules(nowMs = Date.now()): Promise<WorkflowSchedule[]> {
    const rows = await this.request<Array<{ payload: WorkflowSchedule }>>(
      'POST',
      'rpc/claim_due_schedules',
      undefined,
      { p_now: new Date(nowMs).toISOString() },
    );
    return rows.map((r) => r.payload);
  }

  async listWorkflowRuns(): Promise<WorkflowRun[]> {
    const rows = await this.request<Array<{ payload: WorkflowRun }>>('GET', 'workflow_runs', {
      select: 'payload',
      order: 'created_at.desc',
      limit: '200',
    });
    return rows.map((r) => r.payload);
  }

  async getWorkflowRun(runId: string): Promise<WorkflowRun | null> {
    const rows = await this.request<Array<{ payload: WorkflowRun }>>('GET', 'workflow_runs', {
      select: 'payload',
      id: `eq.${runId}`,
      limit: '1',
    });
    return rows[0]?.payload ?? null;
  }

  async saveWorkflowRun(run: WorkflowRun): Promise<WorkflowRun> {
    await this.request(
      'POST',
      'workflow_runs',
      { on_conflict: 'id' },
      {
        id: run.id,
        schedule_id: run.schedule_id,
        action: run.action,
        target_id: run.target_id,
        status: run.status,
        retry_count: run.retry_count,
        max_retries: run.max_retries,
        result_production_id: run.result_production_id,
        payload: run,
        created_at: run.created_at,
        started_at: run.started_at,
        completed_at: run.completed_at,
        updated_at: new Date().toISOString(),
      },
      { Prefer: 'resolution=merge-duplicates,return=minimal' },
    );
    return structuredClone(run);
  }

  async listPublishRecords(filters?: {
    productionId?: string;
    platform?: string;
  }): Promise<PublishRecord[]> {
    const params: Record<string, string> = {
      select: 'payload',
      order: 'updated_at.desc',
      limit: '500',
    };
    if (filters?.productionId) params.production_id = `eq.${filters.productionId}`;
    if (filters?.platform) params.platform = `eq.${filters.platform}`;
    const rows = await this.request<Array<{ payload: PublishRecord }>>('GET', 'publish_records', params);
    return rows.map((r) => r.payload);
  }

  async getPublishRecord(publishId: string): Promise<PublishRecord | null> {
    const rows = await this.request<Array<{ payload: PublishRecord }>>('GET', 'publish_records', {
      select: 'payload',
      id: `eq.${publishId}`,
      limit: '1',
    });
    return rows[0]?.payload ?? null;
  }

  async savePublishRecord(record: PublishRecord): Promise<PublishRecord> {
    await this.request(
      'POST',
      'publish_records',
      { on_conflict: 'id' },
      {
        id: record.id,
        production_id: record.production_id,
        story_id: record.story_id,
        platform: record.platform,
        mode: record.mode,
        status: record.status,
        is_live_published: record.is_live_published,
        attempt_count: record.attempt_count,
        published_url: record.published_url,
        payload: record,
        created_at: record.created_at,
        updated_at: record.updated_at,
      },
      { Prefer: 'resolution=merge-duplicates,return=minimal' },
    );
    return structuredClone(record);
  }

  async appendPublishHistory(entry: PublishHistoryEntry): Promise<PublishHistoryEntry> {
    await this.request('POST', 'publish_history', undefined, entry, {
      Prefer: 'return=minimal',
    });
    return structuredClone(entry);
  }

  async listPublishHistory(publishId: string): Promise<PublishHistoryEntry[]> {
    return this.request<PublishHistoryEntry[]>('GET', 'publish_history', {
      select: 'id,publish_id,production_id,platform,from_status,to_status,attempt_count,note,actor,created_at',
      publish_id: `eq.${publishId}`,
      order: 'created_at.desc',
      limit: '200',
    });
  }

  async clearAllForTests(): Promise<void> {
    throw new Error('clearAllForTests is strictly prohibited on SupabaseStorageRepository.');
  }
}

const defaultInMemoryRepo = new InMemoryStorageRepository();
let cachedSupabaseRepo: { url: string; repo: SupabaseStorageRepository } | null = null;
let activeRepoOverride: StorageRepository | null = null;
let lastHydratedAt: string | null = null;
let lastRecoverySummary: RecoverySummary | null = null;

export function getStorageRepository(): StorageRepository {
  if (activeRepoOverride) return activeRepoOverride;
  const cfg = getServerConfig();
  if (cfg.supabaseConfigured && cfg.supabaseUrl) {
    if (!cachedSupabaseRepo || cachedSupabaseRepo.url !== cfg.supabaseUrl) {
      cachedSupabaseRepo = {
        url: cfg.supabaseUrl,
        repo: new SupabaseStorageRepository(),
      };
    }
    return cachedSupabaseRepo.repo;
  }
  return defaultInMemoryRepo;
}

export function getInMemoryStorageRepository(): InMemoryStorageRepository {
  if (activeRepoOverride instanceof InMemoryStorageRepository) {
    return activeRepoOverride;
  }
  return defaultInMemoryRepo;
}

export function setStorageRepositoryForTests(repo: StorageRepository | null): void {
  activeRepoOverride = repo;
}

export function getPersistenceLabel(): PersistenceMode {
  return getStorageRepository().mode;
}

export function recordRecoveryStatus(summary: RecoverySummary): void {
  lastHydratedAt = summary.recoveredAt;
  lastRecoverySummary = structuredClone(summary);
}

export function getStorageStatus(): StorageStatus {
  const cfg = getServerConfig();
  const repo = getStorageRepository();
  const liveVerified =
    repo instanceof SupabaseStorageRepository ? repo.isLiveVerified() : false;

  return {
    mode: repo.mode,
    durable: repo.durable,
    configured: repo.mode === 'supabase-postgres' ? cfg.supabaseConfigured : false,
    liveVerified,
    schemaVersion: STAGE_2A_SCHEMA_VERSION,
    appEnv: cfg.appEnv,
    nonDurableWarning: repo.durable
      ? null
      : 'Running in non-durable in-memory mode. Restarting the server erases unpersisted changes. Configure isolated staging Supabase credentials to enable durable storage.',
    managedDomains: DURABLE_DOMAINS,
    lastHydratedAt,
    lastRecoverySummary: lastRecoverySummary ? structuredClone(lastRecoverySummary) : null,
    mediaStorage: getMediaStorageStatus(),
    writeHealth: getWriteHealthStatus(),
  };
}

export function createHistoryId(prefix: string): string {
  return `${prefix}-${randomUUID()}`;
}

// Tracks asynchronous write-through promises and NEVER silently swallows failures.
const pendingWrites = new Set<Promise<unknown>>();
const MAX_RECENT_WRITE_ERRORS = 20;
let writeFailureCount = 0;
let lastWriteFailureAt: string | null = null;
let lastWriteError: string | null = null;
const recentWriteErrors: RepositoryWriteErrorRecord[] = [];

function recordWriteFailure(context: string, err: unknown): RepositoryWriteErrorRecord {
  const cfg = getServerConfig();
  const rawMessage = err instanceof Error ? err.message : String(err);
  const safeMessage = scrubSecretFromError(rawMessage, cfg.supabaseSecretKey).slice(0, 500);
  const timestamp = new Date().toISOString();

  writeFailureCount += 1;
  lastWriteFailureAt = timestamp;
  lastWriteError = safeMessage;

  const entry: RepositoryWriteErrorRecord = {
    timestamp,
    context,
    message: safeMessage,
  };
  recentWriteErrors.unshift(entry);
  if (recentWriteErrors.length > MAX_RECENT_WRITE_ERRORS) {
    recentWriteErrors.length = MAX_RECENT_WRITE_ERRORS;
  }

  logEvent({
    level: 'error',
    category: 'system',
    message: `Repository persistence write failed (${context}): ${safeMessage}`,
  });

  return entry;
}

export function getWriteHealthStatus(): WriteHealthStatus {
  return {
    pendingCount: pendingWrites.size,
    failureCount: writeFailureCount,
    lastFailureAt: lastWriteFailureAt,
    lastError: lastWriteError,
    recentErrors: recentWriteErrors.map((e) => ({ ...e })),
  };
}

export function resetWriteHealthForTests(): void {
  writeFailureCount = 0;
  lastWriteFailureAt = null;
  lastWriteError = null;
  recentWriteErrors.length = 0;
}

export function trackRepositoryWrite(promise: Promise<unknown>, context = 'repository_write'): void {
  const tracked = promise
    .catch((err) => {
      recordWriteFailure(context, err);
    })
    .finally(() => {
      pendingWrites.delete(tracked);
    });
  pendingWrites.add(tracked);
}

export async function flushPendingRepositoryWrites(options?: {
  throwOnError?: boolean;
}): Promise<void> {
  const failureCountBefore = writeFailureCount;
  while (pendingWrites.size > 0) {
    await Promise.allSettled(Array.from(pendingWrites));
  }
  const newFailures = writeFailureCount - failureCountBefore;
  if (options?.throwOnError && newFailures > 0) {
    const errors = recentWriteErrors.slice(0, newFailures);
    throw new Error(
      `Repository flush encountered ${newFailures} failed write(s): ${errors
        .map((e) => `${e.context}: ${e.message}`)
        .join('; ')}`,
    );
  }
}
