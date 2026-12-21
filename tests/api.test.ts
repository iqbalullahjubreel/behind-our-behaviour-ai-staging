import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../server.js';
import { MockTestAuthProvider } from '../src/server/auth.js';
import { loadServerConfig } from '../src/server/config.js';
import { DEFAULT_CONTENT_ID, resetMockStoreForTests } from '../src/server/store.js';
import * as textUtils from '../src/server/textUtils.js';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('Express API integration tests', () => {
  const testConfig = loadServerConfig({ APP_ENV: 'staging', NODE_ENV: 'test' });
  const authProvider = new MockTestAuthProvider();
  const app = createApp({ config: testConfig, registerFallbacks: true, authProvider });
  let authToken = '';

  beforeEach(async () => {
    resetMockStoreForTests();
    authProvider.reset();
    vi.spyOn(textUtils, 'sleep').mockResolvedValue(undefined);
    const loginRes = await request(app)
      .post('/api/auth/login')
      .send({ identityId: 'test-researcher' });
    authToken = loginRes.body.token;
  });

  it('GET /api/health returns staging status without exposing secrets', async () => {
    const res = await request(app).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      ok: true,
      appEnv: 'staging',
      supabaseConfigured: false,
    });
  });

  it('GET /api/state returns seeded queue, papers with evaluations, and concepts', async () => {
    const res = await request(app)
      .get('/api/state')
      .set('Authorization', `Bearer ${authToken}`);
    expect(res.status).toBe(200);
    expect(res.body.activeContentId).toBe(DEFAULT_CONTENT_ID);
    expect(res.body.supabaseConfigured).toBe(false);
    expect(res.body.queue).toHaveLength(1);
    expect(res.body.papers).toHaveLength(4);
    expect(res.body.papers[0].evaluation.screening_status).toBe('pending');
    expect(res.body.relatedConcepts).toContain('emotion_regulation');
  });

  it('POST /api/queue validates input and creates a queued topic', async () => {
    const badRes = await request(app)
      .post('/api/queue')
      .set('Authorization', `Bearer ${authToken}`)
      .send({ topic: '   ' });
    expect(badRes.status).toBe(400);
    expect(badRes.body.error).toBe('Topic is required.');

    const goodRes = await request(app)
      .post('/api/queue')
      .set('Authorization', `Bearer ${authToken}`)
      .send({ topic: 'Habit Loops & Procrastination' });
    expect(goodRes.status).toBe(201);
    expect(goodRes.body.topic).toBe('Habit Loops & Procrastination');
    expect(goodRes.body.status).toBe('queued');

    const stateRes = await request(app)
      .get(`/api/state?contentId=${goodRes.body.id}`)
      .set('Authorization', `Bearer ${authToken}`);
    expect(stateRes.status).toBe(200);
    expect(stateRes.body.activeContentId).toBe(goodRes.body.id);
    expect(stateRes.body.queue).toHaveLength(2);
  });

  it('POST /api/pipeline/* executes mocked collect, enrich, recover, and evaluate flows', async () => {
    const notFoundCollect = await request(app)
      .post('/api/pipeline/collect')
      .set('Authorization', `Bearer ${authToken}`)
      .send({ contentId: 'missing-topic-id' });
    expect(notFoundCollect.status).toBe(404);

    const longRecoveredAbstract =
      'Procrastination is driven by short-term mood repair and task aversiveness rather than poor time estimation alone.';

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith('https://api.openalex.org/works?')) {
        return jsonResponse({
          results: [
            {
              id: 'https://openalex.org/W-api-1',
              doi: 'https://doi.org/10.1000/api-paper-1',
              title: 'Procrastination and Task Aversiveness',
              publication_year: 2024,
              authorships: [{ author: { display_name: 'Dr. Test' } }],
              primary_location: { source: { display_name: 'Behavioural Studies' } },
              abstract_inverted_index: null,
            },
          ],
        });
      }
      if (url.startsWith('https://api.crossref.org/works?')) {
        return jsonResponse({ message: { items: [] } });
      }
      if (url.startsWith('https://api.crossref.org/works/')) {
        if (url.includes('10.1000%2Fapi-paper-1')) {
          return jsonResponse({
            message: {
              title: ['Procrastination and Task Aversiveness'],
              DOI: '10.1000/api-paper-1',
              published: { 'date-parts': [[2024]] },
              abstract: longRecoveredAbstract,
            },
          });
        }
        return new Response('', { status: 404 });
      }
      if (url.startsWith('https://api.openalex.org/works/https://doi.org/')) {
        return new Response('', { status: 404 });
      }
      throw new Error(`Unexpected external fetch URL: ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    const collectRes = await request(app)
      .post('/api/pipeline/collect')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        contentId: DEFAULT_CONTENT_ID,
        searchPhrases: ['procrastination and task aversiveness'],
        resultsPerSearch: 3,
      });
    expect(collectRes.status).toBe(200);
    expect(collectRes.body.totalSaved).toBe(1);

    const enrichRes = await request(app)
      .post('/api/pipeline/enrich')
      .set('Authorization', `Bearer ${authToken}`)
      .send({ contentId: DEFAULT_CONTENT_ID });
    expect(enrichRes.status).toBe(200);
    expect(enrichRes.body.enriched).toBe(1);

    const recoverRes = await request(app)
      .post('/api/pipeline/recover')
      .set('Authorization', `Bearer ${authToken}`)
      .send({ contentId: DEFAULT_CONTENT_ID });
    expect(recoverRes.status).toBe(200);
    expect(recoverRes.body.missingFound).toBe(3);

    const evalRes = await request(app)
      .post('/api/pipeline/evaluate')
      .set('Authorization', `Bearer ${authToken}`)
      .send({ contentId: DEFAULT_CONTENT_ID, reevaluateAll: false });
    expect(evalRes.status).toBe(200);
    expect(evalRes.body.newEvaluations).toBe(5);
    expect(evalRes.body.relevant).toBe(2);
    expect(evalRes.body.uncertain).toBe(3);
  });

  it('returns 404 JSON for unknown /api/* routes', async () => {
    const res = await request(app).get('/api/unknown-endpoint');
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: 'API route not found.' });
  });

  it('exposes topic profiles in /api/state and validates profileId across queue, collect, and evaluate', async () => {
    const stateRes = await request(app)
      .get('/api/state')
      .set('Authorization', `Bearer ${authToken}`);
    expect(stateRes.status).toBe(200);
    expect(stateRes.body.defaultTopicProfileId).toBe('procrastination');
    expect(stateRes.body.topicProfiles.map((p: { id: string }) => p.id)).toEqual([
      'procrastination',
      'social-anxiety',
      'habit-formation',
      'self-sabotage',
      'decision-making',
    ]);

    const invalidQueue = await request(app)
      .post('/api/queue')
      .set('Authorization', `Bearer ${authToken}`)
      .send({ topic: 'Bad Profile Topic', profileId: 'not-a-topic' });
    expect(invalidQueue.status).toBe(400);

    const invalidCollect = await request(app)
      .post('/api/pipeline/collect')
      .set('Authorization', `Bearer ${authToken}`)
      .send({ contentId: DEFAULT_CONTENT_ID, profileId: 'does-not-exist' });
    expect(invalidCollect.status).toBe(400);

    const invalidEval = await request(app)
      .post('/api/pipeline/evaluate')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        contentId: DEFAULT_CONTENT_ID,
        customProfile: { id: '', displayName: '' },
      });
    expect(invalidEval.status).toBe(400);

    const queueRes = await request(app)
      .post('/api/queue')
      .set('Authorization', `Bearer ${authToken}`)
      .send({ topic: 'Social Anxiety Mechanisms', profileId: 'social-anxiety' });
    expect(queueRes.status).toBe(201);
    expect(queueRes.body.topic_profile_id).toBe('social-anxiety');

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith('https://api.openalex.org/works?')) {
        return jsonResponse({
          results: [
            {
              id: 'https://openalex.org/W-sa-api',
              doi: 'https://doi.org/10.1000/sa-api-1',
              title: 'Social Anxiety and Fear of Negative Evaluation in Adolescents',
              publication_year: 2024,
              abstract_inverted_index: {
                Social: [0],
                anxiety: [1],
                involves: [2],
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
                across: [15],
                daily: [16],
                interactions: [17],
              },
            },
          ],
        });
      }
      if (url.startsWith('https://api.crossref.org/works?')) {
        return jsonResponse({ message: { items: [] } });
      }
      throw new Error(`Unexpected URL: ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    const collectRes = await request(app)
      .post('/api/pipeline/collect')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        contentId: queueRes.body.id,
        profileId: 'social-anxiety',
        searchPhrases: ['social anxiety and fear of negative evaluation'],
        resultsPerSearch: 2,
      });
    expect(collectRes.status).toBe(200);
    expect(collectRes.body.profileId).toBe('social-anxiety');
    expect(collectRes.body.totalSaved).toBe(1);

    const evalRes = await request(app)
      .post('/api/pipeline/evaluate')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        contentId: queueRes.body.id,
        profileId: 'social-anxiety',
      });
    expect(evalRes.status).toBe(200);
    expect(evalRes.body.evaluatorVersion).toBe('topic-configurable-v2');
    expect(evalRes.body.profileId).toBe('social-anxiety');
    expect(evalRes.body.relevant).toBe(1);
  });
});
