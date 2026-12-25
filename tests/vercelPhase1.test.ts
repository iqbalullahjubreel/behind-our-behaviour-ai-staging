import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  MIN_STAGING_MOCK_AUTH_SECRET_LENGTH,
  MockTestAuthProvider,
  resolveStagingMockAuthSecret,
} from '../src/server/auth.js';
import { isServerlessRuntime, loadServerConfig } from '../src/server/config.js';
import handler, { createVercelApp } from '../api/index.js';

const VALID_TEST_SECRET = 'test-only-staging-signing-secret-0123456789abcdef';
const ALT_TEST_SECRET = 'other-only-staging-signing-secret-fedcba9876543210';

const ORIGINAL_ENV = { ...process.env };

function restoreEnv(): void {
  for (const key of Object.keys(process.env)) {
    if (!(key in ORIGINAL_ENV)) {
      delete process.env[key];
    }
  }
  Object.assign(process.env, ORIGINAL_ENV);
}

afterEach(() => {
  restoreEnv();
  vi.restoreAllMocks();
});

describe('Vercel Phase 1 configuration & safety', () => {
  it('configures vercel.json with Vite dist output, API rewrites, and SPA fallback', () => {
    const raw = fs.readFileSync(path.resolve('vercel.json'), 'utf8');
    const config = JSON.parse(raw) as {
      framework?: string;
      buildCommand?: string;
      outputDirectory?: string;
      functions?: Record<string, { maxDuration?: number }>;
      rewrites?: Array<{ source: string; destination: string }>;
    };

    expect(config.framework).toBe('vite');
    expect(config.buildCommand).toBe('npm run build');
    expect(config.outputDirectory).toBe('dist');
    expect(config.functions?.['api/index.ts']?.maxDuration).toBe(60);

    expect(config.rewrites).toEqual(
      expect.arrayContaining([
        { source: '/api', destination: '/api/index' },
        { source: '/api/(.*)', destination: '/api/index' },
        { source: '/((?!api(?:/|$)).*)', destination: '/index.html' },
      ]),
    );
  });

  it('detects Vercel serverless runtime explicitly', () => {
    expect(isServerlessRuntime({ VERCEL: '1' })).toBe(true);
    expect(isServerlessRuntime({ VERCEL: ' true ' })).toBe(true);
    expect(isServerlessRuntime({ VERCEL: '0' })).toBe(false);
    expect(isServerlessRuntime({ VERCEL: 'false' })).toBe(false);
    expect(isServerlessRuntime({})).toBe(false);
  });

  it('never exposes server secrets via VITE_ prefixes in frontend or api code', () => {
    const scanTargets = ['index.html', 'src', 'api'];
    const forbiddenPattern = /VITE_(STAGING_MOCK_AUTH_SECRET|SUPABASE_SECRET_KEY)/;

    const visit = (targetPath: string) => {
      const fullPath = path.resolve(targetPath);
      const stat = fs.statSync(fullPath);
      if (stat.isDirectory()) {
        for (const entry of fs.readdirSync(fullPath)) {
          visit(path.join(targetPath, entry));
        }
        return;
      }
      if (!/\.(ts|tsx|js|jsx|html|css|json)$/.test(targetPath)) return;
      const content = fs.readFileSync(fullPath, 'utf8');
      expect(forbiddenPattern.test(content), `Forbidden VITE_ secret in ${targetPath}`).toBe(false);
    };

    for (const target of scanTargets) {
      visit(target);
    }
  });
});

