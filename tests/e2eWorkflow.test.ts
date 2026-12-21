import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../server.js';
import { MockTestAuthProvider } from '../src/server/auth.js';
import { loadServerConfig } from '../src/server/config.js';
import { BackgroundJob, configureJobSystem, resetJobsForTests } from '../src/server/jobs.js';
import { resetMockStoreForTests, store } from '../src/server/store.js';
import * as textUtils from '../src/server/textUtils.js';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

async function waitForJobTerminal(
  app: ReturnType<typeof createApp>,
  token: string,
  jobId: string,
  timeoutMs = 3000,
): Promise<BackgroundJob> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const res = await request(app)
      .get(`/api/jobs/${jobId}`)
      .set('Authorization', `Bearer ${token}`);
    if (res.status === 200 && (res.body.status === 'completed' || res.body.status === 'failed')) {
      return res.body as BackgroundJob;
    }
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error(`Timed out waiting for job ${jobId}`);
}

describe('End-to-end research pipeline validation (Stage 1F, offline mocked)', () => {
  const testConfig = loadServerConfig({ APP_ENV: 'staging', NODE_ENV: 'test' });
  const authProvider = new MockTestAuthProvider();
  const app = createApp({ config: testConfig, registerFallbacks: true, authProvider });
  let authToken = '';

  beforeEach(async () => {
    resetMockStoreForTests();
    resetJobsForTests();
    authProvider.reset();
    configureJobSystem({
      baseRetryDelayMs: 10,
      maxRetryDelayMs: 30,
      defaultMaxRetries: 1,
      leaseTimeoutMs: 5000,
    });
    vi.spyOn(textUtils, 'sleep').mockResolvedValue(undefined);
    const loginRes = await request(app)
      .post('/api/auth/login')
      .send({ identityId: 'test-researcher' });
    expect(loginRes.status).toBe(200);
    authToken = loginRes.body.token;
  });

  it('completes queue -> collect -> enrich -> recover -> evaluate and prevents duplicates on re-run', async () => {
    const enrichedAbstract =
      'Social anxiety in university cohorts is strongly linked to fear of negative evaluation, safety behavior reliance, and attentional bias during interactions.';
    const recoveredAbstract =
      'Avoidance behavior and rejection sensitivity perpetuate social anxiety symptoms across interpersonal distress situations unless addressed via cognitive behavioral therapy.';

    // 1. Create a new topic associated with social-anxiety
    const queueRes = await request(app)
      .post('/api/queue')
      .set('Authorization', `Bearer ${authToken}`)
      .send({ topic: 'Social Anxiety End-to-End Study', profileId: 'social-anxiety' });
    expect(queueRes.status).toBe(201);
    const topicId = queueRes.body.id as string;
    expect(queueRes.body.topic_profile_id).toBe('social-anxiety');

    // Mock OpenAlex & Crossref for full lifecycle (no live network calls)
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);

      // Collection: OpenAlex search
      if (url.startsWith('https://api.openalex.org/works?')) {
        if (url.includes('search=Social+Anxiety+Title-Only+Paper')) {
          return jsonResponse({ results: [] });
        }
        return jsonResponse({
          results: [
            {
              id: 'https://openalex.org/W-e2e-1',
              doi: 'https://doi.org/10.1000/e2e-sa-1',
              title: 'Social Anxiety and Fear of Negative Evaluation',
              publication_year: 2024,
              authorships: [{ author: { display_name: 'Dr. Elena Carter' } }],
              primary_location: { source: { display_name: 'Journal of Social Behaviour' } },
              type: 'article',
              cited_by_count: 19,
              abstract_inverted_index: {
                Social: [0],
                anxiety: [1],
                reflects: [2],
                fear: [3],
                of: [4],
                negative: [5],
                evaluation: [6],
                safety: [7],
                behavior: [8],
                attentional: [9],
                bias: [10],
                and: [11],
                emotion: [12],
                regulation: [13],
                difficulties: [14],
              },
            },
            {
              // Missing abstract WITH DOI (to be filled by Enrich)
              id: 'https://openalex.org/W-e2e-2',
              doi: 'https://doi.org/10.1000/E2E-SA-2.',
              title: 'Social Anxiety and Attentional Bias Without Abstract',
              publication_year: 2023,
              authorships: [],
              primary_location: { source: { display_name: null } },
              abstract_inverted_index: null,
            },
            {
              // Excluded non-human term (should be filtered out during collect)
              id: 'https://openalex.org/W-e2e-excluded',
              doi: 'https://doi.org/10.1000/e2e-rodent',
              title: 'Social Anxiety in a Rodent Model',
              publication_year: 2024,
              abstract_inverted_index: { rodent: [0], model: [1] },
            },
          ],
        });
      }

      // Collection + Recovery: Crossref search
      if (url.startsWith('https://api.crossref.org/works?')) {
        if (url.includes('query.bibliographic=Social+Anxiety+Title-Only+Paper')) {
          return jsonResponse({
            message: {
              items: [
                {
                  title: ['Social Anxiety Title-Only Paper'],
                  'published-online': { 'date-parts': [[2022]] },
                  abstract: `<jats:p>${recoveredAbstract}</jats:p>`,
                },
              ],
            },
          });
        }
        return jsonResponse({
          message: {
            items: [
              // Same paper as OpenAlex (case + prefix + trailing dot variant) -> must deduplicate!
              {
                DOI: 'https://dx.doi.org/10.1000/E2E-SA-1.',
                title: ['Social Anxiety and Fear of Negative Evaluation'],
                URL: 'https://example.org/alternate-link-sa-1',
              },
              {
                // No DOI -> abstract recovery by exact title + year
                title: ['Social Anxiety Title-Only Paper'],
                author: [{ given: 'Marcus', family: 'Lee' }],
                published: { 'date-parts': [[2022]] },
                'container-title': ['Interpersonal Psychology'],
                URL: 'https://example.org/title-only-sa-3',
              },
            ],
          },
        });
      }

      // Enrichment: Crossref DOI lookup for e2e-sa-2
      if (url === 'https://api.crossref.org/works/10.1000%2Fe2e-sa-2') {
        return jsonResponse({
          message: {
            DOI: '10.1000/e2e-sa-2',
            title: ['Social Anxiety and Attentional Bias Without Abstract'],
            author: [{ given: 'Priya', family: 'Nair' }],
            published: { 'date-parts': [[2023]] },
            'container-title': ['Clinical Behaviour Review'],
            abstract: `<jats:p>${enrichedAbstract}</jats:p>`,
          },
        });
      }

      throw new Error(`Unexpected external fetch URL: ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    // 2. Collect
    const collectRes = await request(app)
      .post('/api/pipeline/collect')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        contentId: topicId,
        profileId: 'social-anxiety',
        searchPhrases: ['social anxiety and fear of negative evaluation'],
        resultsPerSearch: 5,
      });
    expect(collectRes.status).toBe(200);
    expect(collectRes.body.profileId).toBe('social-anxiety');
    expect(collectRes.body.openalexChecked).toBe(3);
    expect(collectRes.body.openalexSaved).toBe(2);
    expect(collectRes.body.crossrefChecked).toBe(2);
    expect(collectRes.body.crossrefSaved).toBe(1);
    expect(collectRes.body.totalSaved).toBe(3);
    expect(collectRes.body.skippedDuplicates).toBe(1);
    expect(collectRes.body.uniqueDois).toBe(2);
    expect(collectRes.body.providerErrors).toEqual([]);

    // Confirm state before enrichment/recovery
    const stateAfterCollect = await request(app)
      .get(`/api/state?contentId=${topicId}`)
      .set('Authorization', `Bearer ${authToken}`);
    expect(stateAfterCollect.status).toBe(200);
    expect(stateAfterCollect.body.sources).toHaveLength(3);
    expect(stateAfterCollect.body.papers).toHaveLength(3);
    expect(
      stateAfterCollect.body.papers.filter((p: { abstract: string | null }) => !p.abstract).length,
    ).toBe(2);
    for (const s of stateAfterCollect.body.sources) {
      expect(s.source_metadata.topic_profile_id).toBe('social-anxiety');
    }

    // 3. Enrich (1 with DOI enriched, 1 without DOI skipped)
    const enrichRes = await request(app)
      .post('/api/pipeline/enrich')
      .set('Authorization', `Bearer ${authToken}`)
      .send({ contentId: topicId });
    expect(enrichRes.status).toBe(200);
    expect(enrichRes.body).toMatchObject({
      totalMissing: 2,
      enriched: 1,
      failed: 0,
      noDoi: 1,
    });

    // 4. Recover (1 remaining no-DOI paper recovered by exact title + year)
    const recoverRes = await request(app)
      .post('/api/pipeline/recover')
      .set('Authorization', `Bearer ${authToken}`)
      .send({ contentId: topicId });
    expect(recoverRes.status).toBe(200);
    expect(recoverRes.body).toMatchObject({
      missingFound: 1,
      recovered: 1,
      failed: 0,
    });

    // 5. Evaluate using topic-configurable-v2
    const evalRes = await request(app)
      .post('/api/pipeline/evaluate')
      .set('Authorization', `Bearer ${authToken}`)
      .send({ contentId: topicId, profileId: 'social-anxiety' });
    expect(evalRes.status).toBe(200);
    expect(evalRes.body).toMatchObject({
      evaluatorVersion: 'topic-configurable-v2',
      profileId: 'social-anxiety',
      newEvaluations: 3,
      relevant: 3,
      uncertain: 0,
      irrelevant: 0,
      skipped: 0,
    });

    // Verify metadata and evaluations preserved accurately
    const finalState = await request(app)
      .get(`/api/state?contentId=${topicId}`)
      .set('Authorization', `Bearer ${authToken}`);
    expect(finalState.status).toBe(200);
    expect(finalState.body.sources).toHaveLength(3);
    expect(finalState.body.papers).toHaveLength(3);

    const enrichedPaper = finalState.body.papers.find(
      (p: { doi: string | null }) => p.doi === '10.1000/e2e-sa-2',
    );
    expect(enrichedPaper.abstract).toBe(enrichedAbstract);
    expect(enrichedPaper.authors).toEqual(['Priya Nair']);
    expect(enrichedPaper.publication_name).toBe('Clinical Behaviour Review');
    expect(enrichedPaper.metadata.topic_profile_id).toBe('social-anxiety');
    expect(enrichedPaper.metadata.enrichment.provider).toBe('Crossref');
    expect(enrichedPaper.evaluation.evaluator_version).toBe('topic-configurable-v2');
    expect(enrichedPaper.evaluation.screening_status).toBe('relevant');

    const recoveredPaper = finalState.body.papers.find(
      (p: { title: string }) => p.title === 'Social Anxiety Title-Only Paper',
    );
    expect(recoveredPaper.abstract).toBe(recoveredAbstract);
    expect(recoveredPaper.metadata.topic_profile_id).toBe('social-anxiety');
    expect(recoveredPaper.metadata.abstract_recovery).toMatchObject({
      provider: 'crossref',
      match_method: 'exact_title',
    });

    // 6. Re-run collect and evaluate — must NOT duplicate sources/papers or destroy existing data
    const reCollectRes = await request(app)
      .post('/api/pipeline/collect')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        contentId: topicId,
        profileId: 'social-anxiety',
        searchPhrases: ['social anxiety and fear of negative evaluation'],
        resultsPerSearch: 5,
      });
    expect(reCollectRes.status).toBe(200);
    expect(reCollectRes.body.totalSaved).toBe(0);
    expect(reCollectRes.body.skippedDuplicates).toBe(4);

    const reEvalRes = await request(app)
      .post('/api/pipeline/evaluate')
      .set('Authorization', `Bearer ${authToken}`)
      .send({ contentId: topicId, profileId: 'social-anxiety', reevaluateAll: false });
    expect(reEvalRes.status).toBe(200);
    expect(reEvalRes.body.newEvaluations).toBe(0);
    expect(reEvalRes.body.skipped).toBe(3);

    const stateAfterRerun = await request(app)
      .get(`/api/state?contentId=${topicId}`)
      .set('Authorization', `Bearer ${authToken}`);
    expect(stateAfterRerun.body.sources).toHaveLength(3);
    expect(stateAfterRerun.body.papers).toHaveLength(3);
    const enrichedAfterRerun = stateAfterRerun.body.papers.find(
      (p: { doi: string | null }) => p.doi === '10.1000/e2e-sa-2',
    );
    expect(enrichedAfterRerun.abstract).toBe(enrichedAbstract);
    expect(enrichedAfterRerun.metadata.enrichment.provider).toBe('Crossref');
  });

  it('handles partial provider failure and total provider failure without losing existing data', async () => {
    const queueRes = await request(app)
      .post('/api/queue')
      .set('Authorization', `Bearer ${authToken}`)
      .send({ topic: 'Provider Resilience Topic', profileId: 'habit-formation' });
    const topicId = queueRes.body.id as string;

    // Scenario A: OpenAlex unavailable (503), Crossref succeeds
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.startsWith('https://api.openalex.org/')) {
          return new Response('OpenAlex unavailable', { status: 503 });
        }
        return jsonResponse({
          message: {
            items: [
              {
                DOI: '10.1000/habit-fallback-1',
                title: ['Habit Formation Through Contextual Cues'],
                published: { 'date-parts': [[2024]] },
                abstract:
                  'Habit formation is supported by behavioral automaticity, context cues, and repeated reward learning over time.',
              },
            ],
          },
        });
      }),
    );

    const partialRes = await request(app)
      .post('/api/pipeline/collect')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        contentId: topicId,
        profileId: 'habit-formation',
        searchPhrases: ['habit formation and contextual cues'],
        resultsPerSearch: 2,
      });
    expect(partialRes.status).toBe(200);
    expect(partialRes.body.totalSaved).toBe(1);
    expect(partialRes.body.crossrefSaved).toBe(1);
    expect(partialRes.body.openalexSaved).toBe(0);
    expect(partialRes.body.providerErrors).toHaveLength(1);
    expect(partialRes.body.providerErrors[0]).toContain('OpenAlex');
    expect(partialRes.body.notes).toContain('Provider warnings:');

    // Evaluate the collected paper before simulating total outage
    const evalRes = await request(app)
      .post('/api/pipeline/evaluate')
      .set('Authorization', `Bearer ${authToken}`)
      .send({ contentId: topicId, profileId: 'habit-formation' });
    expect(evalRes.status).toBe(200);
    expect(evalRes.body.relevant).toBe(1);

    // Scenario B: Both providers unavailable (503)
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('Provider outage', { status: 503 })),
    );

    const failRes = await request(app)
      .post('/api/pipeline/collect')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        contentId: topicId,
        profileId: 'habit-formation',
        searchPhrases: ['habit formation'],
        resultsPerSearch: 2,
      });
    expect(failRes.status).toBe(500);
    expect(failRes.body.error).toContain('Both research providers failed');

    // Topic is marked failed with error_message, while existing collected paper and evaluation remain intact
    const stateAfterFail = await request(app)
      .get(`/api/state?contentId=${topicId}`)
      .set('Authorization', `Bearer ${authToken}`);
    const queueItem = stateAfterFail.body.queue.find((q: { id: string }) => q.id === topicId);
    expect(queueItem.status).toBe('failed');
    expect(queueItem.error_message).toContain('Both research providers failed');
    expect(stateAfterFail.body.sources).toHaveLength(1);
    expect(stateAfterFail.body.papers).toHaveLength(1);
    expect(stateAfterFail.body.papers[0].evaluation.screening_status).toBe('relevant');
  });

  it('matches normalized DOI variants during abstract recovery and surfaces partial job warnings', async () => {
    const topic = await store.createQueueTopic('Normalized DOI Recovery Topic', 'decision-making');
    const longAbstract =
      'Decision making under uncertainty involves cognitive bias, heuristics, loss aversion, and dual-process reasoning across real-world choices.';

    await store.saveSource({
      content_id: topic.id,
      source_provider: 'openalex',
      source_type: 'academic',
      title: 'Decision Making Under Risk',
      authors: ['D. Analyst'],
      publication_year: 2024,
      publication_name: 'Judgment Review',
      doi: '10.1000/decision-1',
      source_url: 'https://doi.org/10.1000/decision-1',
      evidence_note: 'test',
      source_metadata: { topic_profile_id: 'decision-making', abstract: null },
    });

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url === 'https://api.crossref.org/works/10.1000%2Fdecision-1') {
          return jsonResponse({
            message: {
              title: ['Decision Making Under Risk'],
              // Returned with full URL prefix, uppercase, and trailing dot
              DOI: 'https://dx.doi.org/10.1000/DECISION-1.',
              published: { 'date-parts': [[2024]] },
              abstract: longAbstract,
            },
          });
        }
        if (url.startsWith('https://api.openalex.org/')) {
          return new Response('OpenAlex down', { status: 503 });
        }
        if (url.startsWith('https://api.crossref.org/works?')) {
          return jsonResponse({
            message: {
              items: [
                {
                  DOI: '10.1000/decision-1',
                  title: ['Decision Making Under Risk'],
                },
              ],
            },
          });
        }
        throw new Error(`Unexpected URL: ${url}`);
      }),
    );

    const recoverRes = await request(app)
      .post('/api/pipeline/recover')
      .set('Authorization', `Bearer ${authToken}`)
      .send({ contentId: topic.id });
    expect(recoverRes.status).toBe(200);
    expect(recoverRes.body.recovered).toBe(1);

    // Queue collect job where OpenAlex fails (503) and Crossref returns existing DOI
    const jobStart = await request(app)
      .post('/api/jobs')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        operation: 'collect',
        contentId: topic.id,
        profileId: 'decision-making',
        searchPhrases: ['decision making under risk'],
      });
    expect(jobStart.status).toBe(202);
    const done = await waitForJobTerminal(app, authToken, jobStart.body.id);
    expect(done.status).toBe('completed');
    expect(done.resultSummary?.totalSaved).toBe(0);
    expect(done.resultSummary?.skippedDuplicates).toBe(1);
    expect((done.resultSummary?.providerErrors as string[])).toHaveLength(1);
  });
});
