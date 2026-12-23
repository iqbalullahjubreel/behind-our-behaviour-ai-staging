import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../server.js';
import { MockTestAuthProvider } from '../src/server/auth.js';
import {
  assertSafeEnvironmentConfig,
  loadServerConfig,
  validateStagingMediaBucketName,
} from '../src/server/config.js';
import {
  JobConflictError,
  enqueueBackgroundJobDurable,
  resetJobsForTests,
} from '../src/server/jobs.js';
import { clearLogsForTests, listLogs } from '../src/server/logger.js';
import {
  LocalFsMediaStorageProvider,
  SupabaseMediaStorageProvider,
  buildRenderArtifactObjectKey,
  buildVisualAssetObjectKey,
  getMediaStorageStatus,
  setMediaStorageProviderForTests,
  validateObjectKey,
} from '../src/server/mediaStorage.js';
import {
  InMemoryStorageRepository,
  SupabaseStorageRepository,
  flushPendingRepositoryWrites,
  getStorageStatus,
  resetWriteHealthForTests,
  setStorageRepositoryForTests,
  trackRepositoryWrite,
} from '../src/server/repository.js';
import {
  createWorkflowScheduleDurable,
  deleteWorkflowScheduleDurable,
  enqueueWorkflowRun,
  listWorkflowSchedules,
  resetSchedulerForTests,
  updateWorkflowScheduleDurable,
} from '../src/server/scheduler.js';
import {
  readVisualAssetBuffer,
  resetVisualAssetLibraryForTests,
  saveVisualAssetToLibrary,
} from '../src/server/visualAssets.js';

const ORIGINAL_ENV = { ...process.env };

function restoreEnv() {
  for (const key of Object.keys(process.env)) {
    if (!(key in ORIGINAL_ENV)) {
      delete process.env[key];
    }
  }
  Object.assign(process.env, ORIGINAL_ENV);
}

async function createAdminToken(app: ReturnType<typeof createApp>) {
  const loginRes = await request(app)
    .post('/api/auth/login')
    .send({ identityId: 'test-admin' });
  if (loginRes.status !== 200) {
    throw new Error(`Expected login 200, got ${loginRes.status}`);
  }
  return loginRes.body.token as string;
}

