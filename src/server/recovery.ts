import { clearJobsCacheForRestart, hydrateAndRecoverJobsFromStorage } from './jobs.js';
import { logEvent } from './logger.js';
import { clearProductionCacheForRestart, hydrateProductionsFromStorage } from './production.js';
import { clearPublishingCacheForRestart, hydratePublishingFromStorage } from './publishing.js';
import {
  RecoverySummary,
  flushPendingRepositoryWrites,
  getStorageRepository,
  recordRecoveryStatus,
} from './repository.js';
import {
  clearSchedulerCacheForRestart,
  hydrateAndRecoverSchedulerFromStorage,
} from './scheduler.js';
import { clearVisualAssetCacheForRestart, hydrateVisualAssetsFromStorage } from './visualAssets.js';

/**
 * Coordinates safe startup hydration and automation recovery across all Stage 2A domains.
 * Order matters: assets/stories/dossiers -> productions -> publishing -> jobs -> schedules.
 */
export async function recoverAutomationOnStartup(options?: {
  nowMs?: number;
  autoExecute?: boolean;
}): Promise<RecoverySummary> {
  const nowMs = options?.nowMs ?? Date.now();
  const repo = getStorageRepository();

  await flushPendingRepositoryWrites();

  const [dossiers, stories, visualAssets, productions, publishRecords] = await Promise.all([
    repo.listDossiers(),
    repo.listStories(),
    hydrateVisualAssetsFromStorage(),
    hydrateProductionsFromStorage(),
    hydratePublishingFromStorage(),
  ]);

  const jobReport = await hydrateAndRecoverJobsFromStorage({
    nowMs,
    autoExecute: options?.autoExecute,
  });

  const schedulerReport = await hydrateAndRecoverSchedulerFromStorage({
    nowMs,
    autoExecute: options?.autoExecute,
  });

  const summary: RecoverySummary = {
    recoveredAt: new Date(nowMs).toISOString(),
    persistenceMode: repo.mode,
    durable: repo.durable,
    hydratedCounts: {
      dossiers: dossiers.length,
      stories: stories.length,
      visualAssets,
      productions,
      jobs: jobReport.hydratedJobs,
      locks: jobReport.hydratedLocks,
      schedules: schedulerReport.hydratedSchedules,
      workflowRuns: schedulerReport.hydratedRuns,
      publishRecords,
    },
    expiredLocksReleased: jobReport.expiredLocksReleased,
    staleJobsRecovered: jobReport.staleJobsRecovered,
    jobsRequeued: jobReport.jobsRequeued,
    jobsFailedAfterExhaustion: jobReport.jobsFailedAfterExhaustion,
    queuedJobsScheduled: jobReport.queuedJobsScheduled,
    workflowRunsRequeued: schedulerReport.workflowRunsRequeued,
    workflowRunsFailed: schedulerReport.workflowRunsFailed,
    dueSchedulesTriggered: schedulerReport.dueSchedulesTriggered,
    missedSchedulesDetected: schedulerReport.missedSchedulesDetected,
    completedWorkSkipped: jobReport.completedWorkSkipped + schedulerReport.completedRunsSkipped,
  };

  recordRecoveryStatus(summary);

  logEvent({
    level: repo.durable ? 'info' : 'warn',
    category: 'system',
    message: repo.durable
      ? `Startup recovery completed against ${repo.mode} (requeued ${summary.jobsRequeued} jobs, ${summary.workflowRunsRequeued} runs, triggered ${summary.dueSchedulesTriggered} due schedules, released ${summary.expiredLocksReleased} expired locks).`
      : `Startup running in non-durable in-memory mode (hydrated ${summary.hydratedCounts.stories} stories, ${summary.hydratedCounts.productions} productions, ${summary.hydratedCounts.jobs} jobs, ${summary.hydratedCounts.schedules} schedules).`,
    metadata: {
      mode: repo.mode,
      durable: repo.durable,
      expiredLocksReleased: summary.expiredLocksReleased,
      jobsRequeued: summary.jobsRequeued,
      dueSchedulesTriggered: summary.dueSchedulesTriggered,
      missedSchedulesDetected: summary.missedSchedulesDetected,
    },
  });

  return summary;
}

/**
 * Simulates a process restart cleanly by flushing pending writes, clearing all module-local
 * in-memory caches and timers, and running full startup hydration + recovery from the active repository.
 */
export async function simulateServerRestart(options?: {
  nowMs?: number;
  autoExecute?: boolean;
}): Promise<RecoverySummary> {
  await flushPendingRepositoryWrites();
  clearProductionCacheForRestart();
  clearVisualAssetCacheForRestart();
  clearPublishingCacheForRestart();
  clearJobsCacheForRestart();
  clearSchedulerCacheForRestart();
  return recoverAutomationOnStartup(options);
}