describe('STAGING_MOCK_AUTH_SECRET resolution & cross-instance stability', () => {
  it('derives a deterministic 32-byte key from a valid environment secret', () => {
    const a = resolveStagingMockAuthSecret({ STAGING_MOCK_AUTH_SECRET: VALID_TEST_SECRET });
    const b = resolveStagingMockAuthSecret({ STAGING_MOCK_AUTH_SECRET: VALID_TEST_SECRET });
    const c = resolveStagingMockAuthSecret({ STAGING_MOCK_AUTH_SECRET: ALT_TEST_SECRET });

    expect(a.length).toBe(32);
    expect(a.equals(b)).toBe(true);
    expect(a.equals(c)).toBe(false);
  });

  it('rejects short secrets without leaking the raw secret value', () => {
    const shortSecret = 'too-short-secret-value';
    expect(shortSecret.length).toBeLessThan(MIN_STAGING_MOCK_AUTH_SECRET_LENGTH);

    let caughtMessage = '';
    try {
      resolveStagingMockAuthSecret({ STAGING_MOCK_AUTH_SECRET: shortSecret });
    } catch (err) {
      caughtMessage = err instanceof Error ? err.message : String(err);
    }

    expect(caughtMessage).toContain('STAGING_MOCK_AUTH_SECRET');
    expect(caughtMessage).not.toContain(shortSecret);
  });

  it('fails closed in Vercel serverless mode when STAGING_MOCK_AUTH_SECRET is unset', () => {
    expect(() => resolveStagingMockAuthSecret({ VERCEL: '1' })).toThrow(
      /STAGING_MOCK_AUTH_SECRET is required/i,
    );
  });

  it('falls back to distinct ephemeral keys in non-serverless local mode', () => {
    const a = resolveStagingMockAuthSecret({});
    const b = resolveStagingMockAuthSecret({});
    expect(a.length).toBe(32);
    expect(b.length).toBe(32);
    expect(a.equals(b)).toBe(false);
  });

  it('verifies tokens across separate MockTestAuthProvider instances sharing the secret', async () => {
    const env = { VERCEL: '1', STAGING_MOCK_AUTH_SECRET: VALID_TEST_SECRET };
    const instance1 = new MockTestAuthProvider(undefined, env);
    const instance2 = new MockTestAuthProvider(undefined, env);
    const wrongSecretInstance = new MockTestAuthProvider(undefined, {
      VERCEL: '1',
      STAGING_MOCK_AUTH_SECRET: ALT_TEST_SECRET,
    });

    const issued = await instance1.issueTestToken('test-admin');
    const verified = await instance2.verifyToken(issued.token);
    const rejected = await wrongSecretInstance.verifyToken(issued.token);

    expect(verified.authenticated).toBe(true);
    expect(verified.user?.id).toBe('test-admin');
    expect(verified.user?.role).toBe('ADMIN');
    expect(rejected.authenticated).toBe(false);
    expect(rejected.errorCode).toBe('INVALID_TOKEN');
  });
});

