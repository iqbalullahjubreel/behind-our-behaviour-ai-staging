import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../server.js';
import { MockTestAuthProvider } from '../src/server/auth.js';
import { loadServerConfig } from '../src/server/config.js';
import {
  BackgroundJob,
  acquireJobLocks,
  configureJobSystem,
  createStaleJobForTests,
  getActiveLockSnapshot,
  getBackgroundJob,
  recoverStaleJobs,
  releaseJobLock,
  resetJobsForTests,
} from '../src/server/jobs.js';
import { DEFAULT_CONTENT_ID, resetMockStoreForTests, store } from '../src/server/store.js';
import * as textUtils from '../src/server/textUtils.js';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

async function waitForJobTerminalState(
  app: ReturnType<typeof createApp>,
  authToken: string,
  jobId: string,
  timeoutMs = 3000,
): Promise<BackgroundJob> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const res = await request(app)
      .get(`/api/jobs/${jobId}`)
      .set('Authorization', `Bearer ${authToken}`);
    if (res.status === 200 && (res.body.status === 'completed' || res.body.status === 'failed')) {
      return res.body as BackgroundJob;
    }
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error(`Timed out waiting for job ${jobId} to finish`);
}

describe('Background job system (Stage 1D Parts 1 & 2)', () => {
  const testConfig = loadServerConfig({ APP_ENV: 'staging', NODE_ENV: 'test' });
  const authProvider = new MockTestAuthProvider();
  const app = createApp({ config: testConfig, registerFallbacks: true, authProvider });
  let authToken = '';

  beforeEach(async () => {
    resetMockStoreForTests();
    resetJobsForTests();
    authProvider.reset();
    configureJobSystem({
      baseRetryDelayMs: 15,
      maxRetryDelayMs: 60,
      defaultMaxRetries: 2,
      leaseTimeoutMs: 5000,
    });
    vi.spyOn(textUtils, 'sleep').mockResolvedValue(undefined);
    const loginRes = await request(app)
      .post('/api/auth/login')
      .send({ identityId: 'test-researcher' });
    authToken = loginRes.body.token;
  });

  it('creates jobs asynchronously and immediately returns HTTP 202 with Part 1 & Part 2 status fields', async () => {
    const res = await request(app)
      .post('/api/jobs')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        operation: 'evaluate',
        contentId: DEFAULT_CONTENT_ID,
      });

    expect(res.status).toBe(202);
    expect(typeof res.body.id).toBe('string');
    expect(res.body.id.length).toBeGreaterThan(10);
    expect(res.body.status).toBe('queued');
    expect(res.body.operation).toBe('evaluate');
    expect(res.body.contentId).toBe(DEFAULT_CONTENT_ID);
    expect(res.body.profileId).toBe('procrastination');
    expect(res.body.evaluatorVersion).toBe('rule-based-v1');
    expect(res.body.createdBy).toEqual({ userId: 'test-researcher', role: 'RESEARCHER' });
    expect(res.body.retryCount).toBe(0);
    expect(res.body.maxRetries).toBe(2);
    expect(res.body.nextRetryAt).toBeNull();
    expect(res.body.lastError).toBeNull();
    expect(res.body.lockStatus).toBe('held');
    expect(res.body.progress).toMatchObject({ stage: 'queued', percent: 0 });
    expect(res.body.createdAt).toBeTruthy();
    expect(res.body.startedAt).toBeNull();
    expect(res.body.completedAt).toBeNull();

    const finished = await waitForJobTerminalState(app, authToken, res.body.id);
    expect(finished.status).toBe('completed');
    expect(finished.lockStatus).toBe('released');
    expect(finished.startedAt).toBeTruthy();
    expect(finished.completedAt).toBeTruthy();
    expect(finished.progress.percent).toBe(100);
    expect(finished.progress.stage).toBe('completed');
    expect(finished.resultSummary).toMatchObject({
      evaluatorVersion: 'rule-based-v1',
      profileId: 'procrastination',
      newEvaluations: 4,
    });
    expect(getActiveLockSnapshot()).toHaveLength(0);
  });

  it('executes collect, enrich, recover, and evaluate jobs sequentially using mocked providers', async () => {
    const topic = await store.createQueueTopic('Social Anxiety Async Pipeline', 'social-anxiety');
    const longRecoveredAbstract =
      'Social anxiety involves persistent fear of negative evaluation, safety behavior reliance, and emotion regulation challenges.';

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith('https://api.openalex.org/works?')) {
        return jsonResponse({
          results: [
            {
              id: 'https://openalex.org/W-job-1',
              doi: 'https://doi.org/10.1000/job-sa-1',
              title: 'Social Anxiety and Fear of Negative Evaluation',
              publication_year: 2024,
              authorships: [{ author: { display_name: 'Dr. Async' } }],
              primary_location: { source: { display_name: 'Journal of Behaviour' } },
              abstract_inverted_index: null,
            },
          ],
        });
      }
      if (url.startsWith('https://api.crossref.org/works?')) {
        return jsonResponse({ message: { items: [] } });
      }
      if (url === 'https://api.crossref.org/works/10.1000%2Fjob-sa-1') {
        return jsonResponse({
          message: {
            title: ['Social Anxiety and Fear of Negative Evaluation'],
            DOI: '10.1000/job-sa-1',
            published: { 'date-parts': [[2024]] },
            abstract: longRecoveredAbstract,
          },
        });
      }
      throw new Error(`Unexpected external fetch URL: ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    const collectStart = await request(app)
      .post('/api/jobs')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        operation: 'collect',
        contentId: topic.id,
        profileId: 'social-anxiety',
        searchPhrases: ['social anxiety and fear of negative evaluation'],
        resultsPerSearch: 2,
      });
    expect(collectStart.status).toBe(202);
    const collectDone = await waitForJobTerminalState(app, authToken, collectStart.body.id);
    expect(collectDone.status).toBe('completed');
    expect(collectDone.resultSummary).toMatchObject({
      profileId: 'social-anxiety',
      totalSaved: 1,
    });

    const enrichStart = await request(app)
      .post('/api/jobs')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        operation: 'enrich',
        contentId: topic.id,
      });
    expect(enrichStart.status).toBe(202);
    const enrichDone = await waitForJobTerminalState(app, authToken, enrichStart.body.id);
    expect(enrichDone.status).toBe('completed');
    expect(enrichDone.resultSummary).toMatchObject({ totalMissing: 1, enriched: 1 });

    const recoverStart = await request(app)
      .post('/api/jobs')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        operation: 'recover',
        contentId: topic.id,
      });
    expect(recoverStart.status).toBe(202);
    const recoverDone = await waitForJobTerminalState(app, authToken, recoverStart.body.id);
    expect(recoverDone.status).toBe('completed');
    expect(recoverDone.resultSummary).toMatchObject({ missingFound: 0, recovered: 0 });

    const evalStart = await request(app)
      .post('/api/jobs')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        operation: 'evaluate',
        contentId: topic.id,
        profileId: 'social-anxiety',
      });
    expect(evalStart.status).toBe(202);
    expect(evalStart.body.evaluatorVersion).toBe('topic-configurable-v2');
    const evalDone = await waitForJobTerminalState(app, authToken, evalStart.body.id);
    expect(evalDone.status).toBe('completed');
    expect(evalDone.resultSummary).toMatchObject({
      evaluatorVersion: 'topic-configurable-v2',
      profileId: 'social-anxiety',
      relevant: 1,
    });
  });

  it('tracks intermediate progress updates before job completion', async () => {
    let releaseFetch!: () => void;
    const gate = new Promise<void>((resolve) => {
      releaseFetch = resolve;
    });

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith('https://api.openalex.org/works?')) {
        await gate;
        return jsonResponse({ results: [] });
      }
      if (url.startsWith('https://api.crossref.org/works?')) {
        return jsonResponse({ message: { items: [] } });
      }
      throw new Error(`Unexpected URL: ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    const startRes = await request(app)
      .post('/api/jobs')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        operation: 'collect',
        contentId: DEFAULT_CONTENT_ID,
        searchPhrases: ['procrastination'],
        resultsPerSearch: 1,
      });
    expect(startRes.status).toBe(202);

    let snapshot: BackgroundJob | null = null;
    for (let i = 0; i < 40; i++) {
      snapshot = getBackgroundJob(startRes.body.id);
      if (snapshot?.status === 'running' && snapshot.progress.stage === 'collecting_openalex') {
        break;
      }
      await new Promise((r) => setTimeout(r, 10));
    }

    expect(snapshot?.status).toBe('running');
    expect(snapshot?.progress.stage).toBe('collecting_openalex');
    expect(snapshot?.progress.percent).toBe(20);
    expect(snapshot?.lockStatus).toBe('held');
    expect(snapshot?.leaseExpiresAt).toBeTruthy();

    releaseFetch();
    const done = await waitForJobTerminalState(app, authToken, startRes.body.id);
    expect(done.status).toBe('completed');
    expect(done.lockStatus).toBe('released');
  });

  it('rejects simultaneous identical job requests with HTTP 409 and conflictingJobId', async () => {
    let releaseFetch!: () => void;
    const gate = new Promise<void>((resolve) => {
      releaseFetch = resolve;
    });
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.startsWith('https://api.openalex.org/works?')) {
          await gate;
          return jsonResponse({ results: [] });
        }
        return jsonResponse({ message: { items: [] } });
      }),
    );

    const payload = {
      operation: 'collect',
      contentId: DEFAULT_CONTENT_ID,
      searchPhrases: ['procrastination'],
    };

    const [res1, res2] = await Promise.all([
      request(app).post('/api/jobs').set('Authorization', `Bearer ${authToken}`).send(payload),
      request(app).post('/api/jobs').set('Authorization', `Bearer ${authToken}`).send(payload),
    ]);

    const statuses = [res1.status, res2.status].sort();
    expect(statuses).toEqual([202, 409]);

    const accepted = res1.status === 202 ? res1 : res2;
    const conflict = res1.status === 409 ? res1 : res2;

    expect(conflict.body.conflictingJobId).toBe(accepted.body.id);
    expect(conflict.body.conflictType).toBe('duplicate_job');
    expect(conflict.body.error).toContain('already');

    releaseFetch();
    await waitForJobTerminalState(app, authToken, accepted.body.id);

    // Once completed and lock released, a subsequent identical request is allowed
    const afterRes = await request(app)
      .post('/api/jobs')
      .set('Authorization', `Bearer ${authToken}`)
      .send(payload);
    expect(afterRes.status).toBe(202);
    await waitForJobTerminalState(app, authToken, afterRes.body.id);
  });

  it('rejects conflicting pipeline stages on the same contentId with HTTP 409', async () => {
    let releaseFetch!: () => void;
    const gate = new Promise<void>((resolve) => {
      releaseFetch = resolve;
    });

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.startsWith('https://api.openalex.org/works?')) {
          await gate;
          return jsonResponse({ results: [] });
        }
        return jsonResponse({ message: { items: [] } });
      }),
    );

    const collectRes = await request(app)
      .post('/api/jobs')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        operation: 'collect',
        contentId: DEFAULT_CONTENT_ID,
        searchPhrases: ['procrastination'],
      });
    expect(collectRes.status).toBe(202);

    const conflictingEval = await request(app)
      .post('/api/jobs')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        operation: 'evaluate',
        contentId: DEFAULT_CONTENT_ID,
      });
    expect(conflictingEval.status).toBe(409);
    expect(conflictingEval.body.conflictingJobId).toBe(collectRes.body.id);
    expect(conflictingEval.body.conflictType).toBe('stage_lock_conflict');
    expect(conflictingEval.body.lockKey).toBe(`content:${DEFAULT_CONTENT_ID}`);

    const conflictingRecover = await request(app)
      .post('/api/jobs')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        operation: 'recover',
        contentId: DEFAULT_CONTENT_ID,
      });
    expect(conflictingRecover.status).toBe(409);
    expect(conflictingRecover.body.conflictingJobId).toBe(collectRes.body.id);

    releaseFetch();
    await waitForJobTerminalState(app, authToken, collectRes.body.id);
    expect(getActiveLockSnapshot()).toHaveLength(0);
  });

  it('enforces lock ownership so non-owners cannot release another job lock', () => {
    const acquired = acquireJobLocks('job-owner-1', ['content:c1', 'stage:c1:enrich']);
    expect(acquired).toEqual({ ok: true });

    // Wrong owner cannot acquire or release
    const stealAttempt = acquireJobLocks('job-intruder-2', ['content:c1']);
    expect(stealAttempt).toEqual({
      ok: false,
      lockKey: 'content:c1',
      ownerJobId: 'job-owner-1',
    });

    expect(releaseJobLock('content:c1', 'job-intruder-2')).toBe(false);
    expect(getActiveLockSnapshot()).toHaveLength(2);

    // Real owner releases cleanly
    expect(releaseJobLock('content:c1', 'job-owner-1')).toBe(true);
    expect(releaseJobLock('stage:c1:enrich', 'job-owner-1')).toBe(true);
    expect(getActiveLockSnapshot()).toHaveLength(0);
  });

  it('handles permanent errors without retry and releases locks after failure', async () => {
    const startRes = await request(app)
      .post('/api/jobs')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        operation: 'collect',
        contentId: 'missing-content-id',
        profileId: 'habit-formation',
      });
    expect(startRes.status).toBe(202);

    const failed = await waitForJobTerminalState(app, authToken, startRes.body.id);
    expect(failed.status).toBe('failed');
    expect(failed.retryCount).toBe(0);
    expect(failed.nextRetryAt).toBeNull();
    expect(failed.lastError).toContain('No matching queued topic found');
    expect(failed.error).toContain('No matching queued topic found');
    expect(failed.lockStatus).toBe('released');
    expect(failed.completedAt).toBeTruthy();
    expect(getActiveLockSnapshot()).toHaveLength(0);
  });

  it('retries transient failures with exponential backoff and succeeds without duplicating work', async () => {
    let attempt = 0;
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith('https://api.openalex.org/works?')) {
        attempt += 1;
        if (attempt === 1) {
          return new Response('Service Unavailable', { status: 503 });
        }
        return jsonResponse({
          results: [
            {
              id: 'https://openalex.org/W-retry-1',
              doi: 'https://doi.org/10.1000/retry-ok',
              title: 'Procrastination and Mood Regulation Under Stress',
              publication_year: 2024,
              abstract_inverted_index: {
                Procrastination: [0],
                emotion: [1],
                regulation: [2],
              },
            },
          ],
        });
      }
      if (url.startsWith('https://api.crossref.org/works?')) {
        if (attempt === 1) {
          return new Response('Gateway Timeout', { status: 504 });
        }
        return jsonResponse({ message: { items: [] } });
      }
      throw new Error(`Unexpected URL: ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    const startRes = await request(app)
      .post('/api/jobs')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        operation: 'collect',
        contentId: DEFAULT_CONTENT_ID,
        searchPhrases: ['procrastination and emotion regulation'],
        resultsPerSearch: 2,
        maxRetries: 2,
      });
    expect(startRes.status).toBe(202);

    // Observe retry scheduled state briefly
    let sawRetryState = false;
    for (let i = 0; i < 40; i++) {
      const current = getBackgroundJob(startRes.body.id);
      if (current && current.retryCount === 1 && current.nextRetryAt) {
        sawRetryState = true;
        expect(current.lastError).toContain('Both research providers failed');
        expect(current.lockStatus).toBe('held');
        break;
      }
      await new Promise((r) => setTimeout(r, 5));
    }

    const done = await waitForJobTerminalState(app, authToken, startRes.body.id);
    expect(done.status).toBe('completed');
    expect(done.retryCount).toBe(1);
    expect(done.nextRetryAt).toBeNull();
    expect(done.lockStatus).toBe('released');
    expect(done.resultSummary?.totalSaved).toBe(1);
    expect(sawRetryState || done.retryCount === 1).toBe(true);

    // Ensure no duplicate paper was created across retries
    const papers = await store.listPapers(DEFAULT_CONTENT_ID);
    const matching = papers.filter((p) => p.doi === '10.1000/retry-ok');
    expect(matching).toHaveLength(1);
  });

  it('exhausts maxRetries on persistent transient failures and releases locks', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('Service Unavailable', { status: 503 })),
    );

    const startRes = await request(app)
      .post('/api/jobs')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        operation: 'collect',
        contentId: DEFAULT_CONTENT_ID,
        searchPhrases: ['procrastination'],
        maxRetries: 2,
      });
    expect(startRes.status).toBe(202);

    const failed = await waitForJobTerminalState(app, authToken, startRes.body.id);
    expect(failed.status).toBe('failed');
    expect(failed.retryCount).toBe(2);
    expect(failed.maxRetries).toBe(2);
    expect(failed.nextRetryAt).toBeNull();
    expect(failed.lastError).toContain('Both research providers failed');
    expect(failed.error).toContain('Both research providers failed');
    expect(failed.lockStatus).toBe('released');
    expect(getActiveLockSnapshot()).toHaveLength(0);
  });

  it('detects and recovers stale running jobs once, releasing only abandoned locks', async () => {
    const otherTopic = await store.createQueueTopic('Independent Active Topic', 'habit-formation');
    const staleJob = createStaleJobForTests({
      contentId: DEFAULT_CONTENT_ID,
      operation: 'enrich',
      leaseExpiresAt: new Date(Date.now() - 10_000).toISOString(),
    });

    // Another independent job holds locks on a different contentId
    const healthyLock = acquireJobLocks('healthy-job-99', [`content:${otherTopic.id}`]);
    expect(healthyLock).toEqual({ ok: true });

    // Stale job currently blocks DEFAULT_CONTENT_ID
    const blockedRes = await request(app)
      .post('/api/jobs')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        operation: 'evaluate',
        contentId: DEFAULT_CONTENT_ID,
      });
    // Triggering POST /api/jobs runs stale recovery first, freeing the abandoned lock
    expect(blockedRes.status).toBe(202);
    await waitForJobTerminalState(app, authToken, blockedRes.body.id);

    const recoveredSnapshot = getBackgroundJob(staleJob.id);
    expect(recoveredSnapshot?.status).toBe('failed');
    expect(recoveredSnapshot?.recoveredAt).toBeTruthy();
    expect(recoveredSnapshot?.lockStatus).toBe('released');
    expect(recoveredSnapshot?.error).toContain('lease timeout');

    // Second recovery pass must not re-process the already recovered job
    const secondSweep = recoverStaleJobs(Date.now() + 60_000);
    expect(secondSweep).toHaveLength(0);

    // Independent job's lock must remain untouched
    expect(getActiveLockSnapshot()).toEqual([
      expect.objectContaining({
        key: `content:${otherTopic.id}`,
        ownerJobId: 'healthy-job-99',
      }),
    ]);
  });

  it('validates requests with HTTP 400 and returns HTTP 404 for unknown job IDs', async () => {
    const badOp = await request(app)
      .post('/api/jobs')
      .set('Authorization', `Bearer ${authToken}`)
      .send({ operation: 'publish' });
    expect(badOp.status).toBe(400);

    const badProfile = await request(app)
      .post('/api/jobs')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        operation: 'evaluate',
        profileId: 'non-existent-profile',
      });
    expect(badProfile.status).toBe(400);

    const badRetries = await request(app)
      .post('/api/jobs')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        operation: 'evaluate',
        maxRetries: 99,
      });
    expect(badRetries.status).toBe(400);

    const badVersion = await request(app)
      .post('/api/jobs')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        operation: 'evaluate',
        evaluatorVersion: 'rule-based-v99',
      });
    expect(badVersion.status).toBe(400);

    const badLimit = await request(app)
      .get('/api/jobs?limit=500')
      .set('Authorization', `Bearer ${authToken}`);
    expect(badLimit.status).toBe(400);

    const badStatus = await request(app)
      .get('/api/jobs?status=bogus')
      .set('Authorization', `Bearer ${authToken}`);
    expect(badStatus.status).toBe(400);

    const notFound = await request(app)
      .get('/api/jobs/does-not-exist')
      .set('Authorization', `Bearer ${authToken}`);
    expect(notFound.status).toBe(404);
    expect(notFound.body).toEqual({ error: 'Job not found.' });
  });

  it('runs multiple independent jobs concurrently and preserves synchronous API compatibility', async () => {
    const habitTopic = await store.createQueueTopic('Habit Automaticity Study', 'habit-formation');
    const decisionTopic = await store.createQueueTopic('Decision Heuristics Study', 'decision-making');

    await store.saveSource({
      content_id: habitTopic.id,
      source_provider: 'openalex',
      source_type: 'academic',
      title: 'Habit Formation and Context Cues',
      authors: ['H. Researcher'],
      publication_year: 2024,
      publication_name: 'Habit Science',
      doi: '10.1000/habit-async',
      source_url: 'https://doi.org/10.1000/habit-async',
      evidence_note: 'test',
      source_metadata: {
        abstract:
          'Habit formation relies on behavioral automaticity, contextual cues, and daily repetition across longitudinal intervals.',
      },
    });

    const [jobA, jobB, jobC] = await Promise.all([
      request(app)
        .post('/api/jobs')
        .set('Authorization', `Bearer ${authToken}`)
        .send({
          operation: 'evaluate',
          contentId: DEFAULT_CONTENT_ID,
        }),
      request(app)
        .post('/api/jobs')
        .set('Authorization', `Bearer ${authToken}`)
        .send({
          operation: 'evaluate',
          contentId: habitTopic.id,
          profileId: 'habit-formation',
        }),
      request(app)
        .post('/api/jobs')
        .set('Authorization', `Bearer ${authToken}`)
        .send({
          operation: 'recover',
          contentId: decisionTopic.id,
        }),
    ]);

    expect(jobA.status).toBe(202);
    expect(jobB.status).toBe(202);
    expect(jobC.status).toBe(202);
    expect(new Set([jobA.body.id, jobB.body.id, jobC.body.id]).size).toBe(3);

    const [doneA, doneB, doneC] = await Promise.all([
      waitForJobTerminalState(app, authToken, jobA.body.id),
      waitForJobTerminalState(app, authToken, jobB.body.id),
      waitForJobTerminalState(app, authToken, jobC.body.id),
    ]);

    expect(doneA.status).toBe('completed');
    expect(doneA.resultSummary?.profileId).toBe('procrastination');
    expect(doneB.status).toBe('completed');
    expect(doneB.resultSummary?.profileId).toBe('habit-formation');
    expect(doneC.status).toBe('completed');
    expect(doneC.operation).toBe('recover');

    const listPage1 = await request(app)
      .get('/api/jobs?limit=2&offset=0')
      .set('Authorization', `Bearer ${authToken}`);
    expect(listPage1.status).toBe(200);
    expect(listPage1.body.total).toBe(3);
    expect(listPage1.body.jobs).toHaveLength(2);
    expect(listPage1.body.persistence).toBe('in-memory');

    const listPage2 = await request(app)
      .get('/api/jobs?limit=2&offset=2')
      .set('Authorization', `Bearer ${authToken}`);
    expect(listPage2.status).toBe(200);
    expect(listPage2.body.jobs).toHaveLength(1);

    const syncEval = await request(app)
      .post('/api/pipeline/evaluate')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        contentId: DEFAULT_CONTENT_ID,
      });
    expect(syncEval.status).toBe(200);
    expect(syncEval.body.evaluatorVersion).toBe('rule-based-v1');
    expect(syncEval.body.skipped).toBe(4);
  });
});