describe('Stage 2A.1 — storage concurrency, RPC security, media durability, and write reliability', () => {
  beforeEach(() => {
    restoreEnv();
    process.env.APP_ENV = 'staging';
    delete process.env.SUPABASE_URL;
    delete process.env.SUPABASE_SECRET_KEY;
    delete process.env.STAGING_MEDIA_BUCKET;
    assertSafeEnvironmentConfig();
    setStorageRepositoryForTests(null);
    setMediaStorageProviderForTests(null);
    resetJobsForTests();
    resetSchedulerForTests();
    resetWriteHealthForTests();
    clearLogsForTests();
  });

  afterEach(async () => {
    setStorageRepositoryForTests(null);
    setMediaStorageProviderForTests(null);
    resetJobsForTests();
    resetSchedulerForTests();
    resetWriteHealthForTests();
    clearLogsForTests();
    await resetVisualAssetLibraryForTests();
    restoreEnv();
    assertSafeEnvironmentConfig();
  });

  describe('1. Atomic distributed locks & concurrent workers', () => {
    it('allows only one worker to acquire a contended lock and returns the actual owner', async () => {
      const repo = new InMemoryStorageRepository();
      const [resA, resB] = await Promise.all([
        repo.acquireLocks('job-alpha', ['content:c1', 'stage:c1:evaluate'], null, 1_000),
        repo.acquireLocks('job-beta', ['content:c1', 'stage:c1:evaluate'], null, 1_000),
      ]);

      const winners = [resA, resB].filter((r) => r.ok);
      const losers = [resA, resB].filter((r) => !r.ok);
      expect(winners).toHaveLength(1);
      expect(losers).toHaveLength(1);

      const winnerId = resA.ok ? 'job-alpha' : 'job-beta';
      const loser = losers[0] as { ok: false; lockKey: string; ownerJobId: string };
      expect(loser.lockKey).toBe('content:c1');
      expect(loser.ownerJobId).toBe(winnerId);
    });

    it('never writes partial locks when a secondary key conflicts', async () => {
      const repo = new InMemoryStorageRepository();
      const first = await repo.acquireLocks('job-1', ['lock:shared'], null, 1_000);
      expect(first).toEqual({ ok: true });

      const second = await repo.acquireLocks('job-2', ['lock:unique', 'lock:shared'], null, 1_000);
      expect(second).toEqual({ ok: false, lockKey: 'lock:shared', ownerJobId: 'job-1' });

      const locks = await repo.listJobLocks();
      expect(locks.map((l) => `${l.key}:${l.ownerJobId}`)).toEqual(['lock:shared:job-1']);
    });

    it('reclaims expired locks cleanly while refusing takeover of live locks', async () => {
      const repo = new InMemoryStorageRepository();
      const now = Date.parse('2026-12-22T12:00:00.000Z');
      const expiredIso = new Date(now - 5_000).toISOString();
      const futureIso = new Date(now + 60_000).toISOString();

      await repo.acquireLocks('job-old', ['content:c9'], expiredIso, now - 10_000);
      const takeover = await repo.acquireLocks('job-new', ['content:c9'], futureIso, now);
      expect(takeover).toEqual({ ok: true });

      const blocked = await repo.acquireLocks('job-third', ['content:c9'], futureIso, now + 1_000);
      expect(blocked).toEqual({ ok: false, lockKey: 'content:c9', ownerJobId: 'job-new' });
    });

    it('prevents inconsistent job/lock ownership during claimJobForExecution', async () => {
      const repo = new InMemoryStorageRepository();
      const now = Date.parse('2026-12-22T12:00:00.000Z');
      const futureIso = new Date(now + 60_000).toISOString();

      await repo.saveJob({
        id: 'job-queued',
        jobKey: 'c1:evaluate:default:v1',
        contentId: 'c1',
        operation: 'evaluate',
        profileId: 'procrastination',
        evaluatorVersion: 'rule-based-v1',
        createdBy: null,
        status: 'queued',
        progress: { stage: 'queued', percent: 0, message: 'Queued', updatedAt: new Date(now).toISOString() },
        retryCount: 0,
        maxRetries: 1,
        nextRetryAt: null,
        lastError: null,
        lockStatus: 'released',
        lockKeys: ['content:c1', 'stage:c1:evaluate'],
        leaseExpiresAt: null,
        recoveredAt: null,
        resultSummary: null,
        error: null,
        createdAt: new Date(now).toISOString(),
        startedAt: null,
        completedAt: null,
      });

      // Foreign worker holds one of the job's required locks
      await repo.acquireLocks('job-foreign', ['content:c1'], futureIso, now);

      const claimedWhileBlocked = await repo.claimJobForExecution('job-queued', futureIso, now);
      expect(claimedWhileBlocked).toBe(false);
      expect((await repo.getJob('job-queued'))?.status).toBe('queued');

      // Once released, claiming atomically acquires locks AND transitions job to running
      await repo.releaseLocksForJob('job-foreign');
      const [claim1, claim2] = await Promise.all([
        repo.claimJobForExecution('job-queued', futureIso, now),
        repo.claimJobForExecution('job-queued', futureIso, now),
      ]);
      expect([claim1, claim2].filter(Boolean)).toHaveLength(1);
      expect((await repo.getJob('job-queued'))?.status).toBe('running');
      const locks = await repo.listJobLocks();
      expect(locks.every((l) => l.ownerJobId === 'job-queued')).toBe(true);
      expect(locks).toHaveLength(2);
    });

    it('uses atomic rpc/acquire_job_locks and rpc/claim_and_lock_background_job in SupabaseStorageRepository', async () => {
      process.env.SUPABASE_URL = 'http://localhost:54321';
      process.env.SUPABASE_SECRET_KEY = 'super-secret-staging-key';
      process.env.STAGING_SUPABASE_VERIFIED = 'true';
      process.env.STAGING_SUPABASE_TARGET_ENV = 'staging';
      process.env.STAGING_SUPABASE_ALLOWED_HOST = 'localhost';
      assertSafeEnvironmentConfig();

      const calls: Array<{ url: string; method: string; body: unknown }> = [];
      const heldLocks = new Map<string, string>();

      const mockFetch = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method || 'GET';
        const body = init?.body ? JSON.parse(String(init.body)) : undefined;
        calls.push({ url, method, body });

        if (url.includes('/rest/v1/rpc/acquire_job_locks')) {
          const reqBody = body as { p_owner_job_id: string; p_lock_keys: string[] };
          for (const k of reqBody.p_lock_keys) {
            const owner = heldLocks.get(k);
            if (owner && owner !== reqBody.p_owner_job_id) {
              return new Response(
                JSON.stringify([{ ok: false, lock_key: k, owner_job_id: owner }]),
                { status: 200, headers: { 'Content-Type': 'application/json' } },
              );
            }
          }
          for (const k of reqBody.p_lock_keys) {
            heldLocks.set(k, reqBody.p_owner_job_id);
          }
          return new Response(
            JSON.stringify([{ ok: true, lock_key: null, owner_job_id: reqBody.p_owner_job_id }]),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }

        if (url.includes('/rest/v1/background_jobs') && method === 'GET') {
          return new Response(
            JSON.stringify([
              {
                payload: {
                  id: 'job-s1',
                  lockKeys: ['stage:c1:evaluate', 'content:c1'],
                },
              },
            ]),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }

        if (url.includes('/rest/v1/rpc/claim_and_lock_background_job')) {
          const reqBody = body as { p_job_id: string; p_lock_keys: string[] };
          expect(reqBody.p_lock_keys).toEqual(['content:c1', 'stage:c1:evaluate']);
          return new Response(
            JSON.stringify([
              { claimed: true, conflict_lock_key: null, conflict_owner_job_id: null },
            ]),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }

        return new Response('[]', { status: 200 });
      });

      const originalFetch = globalThis.fetch;
      globalThis.fetch = mockFetch as typeof fetch;
      try {
        const repo = new SupabaseStorageRepository();
        const [first, second] = await Promise.all([
          repo.acquireLocks('job-a', ['stage:c1:evaluate', 'content:c1'], null),
          repo.acquireLocks('job-b', ['content:c1', 'stage:c1:evaluate'], null),
        ]);

        // Must never fall back to non-atomic GET/POST on job_locks table
        expect(calls.some((c) => c.url.includes('/rest/v1/job_locks'))).toBe(false);
        expect(calls.filter((c) => c.url.includes('/rpc/acquire_job_locks'))).toHaveLength(2);
        expect(first).toEqual({ ok: true });
        expect(second).toEqual({
          ok: false,
          lockKey: 'content:c1',
          ownerJobId: 'job-a',
        });

        const claimed = await repo.claimJobForExecution('job-s1', new Date(Date.now() + 30_000).toISOString());
        expect(claimed).toBe(true);
        expect(calls.some((c) => c.url.includes('/rpc/claim_and_lock_background_job'))).toBe(true);
      } finally {
        globalThis.fetch = originalFetch;
      }
    });

    it('rejects duplicate concurrent enqueueBackgroundJobDurable calls with real conflicting owner', async () => {
      const results = await Promise.allSettled([
        enqueueBackgroundJobDurable({ operation: 'evaluate', contentId: 'c-race' }),
        enqueueBackgroundJobDurable({ operation: 'evaluate', contentId: 'c-race' }),
      ]);

      const fulfilled = results.filter((r) => r.status === 'fulfilled');
      const rejected = results.filter((r) => r.status === 'rejected');
      expect(fulfilled).toHaveLength(1);
      expect(rejected).toHaveLength(1);

      const winnerId = (fulfilled[0] as PromiseFulfilledResult<{ id: string }>).value.id;
      const err = (rejected[0] as PromiseRejectedResult).reason;
      expect(err).toBeInstanceOf(JobConflictError);
      expect((err as JobConflictError).conflictingJobId).toBe(winnerId);
    });
  });

  describe('2. SQL migration SECURITY DEFINER hardening', () => {
    it('enforces safe search_path, revokes public/anon/authenticated, and grants service_role only for every SECURITY DEFINER function', async () => {
      const migrationsDir = path.resolve(process.cwd(), 'supabase/migrations');
      const files = (await fs.readdir(migrationsDir)).filter((f) => f.endsWith('.sql')).sort();
      expect(files.length).toBeGreaterThanOrEqual(3);

      let totalDefinerFunctions = 0;

      for (const file of files) {
        const sql = await fs.readFile(path.join(migrationsDir, file), 'utf8');
        const lower = sql.toLowerCase();
        const fnBlocks = sql.split(/create\s+or\s+replace\s+function\s+/i).slice(1);

        for (const block of fnBlocks) {
          const nameMatch = block.match(/^\s*([a-z0-9_."]+)\s*\(/i);
          expect(nameMatch).not.toBeNull();
          const fnName = nameMatch![1].toLowerCase();

          if (!/\bsecurity\s+definer\b/i.test(block)) continue;
          totalDefinerFunctions += 1;

          expect(
            /\bset\s+search_path\s*=\s*pg_catalog\s*,\s*public\b/i.test(block),
            `${file}: ${fnName} missing safe search_path`,
          ).toBe(true);

          const revokePattern = new RegExp(
            `revoke\\s+execute\\s+on\\s+function\\s+${fnName.replace('.', '\\.')}\\([^)]*\\)\\s+from\\s+public\\s*,\\s*anon\\s*,\\s*authenticated\\s*;`,
            'i',
          );
          const grantPattern = new RegExp(
            `grant\\s+execute\\s+on\\s+function\\s+${fnName.replace('.', '\\.')}\\([^)]*\\)\\s+to\\s+service_role\\s*;`,
            'i',
          );

          expect(
            revokePattern.test(lower),
            `${file}: ${fnName} missing REVOKE EXECUTE FROM public, anon, authenticated`,
          ).toBe(true);
          expect(
            grantPattern.test(lower),
            `${file}: ${fnName} missing GRANT EXECUTE TO service_role`,
          ).toBe(true);
        }
      }

      expect(totalDefinerFunctions).toBeGreaterThanOrEqual(8);

      const m3 = await fs.readFile(
        path.join(migrationsDir, '202612220003_stage2a1_atomic_locks_and_security.sql'),
        'utf8',
      );
      expect(m3).toMatch(/public\.acquire_job_locks/i);
      expect(m3).toMatch(/pg_advisory_xact_lock/i);
      expect(m3).toMatch(/public\.claim_and_lock_background_job/i);
      expect(m3).toMatch(/for\s+update/i);
      expect(m3).toMatch(/add\s+column\s+if\s+not\s+exists\s+object_key\s+text/i);
      expect(m3).toMatch(/add\s+column\s+if\s+not\s+exists\s+storage_provider\s+text/i);
      expect(m3).toMatch(/add\s+column\s+if\s+not\s+exists\s+storage_durable\s+boolean/i);
    });
  });

  describe('3. Media object-storage durability abstraction', () => {
    it('rejects path traversal and unsafe object keys', () => {
      expect(() => validateObjectKey('../secret.mp4')).toThrow();
      expect(() => validateObjectKey('/leading/slash.png')).toThrow();
      expect(() => validateObjectKey('a//b.wav')).toThrow();
      expect(() => validateObjectKey('dir\\file.svg')).toThrow();
      expect(() => validateObjectKey('bad\0key.png')).toThrow();
      expect(validateObjectKey(buildVisualAssetObjectKey('ast-123', 'png'))).toBe(
        'visual-assets/ast-123.png',
      );
      expect(validateObjectKey(buildRenderArtifactObjectKey('prod-1', 'rnd-2', 'mp4'))).toBe(
        'renders/prod-1/rnd-2.mp4',
      );
    });

    it('rejects production-labeled media buckets in staging config and provider', () => {
      expect(() => validateStagingMediaBucketName('prod-media')).toThrow(/production-labeled/i);
      expect(() => validateStagingMediaBucketName('bob_production')).toThrow(/production-labeled/i);
      expect(() => validateStagingMediaBucketName('live-renders')).toThrow(/production-labeled/i);
      expect(validateStagingMediaBucketName('bob-staging-media')).toBe('bob-staging-media');

      expect(() =>
        loadServerConfig({
          APP_ENV: 'staging',
          STAGING_MEDIA_BUCKET: 'prod-assets',
        }),
      ).toThrow(/production-labeled/i);
    });

    it('supports local-fs put/get/exists/delete while honestly reporting durable: false', async () => {
      const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'bob-media-obj-test-'));
      try {
        const provider = new LocalFsMediaStorageProvider(tempRoot);
        setMediaStorageProviderForTests(provider);

        const ref = await provider.putObject(
          'renders/prod-x/rnd-y.mp4',
          Buffer.from('fake-mp4-bytes'),
          'video/mp4',
        );
        expect(ref.storage_provider).toBe('local-fs');
        expect(ref.storage_durable).toBe(false);
        expect(await provider.exists(ref.object_key)).toBe(true);
        expect((await provider.getObject(ref.object_key))?.toString()).toBe('fake-mp4-bytes');
        expect(await provider.deleteObject(ref.object_key)).toBe(true);
        expect(await provider.exists(ref.object_key)).toBe(false);

        const status = getMediaStorageStatus();
        expect(status.mode).toBe('local-fs');
        expect(status.durable).toBe(false);
        expect(status.liveVerified).toBe(false);
        expect(status.nonDurableWarning).toMatch(/NOT durable/i);
      } finally {
        await fs.rm(tempRoot, { recursive: true, force: true });
      }
    });

    it('uploads/reads via Supabase Storage REST adapter, redacts secrets, and keeps liveVerified false until 2xx', async () => {
      process.env.SUPABASE_URL = 'http://localhost:54321';
      process.env.SUPABASE_SECRET_KEY = 'super-secret-storage-key';
      process.env.STAGING_SUPABASE_VERIFIED = 'true';
      process.env.STAGING_SUPABASE_TARGET_ENV = 'staging';
      process.env.STAGING_SUPABASE_ALLOWED_HOST = 'localhost';
      process.env.STAGING_MEDIA_BUCKET = 'bob-staging-media';
      assertSafeEnvironmentConfig();

      const store = new Map<string, Buffer>();
      let failNext = false;

      const provider = new SupabaseMediaStorageProvider({
        supabaseUrl: 'http://localhost:54321',
        secretKey: 'super-secret-storage-key',
        bucket: 'bob-staging-media',
        fetchImpl: async (input, init) => {
          const url = String(input);
          if (failNext) {
            failNext = false;
            return new Response('boom super-secret-storage-key', { status: 500 });
          }
          if (init?.method === 'POST') {
            const bytes = Buffer.from(init.body as Uint8Array);
            store.set(url, bytes);
            return new Response(JSON.stringify({ Key: url }), { status: 200 });
          }
          if (init?.method === 'GET') {
            const found = store.get(url);
            if (!found) return new Response('', { status: 404 });
            return new Response(new Uint8Array(found), { status: 200 });
          }
          return new Response('', { status: 200 });
        },
      });

      expect(provider.isLiveVerified()).toBe(false);
      setStorageRepositoryForTests(new InMemoryStorageRepository());
      setMediaStorageProviderForTests(provider);

      failNext = true;
      await expect(
        provider.putObject('visual-assets/a1.png', Buffer.from('png'), 'image/png'),
      ).rejects.toThrow(/\[REDACTED\]/);
      expect(provider.isLiveVerified()).toBe(false);

      const asset = await saveVisualAssetToLibrary({
        storyId: 'story-1',
        productionId: 'prod-1',
        sceneNumber: 1,
        title: 'Scene 1 Frame',
        description: 'Test frame',
        mood: 'tense',
        location: 'hallway',
        aspectRatio: '9:16',
        characters: [],
        result: {
          ok: true,
          buffer: Buffer.from('png-binary-content'),
          mimeType: 'image/png',
          assetSource: 'ai_generated',
          isAiGenerated: true,
          providerId: 'mock-image',
        },
      });

      expect(provider.isLiveVerified()).toBe(true);
      expect(asset.object_key).toMatch(/^visual-assets\/ast-.*\.png$/);
      expect(asset.storage_provider).toBe('supabase-storage');
      expect(asset.storage_durable).toBe(true);

      const loaded = await readVisualAssetBuffer(asset.id);
      expect(loaded?.buffer.toString()).toBe('png-binary-content');
    });
  });

  describe('4. Write reliability & critical awaits', () => {
    it('records and surfaces background write failures instead of silently swallowing them', async () => {
      trackRepositoryWrite(
        Promise.reject(new Error('DB connection lost Bearer secret-jwt-token')),
        'test_save_job',
      );
      await expect(flushPendingRepositoryWrites({ throwOnError: true })).rejects.toThrow(
        /test_save_job/,
      );

      const status = getStorageStatus();
      expect(status.writeHealth.failureCount).toBe(1);
      expect(status.writeHealth.lastError).toContain('[REDACTED]');
      expect(status.writeHealth.lastError).not.toContain('secret-jwt-token');
      expect(status.writeHealth.recentErrors[0]?.context).toBe('test_save_job');

      const errorLogs = listLogs({ level: 'error', category: 'system' });
      expect(errorLogs.some((l) => l.message.includes('test_save_job'))).toBe(true);
    });

    it('fails enqueueBackgroundJobDurable, enqueueWorkflowRun, and durable schedule CRUD cleanly when repo writes fail', async () => {
      const failingRepo = new InMemoryStorageRepository();
      failingRepo.saveJob = async () => {
        throw new Error('forced saveJob failure');
      };
      failingRepo.saveWorkflowRun = async () => {
        throw new Error('forced saveWorkflowRun failure');
      };
      failingRepo.saveSchedule = async () => {
        throw new Error('forced saveSchedule failure');
      };
      failingRepo.deleteSchedule = async () => {
        throw new Error('forced deleteSchedule failure');
      };

      setStorageRepositoryForTests(failingRepo);

      await expect(
        enqueueBackgroundJobDurable({ operation: 'evaluate', contentId: 'c-fail' }),
      ).rejects.toThrow(/forced saveJob failure/);

      await expect(
        enqueueWorkflowRun({
          action: 'analytics_digest',
          targetId: 'global',
          actor: { userId: 'u1', role: 'admin' },
        }),
      ).rejects.toThrow(/forced saveWorkflowRun failure/);

      await expect(
        createWorkflowScheduleDurable({
          name: 'Daily Digest',
          action: 'analytics_digest',
          targetId: 'global',
          intervalMinutes: 60,
          actor: { userId: 'u1', role: 'admin' },
        }),
      ).rejects.toThrow(/forced saveSchedule failure/);
      expect(listWorkflowSchedules()).toHaveLength(0);

      // Seed one schedule then verify update/delete failures roll back / throw
      const workingRepo = new InMemoryStorageRepository();
      setStorageRepositoryForTests(workingRepo);
      const created = await createWorkflowScheduleDurable({
        name: 'Keep Me',
        action: 'analytics_digest',
        targetId: 'global',
        intervalMinutes: 60,
        actor: { userId: 'u1', role: 'admin' },
      });

      setStorageRepositoryForTests(failingRepo);
      await expect(
        updateWorkflowScheduleDurable(created.id, { enabled: false }, { userId: 'u1', role: 'admin' }),
      ).rejects.toThrow(/forced saveSchedule failure/);
      expect(listWorkflowSchedules()[0]?.enabled).toBe(true);

      await expect(
        deleteWorkflowScheduleDurable(created.id, { userId: 'u1', role: 'admin' }),
      ).rejects.toThrow(/forced deleteSchedule failure/);
      expect(listWorkflowSchedules()).toHaveLength(1);
    });

    it('exposes honest mediaStorage and writeHealth on /api/storage/status without changing /api/health', async () => {
      const testConfig = loadServerConfig({ APP_ENV: 'staging', NODE_ENV: 'test' });
      const authProvider = new MockTestAuthProvider();
      const app = createApp({ config: testConfig, registerFallbacks: true, authProvider });
      const token = await createAdminToken(app);

      const healthRes = await request(app).get('/api/health');
      expect(healthRes.status).toBe(200);
      expect(healthRes.body).toEqual({
        ok: true,
        appEnv: 'staging',
        supabaseConfigured: false,
      });

      const statusRes = await request(app)
        .get('/api/storage/status')
        .set('Authorization', `Bearer ${token}`);
      expect(statusRes.status).toBe(200);
      expect(statusRes.body.schemaVersion).toBe('202612220003');
      expect(statusRes.body.mediaStorage).toMatchObject({
        mode: 'local-fs',
        durable: false,
        configured: false,
        liveVerified: false,
      });
      expect(statusRes.body.writeHealth).toMatchObject({
        pendingCount: 0,
        failureCount: 0,
      });
    });
  });
});
