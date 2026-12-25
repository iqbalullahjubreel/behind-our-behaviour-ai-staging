import { randomUUID } from 'node:crypto';
import { CollectResearchResult, runCollectResearch } from './collectResearch.js';
import { isServerlessRuntime } from './config.js';
import { EnrichResearchResult, runEnrichResearch } from './enrichResearch.js';
import {
  EVALUATOR_VERSION,
  EVALUATOR_VERSION_V2,
  EvaluateResearchResult,
  EvaluatorVersion,
  runEvaluateResearch,
} from './evaluateResearch.js';
import { RecoverAbstractsResult, runRecoverAbstracts } from './recoverAbstracts.js';
import {
  getInMemoryStorageRepository,
  getPersistenceLabel,
  getStorageRepository,
  trackRepositoryWrite,
} from './repository.js';
import { DEFAULT_CONTENT_ID } from './store.js';
import { TopicEvaluationProfile, TopicProfileError, resolveTopicProfile } from './topicProfiles.js';

export type JobOperation = 'collect' | 'enrich' | 'recover' | 'evaluate';
export type JobStatus = 'queued' | 'running' | 'completed' | 'failed';
export type LockStatus = 'held' | 'released';

export interface JobProgress {
  stage: string;
  percent: number;
  message: string;
  updatedAt: string;
}

export interface JobActor {
  userId: string;
  role: string;
}

export interface BackgroundJob {
  id: string;
  jobKey: string;
  contentId: string;
  operation: JobOperation;
  profileId: string;
  evaluatorVersion: EvaluatorVersion | null;
  createdBy: JobActor | null;
  status: JobStatus;
  progress: JobProgress;
  retryCount: number;
  maxRetries: number;
  nextRetryAt: string | null;
  lastError: string | null;
  lockStatus: LockStatus;
  lockKeys: string[];
  leaseExpiresAt: string | null;
  recoveredAt: string | null;
  resultSummary: Record<string, unknown> | null;
  error: string | null;
  createdAt: string;
  startedAt: string | null;
  completedAt: string | null;
}

export interface CreateJobInput {
  operation: unknown;
  contentId?: unknown;
  profileId?: unknown;
  topicId?: unknown;
  customProfile?: unknown;
  evaluatorVersion?: unknown;
  searchPhrases?: unknown;
  resultsPerSearch?: unknown;
  reevaluateAll?: unknown;
  maxRetries?: unknown;
}

export interface ListJobsOptions {
  limit?: number;
  offset?: number;
  status?: JobStatus;
  contentId?: string;
}

export interface ListJobsResult {
  jobs: BackgroundJob[];
  total: number;
  limit: number;
  offset: number;
  persistence: 'in-memory' | 'supabase-postgres';
}

export interface JobPolicyConfig {
  defaultMaxRetries: number;
  maxAllowedRetries: number;
  baseRetryDelayMs: number;
  maxRetryDelayMs: number;
  leaseTimeoutMs: number;
}

export class JobValidationError extends Error {
  statusCode: number;

  constructor(message: string, statusCode = 400) {
    super(message);
    this.name = 'JobValidationError';
    this.statusCode = statusCode;
  }
}

export class JobConflictError extends Error {
  statusCode = 409;
  conflictingJobId: string;
  conflictType: 'duplicate_job' | 'stage_lock_conflict';
  lockKey: string;

  constructor(
    message: string,
    conflictingJobId: string,
    conflictType: 'duplicate_job' | 'stage_lock_conflict',
    lockKey: string,
  ) {
    super(message);
    this.name = 'JobConflictError';
    this.conflictingJobId = conflictingJobId;
    this.conflictType = conflictType;
    this.lockKey = lockKey;
  }
}

export class NonRetryableJobError extends Error {
  readonly retryable = false;

  constructor(message: string) {
    super(message);
    this.name = 'NonRetryableJobError';
  }
}

const VALID_OPERATIONS: ReadonlySet<string> = new Set([
  'collect',
  'enrich',
  'recover',
  'evaluate',
]);

const VALID_STATUSES: ReadonlySet<string> = new Set([
  'queued',
  'running',
  'completed',
  'failed',
]);

const MAX_JOBS_RETAINED = 200;

export const DEFAULT_JOB_POLICY: JobPolicyConfig = {
  defaultMaxRetries: 2,
  maxAllowedRetries: 5,
  baseRetryDelayMs: 500,
  maxRetryDelayMs: 10_000,
  leaseTimeoutMs: 5 * 60 * 1000,
};

let activePolicy: JobPolicyConfig = { ...DEFAULT_JOB_POLICY };

interface LockEntry {
  key: string;
  ownerJobId: string;
  acquiredAt: string;
  leaseExpiresAt: string | null;
}

/**
 * In-process cache synchronized write-through with the configured StorageRepository
 * (non-durable in-memory by default in staging; durable Supabase/Postgres when configured).
 */
const jobsById = new Map<string, BackgroundJob>();
const jobOrder: string[] = [];
const activeJobByKey = new Map<string, string>();
const activeLocks = new Map<string, LockEntry>();
const retryTimers = new Map<string, ReturnType<typeof setTimeout>>();
const executionTimers = new Map<string, ReturnType<typeof setTimeout>>();
const recoveringJobIds = new Set<string>();
const paramsByJobId = new Map<string, NormalizedJobParams>();

function persistJob(job: BackgroundJob, context = 'job_state_write'): void {
  trackRepositoryWrite(getStorageRepository().saveJob(cloneJob(job)), context);
}

async function persistJobCritical(job: BackgroundJob, context: string): Promise<void> {
  await getStorageRepository().saveJob(cloneJob(job));
  void context;
}

