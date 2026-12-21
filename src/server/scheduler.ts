import { randomUUID } from 'node:crypto';
import { logEvent } from './logger.js';
import { AspectRatio, BgmPreset, WatermarkPosition } from './media.js';
import { ProductionActor, runEndToEndProductionPipeline } from './production.js';
import { getStoryProject } from './stories.js';
import { buildAnalyticsSummaryReport } from './analytics.js';
import { enqueueBackgroundJob } from './jobs.js';

export type WorkflowActionType =
  | 'production_pipeline'
  | 'research_evaluate'
  | 'analytics_digest';

export type WorkflowRunStatus = 'queued' | 'running' | 'completed' | 'failed';

export interface WorkflowRun {
  id: string;
  schedule_id: string | null;
  action: WorkflowActionType;
  target_id: string;
  status: WorkflowRunStatus;
  stage: string;
  percent: number;
  message: string;
  retry_count: number;
  max_retries: number;
  last_error: string | null;
  result_production_id: string | null;
  result_summary: Record<string, unknown> | null;
  created_by: ProductionActor;
  created_at: string;
  started_at: string | null;
  completed_at: string | null;
}

export interface WorkflowSchedule {
  id: string;
  name: string;
  action: WorkflowActionType;
  target_id: string;
  interval_minutes: number | null;
  scheduled_for: string | null;
  enabled: boolean;
  max_retries: number;
  run_count: number;
  next_run_at: string | null;
  last_run_at: string | null;
  last_status: WorkflowRunStatus | null;
  last_error: string | null;
  options: {
    episodeId?: string | null;
    aspectRatio?: AspectRatio;
    bgmPreset?: BgmPreset;
    watermarkText?: string;
    watermarkPosition?: WatermarkPosition;
  };
  created_by: ProductionActor;
  created_at: string;
  updated_at: string;
}

export class SchedulerError extends Error {
  statusCode: number;

  constructor(message: string, statusCode = 400) {
    super(message);
    this.name = 'SchedulerError';
    this.statusCode = statusCode;
  }
}

const VALID_ACTIONS: ReadonlySet<WorkflowActionType> = new Set([
  'production_pipeline',
  'research_evaluate',
  'analytics_digest',
]);

const schedulesById = new Map<string, WorkflowSchedule>();
const runsById = new Map<string, WorkflowRun>();
const runOrder: string[] = [];
const activeTimers = new Map<string, ReturnType<typeof setTimeout>>();

function cleanName(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw.trim().slice(0, 140);
}

