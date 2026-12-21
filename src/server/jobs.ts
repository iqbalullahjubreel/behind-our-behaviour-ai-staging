import { randomUUID } from 'node:crypto';
import { CollectResearchResult, runCollectResearch } from './collectResearch.js';
import { EnrichResearchResult, runEnrichResearch } from './enrichResearch.js';
import {
  EVALUATOR_VERSION,
  EVALUATOR_VERSION_V2,
  EvaluateResearchResult,
  EvaluatorVersion,
  runEvaluateResearch,
} from './evaluateResearch.js';
import { RecoverAbstractsResult, runRecoverAbstracts } from './recoverAbstracts.js';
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
  persistence: 'in-memory';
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
}

/**
 * In-memory job store, active-key index, and concurrency locks (Stage 1D Parts 1 & 2).
 * Process restarts erase all in-memory jobs and locks; this does NOT provide crash durability.
 */
const jobsById = new Map<string, BackgroundJob>();
const jobOrder: string[] = [];
const activeJobByKey = new Map<string, string>();
const activeLocks = new Map<string, LockEntry>();
const retryTimers = new Map<string, ReturnType<typeof setTimeout>>();
const executionTimers = new Map<string, ReturnType<typeof setTimeout>>();
const recoveringJobIds = new Set<string>();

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
): { ok: true } | { ok: false; lockKey: string; ownerJobId: string } {
  for (const key of lockKeys) {
    const existing = activeLocks.get(key);
    if (existing && existing.ownerJobId !== jobId) {
      return { ok: false, lockKey: key, ownerJobId: existing.ownerJobId };
    }
  }

  const now = new Date().toISOString();
  for (const key of lockKeys) {
    if (!activeLocks.has(key)) {
      activeLocks.set(key, {
        key,
        ownerJobId: jobId,
        acquiredAt: now,
      });
    }
  }
  return { ok: true };
}

export function releaseJobLock(key: string, ownerJobId: string): boolean {
  const existing = activeLocks.get(key);
  if (!existing || existing.ownerJobId !== ownerJobId) {
    return false;
  }
  activeLocks.delete(key);
  return true;
}

export function releaseLocksForJob(job: BackgroundJob): number {
  let released = 0;
  for (const key of job.lockKeys) {
    if (releaseJobLock(key, job.id)) {
      released += 1;
    }
  }
  if (activeJobByKey.get(job.jobKey) === job.id) {
    activeJobByKey.delete(job.jobKey);
  }
  job.lockStatus = 'released';
  return released;
}

export function getActiveLockSnapshot(): Array<{ key: string; ownerJobId: string; acquiredAt: string }> {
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
    job.leaseExpiresAt = new Date(Date.now() + activePolicy.leaseTimeoutMs).toISOString();
  }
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

      // Release only locks owned by this abandoned job
      releaseLocksForJob(job);
      recovered.push(cloneJob(job));
    } finally {
      recoveringJobIds.delete(job.id);
    }
  }

  return recovered;
}

async function executeJob(job: BackgroundJob, params: NormalizedJobParams): Promise<void> {
  if (job.recoveredAt || job.status === 'failed' || job.status === 'completed') {
    return;
  }

  // Ensure lock ownership still belongs to this job before starting attempt
  const lockCheck = acquireJobLocks(job.id, job.lockKeys);
  if (!lockCheck.ok) {
    const msg = `Cannot start job ${job.id}: lock "${lockCheck.lockKey}" held by ${lockCheck.ownerJobId}.`;
    job.status = 'failed';
    job.completedAt = new Date().toISOString();
    job.nextRetryAt = null;
    job.leaseExpiresAt = null;
    job.error = msg;
    job.lastError = msg;
    updateProgress(job, 'failed', job.progress.percent, msg);
    if (activeJobByKey.get(job.jobKey) === job.id) {
      activeJobByKey.delete(job.jobKey);
    }
    return;
  }

  const nowMs = Date.now();
  job.status = 'running';
  if (!job.startedAt) {
    job.startedAt = new Date(nowMs).toISOString();
  }
  job.nextRetryAt = null;
  job.leaseExpiresAt = new Date(nowMs + activePolicy.leaseTimeoutMs).toISOString();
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
    job.resultSummary = summarizeResult(params.operation, rawResult);
    updateProgress(job, 'completed', 100, `Completed ${params.operation} pipeline stage.`);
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
      updateProgress(
        job,
        'retry_scheduled',
        job.progress.percent,
        `Transient error: ${message}. Retry ${job.retryCount}/${job.maxRetries} scheduled in ${delayMs}ms.`,
      );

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
    job.error = message;
    updateProgress(job, 'failed', job.progress.percent, `Failed: ${message}`);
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
  activeJobByKey.set(jobKey, job.id);
  jobOrder.unshift(job.id);

  if (jobOrder.length > MAX_JOBS_RETAINED) {
    const removedId = jobOrder.pop();
    if (removedId) {
      const removed = jobsById.get(removedId);
      if (removed && removed.status !== 'queued' && removed.status !== 'running') {
        jobsById.delete(removedId);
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
    persistence: 'in-memory',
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
  return cloneJob(job);
}

// Background stale-job sweep every 30s; .unref() ensures it never blocks process shutdown
const staleSweepTimer = setInterval(() => {
  recoverStaleJobs();
}, 30_000);
staleSweepTimer.unref();

export function resetJobsForTests(): void {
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
  jobOrder.splice(0, jobOrder.length);
  activePolicy = { ...DEFAULT_JOB_POLICY };
}