function buildParamsFromPersistedJob(job: BackgroundJob): NormalizedJobParams {
  const profile = resolveTopicProfile(job.profileId);
  return {
    operation: job.operation,
    contentId: job.contentId,
    profile,
    hasExplicitProfile: job.profileId !== 'procrastination',
    rawProfileId: job.profileId,
    evaluatorVersion: job.evaluatorVersion,
    reevaluateAll: false,
    maxRetries: job.maxRetries,
  };
}

export function configureJobSystem(overrides: Partial<JobPolicyConfig>): JobPolicyConfig {
  activePolicy = {
    ...activePolicy,
    ...overrides,
  };
  return { ...activePolicy };
}

export function getJobPolicyConfig(): JobPolicyConfig {
  return { ...activePolicy };
}

function buildJobKey(
  contentId: string,
  operation: JobOperation,
  profileId: string,
  evaluatorVersion: EvaluatorVersion | null,
): string {
  if (operation === 'collect') {
    return `${contentId}:collect:${profileId}`;
  }
  if (operation === 'evaluate') {
    return `${contentId}:evaluate:${profileId}:${evaluatorVersion ?? EVALUATOR_VERSION}`;
  }
  return `${contentId}:${operation}`;
}

function buildLockKeys(contentId: string, operation: JobOperation): string[] {
  // Per-content lock prevents conflicting pipeline stages (e.g. collect/enrich/recover/evaluate)
  // on the same contentId; per-stage lock prevents concurrent runs of the same stage.
  return [`content:${contentId}`, `stage:${contentId}:${operation}`];
}

export function acquireJobLocks(
  jobId: string,
  lockKeys: string[],
  leaseExpiresAt: string | null = null,
): { ok: true } | { ok: false; lockKey: string; ownerJobId: string } {
  const nowMs = Date.now();
  // Expire any stale locks before checking ownership
  for (const [key, entry] of activeLocks.entries()) {
    if (entry.leaseExpiresAt) {
      const exp = Date.parse(entry.leaseExpiresAt);
      if (Number.isFinite(exp) && exp <= nowMs) {
        activeLocks.delete(key);
        trackRepositoryWrite(
          getStorageRepository().releaseLock(key, entry.ownerJobId),
          'job_release_expired_lock',
        );
      }
    }
  }

  for (const key of lockKeys) {
    const existing = activeLocks.get(key);
    if (existing && existing.ownerJobId !== jobId) {
      return { ok: false, lockKey: key, ownerJobId: existing.ownerJobId };
    }
  }

  const now = new Date(nowMs).toISOString();
  const acquired: string[] = [];
  for (const key of lockKeys) {
    const existing = activeLocks.get(key);
    if (!existing) {
      activeLocks.set(key, {
        key,
        ownerJobId: jobId,
        acquiredAt: now,
        leaseExpiresAt,
      });
      acquired.push(key);
    } else if (existing.ownerJobId === jobId && leaseExpiresAt !== null) {
      existing.leaseExpiresAt = leaseExpiresAt;
      acquired.push(key);
    }
  }
  if (acquired.length > 0) {
    trackRepositoryWrite(
      getStorageRepository().acquireLocks(jobId, acquired, leaseExpiresAt, nowMs),
      'job_acquire_locks',
    );
  }
  return { ok: true };
}

export function releaseJobLock(key: string, ownerJobId: string): boolean {
  const existing = activeLocks.get(key);
  if (!existing || existing.ownerJobId !== ownerJobId) {
    return false;
  }
  activeLocks.delete(key);
  trackRepositoryWrite(getStorageRepository().releaseLock(key, ownerJobId), 'job_release_lock');
  return true;
}

export function releaseLocksForJob(job: BackgroundJob): number {
  let released = 0;
  for (const key of job.lockKeys) {
    if (releaseJobLock(key, job.id)) {
      released += 1;
    }
  }
  trackRepositoryWrite(
    getStorageRepository().releaseLocksForJob(job.id),
    'job_release_all_locks',
  );
  if (activeJobByKey.get(job.jobKey) === job.id) {
    activeJobByKey.delete(job.jobKey);
  }
  job.lockStatus = 'released';
  persistJob(job, 'job_locks_released');
  return released;
}

export function getActiveLockSnapshot(): Array<{ key: string; ownerJobId: string; acquiredAt: string; leaseExpiresAt: string | null }> {
  return Array.from(activeLocks.values()).map((entry) => ({ ...entry }));
}

export function isRetryableJobError(error: unknown): boolean {
  if (!error) return false;
  if (
    error instanceof JobValidationError ||
    error instanceof TopicProfileError ||
    error instanceof JobConflictError ||
    error instanceof NonRetryableJobError
  ) {
    return false;
  }

  if (typeof error === 'object' && error !== null && 'retryable' in error) {
    if ((error as { retryable?: unknown }).retryable === false) {
      return false;
    }
  }

  const message = error instanceof Error ? error.message : String(error);
  const lower = message.toLowerCase();

  // Permanent/domain errors that should never be retried
  if (
    lower.includes('no matching queued topic found') ||
    lower.includes('invalid topic profile') ||
    lower.includes('unknown topic profile') ||
    lower.includes('invalid evaluatorversion') ||
    /\bhttp (400|401|403|404|422)\b/.test(lower)
  ) {
    // Unless a multi-provider error also includes a transient 5xx/429/timeout
    const hasTransientSignal =
      /\bhttp (429|500|502|503|504)\b/.test(lower) ||
      lower.includes('timeout') ||
      lower.includes('aborted') ||
      lower.includes('econnreset') ||
      lower.includes('etimedout') ||
      lower.includes('fetch failed');
    if (!hasTransientSignal) {
      return false;
    }
  }

  if (error instanceof TypeError && !lower.includes('fetch')) {
    return false;
  }

  // Known transient signals
  if (
    /\bhttp (429|500|502|503|504)\b/.test(lower) ||
    lower.includes('both research providers failed') ||
    lower.includes('timeout') ||
    lower.includes('aborted') ||
    lower.includes('network') ||
    lower.includes('fetch failed') ||
    lower.includes('econnreset') ||
    lower.includes('etimedout') ||
    lower.includes('eai_again') ||
    lower.includes('temporarily unavailable') ||
    lower.includes('transient')
  ) {
    return true;
  }

  return true;
}