async function executeWorkflowRun(run: WorkflowRun, scheduleOptions?: WorkflowSchedule['options']): Promise<void> {
  if (run.status === 'completed' || run.status === 'failed') return;

  run.status = 'running';
  run.started_at = run.started_at ?? new Date().toISOString();
  run.stage = 'starting';
  run.percent = 5;
  run.message = run.retry_count > 0
    ? `Retrying ${run.action} (attempt ${run.retry_count + 1}/${run.max_retries + 1})...`
    : `Running ${run.action}...`;

  try {
    if (run.action === 'production_pipeline') {
      const prod = await runEndToEndProductionPipeline(run.target_id, {
        episodeId: scheduleOptions?.episodeId,
        aspectRatio: scheduleOptions?.aspectRatio,
        bgmPreset: scheduleOptions?.bgmPreset,
        watermarkText: scheduleOptions?.watermarkText,
        watermarkPosition: scheduleOptions?.watermarkPosition,
        actor: run.created_by,
        onProgress: (stage, percent, message) => {
          run.stage = stage;
          run.percent = percent;
          run.message = message;
        },
      });
      run.result_production_id = prod.id;
      run.result_summary = {
        productionId: prod.id,
        qcStatus: prod.qc?.overall_status ?? 'not_run',
        qcScore: prod.qc?.score ?? null,
        mp4Generated: prod.render.video_file_generated,
        approvalStatus: prod.approval.status,
      };
    } else if (run.action === 'research_evaluate') {
      const job = enqueueBackgroundJob(
        { operation: 'evaluate', contentId: run.target_id },
        run.created_by,
      );
      run.result_summary = { jobId: job.id, operation: job.operation, contentId: job.contentId };
    } else {
      const summary = buildAnalyticsSummaryReport();
      run.result_summary = {
        totalSnapshots: summary.total_snapshots,
        totalViews: summary.total_views,
        recommendationsCount: summary.recommendations.length,
      };
    }

    run.status = 'completed';
    run.stage = 'completed';
    run.percent = 100;
    run.message = `Completed ${run.action}.`;
    run.completed_at = new Date().toISOString();
    run.last_error = null;

    if (run.schedule_id) {
      const sched = schedulesById.get(run.schedule_id);
      if (sched) {
        sched.last_run_at = run.completed_at;
        sched.last_status = 'completed';
        sched.last_error = null;
        sched.run_count += 1;
        sched.next_run_at = sched.enabled && sched.interval_minutes
          ? new Date(Date.now() + sched.interval_minutes * 60_000).toISOString()
          : null;
        sched.updated_at = run.completed_at;
      }
    }

    logEvent({
      category: 'schedule',
      message: `Workflow run ${run.id.slice(0, 8)} (${run.action}) completed.`,
      storyId: run.action === 'production_pipeline' ? run.target_id : null,
      productionId: run.result_production_id,
      actor: run.created_by,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    run.last_error = msg;

    // Only retry unexpected errors; validation / eligibility errors fail immediately
    const nonRetryable =
      msg.toLowerCase().includes('not eligible') ||
      msg.toLowerCase().includes('not found') ||
      msg.toLowerCase().includes('forbidden') ||
      msg.toLowerCase().includes('invalid');

    if (!nonRetryable && run.retry_count < run.max_retries) {
      run.retry_count += 1;
      run.status = 'queued';
      run.stage = 'retry_scheduled';
      run.message = `Transient failure: ${msg}. Retry ${run.retry_count}/${run.max_retries} scheduled.`;
      const timer = setTimeout(() => {
        activeTimers.delete(run.id);
        void executeWorkflowRun(run, scheduleOptions);
      }, 250 * 2 ** (run.retry_count - 1));
      activeTimers.set(run.id, timer);
      return;
    }

    run.status = 'failed';
    run.stage = 'failed';
    run.message = `Failed: ${msg}`;
    run.completed_at = new Date().toISOString();

    if (run.schedule_id) {
      const sched = schedulesById.get(run.schedule_id);
      if (sched) {
        sched.last_run_at = run.completed_at;
        sched.last_status = 'failed';
        sched.last_error = msg;
        sched.updated_at = run.completed_at;
      }
    }

    logEvent({
      level: 'error',
      category: 'schedule',
      message: `Workflow run ${run.id.slice(0, 8)} (${run.action}) failed: ${msg}`,
      storyId: run.action === 'production_pipeline' ? run.target_id : null,
      actor: run.created_by,
    });
  }
}

export async function enqueueWorkflowRun(input: {
  action: unknown;
  targetId: unknown;
  scheduleId?: string | null;
  maxRetries?: unknown;
  options?: WorkflowSchedule['options'];
  actor: ProductionActor;
}): Promise<WorkflowRun> {
  const actionRaw = typeof input.action === 'string' ? input.action.trim() : '';
  if (!VALID_ACTIONS.has(actionRaw as WorkflowActionType)) {
    throw new SchedulerError(
      'Invalid workflow action. Expected production_pipeline, research_evaluate, or analytics_digest.',
      400,
    );
  }
  const action = actionRaw as WorkflowActionType;
  const targetId = typeof input.targetId === 'string' ? input.targetId.trim() : '';

  if (action === 'production_pipeline') {
    if (!targetId) throw new SchedulerError('targetId (storyId) is required.', 400);
    // Validate story existence up front
    try {
      await getStoryProject(targetId);
    } catch {
      throw new SchedulerError(`Story "${targetId}" not found.`, 404);
    }
  }

  const maxRetries =
    typeof input.maxRetries === 'number' && Number.isInteger(input.maxRetries)
      ? Math.max(0, Math.min(5, input.maxRetries))
      : 1;

  const now = new Date().toISOString();
  const run: WorkflowRun = {
    id: `wfr-${randomUUID()}`,
    schedule_id: input.scheduleId ?? null,
    action,
    target_id: targetId || 'global',
    status: 'queued',
    stage: 'queued',
    percent: 0,
    message: `Queued ${action} workflow run.`,
    retry_count: 0,
    max_retries: maxRetries,
    last_error: null,
    result_production_id: null,
    result_summary: null,
    created_by: { userId: input.actor.userId, role: input.actor.role },
    created_at: now,
    started_at: null,
    completed_at: null,
  };

  runsById.set(run.id, run);
  runOrder.unshift(run.id);
  if (runOrder.length > 100) {
    const oldId = runOrder.pop();
    if (oldId) runsById.delete(oldId);
  }

  const timer = setTimeout(() => {
    activeTimers.delete(run.id);
    void executeWorkflowRun(run, input.options);
  }, 0);
  activeTimers.set(run.id, timer);

  return structuredClone(run);
}

export async function retryWorkflowRun(runId: string, actor: ProductionActor): Promise<WorkflowRun> {
  const existing = runsById.get(runId);
  if (!existing) throw new SchedulerError('Workflow run not found.', 404);
  if (existing.status !== 'failed') {
    throw new SchedulerError('Only failed workflow runs can be retried.', 400);
  }

  existing.status = 'queued';
  existing.stage = 'queued';
  existing.percent = 0;
  existing.retry_count += 1;
  existing.completed_at = null;
  existing.message = `Manual retry queued by ${actor.userId}.`;

  const sched = existing.schedule_id ? schedulesById.get(existing.schedule_id) : undefined;
  const timer = setTimeout(() => {
    activeTimers.delete(existing.id);
    void executeWorkflowRun(existing, sched?.options);
  }, 0);
  activeTimers.set(existing.id, timer);

  logEvent({
    category: 'schedule',
    message: `Manual retry queued for workflow run ${existing.id.slice(0, 8)}.`,
    actor,
  });
  return structuredClone(existing);
}

export function createWorkflowSchedule(input: {
  name: unknown;
  action: unknown;
  targetId: unknown;
  intervalMinutes?: unknown;
  scheduledFor?: unknown;
  maxRetries?: unknown;
  options?: WorkflowSchedule['options'];
  actor: ProductionActor;
}): WorkflowSchedule {
  const name = cleanName(input.name);
  if (!name) throw new SchedulerError('Schedule name is required.', 400);

  const actionRaw = typeof input.action === 'string' ? input.action.trim() : '';
  if (!VALID_ACTIONS.has(actionRaw as WorkflowActionType)) {
    throw new SchedulerError(
      'Invalid schedule action. Expected production_pipeline, research_evaluate, or analytics_digest.',
      400,
    );
  }
  const action = actionRaw as WorkflowActionType;
  const targetId = typeof input.targetId === 'string' ? input.targetId.trim() : '';

  const intervalMinutes =
    input.intervalMinutes !== undefined && input.intervalMinutes !== null && input.intervalMinutes !== ''
      ? Math.max(5, Math.min(43_200, Math.round(Number(input.intervalMinutes))))
      : null;

  const scheduledFor =
    typeof input.scheduledFor === 'string' && input.scheduledFor.trim()
      ? (() => {
          const ms = Date.parse(input.scheduledFor);
          if (!Number.isFinite(ms)) throw new SchedulerError('Invalid scheduledFor ISO timestamp.', 400);
          return new Date(ms).toISOString();
        })()
      : null;

  const maxRetries =
    typeof input.maxRetries === 'number' && Number.isInteger(input.maxRetries)
      ? Math.max(0, Math.min(5, input.maxRetries))
      : 1;

  const now = new Date().toISOString();
  const nextRunAt =
    scheduledFor ??
    (intervalMinutes ? new Date(Date.now() + intervalMinutes * 60_000).toISOString() : null);

  const schedule: WorkflowSchedule = {
    id: `sch-${randomUUID()}`,
    name,
    action,
    target_id: targetId || 'global',
    interval_minutes: intervalMinutes,
    scheduled_for: scheduledFor,
    enabled: true,
    max_retries: maxRetries,
    run_count: 0,
    next_run_at: nextRunAt,
    last_run_at: null,
    last_status: null,
    last_error: null,
    options: input.options ?? {},
    created_by: { userId: input.actor.userId, role: input.actor.role },
    created_at: now,
    updated_at: now,
  };

  schedulesById.set(schedule.id, schedule);
  logEvent({
    category: 'schedule',
    message: `Created schedule "${name}" (${action}, interval: ${intervalMinutes ?? 'one-off'}m).`,
    actor: input.actor,
  });
  return structuredClone(schedule);
}

export function updateWorkflowSchedule(
  scheduleId: string,
  updates: { enabled?: unknown; intervalMinutes?: unknown },
  actor: ProductionActor,
): WorkflowSchedule {
  const sched = schedulesById.get(scheduleId);
  if (!sched) throw new SchedulerError('Schedule not found.', 404);

  if (typeof updates.enabled === 'boolean') {
    sched.enabled = updates.enabled;
    sched.next_run_at =
      sched.enabled && sched.interval_minutes
        ? new Date(Date.now() + sched.interval_minutes * 60_000).toISOString()
        : sched.enabled
          ? sched.scheduled_for
          : null;
  }
  if (updates.intervalMinutes !== undefined) {
    sched.interval_minutes =
      updates.intervalMinutes === null
        ? null
        : Math.max(5, Math.min(43_200, Math.round(Number(updates.intervalMinutes))));
  }
  sched.updated_at = new Date().toISOString();

  logEvent({
    category: 'schedule',
    message: `Updated schedule "${sched.name}" (enabled=${sched.enabled}).`,
    actor,
  });
  return structuredClone(sched);
}

export function deleteWorkflowSchedule(scheduleId: string, actor: ProductionActor): boolean {
  const existing = schedulesById.get(scheduleId);
  if (!existing) return false;
  schedulesById.delete(scheduleId);
  logEvent({
    category: 'schedule',
    message: `Deleted schedule "${existing.name}".`,
    actor,
  });
  return true;
}

export async function triggerScheduleNow(
  scheduleId: string,
  actor: ProductionActor,
): Promise<WorkflowRun> {
  const sched = schedulesById.get(scheduleId);
  if (!sched) throw new SchedulerError('Schedule not found.', 404);
  return enqueueWorkflowRun({
    action: sched.action,
    targetId: sched.target_id,
    scheduleId: sched.id,
    maxRetries: sched.max_retries,
    options: sched.options,
    actor,
  });
}

export function listWorkflowSchedules(): WorkflowSchedule[] {
  return Array.from(schedulesById.values())
    .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))
    .map((s) => structuredClone(s));
}

