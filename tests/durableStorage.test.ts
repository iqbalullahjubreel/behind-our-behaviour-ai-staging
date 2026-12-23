import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../server.js';
import { MockTestAuthProvider } from '../src/server/auth.js';
import { loadServerConfig } from '../src/server/config.js';
import { generateResearchDossier, reviewResearchDossier } from '../src/server/dossier.js';
import {
  JobConflictError,
  claimJobForExecutionAtomic,
  configureJobSystem,
  enqueueBackgroundJob,
  getActiveLockSnapshot,
  getBackgroundJob,
  listBackgroundJobs,
  resetJobsForTests,
} from '../src/server/jobs.js';
import {
  createProductionFromStory,
  generateAudioProduction,
  generateVisualStoryboards,
  getProduction,
  renderProductionVideo,
  resetProductionsForTests,
  reviewProductionApproval,
  runProductionQC,
} from '../src/server/production.js';
import {
  confirmManualUpload,
  createPublishAttempt,
  getPublishHistory,
  getPublishRecord,
  listPublishRecords,
  resetPublishingForTests,
} from '../src/server/publishing.js';
import { simulateServerRestart } from '../src/server/recovery.js';
import {
  InMemoryStorageRepository,
  SupabaseStorageRepository,
  flushPendingRepositoryWrites,
  getStorageRepository,
  getStorageStatus,
  setStorageRepositoryForTests,
} from '../src/server/repository.js';
import {
  createWorkflowSchedule,
  listWorkflowRuns,
  listWorkflowSchedules,
  resetSchedulerForTests,
} from '../src/server/scheduler.js';
import { DEFAULT_CONTENT_ID, resetMockStoreForTests, store } from '../src/server/store.js';
import {
  addOrUpdateCharacter,
  addOrUpdateEpisode,
  createStoryProject,
  getStoryProject,
  transitionStoryWorkflow,
} from '../src/server/stories.js';
import { listVisualAssets } from '../src/server/visualAssets.js';

const ADMIN_ACTOR = { userId: 'test-admin', role: 'ADMIN' };
const RESEARCHER_ACTOR = { userId: 'test-researcher', role: 'RESEARCHER' };

async function createApprovedTestStory(title = 'Stage 2A Persistent Story') {
  const story = await createStoryProject({
    title,
    genre: 'psychological-thriller',
    classification: 'fictional',
    structureType: 'series',
    description: 'Testing durable storage round trips and restart recovery.',
    actor: ADMIN_ACTOR,
  });
  await addOrUpdateCharacter(story.id, {
    name: 'Maya',
    description: 'Investigator tracking missing keys',
    visualAppearance: 'Dark trench coat, silver watch, rain-lit silhouette',
  });
  await addOrUpdateEpisode(story.id, {
    episodeNumber: 1,
    title: 'The Locked Door',
    summary: 'Maya finds a second key hidden behind the mirror.',
  });
  await transitionStoryWorkflow(story.id, {
    status: 'under_review',
    actor: ADMIN_ACTOR,
    canApprove: true,
  });
  return transitionStoryWorkflow(story.id, {
    status: 'approved',
    actor: ADMIN_ACTOR,
    canApprove: true,
  });
}