export function computeExponentialBackoffMs(retryAttempt: number): number {
  const exponent = Math.max(0, retryAttempt - 1);
  const raw = activePolicy.baseRetryDelayMs * 2 ** exponent;
  return Math.min(raw, activePolicy.maxRetryDelayMs);
}

interface NormalizedJobParams {
  operation: JobOperation;
  contentId: string;
  profile: TopicEvaluationProfile;
  hasExplicitProfile: boolean;
  rawProfileId?: unknown;
  rawCustomProfile?: unknown;
  evaluatorVersion: EvaluatorVersion | null;
  searchPhrases?: string[];
  resultsPerSearch?: number;
  reevaluateAll: boolean;
  maxRetries: number;
}

function validateAndNormalizeJobInput(input: CreateJobInput): NormalizedJobParams {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new JobValidationError('Invalid job request body.');
  }

  if (typeof input.operation !== 'string' || !VALID_OPERATIONS.has(input.operation.trim())) {
    throw new JobValidationError(
      'Invalid operation. Expected one of: collect, enrich, recover, evaluate.',
    );
  }
  const operation = input.operation.trim() as JobOperation;

  let contentId = DEFAULT_CONTENT_ID;
  if (input.contentId !== undefined && input.contentId !== null) {
    if (typeof input.contentId !== 'string') {
      throw new JobValidationError('Invalid contentId: expected a string.');
    }
    const trimmed = input.contentId.trim();
    if (trimmed) {
      contentId = trimmed;
    }
  }

  const rawProfileId = input.profileId !== undefined ? input.profileId : input.topicId;
  const hasExplicitProfile =
    (rawProfileId !== undefined && rawProfileId !== null) ||
    (input.customProfile !== undefined && input.customProfile !== null);

  let profile: TopicEvaluationProfile;
  try {
    profile = resolveTopicProfile(rawProfileId, input.customProfile);
  } catch (err) {
    if (err instanceof TopicProfileError) {
      throw new JobValidationError(err.message, err.statusCode);
    }
    throw err;
  }

  let evaluatorVersion: EvaluatorVersion | null = null;
  if (input.evaluatorVersion !== undefined && input.evaluatorVersion !== null) {
    if (
      input.evaluatorVersion !== EVALUATOR_VERSION &&
      input.evaluatorVersion !== EVALUATOR_VERSION_V2
    ) {
      throw new JobValidationError(
        `Invalid evaluatorVersion "${String(input.evaluatorVersion)}". Expected "${EVALUATOR_VERSION}" or "${EVALUATOR_VERSION_V2}".`,
      );
    }
    if (operation === 'evaluate') {
      evaluatorVersion = input.evaluatorVersion;
    }
  } else if (operation === 'evaluate') {
    evaluatorVersion = hasExplicitProfile ? EVALUATOR_VERSION_V2 : EVALUATOR_VERSION;
  }

  let searchPhrases: string[] | undefined;
  if (input.searchPhrases !== undefined && input.searchPhrases !== null) {
    if (!Array.isArray(input.searchPhrases)) {
      throw new JobValidationError('Invalid searchPhrases: expected an array of strings.');
    }
    const cleaned: string[] = [];
    for (const entry of input.searchPhrases) {
      if (typeof entry !== 'string' || !entry.trim()) {
        throw new JobValidationError(
          'Invalid searchPhrases: all entries must be non-empty strings.',
        );
      }
      cleaned.push(entry.trim());
    }
    if (cleaned.length > 0) {
      searchPhrases = cleaned;
    }
  }

  let resultsPerSearch: number | undefined;
  if (input.resultsPerSearch !== undefined && input.resultsPerSearch !== null) {
    if (
      typeof input.resultsPerSearch !== 'number' ||
      !Number.isFinite(input.resultsPerSearch) ||
      !Number.isInteger(input.resultsPerSearch) ||
      input.resultsPerSearch < 1 ||
      input.resultsPerSearch > 25
    ) {
      throw new JobValidationError(
        'Invalid resultsPerSearch: expected an integer between 1 and 25.',
      );
    }
    resultsPerSearch = input.resultsPerSearch;
  }

  let reevaluateAll = false;
  if (input.reevaluateAll !== undefined && input.reevaluateAll !== null) {
    if (typeof input.reevaluateAll !== 'boolean') {
      throw new JobValidationError('Invalid reevaluateAll: expected a boolean.');
    }
    reevaluateAll = input.reevaluateAll;
  }

  let maxRetries = activePolicy.defaultMaxRetries;
  if (input.maxRetries !== undefined && input.maxRetries !== null) {
    if (
      typeof input.maxRetries !== 'number' ||
      !Number.isFinite(input.maxRetries) ||
      !Number.isInteger(input.maxRetries) ||
      input.maxRetries < 0 ||
      input.maxRetries > activePolicy.maxAllowedRetries
    ) {
      throw new JobValidationError(
        `Invalid maxRetries: expected an integer between 0 and ${activePolicy.maxAllowedRetries}.`,
      );
    }
    maxRetries = input.maxRetries;
  }

  return {
    operation,
    contentId,
    profile,
    hasExplicitProfile,
    rawProfileId,
    rawCustomProfile: input.customProfile,
    evaluatorVersion,
    searchPhrases,
    resultsPerSearch,
    reevaluateAll,
    maxRetries,
  };
}