describe('Vercel Express entry point (api/index.ts)', () => {
  it('serves /api/health, enforces auth on /api/state, and returns JSON 404 for unknown API routes', async () => {
    const config = loadServerConfig({ APP_ENV: 'staging' });
    const app = createVercelApp({
      config,
      authProvider: new MockTestAuthProvider(undefined, {
        VERCEL: '1',
        STAGING_MOCK_AUTH_SECRET: VALID_TEST_SECRET,
      }),
    });

    const health = await request(app).get('/api/health');
    expect(health.status).toBe(200);
    expect(health.body).toEqual({
      ok: true,
      appEnv: 'staging',
      supabaseConfigured: false,
    });

    const state = await request(app).get('/api/state');
    expect(state.status).toBe(401);

    const missing = await request(app).get('/api/does-not-exist');
    expect(missing.status).toBe(404);
    expect(missing.body).toEqual({ error: 'API route not found.' });
  });

  it('keeps bearer sessions valid across cold-started Vercel app instances', async () => {
    process.env.APP_ENV = 'staging';
    process.env.VERCEL = '1';
    process.env.STAGING_MOCK_AUTH_SECRET = VALID_TEST_SECRET;

    const coldStart1 = createVercelApp();
    const loginRes = await request(coldStart1)
      .post('/api/auth/login')
      .send({ identityId: 'test-researcher' });
    expect(loginRes.status).toBe(200);
    const token = loginRes.body.token as string;
    expect(typeof token).toBe('string');

    const coldStart2 = createVercelApp();
    const sessionRes = await request(coldStart2)
      .get('/api/auth/session')
      .set('Authorization', `Bearer ${token}`);
    expect(sessionRes.status).toBe(200);
    expect(sessionRes.body.authenticated).toBe(true);
    expect(sessionRes.body.user?.id).toBe('test-researcher');
  });

  it('handles HTTP requests via the default exported Vercel handler', async () => {
    process.env.APP_ENV = 'staging';
    process.env.VERCEL = '1';
    process.env.STAGING_MOCK_AUTH_SECRET = VALID_TEST_SECRET;

    const server = http.createServer((req, res) => handler(req, res));
    try {
      const res = await request(server).get('/api/health');
      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        ok: true,
        appEnv: 'staging',
        supabaseConfigured: false,
      });
    } finally {
      server.close();
    }
  });

  it('rejects APP_ENV=production on Vercel startup', () => {
    process.env.APP_ENV = 'production';
    process.env.VERCEL = '1';
    process.env.STAGING_MOCK_AUTH_SECRET = VALID_TEST_SECRET;

    expect(() => createVercelApp()).toThrow(/APP_ENV cannot be production/i);
  });

  it('validates staging Supabase safety guard without leaking secret keys', () => {
    const fakeSecretKey = 'sb_secret_super_sensitive_do_not_leak';
    process.env.APP_ENV = 'staging';
    process.env.VERCEL = '1';
    process.env.STAGING_MOCK_AUTH_SECRET = VALID_TEST_SECRET;
    process.env.SUPABASE_URL = 'https://prod-project.supabase.co';
    process.env.SUPABASE_SECRET_KEY = fakeSecretKey;

    let caughtMessage = '';
    try {
      createVercelApp();
    } catch (err) {
      caughtMessage = err instanceof Error ? err.message : String(err);
    }

    expect(caughtMessage).toMatch(/Staging safety guard/i);
    expect(caughtMessage).not.toContain(fakeSecretKey);
  });

  it('returns sanitized 500 JSON from handler when STAGING_MOCK_AUTH_SECRET is missing on Vercel', async () => {
    vi.resetModules();
    vi.spyOn(console, 'error').mockImplementation(() => undefined);

    process.env.APP_ENV = 'staging';
    process.env.VERCEL = '1';
    delete process.env.STAGING_MOCK_AUTH_SECRET;

    const { default: freshHandler } = await import('../api/index.js');
    const server = http.createServer((req, res) => freshHandler(req, res));
    try {
      const res = await request(server).get('/api/health');
      expect(res.status).toBe(500);
      expect(res.body).toEqual({
        error: 'Server configuration error.',
        code: 'SERVER_CONFIG_ERROR',
      });
    } finally {
      server.close();
    }
  });
});

describe('Module-level background timer suppression on Vercel', () => {
  it('does not register jobs or scheduler intervals when VERCEL=1', async () => {
    vi.resetModules();
    process.env.APP_ENV = 'staging';
    process.env.VERCEL = '1';

    const fakeTimer = { unref: vi.fn() } as unknown as ReturnType<typeof setInterval>;
    const setIntervalSpy = vi.spyOn(globalThis, 'setInterval').mockReturnValue(fakeTimer);

    await import('../src/server/jobs.js');
    await import('../src/server/scheduler.js');

    expect(setIntervalSpy).not.toHaveBeenCalled();
  });

  it('registers unref-ed jobs and scheduler intervals outside Vercel', async () => {
    vi.resetModules();
    process.env.APP_ENV = 'staging';
    delete process.env.VERCEL;

    const unrefSpy = vi.fn();
    const fakeTimer = { unref: unrefSpy } as unknown as ReturnType<typeof setInterval>;
    const setIntervalSpy = vi.spyOn(globalThis, 'setInterval').mockReturnValue(fakeTimer);

    await import('../src/server/jobs.js');
    await import('../src/server/scheduler.js');

    expect(setIntervalSpy).toHaveBeenCalledTimes(2);
    expect(unrefSpy).toHaveBeenCalledTimes(2);
  });
});