export function listWorkflowRuns(limit = 30): WorkflowRun[] {
  return runOrder
    .slice(0, Math.max(1, Math.min(100, limit)))
    .map((id) => runsById.get(id))
    .filter((r): r is WorkflowRun => Boolean(r))
    .map((r) => structuredClone(r));
}

export function getWorkflowRun(runId: string): WorkflowRun | null {
  const found = runsById.get(runId);
  return found ? structuredClone(found) : null;
}

// Lightweight background tick for due schedules (.unref() so shutdown/tests never hang)
const scheduleTick = setInterval(() => {
  const nowMs = Date.now();
  for (const sched of schedulesById.values()) {
    if (!sched.enabled || !sched.next_run_at) continue;
    const dueMs = Date.parse(sched.next_run_at);
    if (!Number.isFinite(dueMs) || dueMs > nowMs) continue;
    // Advance next_run_at before firing so it cannot double-fire
    sched.next_run_at = sched.interval_minutes
      ? new Date(nowMs + sched.interval_minutes * 60_000).toISOString()
      : null;
    if (!sched.interval_minutes) {
      sched.enabled = false;
    }
    void enqueueWorkflowRun({
      action: sched.action,
      targetId: sched.target_id,
      scheduleId: sched.id,
      maxRetries: sched.max_retries,
      options: sched.options,
      actor: sched.created_by,
    }).catch(() => undefined);
  }
}, 30_000);
scheduleTick.unref();

export function resetSchedulerForTests(): void {
  for (const timer of activeTimers.values()) {
    clearTimeout(timer);
  }
  activeTimers.clear();
  schedulesById.clear();
  runsById.clear();
  runOrder.length = 0;
}