function summarizeResult(
  operation: JobOperation,
  result:
    | CollectResearchResult
    | EnrichResearchResult
    | RecoverAbstractsResult
    | EvaluateResearchResult,
): Record<string, unknown> {
  if (operation === 'collect') {
    const r = result as CollectResearchResult;
    return {
      topicId: r.topicId,
      topic: r.topic,
      profileId: r.profileId,
      profileDisplayName: r.profileDisplayName,
      openalexChecked: r.openalexChecked,
      openalexSaved: r.openalexSaved,
      crossrefChecked: r.crossrefChecked,
      crossrefSaved: r.crossrefSaved,
      totalSaved: r.totalSaved,
      skippedDuplicates: r.skippedDuplicates,
      uniqueDois: r.uniqueDois,
      providerErrors: r.providerErrors,
    };
  }
  if (operation === 'enrich') {
    const r = result as EnrichResearchResult;
    return {
      contentId: r.contentId,
      totalMissing: r.totalMissing,
      enriched: r.enriched,
      failed: r.failed,
      noDoi: r.noDoi,
    };
  }
  if (operation === 'recover') {
    const r = result as RecoverAbstractsResult;
    return {
      contentId: r.contentId,
      missingFound: r.missingFound,
      recovered: r.recovered,
      failed: r.failed,
    };
  }
  const r = result as EvaluateResearchResult;
  return {
    contentId: r.contentId,
    evaluatorVersion: r.evaluatorVersion,
    profileId: r.profileId,
    newEvaluations: r.newEvaluations,
    relevant: r.relevant,
    uncertain: r.uncertain,
    irrelevant: r.irrelevant,
    skipped: r.skipped,
    preservedHistorical: r.preservedHistorical,
  };
}

function cloneJob(job: BackgroundJob): BackgroundJob {
  return {
    ...job,
    createdBy: job.createdBy ? { ...job.createdBy } : null,
    lockKeys: [...job.lockKeys],
    progress: { ...job.progress },
    resultSummary: job.resultSummary ? { ...job.resultSummary } : null,
  };
}

function updateProgress(job: BackgroundJob, stage: string, percent: number, message: string) {
  job.progress = {
    stage,
    percent: Math.max(0, Math.min(100, Math.round(percent))),
    message,
    updatedAt: new Date().toISOString(),
  };
  if (job.status === 'running' && !job.recoveredAt) {
    const nextLease = new Date(Date.now() + activePolicy.leaseTimeoutMs).toISOString();
    job.leaseExpiresAt = nextLease;
    for (const key of job.lockKeys) {
      const lock = activeLocks.get(key);
      if (lock && lock.ownerJobId === job.id) {
        lock.leaseExpiresAt = nextLease;
      }
    }
  }
  persistJob(job);
}

export function recoverStaleJobs(nowMs = Date.now()): BackgroundJob[] {
  const recovered: BackgroundJob[] = [];

  for (const id of jobOrder) {
    const job = jobsById.get(id);
    if (!job) continue;
    if (job.status !== 'running' || job.recoveredAt !== null) continue;
    if (!job.leaseExpiresAt) continue;

    const leaseMs = Date.parse(job.leaseExpiresAt);
    if (!Number.isFinite(leaseMs) || leaseMs > nowMs) continue;

    // Prevent two recovery attempts from processing the same job
    if (recoveringJobIds.has(job.id)) continue;
    recoveringJobIds.add(job.id);

    try {
      // Re-check status inside guard
      if (job.status !== 'running' || job.recoveredAt !== null) continue;

      const execTimer = executionTimers.get(job.id);
      if (execTimer) {
        clearTimeout(execTimer);
        executionTimers.delete(job.id);
      }
      const retryTimer = retryTimers.get(job.id);
      if (retryTimer) {
        clearTimeout(retryTimer);
        retryTimers.delete(job.id);
      }

      const nowIso = new Date(nowMs).toISOString();
      const staleMsg = `Job abandoned after exceeding ${activePolicy.leaseTimeoutMs}ms lease timeout; recovered as failed.`;
      job.status = 'failed';
      job.completedAt = nowIso;
      job.recoveredAt = nowIso;
      job.nextRetryAt = null;
      job.leaseExpiresAt = null;
      job.error = staleMsg;
      job.lastError = staleMsg;
      job.progress = {
        stage: 'recovered_stale',
        percent: job.progress.percent,
        message: staleMsg,
        updatedAt: nowIso,
      };

      // Release only locks owned by this abandoned job (also persists updated job)
      releaseLocksForJob(job);
      recovered.push(cloneJob(job));
    } finally {
      recoveringJobIds.delete(job.id);
    }
  }

  return recovered;
}

