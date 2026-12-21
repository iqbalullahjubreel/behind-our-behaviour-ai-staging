import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../server.js';
import { MockTestAuthProvider } from '../src/server/auth.js';
import { loadServerConfig } from '../src/server/config.js';
import { BackgroundJob, configureJobSystem, resetJobsForTests } from '../src/server/jobs.js';
import { DEFAULT_CONTENT_ID, resetMockStoreForTests } from '../src/server/store.js';
import * as textUtils from '../src/server/textUtils.js';

async function loginAs(
  app: ReturnType<typeof createApp>,
  identityId: 'test-admin' | 'test-researcher' | 'test-viewer',
): Promise<string> {
  const res = await request(app).post('/api/auth/login').send({ identityId });
  expect(res.status).toBe(200);
  expect(typeof res.body.token).toBe('string');
  return res.body.token as string;
}

async function waitForJobTerminal(
  app: ReturnType<typeof createApp>,
  token: string,
  jobId: string,
): Promise<BackgroundJob> {
  const deadline = Date.now() + 3000;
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

describe('Authentication and RBAC security tests (Stage 1E Part 1)', () => {
  const testConfig = loadServerConfig({ APP_ENV: 'staging', NODE_ENV: 'test' });
  let authProvider: MockTestAuthProvider;
  let app: ReturnType<typeof createApp>;

  beforeEach(() => {
    resetMockStoreForTests();
    resetJobsForTests();
    configureJobSystem({
      baseRetryDelayMs: 10,
      maxRetryDelayMs: 30,
      defaultMaxRetries: 1,
      leaseTimeoutMs: 5000,
    });
    authProvider = new MockTestAuthProvider();
    app = createApp({ config: testConfig, registerFallbacks: true, authProvider });
    vi.spyOn(textUtils, 'sleep').mockResolvedValue(undefined);
  });

  it('keeps /api/health public while rejecting unauthenticated protected API requests with 401', async () => {
    const healthRes = await request(app).get('/api/health');
    expect(healthRes.status).toBe(200);
    expect(healthRes.body).toEqual({
      ok: true,
      appEnv: 'staging',
      supabaseConfigured: false,
    });

    const sessionRes = await request(app).get('/api/auth/session');
    expect(sessionRes.status).toBe(200);
    expect(sessionRes.body.authenticated).toBe(false);
    expect(sessionRes.body.isDevelopmentMock).toBe(true);
    expect(sessionRes.body.availableTestIdentities).toHaveLength(3);

    const protectedRequests = await Promise.all([
      request(app).get('/api/state'),
      request(app).post('/api/queue').send({ topic: 'Unauth Topic' }),
      request(app).post('/api/pipeline/collect').send({ contentId: DEFAULT_CONTENT_ID }),
      request(app).post('/api/pipeline/enrich').send({ contentId: DEFAULT_CONTENT_ID }),
      request(app).post('/api/pipeline/recover').send({ contentId: DEFAULT_CONTENT_ID }),
      request(app).post('/api/pipeline/evaluate').send({ contentId: DEFAULT_CONTENT_ID }),
      request(app).post('/api/jobs').send({ operation: 'evaluate', contentId: DEFAULT_CONTENT_ID }),
      request(app).get('/api/jobs'),
      request(app).get('/api/jobs/some-job-id'),
      request(app).get('/api/admin/users'),
      request(app).patch('/api/admin/users/test-viewer/role').send({ role: 'ADMIN' }),
    ]);

    for (const res of protectedRequests) {
      expect(res.status).toBe(401);
      expect(res.body.code).toBe('MISSING_TOKEN');
    }
  });

  it('rejects invalid, tampered, expired, and revoked tokens with 401', async () => {
    const researcherToken = await loginAs(app, 'test-researcher');

    const validRes = await request(app)
      .get('/api/state')
      .set('Authorization', `Bearer ${researcherToken}`);
    expect(validRes.status).toBe(200);

    // Malformed token
    const malformedRes = await request(app)
      .get('/api/state')
      .set('Authorization', 'Bearer malformed-token-value');
    expect(malformedRes.status).toBe(401);
    expect(malformedRes.body.code).toBe('INVALID_TOKEN');

    // Tampered payload keeping original signature
    const [, originalSig] = researcherToken.split('.');
    const forgedPayload = Buffer.from(
      JSON.stringify({
        jti: 'forged-jti',
        sub: 'test-admin',
        provider: 'development-mock-auth',
        iat: Date.now(),
        exp: Date.now() + 60_000,
      }),
      'utf8',
    ).toString('base64url');
    const tamperedRes = await request(app)
      .get('/api/admin/users')
      .set('Authorization', `Bearer ${forgedPayload}.${originalSig}`);
    expect(tamperedRes.status).toBe(401);
    expect(tamperedRes.body.code).toBe('INVALID_TOKEN');

    // Expired token
    const expired = await authProvider.issueTestToken('test-researcher', { ttlMs: -1000 });
    const expiredStateRes = await request(app)
      .get('/api/state')
      .set('Authorization', `Bearer ${expired.token}`);
    expect(expiredStateRes.status).toBe(401);
    expect(expiredStateRes.body.code).toBe('EXPIRED_TOKEN');

    const expiredSessionRes = await request(app)
      .get('/api/auth/session')
      .set('Authorization', `Bearer ${expired.token}`);
    expect(expiredSessionRes.status).toBe(401);
    expect(expiredSessionRes.body.code).toBe('EXPIRED_TOKEN');

    // Logout revokes token
    const logoutRes = await request(app)
      .post('/api/auth/logout')
      .set('Authorization', `Bearer ${researcherToken}`);
    expect(logoutRes.status).toBe(200);
    expect(logoutRes.body.authenticated).toBe(false);

    const revokedStateRes = await request(app)
      .get('/api/state')
      .set('Authorization', `Bearer ${researcherToken}`);
    expect(revokedStateRes.status).toBe(401);
    expect(revokedStateRes.body.code).toBe('REVOKED_TOKEN');
  });

  it('enforces VIEWER read-only restrictions and returns 403 on write/run/admin routes', async () => {
    const viewerToken = await loginAs(app, 'test-viewer');

    const stateRes = await request(app)
      .get('/api/state')
      .set('Authorization', `Bearer ${viewerToken}`);
    expect(stateRes.status).toBe(200);

    const jobsRes = await request(app)
      .get('/api/jobs')
      .set('Authorization', `Bearer ${viewerToken}`);
    expect(jobsRes.status).toBe(200);

    const forbiddenResponses = await Promise.all([
      request(app)
        .post('/api/queue')
        .set('Authorization', `Bearer ${viewerToken}`)
        .send({ topic: 'Viewer Blocked Topic' }),
      request(app)
        .post('/api/pipeline/collect')
        .set('Authorization', `Bearer ${viewerToken}`)
        .send({ contentId: DEFAULT_CONTENT_ID }),
      request(app)
        .post('/api/pipeline/enrich')
        .set('Authorization', `Bearer ${viewerToken}`)
        .send({ contentId: DEFAULT_CONTENT_ID }),
      request(app)
        .post('/api/pipeline/recover')
        .set('Authorization', `Bearer ${viewerToken}`)
        .send({ contentId: DEFAULT_CONTENT_ID }),
      request(app)
        .post('/api/pipeline/evaluate')
        .set('Authorization', `Bearer ${viewerToken}`)
        .send({ contentId: DEFAULT_CONTENT_ID }),
      request(app)
        .post('/api/jobs')
        .set('Authorization', `Bearer ${viewerToken}`)
        .send({ operation: 'evaluate', contentId: DEFAULT_CONTENT_ID }),
      request(app)
        .get('/api/admin/users')
        .set('Authorization', `Bearer ${viewerToken}`),
      request(app)
        .patch('/api/admin/users/test-viewer/role')
        .set('Authorization', `Bearer ${viewerToken}`)
        .send({ role: 'ADMIN' }),
    ]);

    for (const res of forbiddenResponses) {
      expect(res.status).toBe(403);
      expect(res.body.code).toBe('FORBIDDEN');
    }
  });

  it('allows RESEARCHER research operations while blocking admin endpoints with 403', async () => {
    const researcherToken = await loginAs(app, 'test-researcher');

    const queueRes = await request(app)
      .post('/api/queue')
      .set('Authorization', `Bearer ${researcherToken}`)
      .send({ topic: 'Researcher Authorized Topic', profileId: 'habit-formation' });
    expect(queueRes.status).toBe(201);

    const evalRes = await request(app)
      .post('/api/pipeline/evaluate')
      .set('Authorization', `Bearer ${researcherToken}`)
      .send({ contentId: DEFAULT_CONTENT_ID });
    expect(evalRes.status).toBe(200);

    const adminListRes = await request(app)
      .get('/api/admin/users')
      .set('Authorization', `Bearer ${researcherToken}`);
    expect(adminListRes.status).toBe(403);

    const adminPatchRes = await request(app)
      .patch('/api/admin/users/test-viewer/role')
      .set('Authorization', `Bearer ${researcherToken}`)
      .send({ role: 'ADMIN' });
    expect(adminPatchRes.status).toBe(403);
  });

  it('allows ADMIN user/role management while blocking self-demotion', async () => {
    const adminToken = await loginAs(app, 'test-admin');

    const listRes = await request(app)
      .get('/api/admin/users')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(listRes.status).toBe(200);
    expect(listRes.body.users).toHaveLength(3);
    expect(listRes.body.rolePermissions.ADMIN).toContain('admin:users:manage');

    const promoteRes = await request(app)
      .patch('/api/admin/users/test-viewer/role')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ role: 'RESEARCHER' });
    expect(promoteRes.status).toBe(200);
    expect(promoteRes.body.user.role).toBe('RESEARCHER');

    const selfDemoteRes = await request(app)
      .patch('/api/admin/users/test-admin/role')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ role: 'VIEWER' });
    expect(selfDemoteRes.status).toBe(400);

    const badRoleRes = await request(app)
      .patch('/api/admin/users/test-viewer/role')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ role: 'SUPERUSER' });
    expect(badRoleRes.status).toBe(400);
  });

  it('prevents role escalation and user identity spoofing via request payloads or headers', async () => {
    const escalationLogin = await request(app).post('/api/auth/login').send({
      identityId: 'test-viewer',
      role: 'ADMIN',
    });
    expect(escalationLogin.status).toBe(400);

    const viewerToken = await loginAs(app, 'test-viewer');
    const viewerJobAttempt = await request(app)
      .post('/api/jobs')
      .set('Authorization', `Bearer ${viewerToken}`)
      .set('x-user-role', 'ADMIN')
      .send({
        operation: 'evaluate',
        contentId: DEFAULT_CONTENT_ID,
        role: 'ADMIN',
      });
    expect(viewerJobAttempt.status).toBe(403);

    const researcherToken = await loginAs(app, 'test-researcher');
    const spoofedJobRes = await request(app)
      .post('/api/jobs')
      .set('Authorization', `Bearer ${researcherToken}`)
      .set('x-user-id', 'test-admin')
      .set('x-user-role', 'ADMIN')
      .send({
        operation: 'evaluate',
        contentId: DEFAULT_CONTENT_ID,
        userId: 'test-admin',
        createdBy: { userId: 'test-admin', role: 'ADMIN' },
      });

    expect(spoofedJobRes.status).toBe(202);
    expect(spoofedJobRes.body.createdBy).toEqual({
      userId: 'test-researcher',
      role: 'RESEARCHER',
    });

    const finished = await waitForJobTerminal(app, researcherToken, spoofedJobRes.body.id);
    expect(finished.status).toBe('completed');
  });

  it('completes enqueued background jobs after logout and reflects live role demotions on subsequent requests', async () => {
    const adminToken = await loginAs(app, 'test-admin');
    const researcherToken = await loginAs(app, 'test-researcher');

    const jobStart = await request(app)
      .post('/api/jobs')
      .set('Authorization', `Bearer ${researcherToken}`)
      .send({ operation: 'evaluate', contentId: DEFAULT_CONTENT_ID });
    expect(jobStart.status).toBe(202);

    // Researcher logs out immediately after enqueueing; in-process job still finishes cleanly
    await request(app)
      .post('/api/auth/logout')
      .set('Authorization', `Bearer ${researcherToken}`);

    const finished = await waitForJobTerminal(app, adminToken, jobStart.body.id);
    expect(finished.status).toBe('completed');

    // Fresh token for researcher, then admin demotes researcher -> VIEWER
    const researcherToken2 = await loginAs(app, 'test-researcher');
    const demoteRes = await request(app)
      .patch('/api/admin/users/test-researcher/role')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ role: 'VIEWER' });
    expect(demoteRes.status).toBe(200);

    // Existing token now resolves authoritative VIEWER role -> 403 on write/create
    const blockedRes = await request(app)
      .post('/api/jobs')
      .set('Authorization', `Bearer ${researcherToken2}`)
      .send({ operation: 'recover', contentId: DEFAULT_CONTENT_ID });
    expect(blockedRes.status).toBe(403);
  });
});