describe('Stage 2A — Durable Storage & Automation Recovery', () => {
  let persistentRepo: InMemoryStorageRepository;

  beforeEach(async () => {
    persistentRepo = new InMemoryStorageRepository();
    setStorageRepositoryForTests(persistentRepo);
    resetMockStoreForTests();
    resetJobsForTests();
    resetSchedulerForTests();
    resetPublishingForTests();
    await resetProductionsForTests();
    configureJobSystem({
      baseRetryDelayMs: 10,
      maxRetryDelayMs: 50,
      defaultMaxRetries: 2,
      leaseTimeoutMs: 5_000,
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    setStorageRepositoryForTests(null);
  });

  it('persists stories, characters, episodes, dossiers, and dossier review history across a full restart', async () => {
    const story = await createApprovedTestStory('The Echo Room');
    const dossier = await generateResearchDossier({
      contentId: DEFAULT_CONTENT_ID,
      actor: RESEARCHER_ACTOR,
    });
    const reviewedDossier = await reviewResearchDossier(dossier.id, {
      status: 'reviewed',
      reviewNotes: 'Checked citations and verbatim abstract excerpts.',
      actor: ADMIN_ACTOR,
    });
    expect(reviewedDossier.review_status).toBe('reviewed');
    expect(reviewedDossier.review_history?.length).toBeGreaterThanOrEqual(2);

    // Export snapshot to simulate an external durable backing store surviving process death
    const savedSnapshot = persistentRepo.exportSnapshot();
    const freshRepo = new InMemoryStorageRepository();
    freshRepo.importSnapshot(savedSnapshot);
    setStorageRepositoryForTests(freshRepo);

    const summary = await simulateServerRestart({ autoExecute: false });
    expect(summary.hydratedCounts.stories).toBe(1);
    expect(summary.hydratedCounts.dossiers).toBe(1);

    const reloadedStory = await getStoryProject(story.id);
    expect(reloadedStory.title).toBe('The Echo Room');
    expect(reloadedStory.characters).toHaveLength(1);
    expect(reloadedStory.characters[0].name).toBe('Maya');
    expect(reloadedStory.episodes).toHaveLength(1);
    expect(reloadedStory.episodes[0].title).toBe('The Locked Door');
    expect(reloadedStory.workflow_status).toBe('approved');
    expect(reloadedStory.script_production_eligible).toBe(true);

    const reloadedDossier = await store.getDossier(dossier.id);
    expect(reloadedDossier?.review_status).toBe('reviewed');
    expect(reloadedDossier?.review_notes).toContain('Checked citations');
    const history = await store.listDossierReviewHistory(dossier.id);
    expect(history.length).toBeGreaterThanOrEqual(2);
    expect(history[0].to_status).toBe('reviewed');
  });

  it('persists productions, visual assets, approvals, publishing records, and enforces approval gates across restart', async () => {
    const story = await createApprovedTestStory('Approval Gate Survivor');
    const prod = await createProductionFromStory(story.id, { actor: ADMIN_ACTOR });
    await generateAudioProduction(prod.id, { actor: ADMIN_ACTOR });
    await generateVisualStoryboards(prod.id, { actor: ADMIN_ACTOR, aspectRatio: '9:16' });
    await renderProductionVideo(prod.id, { actor: ADMIN_ACTOR, renderProfile: 'preview' });
    await runProductionQC(prod.id, ADMIN_ACTOR);

    const visualAssetsBefore = listVisualAssets({ productionId: prod.id });
    expect(visualAssetsBefore.length).toBeGreaterThan(0);

    // Unapproved production must still be blocked from publishing after restart
    await expect(
      createPublishAttempt({
        productionId: prod.id,
        platform: 'youtube',
        mode: 'manual_upload',
        actor: ADMIN_ACTOR,
        canPublish: true,
      }),
    ).rejects.toThrow(/approval/i);

    await simulateServerRestart({ autoExecute: false });
    await expect(
      createPublishAttempt({
        productionId: prod.id,
        platform: 'youtube',
        mode: 'manual_upload',
        actor: ADMIN_ACTOR,
        canPublish: true,
      }),
    ).rejects.toThrow(/approval/i);

    // Approve storyboard preview, publish manually, confirm URL, then restart
    const approved = await reviewProductionApproval(prod.id, {
      status: 'approved',
      scope: 'storyboard_preview',
      notes: 'Ready for manual preview upload.',
      actor: ADMIN_ACTOR,
      canApprove: true,
    });
    expect(approved.approval.status).toBe('approved');

    const publish = await createPublishAttempt({
      productionId: prod.id,
      platform: 'youtube',
      mode: 'manual_upload',
      actor: ADMIN_ACTOR,
      canPublish: true,
    });
    const confirmed = await confirmManualUpload(publish.id, {
      publishedUrl: 'https://youtube.com/shorts/stage2a-test',
      actor: ADMIN_ACTOR,
      canPublish: true,
    });
    expect(confirmed.status).toBe('manually_published');

    // Restart with a fresh repository loaded from snapshot
    const snapshot = persistentRepo.exportSnapshot();
    const restartedRepo = new InMemoryStorageRepository();
    restartedRepo.importSnapshot(snapshot);
    setStorageRepositoryForTests(restartedRepo);
    await simulateServerRestart({ autoExecute: false });

    const reloadedProd = await getProduction(prod.id);
    expect(reloadedProd.approval.status).toBe('approved');
    expect(reloadedProd.approval.approval_scope).toBe('storyboard_preview');
    expect(reloadedProd.approval.approved_script_revision).toBe(approved.approval.approved_script_revision);
    expect(reloadedProd.approval.approved_render_id).toBe(approved.approval.approved_render_id);
    expect(reloadedProd.approval.history).toHaveLength(1);
    expect(listVisualAssets({ productionId: prod.id }).length).toBe(visualAssetsBefore.length);

    const reloadedPublish = getPublishRecord(publish.id);
    expect(reloadedPublish?.status).toBe('manually_published');
    expect(reloadedPublish?.is_live_published).toBe(true);
    expect(reloadedPublish?.published_url).toBe('https://youtube.com/shorts/stage2a-test');
    expect(listPublishRecords({ productionId: prod.id })).toHaveLength(1);

    const pubHistory = await getPublishHistory(publish.id);
    expect(pubHistory.length).toBeGreaterThanOrEqual(2);
    expect(pubHistory[0].to_status).toBe('manually_published');
  }, 90_000);

  it('releases expired locks, preserves live locks, prevents duplicate jobs after restart, and enforces atomic claim', async () => {
    const nowMs = Date.now();
    const expiredAt = new Date(nowMs - 60_000).toISOString();
    const futureAt = new Date(nowMs + 120_000).toISOString();

    await persistentRepo.saveJob({
      id: 'job-expired-retry',
      jobKey: `${DEFAULT_CONTENT_ID}:evaluate:procrastination:rule-based-v1`,
      contentId: DEFAULT_CONTENT_ID,
      operation: 'evaluate',
      profileId: 'procrastination',
      evaluatorVersion: 'rule-based-v1',
      createdBy: RESEARCHER_ACTOR,
      status: 'running',
      progress: { stage: 'evaluate', percent: 35, message: 'Interrupted', updatedAt: expiredAt },
      retryCount: 0,
      maxRetries: 2,
      nextRetryAt: null,
      lastError: null,
      lockStatus: 'held',
      lockKeys: [`content:${DEFAULT_CONTENT_ID}`, `stage:${DEFAULT_CONTENT_ID}:evaluate`],
      leaseExpiresAt: expiredAt,
      recoveredAt: null,
      resultSummary: null,
      error: null,
      createdAt: expiredAt,
      startedAt: expiredAt,
      completedAt: null,
    });
    await persistentRepo.acquireLocks(
      'job-expired-retry',
      [`content:${DEFAULT_CONTENT_ID}`, `stage:${DEFAULT_CONTENT_ID}:evaluate`],
      expiredAt,
      nowMs - 120_000,
    );

    // Separate content with a live (unexpired) lock owned by another active worker
    const otherContent = 'content-live-lock';
    await persistentRepo.saveJob({
      id: 'job-live',
      jobKey: `${otherContent}:enrich`,
      contentId: otherContent,
      operation: 'enrich',
      profileId: 'procrastination',
      evaluatorVersion: null,
      createdBy: RESEARCHER_ACTOR,
      status: 'running',
      progress: { stage: 'enrich', percent: 50, message: 'Running live', updatedAt: new Date(nowMs).toISOString() },
      retryCount: 0,
      maxRetries: 2,
      nextRetryAt: null,
      lastError: null,
      lockStatus: 'held',
      lockKeys: [`content:${otherContent}`, `stage:${otherContent}:enrich`],
      leaseExpiresAt: futureAt,
      recoveredAt: null,
      resultSummary: null,
      error: null,
      createdAt: new Date(nowMs).toISOString(),
      startedAt: new Date(nowMs).toISOString(),
      completedAt: null,
    });
    await persistentRepo.acquireLocks(
      'job-live',
      [`content:${otherContent}`, `stage:${otherContent}:enrich`],
      futureAt,
      nowMs,
    );

    // Confirm acquireLocks proactively releases already-expired locks before acquiring new ones
    expect((await persistentRepo.listJobLocks()).some((l) => l.ownerJobId === 'job-expired-retry')).toBe(false);

    // Re-inject expired lock rows as if left behind in durable storage at the moment of a crash
    const snapWithExpired = persistentRepo.exportSnapshot();
    snapWithExpired.jobLocks.push(
      {
        key: `content:${DEFAULT_CONTENT_ID}`,
        ownerJobId: 'job-expired-retry',
        acquiredAt: new Date(nowMs - 120_000).toISOString(),
        leaseExpiresAt: expiredAt,
      },
      {
        key: `stage:${DEFAULT_CONTENT_ID}:evaluate`,
        ownerJobId: 'job-expired-retry',
        acquiredAt: new Date(nowMs - 120_000).toISOString(),
        leaseExpiresAt: expiredAt,
      },
    );
    persistentRepo.importSnapshot(snapWithExpired);

    // Already completed job must NEVER be re-executed
    await persistentRepo.saveJob({
      id: 'job-completed',
      jobKey: 'content-done:evaluate:procrastination:rule-based-v1',
      contentId: 'content-done',
      operation: 'evaluate',
      profileId: 'procrastination',
      evaluatorVersion: 'rule-based-v1',
      createdBy: RESEARCHER_ACTOR,
      status: 'completed',
      progress: { stage: 'completed', percent: 100, message: 'Done', updatedAt: expiredAt },
      retryCount: 0,
      maxRetries: 2,
      nextRetryAt: null,
      lastError: null,
      lockStatus: 'released',
      lockKeys: ['content:content-done', 'stage:content-done:evaluate'],
      leaseExpiresAt: null,
      recoveredAt: null,
      resultSummary: { relevant: 2 },
      error: null,
      createdAt: expiredAt,
      startedAt: expiredAt,
      completedAt: expiredAt,
    });

    // Exhausted running job with expired lease must fail cleanly and release locks
    await persistentRepo.saveJob({
      id: 'job-exhausted',
      jobKey: 'content-exhausted:recover',
      contentId: 'content-exhausted',
      operation: 'recover',
      profileId: 'procrastination',
      evaluatorVersion: null,
      createdBy: RESEARCHER_ACTOR,
      status: 'running',
      progress: { stage: 'recover', percent: 20, message: 'Stuck', updatedAt: expiredAt },
      retryCount: 2,
      maxRetries: 2,
      nextRetryAt: null,
      lastError: 'Previous crash',
      lockStatus: 'held',
      lockKeys: ['content:content-exhausted', 'stage:content-exhausted:recover'],
      leaseExpiresAt: expiredAt,
      recoveredAt: null,
      resultSummary: null,
      error: null,
      createdAt: expiredAt,
      startedAt: expiredAt,
      completedAt: null,
    });

    const summary = await simulateServerRestart({ nowMs, autoExecute: false });
    expect(summary.expiredLocksReleased).toBe(2);
    expect(summary.staleJobsRecovered).toBe(2);
    expect(summary.jobsRequeued).toBe(1);
    expect(summary.jobsFailedAfterExhaustion).toBe(1);
    expect(summary.completedWorkSkipped).toBe(1);

    // Requeued job has incremented retryCount and blocks duplicate enqueue for same jobKey
    const requeued = getBackgroundJob('job-expired-retry');
    expect(requeued?.status).toBe('queued');
    expect(requeued?.retryCount).toBe(1);
    expect(() =>
      enqueueBackgroundJob(
        { operation: 'evaluate', contentId: DEFAULT_CONTENT_ID },
        RESEARCHER_ACTOR,
      ),
    ).toThrow(JobConflictError);

    // Atomic compare-and-swap claim lets exactly one worker claim the requeued job
    const [claimA, claimB] = await Promise.all([
      claimJobForExecutionAtomic('job-expired-retry', nowMs),
      claimJobForExecutionAtomic('job-expired-retry', nowMs),
    ]);
    expect([claimA, claimB].filter(Boolean)).toHaveLength(1);

    // Live lock on content-live-lock stays intact
    const liveLocks = getActiveLockSnapshot();
    expect(liveLocks.some((l) => l.ownerJobId === 'job-live')).toBe(true);
    expect(liveLocks.some((l) => l.ownerJobId === 'job-expired-retry')).toBe(false);

    // Exhausted job is failed and completed job remains untouched
    expect(getBackgroundJob('job-exhausted')?.status).toBe('failed');
    expect(getBackgroundJob('job-exhausted')?.recoveredAt).toBeTruthy();
    expect(getBackgroundJob('job-completed')?.status).toBe('completed');
    expect(getBackgroundJob('job-completed')?.retryCount).toBe(0);

    expect(listBackgroundJobs().persistence).toBe('in-memory');
  });

  it('recovers missed and due schedules once without double-firing and skips completed runs', async () => {
    const nowMs = Date.now();
    const missedTime = new Date(nowMs - 45 * 60_000).toISOString();

    const intervalSchedule = createWorkflowSchedule({
      name: 'Hourly Analytics Digest',
      action: 'analytics_digest',
      targetId: 'global',
      intervalMinutes: 60,
      scheduledFor: missedTime,
      actor: ADMIN_ACTOR,
    });
    const oneOffSchedule = createWorkflowSchedule({
      name: 'One-off Missed Digest',
      action: 'analytics_digest',
      targetId: 'global',
      scheduledFor: missedTime,
      actor: ADMIN_ACTOR,
    });
    await flushPendingRepositoryWrites();

    // Seed one completed workflow run that must NOT be re-run
    await persistentRepo.saveWorkflowRun({
      id: 'wfr-already-done',
      schedule_id: intervalSchedule.id,
      action: 'analytics_digest',
      target_id: 'global',
      status: 'completed',
      stage: 'completed',
      percent: 100,
      message: 'Already completed.',
      retry_count: 0,
      max_retries: 1,
      last_error: null,
      result_production_id: null,
      result_summary: { ok: true },
      created_by: ADMIN_ACTOR,
      created_at: missedTime,
      started_at: missedTime,
      completed_at: missedTime,
    });

    const firstRecovery = await simulateServerRestart({ nowMs, autoExecute: true });
    expect(firstRecovery.dueSchedulesTriggered).toBe(2);
    expect(firstRecovery.missedSchedulesDetected).toBe(2);
    expect(firstRecovery.completedWorkSkipped).toBe(1);

    // Wait briefly for analytics_digest catch-up runs to complete
    await new Promise((r) => setTimeout(r, 80));
    await flushPendingRepositoryWrites();

    const schedulesAfter = listWorkflowSchedules();
    const reloadedInterval = schedulesAfter.find((s) => s.id === intervalSchedule.id);
    const reloadedOneOff = schedulesAfter.find((s) => s.id === oneOffSchedule.id);
    expect(reloadedInterval?.enabled).toBe(true);
    expect(Date.parse(reloadedInterval!.next_run_at!)).toBeGreaterThan(nowMs);
    expect(reloadedOneOff?.enabled).toBe(false);
    expect(reloadedOneOff?.next_run_at).toBeNull();

    const runsAfterFirst = listWorkflowRuns(20);
    expect(runsAfterFirst.filter((r) => r.schedule_id === intervalSchedule.id)).toHaveLength(2); // 1 old completed + 1 catch-up
    expect(runsAfterFirst.filter((r) => r.schedule_id === oneOffSchedule.id)).toHaveLength(1);

    // Second restart immediately afterward must NOT double-fire either schedule
    const secondRecovery = await simulateServerRestart({ nowMs: nowMs + 1000, autoExecute: true });
    expect(secondRecovery.dueSchedulesTriggered).toBe(0);
    expect(listWorkflowRuns(20).filter((r) => r.schedule_id === oneOffSchedule.id)).toHaveLength(1);
  });

  it('reports honest non-durable mode on /api/storage/status, preserves /api/health, and enforces RBAC', async () => {
    const testConfig = loadServerConfig({ APP_ENV: 'staging', NODE_ENV: 'test' });
    const authProvider = new MockTestAuthProvider();
    const app = createApp({ config: testConfig, registerFallbacks: true, authProvider });

    const health = await request(app).get('/api/health');
    expect(health.status).toBe(200);
    expect(health.body).toEqual({
      ok: true,
      appEnv: 'staging',
      supabaseConfigured: false,
    });

    expect((await request(app).get('/api/storage/status')).status).toBe(401);

    const researcherLogin = await request(app)
      .post('/api/auth/login')
      .send({ identityId: 'test-researcher' });
    const researcherToken = researcherLogin.body.token as string;

    const statusRes = await request(app)
      .get('/api/storage/status')
      .set('Authorization', `Bearer ${researcherToken}`);
    expect(statusRes.status).toBe(200);
    expect(statusRes.body).toMatchObject({
      mode: 'in-memory',
      durable: false,
      configured: false,
      liveVerified: false,
      appEnv: 'staging',
    });
    expect(statusRes.body.nonDurableWarning).toMatch(/non-durable/i);

    // Manual recovery requires ADMIN (schedules:manage)
    const deniedRecover = await request(app)
      .post('/api/storage/recover')
      .set('Authorization', `Bearer ${researcherToken}`);
    expect(deniedRecover.status).toBe(403);

    const adminLogin = await request(app)
      .post('/api/auth/login')
      .send({ identityId: 'test-admin' });
    const adminToken = adminLogin.body.token as string;
    const allowedRecover = await request(app)
      .post('/api/storage/recover')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(allowedRecover.status).toBe(200);
    expect(allowedRecover.body.ok).toBe(true);
    expect(allowedRecover.body.status.durable).toBe(false);
    expect(getStorageStatus().lastRecoverySummary).toBeTruthy();
  });

  it('rejects production database configurations while APP_ENV=staging without leaking credentials', () => {
    const fakeSecret = 'super-secret-pg-password-999';

    expect(() =>
      loadServerConfig({
        APP_ENV: 'staging',
        DATABASE_URL: `postgresql://user:${fakeSecret}@db-prod.internal:5432/app`,
      }),
    ).toThrow(/rejected production-labeled database hostname/);

    let caught = '';
    try {
      loadServerConfig({
        APP_ENV: 'staging',
        STAGING_DATABASE_URL: `postgresql://user:${fakeSecret}@live-db.example.com:5432/app`,
      });
    } catch (err) {
      caught = err instanceof Error ? err.message : String(err);
    }
    expect(caught).toContain('Staging safety guard');
    expect(caught).not.toContain(fakeSecret);

    expect(() =>
      loadServerConfig({
        APP_ENV: 'staging',
        PRODUCTION_DATABASE_URL: 'postgresql://readonly@primary.db.example.com:5432/main',
        DATABASE_URL: 'postgresql://writer@primary.db.example.com:5432/main',
      }),
    ).toThrow(/rejected production database target/);

    expect(() =>
      loadServerConfig({
        APP_ENV: 'staging',
        DATABASE_URL: 'not-a-valid-url',
      }),
    ).toThrow(/invalid DATABASE_URL format/);

    // Verify SupabaseStorageRepository stays liveVerified=false before any real call succeeds
    const supabaseRepo = new SupabaseStorageRepository();
    expect(supabaseRepo.durable).toBe(true);
    expect(supabaseRepo.mode).toBe('supabase-postgres');
    expect(supabaseRepo.isLiveVerified()).toBe(false);
    expect(getStorageRepository().mode).toBe('in-memory');
  });
});