async function executeJob(job: BackgroundJob, params: NormalizedJobParams): Promise<void> {
  if (job.recoveredAt || job.status === 'failed' || job.status === 'completed' || job.status === 'running') {
    return;
  }

  const nowMs = Date.now();
  const leaseExpiresAt = new Date(nowMs + activePolicy.leaseTimeoutMs).toISOString();

  // Atomically claim the job AND verify/acquire its locks in storage so concurrent workers
  // can never execute the same job or produce inconsistent lock/job ownership.
  let claimed = false;
  try {
    claimed = await claimJobForExecutionAtomic(job.id, nowMs);
  } catch (claimErr) {
    const msg = claimErr instanceof Error ? claimErr.message : String(claimErr);
    trackRepositoryWrite(Promise.reject(claimErr), 'job_atomic_claim');
    job.status = 'failed';
    job.completedAt = new Date().toISOString();
    job.nextRetryAt = null;
    job.leaseExpiresAt = null;
    job.error = `Atomic claim failed: ${msg}`;
    job.lastError = job.error;
    updateProgress(job, 'failed', job.progress.percent, job.error);
    if (activeJobByKey.get(job.jobKey) === job.id) {
      activeJobByKey.delete(job.jobKey);
    }
    return;
  }

  if (!claimed) {
    // Another live worker already claimed this job, holds a conflicting lock, or recovered it.
    return;
  }

  const nowIso = new Date(nowMs).toISOString();
  for (const key of job.lockKeys) {
    const existing = activeLocks.get(key);
    if (!existing || existing.ownerJobId === job.id) {
      activeLocks.set(key, {
        key,
        ownerJobId: job.id,
        acquiredAt: existing?.acquiredAt ?? nowIso,
        leaseExpiresAt,
      });
    }
  }

  job.status = 'running';
  if (!job.startedAt) {
    job.startedAt = nowIso;
  }
  job.nextRetryAt = null;
  job.leaseExpiresAt = leaseExpiresAt;
  job.lockStatus = 'held';
  updateProgress(
    job,
    params.operation,
    5,
    job.retryCount > 0
      ? `Retrying ${params.operation} pipeline stage (attempt ${job.retryCount + 1}/${job.maxRetries + 1})...`
      : `Starting ${params.operation} pipeline stage...`,
  );

  const onProgress = (update: { stage: string; percent: number; message: string }) => {
    if (job.recoveredAt || job.status !== 'running') return;
    updateProgress(job, update.stage, update.percent, update.message);
  };

  try {
    let rawResult:
      | CollectResearchResult
      | EnrichResearchResult
      | RecoverAbstractsResult
      | EvaluateResearchResult;

    if (params.operation === 'collect') {
      const collected = await runCollectResearch({
        contentId: params.contentId,
        ...(params.hasExplicitProfile
          ? {
              profileId: typeof params.rawProfileId === 'string' ? params.rawProfileId : undefined,
              customProfile:
                params.rawCustomProfile !== undefined && params.rawCustomProfile !== null
                  ? params.profile
                  : undefined,
            }
          : {}),
        searchPhrases: params.searchPhrases,
        resultsPerSearch: params.resultsPerSearch,
        onProgress,
      });
      if (!collected) {
        throw new NonRetryableJobError('No matching queued topic found.');
      }
      job.profileId = collected.profileId;
      rawResult = collected;
    } else if (params.operation === 'enrich') {
      rawResult = await runEnrichResearch(params.contentId, onProgress);
    } else if (params.operation === 'recover') {
      rawResult = await runRecoverAbstracts(params.contentId, onProgress);
    } else {
      rawResult = await runEvaluateResearch({
        contentId: params.contentId,
        reevaluateAll: params.reevaluateAll,
        customProfile: params.profile,
        evaluatorVersion: params.evaluatorVersion ?? EVALUATOR_VERSION,
        onProgress,
      });
    }

    // If stale-job recovery already terminated this job while async work was in flight, do not overwrite
    if (job.recoveredAt || job.status !== 'running') {
      return;
    }

    job.status = 'completed';
    job.completedAt = new Date().toISOString();
    job.nextRetryAt = null;
    job.leaseExpiresAt = null;
    job.lockStatus = 'released';
    job.resultSummary = summarizeResult(params.operation, rawResult);
    job.progress = {
      stage: 'completed',
      percent: 100,
      message: `Completed ${params.operation} pipeline stage.`,
      updatedAt: job.completedAt,
    };
    try {
      await persistJobCritical(job, 'job_completed');
    } catch (persistErr) {
      trackRepositoryWrite(Promise.reject(persistErr), 'job_completed');
    }
    releaseLocksForJob(job);
  } catch (err) {
    if (job.recoveredAt || job.status !== 'running') {
      return;
    }

    const message = err instanceof Error ? err.message : String(err);
    job.lastError = message;
    job.leaseExpiresAt = null;

    const retryable = isRetryableJobError(err);
    if (retryable && job.retryCount < job.maxRetries) {
      job.retryCount += 1;
      const delayMs = computeExponentialBackoffMs(job.retryCount);
      const nextRetryIso = new Date(Date.now() + delayMs).toISOString();
      job.status = 'queued';
      job.nextRetryAt = nextRetryIso;
      job.progress = {
        stage: 'retry_scheduled',
        percent: job.progress.percent,
        message: `Transient error: ${message}. Retry ${job.retryCount}/${job.maxRetries} scheduled in ${delayMs}ms.`,
        updatedAt: new Date().toISOString(),
      };
      try {
        await persistJobCritical(job, 'job_retry_scheduled');
      } catch (persistErr) {
        trackRepositoryWrite(Promise.reject(persistErr), 'job_retry_scheduled');
      }

      const timer = setTimeout(() => {
        retryTimers.delete(job.id);
        void executeJob(job, params);
      }, delayMs);
      retryTimers.set(job.id, timer);
      return;
    }

    job.status = 'failed';
    job.completedAt = new Date().toISOString();
    job.nextRetryAt = null;
    job.lockStatus = 'released';
    job.error = message;
    job.progress = {
      stage: 'failed',
      percent: job.progress.percent,
      message: `Failed: ${message}`,
      updatedAt: job.completedAt,
    };
    try {
      await persistJobCritical(job, 'job_failed');
    } catch (persistErr) {
      trackRepositoryWrite(Promise.reject(persistErr), 'job_failed');
    }
    releaseLocksForJob(job);
  }
}

