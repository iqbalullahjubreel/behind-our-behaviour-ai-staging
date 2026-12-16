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

export interface JobProgress {
  stage: string;
  percent: number;
  message: string;
  updatedAt: string;
}

export interface BackgroundJob {
  id: string;
  contentId: string;
  operation: JobOperation;
  profileId: string;
  evaluatorVersion: EvaluatorVersion | null;
  status: JobStatus;
  progress: JobProgress;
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

export class JobValidationError extends Error {
  statusCode: number;

  constructor(message: string, statusCode = 400) {
    super(message);
    this.name = 'JobValidationError';
    this.statusCode = statusCode;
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

/**
 * In-memory job store (Stage 1D Part 1).
 * Jobs live in process memory only and disappear when the server restarts.
 */
const jobsById = new Map<string, BackgroundJob>();
const jobOrder: string[] = [];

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
}

async function executeJob(job: BackgroundJob, params: NormalizedJobParams): Promise<void> {
  job.status = 'running';
  job.startedAt = new Date().toISOString();
  updateProgress(job, params.operation, 5, `Starting ${params.operation} pipeline stage...`);

  const onProgress = (update: { stage: string; percent: number; message: string }) => {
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
        throw new Error('No matching queued topic found.');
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

    job.status = 'completed';
    job.completedAt = new Date().toISOString();
    job.resultSummary = summarizeResult(params.operation, rawResult);
    updateProgress(job, 'completed', 100, `Completed ${params.operation} pipeline stage.`);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    job.status = 'failed';
    job.completedAt = new Date().toISOString();
    job.error = message;
    updateProgress(job, 'failed', job.progress.percent, `Failed: ${message}`);
  }
}

export function enqueueBackgroundJob(input: CreateJobInput): BackgroundJob {
  const params = validateAndNormalizeJobInput(input);
  const now = new Date().toISOString();

  const job: BackgroundJob = {
    id: randomUUID(),
    contentId: params.contentId,
    operation: params.operation,
    profileId: params.profile.id,
    evaluatorVersion: params.evaluatorVersion,
    status: 'queued',
    progress: {
      stage: 'queued',
      percent: 0,
      message: `Queued ${params.operation} job.`,
      updatedAt: now,
    },
    resultSummary: null,
    error: null,
    createdAt: now,
    startedAt: null,
    completedAt: null,
  };

  jobsById.set(job.id, job);
  jobOrder.unshift(job.id);

  if (jobOrder.length > MAX_JOBS_RETAINED) {
    const removedId = jobOrder.pop();
    if (removedId) {
      jobsById.delete(removedId);
    }
  }

  // Schedule execution asynchronously on the next event-loop tick so POST /api/jobs returns HTTP 202 immediately
  setTimeout(() => {
    void executeJob(job, params);
  }, 0);

  return cloneJob(job);
}

export function getBackgroundJob(jobId: string): BackgroundJob | null {
  const cleanId = typeof jobId === 'string' ? jobId.trim() : '';
  if (!cleanId) return null;
  const found = jobsById.get(cleanId);
  return found ? cloneJob(found) : null;
}

export function listBackgroundJobs(options?: ListJobsOptions): ListJobsResult {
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

export function resetJobsForTests(): void {
  jobsById.clear();
  jobOrder.splice(0, jobOrder.length);
}
