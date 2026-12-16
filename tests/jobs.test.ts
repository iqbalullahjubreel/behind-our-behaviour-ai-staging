import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../server.js';
import { loadServerConfig } from '../src/server/config.js';
import {
  BackgroundJob,
  getBackgroundJob,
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
  jobId: string,
  timeoutMs = 3000,
): Promise<BackgroundJob> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const res = await request(app).get(`/api/jobs/${jobId}`);
    if (res.status === 200 && (res.body.status === 'completed' || res.body.status === 'failed')) {
      return res.body as BackgroundJob;
    }
    await new Promise((r) => setTimeout(r, 15));
  }
  throw new Error(`Timed out waiting for job ${jobId} to finish`);
}

describe('Background job system (Stage 1D Part 1)', () => {
  const testConfig = loadServerConfig({ APP_ENV: 'staging', NODE_ENV: 'test' });
  const app = createApp({ config: testConfig, registerFallbacks: true });

  beforeEach(() => {
    resetMockStoreForTests();
    resetJobsForTests();
    vi.spyOn(textUtils, 'sleep').mockResolvedValue(undefined);
  });

  it('creates jobs asynchronously and immediately returns HTTP 202 with queued status', async () => {
    const res = await request(app).post('/api/jobs').send({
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
    expect(res.body.progress).toMatchObject({
      stage: 'queued',
      percent: 0,
    });
    expect(res.body.createdAt).toBeTruthy();
    expect(res.body.startedAt).toBeNull();
    expect(res.body.completedAt).toBeNull();

    const finished = await waitForJobTerminalState(app, res.body.id);
    expect(finished.status).toBe('completed');
    expect(finished.startedAt).toBeTruthy();
    expect(finished.completedAt).toBeTruthy();
    expect(finished.progress.percent).toBe(100);
    expect(finished.progress.stage).toBe('completed');
    expect(finished.resultSummary).toMatchObject({
      evaluatorVersion: 'rule-based-v1',
      profileId: 'procrastination',
      newEvaluations: 4,
    });
  });

  it('executes collect, enrich, recover, and evaluate jobs using mocked providers and records progress updates', async () => {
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

    // 1. Collect job
    const collectStart = await request(app).post('/api/jobs').send({
      operation: 'collect',
      contentId: topic.id,
      profileId: 'social-anxiety',
      searchPhrases: ['social anxiety and fear of negative evaluation'],
      resultsPerSearch: 2,
    });
    expect(collectStart.status).toBe(202);
    const collectDone = await waitForJobTerminalState(app, collectStart.body.id);
    expect(collectDone.status).toBe('completed');
    expect(collectDone.resultSummary).toMatchObject({
      profileId: 'social-anxiety',
      totalSaved: 1,
    });

    // 2. Enrich job
    const enrichStart = await request(app).post('/api/jobs').send({
      operation: 'enrich',
      contentId: topic.id,
    });
    expect(enrichStart.status).toBe(202);
    const enrichDone = await waitForJobTerminalState(app, enrichStart.body.id);
    expect(enrichDone.status).toBe('completed');
    expect(enrichDone.resultSummary).toMatchObject({
      totalMissing: 1,
      enriched: 1,
    });

    // 3. Recover job (already enriched, 0 missing)
    const recoverStart = await request(app).post('/api/jobs').send({
      operation: 'recover',
      contentId: topic.id,
    });
    expect(recoverStart.status).toBe(202);
    const recoverDone = await waitForJobTerminalState(app, recoverStart.body.id);
    expect(recoverDone.status).toBe('completed');
    expect(recoverDone.resultSummary).toMatchObject({
      missingFound: 0,
      recovered: 0,
    });

    // 4. Evaluate job with topic-configurable-v2
    const evalStart = await request(app).post('/api/jobs').send({
      operation: 'evaluate',
      contentId: topic.id,
      profileId: 'social-anxiety',
    });
    expect(evalStart.status).toBe(202);
    expect(evalStart.body.evaluatorVersion).toBe('topic-configurable-v2');
    const evalDone = await waitForJobTerminalState(app, evalStart.body.id);
    expect(evalDone.status).toBe('completed');
    expect(evalDone.progress.stage).toBe('completed');
    expect(evalDone.progress.percent).toBe(100);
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

    const startRes = await request(app).post('/api/jobs').send({
      operation: 'collect',
      contentId: DEFAULT_CONTENT_ID,
      searchPhrases: ['procrastination'],
      resultsPerSearch: 1,
    });
    expect(startRes.status).toBe(202);

    // Wait briefly for job to enter running/collecting_openalex stage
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
    expect(snapshot?.startedAt).toBeTruthy();
    expect(snapshot?.completedAt).toBeNull();

    releaseFetch();
    const done = await waitForJobTerminalState(app, startRes.body.id);
    expect(done.status).toBe('completed');
    expect(done.progress.percent).toBe(100);
  });

  it('marks failed jobs cleanly with error details and completion timestamp', async () => {
    const startRes = await request(app).post('/api/jobs').send({
      operation: 'collect',
      contentId: 'missing-content-id',
      profileId: 'habit-formation',
    });
    expect(startRes.status).toBe(202);

    const failed = await waitForJobTerminalState(app, startRes.body.id);
    expect(failed.status).toBe('failed');
    expect(failed.error).toContain('No matching queued topic found');
    expect(failed.progress.stage).toBe('failed');
    expect(failed.startedAt).toBeTruthy();
    expect(failed.completedAt).toBeTruthy();
    expect(failed.resultSummary).toBeNull();
  });

  it('validates requests with HTTP 400 and returns HTTP 404 for unknown job IDs', async () => {
    const badOp = await request(app).post('/api/jobs').send({ operation: 'publish' });
    expect(badOp.status).toBe(400);

    const badProfile = await request(app).post('/api/jobs').send({
      operation: 'evaluate',
      profileId: 'non-existent-profile',
    });
    expect(badProfile.status).toBe(400);

    const badVersion = await request(app).post('/api/jobs').send({
      operation: 'evaluate',
      evaluatorVersion: 'rule-based-v99',
    });
    expect(badVersion.status).toBe(400);

    const badLimit = await request(app).get('/api/jobs?limit=500');
    expect(badLimit.status).toBe(400);

    const badStatus = await request(app).get('/api/jobs?status=bogus');
    expect(badStatus.status).toBe(400);

    const notFound = await request(app).get('/api/jobs/does-not-exist');
    expect(notFound.status).toBe(404);
    expect(notFound.body).toEqual({ error: 'Job not found.' });
  });

  it('supports multiple independent jobs, paginated listing, and synchronous API compatibility', async () => {
    const habitTopic = await store.createQueueTopic('Habit Automaticity Study', 'habit-formation');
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
      request(app).post('/api/jobs').send({
        operation: 'evaluate',
        contentId: DEFAULT_CONTENT_ID,
      }),
      request(app).post('/api/jobs').send({
        operation: 'evaluate',
        contentId: habitTopic.id,
        profileId: 'habit-formation',
      }),
      request(app).post('/api/jobs').send({
        operation: 'recover',
        contentId: habitTopic.id,
      }),
    ]);

    expect(jobA.status).toBe(202);
    expect(jobB.status).toBe(202);
    expect(jobC.status).toBe(202);
    expect(new Set([jobA.body.id, jobB.body.id, jobC.body.id]).size).toBe(3);

    const [doneA, doneB, doneC] = await Promise.all([
      waitForJobTerminalState(app, jobA.body.id),
      waitForJobTerminalState(app, jobB.body.id),
      waitForJobTerminalState(app, jobC.body.id),
    ]);

    expect(doneA.status).toBe('completed');
    expect(doneA.resultSummary?.profileId).toBe('procrastination');
    expect(doneB.status).toBe('completed');
    expect(doneB.resultSummary?.profileId).toBe('habit-formation');
    expect(doneC.status).toBe('completed');
    expect(doneC.operation).toBe('recover');

    const listPage1 = await request(app).get('/api/jobs?limit=2&offset=0');
    expect(listPage1.status).toBe(200);
    expect(listPage1.body.total).toBe(3);
    expect(listPage1.body.jobs).toHaveLength(2);
    expect(listPage1.body.persistence).toBe('in-memory');

    const listPage2 = await request(app).get('/api/jobs?limit=2&offset=2');
    expect(listPage2.status).toBe(200);
    expect(listPage2.body.jobs).toHaveLength(1);

    // Verify synchronous pipeline endpoint still operates unchanged
    const syncEval = await request(app).post('/api/pipeline/evaluate').send({
      contentId: DEFAULT_CONTENT_ID,
    });
    expect(syncEval.status).toBe(200);
    expect(syncEval.body.evaluatorVersion).toBe('rule-based-v1');
    expect(syncEval.body.skipped).toBe(4);
  });
});