export function enqueueBackgroundJob(
  input: CreateJobInput,
  actor?: JobActor | null,
): BackgroundJob {
  // Recover any expired running jobs before evaluating conflicts and locks
  recoverStaleJobs();

  const params = validateAndNormalizeJobInput(input);
  const jobKey = buildJobKey(
    params.contentId,
    params.operation,
    params.profile.id,
    params.evaluatorVersion,
  );

  // 1. Duplicate active job identity check
  const existingDuplicateId = activeJobByKey.get(jobKey);
  if (existingDuplicateId) {
    const existing = jobsById.get(existingDuplicateId);
    if (existing && (existing.status === 'queued' || existing.status === 'running')) {
      throw new JobConflictError(
        `A ${existing.operation} job is already ${existing.status} for content "${params.contentId}" (profile: ${params.profile.id}).`,
        existing.id,
        'duplicate_job',
        jobKey,
      );
    }
    activeJobByKey.delete(jobKey);
  }

  // 2. Atomic per-content and per-stage lock acquisition
  const jobId = randomUUID();
  const lockKeys = buildLockKeys(params.contentId, params.operation);
  const lockResult = acquireJobLocks(jobId, lockKeys);
  if (!lockResult.ok) {
    throw new JobConflictError(
      `Conflicting active job holds lock "${lockResult.lockKey}" for content "${params.contentId}".`,
      lockResult.ownerJobId,
      'stage_lock_conflict',
      lockResult.lockKey,
    );
  }

  const now = new Date().toISOString();
  const job: BackgroundJob = {
    id: jobId,
    jobKey,
    contentId: params.contentId,
    operation: params.operation,
    profileId: params.profile.id,
    evaluatorVersion: params.evaluatorVersion,
    createdBy: actor ? { userId: actor.userId, role: actor.role } : null,
    status: 'queued',
    progress: {
      stage: 'queued',
      percent: 0,
      message: `Queued ${params.operation} job.`,
      updatedAt: now,
    },
    retryCount: 0,
    maxRetries: params.maxRetries,
    nextRetryAt: null,
    lastError: null,
    lockStatus: 'held',
    lockKeys,
    leaseExpiresAt: null,
    recoveredAt: null,
    resultSummary: null,
    error: null,
    createdAt: now,
    startedAt: null,
    completedAt: null,
  };

  jobsById.set(job.id, job);
  paramsByJobId.set(job.id, params);
  activeJobByKey.set(jobKey, job.id);
  jobOrder.unshift(job.id);
  persistJob(job);

  if (jobOrder.length > MAX_JOBS_RETAINED) {
    const removedId = jobOrder.pop();
    if (removedId) {
      const removed = jobsById.get(removedId);
      if (removed && removed.status !== 'queued' && removed.status !== 'running') {
        jobsById.delete(removedId);
        paramsByJobId.delete(removedId);
      }
    }
  }

  // Schedule execution asynchronously on the next event-loop tick so POST /api/jobs returns HTTP 202 immediately
  const timer = setTimeout(() => {
    executionTimers.delete(job.id);
    void executeJob(job, params);
  }, 0);
  executionTimers.set(job.id, timer);

  return cloneJob(job);
}

/**
 * Durably acquires locks and saves the queued job record in the configured repository
 * BEFORE returning success or scheduling execution. Rolls back locks if saving fails.
 */
export async function enqueueBackgroundJobDurable(
  input: CreateJobInput,
  actor?: JobActor | null,
): Promise<BackgroundJob> {
  recoverStaleJobs();

  const params = validateAndNormalizeJobInput(input);
  const jobKey = buildJobKey(
    params.contentId,
    params.operation,
    params.profile.id,
    params.evaluatorVersion,
  );

  const existingDuplicateId = activeJobByKey.get(jobKey);
  if (existingDuplicateId) {
    const existing = jobsById.get(existingDuplicateId);
    if (existing && (existing.status === 'queued' || existing.status === 'running')) {
      throw new JobConflictError(
        `A ${existing.operation} job is already ${existing.status} for content "${params.contentId}" (profile: ${params.profile.id}).`,
        existing.id,
        'duplicate_job',
        jobKey,
      );
    }
    activeJobByKey.delete(jobKey);
  }

  const repo = getStorageRepository();
  const jobId = randomUUID();
  const lockKeys = buildLockKeys(params.contentId, params.operation);
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();

  // Save the job row first ONLY if no lock conflict? In Postgres, job_locks has FK -> background_jobs(id).
  // So persist the job record first (or rely on unique active job_key index), then atomically acquire locks,
  // rolling back the job record on lock conflict.
  const job: BackgroundJob = {
    id: jobId,
    jobKey,
    contentId: params.contentId,
    operation: params.operation,
    profileId: params.profile.id,
    evaluatorVersion: params.evaluatorVersion,
    createdBy: actor ? { userId: actor.userId, role: actor.role } : null,
    status: 'queued',
    progress: {
      stage: 'queued',
      percent: 0,
      message: `Queued ${params.operation} job.`,
      updatedAt: nowIso,
    },
    retryCount: 0,
    maxRetries: params.maxRetries,
    nextRetryAt: null,
    lastError: null,
    lockStatus: 'held',
    lockKeys,
    leaseExpiresAt: null,
    recoveredAt: null,
    resultSummary: null,
    error: null,
    createdAt: nowIso,
    startedAt: null,
    completedAt: null,
  };

  await repo.saveJob(cloneJob(job));

  let lockResult: { ok: true } | { ok: false; lockKey: string; ownerJobId: string };
  try {
    lockResult = await repo.acquireLocks(jobId, lockKeys, null, nowMs);
  } catch (err) {
    // Do not leave an un-locked queued job behind if atomic lock acquisition fails
    const failIso = new Date().toISOString();
    const msg = err instanceof Error ? err.message : String(err);
    await repo
      .saveJob({
        ...cloneJob(job),
        status: 'failed',
        lockStatus: 'released',
        completedAt: failIso,
        error: `Lock acquisition failed: ${msg}`,
        lastError: `Lock acquisition failed: ${msg}`,
      })
      .catch((cleanupErr) => {
        trackRepositoryWrite(Promise.reject(cleanupErr), 'job_lock_rollback_save');
      });
    throw err;
  }

  if (!lockResult.ok) {
    const conflictIso = new Date().toISOString();
    await repo
      .saveJob({
        ...cloneJob(job),
        status: 'failed',
        lockStatus: 'released',
        completedAt: conflictIso,
        error: `Conflict: lock "${lockResult.lockKey}" held by ${lockResult.ownerJobId}.`,
        lastError: `Conflict: lock "${lockResult.lockKey}" held by ${lockResult.ownerJobId}.`,
      })
      .catch((cleanupErr) => {
        trackRepositoryWrite(Promise.reject(cleanupErr), 'job_conflict_rollback_save');
      });
    throw new JobConflictError(
      `Conflicting active job holds lock "${lockResult.lockKey}" for content "${params.contentId}".`,
      lockResult.ownerJobId,
      'stage_lock_conflict',
      lockResult.lockKey,
    );
  }

  for (const key of lockKeys) {
    activeLocks.set(key, {
      key,
      ownerJobId: jobId,
      acquiredAt: nowIso,
      leaseExpiresAt: null,
    });
  }

  jobsById.set(job.id, job);
  paramsByJobId.set(job.id, params);
  activeJobByKey.set(jobKey, job.id);
  jobOrder.unshift(job.id);

  if (jobOrder.length > MAX_JOBS_RETAINED) {
    const removedId = jobOrder.pop();
    if (removedId) {
      const removed = jobsById.get(removedId);
      if (removed && removed.status !== 'queued' && removed.status !== 'running') {
        jobsById.delete(removedId);
        paramsByJobId.delete(removedId);
      }
    }
  }

  const timer = setTimeout(() => {
    executionTimers.delete(job.id);
    void executeJob(job, params);
  }, 0);
  executionTimers.set(job.id, timer);

  return cloneJob(job);
}

export function getBackgroundJob(jobId: string): BackgroundJob | null {
  recoverStaleJobs();
  const cleanId = typeof jobId === 'string' ? jobId.trim() : '';
  if (!cleanId) return null;
  const found = jobsById.get(cleanId);
  return found ? cloneJob(found) : null;
}

export function listBackgroundJobs(options?: ListJobsOptions): ListJobsResult {
  recoverStaleJobs();
  const limit = options?.limit ?? 20;
  const offset = options?.offset ?? 0;

  let filteredIds = jobOrder;
  if (options?.status || options?.contentId) {
    filteredIds = jobOrder.filter((id) => {
      const job = jobsById.get(id);
      if (!job) return false;
      if (options.status && job.status !== options.status) return false;
      if (options.contentId && job.contentId !== options.contentId) return false;
      return true;
    });
  }

  const sliced = filteredIds
    .slice(offset, offset + limit)
    .map((id) => jobsById.get(id))
    .filter((j): j is BackgroundJob => Boolean(j))
    .map(cloneJob);

  return {
    jobs: sliced,
    total: filteredIds.length,
    limit,
    offset,
    persistence: getPersistenceLabel(),
  };
}

export function parseJobStatusFilter(value: unknown): JobStatus | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  if (typeof value !== 'string' || !VALID_STATUSES.has(value.trim())) {
    throw new JobValidationError(
      'Invalid status filter. Expected one of: queued, running, completed, failed.',
    );
  }
  return value.trim() as JobStatus;
}

/**
 * Test helper: creates a synthetic running job with an expired/custom lease so stale-job
 * recovery and lock-ownership rules can be verified deterministically offline.
 */
export function createStaleJobForTests(overrides?: {
  contentId?: string;
  operation?: JobOperation;
  leaseExpiresAt?: string;
}): BackgroundJob {
  const contentId = overrides?.contentId ?? DEFAULT_CONTENT_ID;
  const operation = overrides?.operation ?? 'enrich';
  const jobId = randomUUID();
  const lockKeys = buildLockKeys(contentId, operation);
  const lockResult = acquireJobLocks(jobId, lockKeys);
  if (!lockResult.ok) {
    throw new JobConflictError(
      `Lock already held by ${lockResult.ownerJobId}`,
      lockResult.ownerJobId,
      'stage_lock_conflict',
      lockResult.lockKey,
    );
  }

  const now = new Date().toISOString();
  const jobKey = buildJobKey(contentId, operation, 'procrastination', null);
  const job: BackgroundJob = {
    id: jobId,
    jobKey,
    contentId,
    operation,
    profileId: 'procrastination',
    evaluatorVersion: null,
    createdBy: null,
    status: 'running',
    progress: {
      stage: operation,
      percent: 30,
      message: 'In-flight synthetic job',
      updatedAt: now,
    },
    retryCount: 0,
    maxRetries: activePolicy.defaultMaxRetries,
    nextRetryAt: null,
    lastError: null,
    lockStatus: 'held',
    lockKeys,
    leaseExpiresAt: overrides?.leaseExpiresAt ?? new Date(Date.now() - 10_000).toISOString(),
    recoveredAt: null,
    resultSummary: null,
    error: null,
    createdAt: now,
    startedAt: now,
    completedAt: null,
  };

  jobsById.set(job.id, job);
  activeJobByKey.set(jobKey, job.id);
  jobOrder.unshift(job.id);
  persistJob(job);
  return cloneJob(job);
}

export async function claimJobForExecutionAtomic(
  jobId: string,
  nowMs = Date.now(),
): Promise<boolean> {
  const leaseExpiresAt = new Date(nowMs + activePolicy.leaseTimeoutMs).toISOString();
  const claimed = await getStorageRepository().claimJobForExecution(jobId, leaseExpiresAt, nowMs);
  if (claimed) {
    const cached = jobsById.get(jobId);
    if (cached) {
      cached.status = 'running';
      cached.leaseExpiresAt = leaseExpiresAt;
      cached.nextRetryAt = null;
      if (!cached.startedAt) cached.startedAt = new Date(nowMs).toISOString();
      cached.lockStatus = 'held';
    }
  }
  return claimed;
}

export function clearJobsCacheForRestart(): void {
  for (const timer of retryTimers.values()) {
    clearTimeout(timer);
  }
  for (const timer of executionTimers.values()) {
    clearTimeout(timer);
  }
  retryTimers.clear();
  executionTimers.clear();
  recoveringJobIds.clear();
  activeLocks.clear();
  activeJobByKey.clear();
  jobsById.clear();
  paramsByJobId.clear();
  jobOrder.splice(0, jobOrder.length);
}

export interface JobRecoveryReport {
  hydratedJobs: number;
  hydratedLocks: number;
  expiredLocksReleased: number;
  staleJobsRecovered: number;
  jobsRequeued: number;
  jobsFailedAfterExhaustion: number;
  queuedJobsScheduled: number;
  completedWorkSkipped: number;
}

/**
 * Hydrates jobs and locks from durable storage on server startup and safely recovers
 * interrupted work without repeating completed jobs or bypassing retry limits.
 */
export async function hydrateAndRecoverJobsFromStorage(options?: {
  nowMs?: number;
  autoExecute?: boolean;
}): Promise<JobRecoveryReport> {
  const nowMs = options?.nowMs ?? Date.now();
  const autoExecute = options?.autoExecute !== false;
  const repo = getStorageRepository();

  clearJobsCacheForRestart();

  const expiredLocks = await repo.releaseExpiredLocks(nowMs);
  const [persistedJobs, persistedLocks] = await Promise.all([
    repo.listJobs(),
    repo.listJobLocks(),
  ]);

  let staleJobsRecovered = 0;
  let jobsRequeued = 0;
  let jobsFailedAfterExhaustion = 0;
  let queuedJobsScheduled = 0;
  let completedWorkSkipped = 0;

  // Restore non-expired locks first so live ownership is preserved
  for (const lock of persistedLocks) {
    activeLocks.set(lock.key, { ...lock });
  }

  for (const job of persistedJobs) {
    const restored = cloneJob(job);
    jobsById.set(restored.id, restored);
    jobOrder.push(restored.id);

    if (restored.status === 'completed') {
      completedWorkSkipped += 1;
      continue;
    }

    if (restored.status === 'failed') {
      continue;
    }

    if (restored.status === 'running') {
      const leaseExpired =
        !restored.leaseExpiresAt ||
        !Number.isFinite(Date.parse(restored.leaseExpiresAt)) ||
        Date.parse(restored.leaseExpiresAt) <= nowMs;

      // On process restart, any running job owned by a previous process with an expired lease
      // (or forced restart recovery) is safely recovered instead of left permanently wedged.
      if (leaseExpired) {
        staleJobsRecovered += 1;
        await repo.releaseLocksForJob(restored.id);
        for (const key of restored.lockKeys) {
          releaseJobLock(key, restored.id);
        }

        if (restored.retryCount < restored.maxRetries) {
          const nextRetryCount = restored.retryCount + 1;
          const nowIso = new Date(nowMs).toISOString();
          restored.status = 'queued';
          restored.retryCount = nextRetryCount;
          restored.recoveredAt = null;
          restored.leaseExpiresAt = null;
          restored.nextRetryAt = nowIso;
          restored.lockStatus = 'released';
          restored.lastError = 'Recovered after server restart / expired execution lease.';
          restored.progress = {
            stage: 'recovered_requeued',
            percent: 0,
            message: `Recovered after restart; retry ${nextRetryCount}/${restored.maxRetries} queued.`,
            updatedAt: nowIso,
          };
          await repo.saveJob(cloneJob(restored));
          activeJobByKey.set(restored.jobKey, restored.id);
          jobsRequeued += 1;
        } else {
          const nowIso = new Date(nowMs).toISOString();
          const msg = 'Job abandoned after restart/expired lease with retry budget exhausted.';
          restored.status = 'failed';
          restored.recoveredAt = nowIso;
          restored.completedAt = nowIso;
          restored.leaseExpiresAt = null;
          restored.nextRetryAt = null;
          restored.lockStatus = 'released';
          restored.error = msg;
          restored.lastError = msg;
          restored.progress = {
            stage: 'recovered_stale',
            percent: restored.progress.percent,
            message: msg,
            updatedAt: nowIso,
          };
          await repo.saveJob(cloneJob(restored));
          jobsFailedAfterExhaustion += 1;
        }
      } else {
        // Still-valid lease from another live worker: preserve lock & active index so no duplicate runs
        activeJobByKey.set(restored.jobKey, restored.id);
        continue;
      }
    }

    if (restored.status === 'queued') {
      activeJobByKey.set(restored.jobKey, restored.id);
      if (autoExecute) {
        const params = paramsByJobId.get(restored.id) ?? buildParamsFromPersistedJob(restored);
        paramsByJobId.set(restored.id, params);
        const delayMs = restored.nextRetryAt
          ? Math.max(0, Date.parse(restored.nextRetryAt) - nowMs)
          : 0;
        const timer = setTimeout(() => {
          executionTimers.delete(restored.id);
          void executeJob(restored, params);
        }, delayMs);
        executionTimers.set(restored.id, timer);
        queuedJobsScheduled += 1;
      }
    }
  }

  return {
    hydratedJobs: persistedJobs.length,
    hydratedLocks: persistedLocks.length,
    expiredLocksReleased: expiredLocks.length,
    staleJobsRecovered,
    jobsRequeued,
    jobsFailedAfterExhaustion,
    queuedJobsScheduled,
    completedWorkSkipped,
  };
}

// Background stale-job sweep every 30s in persistent Node.js mode only; disabled on Vercel serverless.
// .unref() ensures it never blocks process shutdown or tests.
if (!isServerlessRuntime()) {
  const staleSweepTimer = setInterval(() => {
    recoverStaleJobs();
  }, 30_000);
  staleSweepTimer.unref();
}

export function resetJobsForTests(): void {
  clearJobsCacheForRestart();
  const mem = getInMemoryStorageRepository();
  const snap = mem.exportSnapshot();
  mem.importSnapshot({
    ...snap,
    jobs: [],
    jobLocks: [],
  });
  activePolicy = { ...DEFAULT_JOB_POLICY };
}
