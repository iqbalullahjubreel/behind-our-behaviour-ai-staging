import { describe, expect, it } from 'vitest';
import { loadServerConfig } from '../src/server/config.js';

describe('config staging safety guard', () => {
  it('defaults to staging mode disconnected from Supabase', () => {
    const cfg = loadServerConfig({});
    expect(cfg.appEnv).toBe('staging');
    expect(cfg.supabaseConfigured).toBe(false);
    expect(cfg.supabaseUrl).toBe('');
    expect(cfg.supabaseSecretKey).toBe('');
    expect(cfg.port).toBe(3000);
  });

  it('rejects hostname matching alone on hosted Supabase URLs', () => {
    expect(() =>
      loadServerConfig({
        APP_ENV: 'staging',
        SUPABASE_URL: 'https://abcdefghij.supabase.co',
        SUPABASE_SECRET_KEY: 'secret_value_should_never_leak',
        STAGING_SUPABASE_VERIFIED: 'true',
        STAGING_SUPABASE_ALLOWED_HOST: 'abcdefghij.supabase.co',
      }),
    ).toThrow(/Staging safety guard/);
  });

  it('rejects production-labeled hosts and explicit production refs unconditionally', () => {
    expect(() =>
      loadServerConfig({
        APP_ENV: 'staging',
        SUPABASE_URL: 'https://app-prod.supabase.co',
        SUPABASE_SECRET_KEY: 'secret_value_should_never_leak',
        STAGING_SUPABASE_VERIFIED: 'true',
        STAGING_SUPABASE_TARGET_ENV: 'staging',
        STAGING_SUPABASE_ALLOWED_HOST: 'app-prod.supabase.co',
        STAGING_ALLOW_REMOTE_SUPABASE: 'true',
        STAGING_SUPABASE_PROJECT_REF: 'app-prod',
      }),
    ).toThrow(/rejected production-labeled Supabase hostname/);

    expect(() =>
      loadServerConfig({
        APP_ENV: 'staging',
        SUPABASE_URL: 'https://xyzzxyzz.supabase.co',
        SUPABASE_SECRET_KEY: 'secret_value_should_never_leak',
        PRODUCTION_SUPABASE_URL: 'https://xyzzxyzz.supabase.co',
        STAGING_SUPABASE_VERIFIED: 'true',
        STAGING_SUPABASE_TARGET_ENV: 'staging',
        STAGING_SUPABASE_ALLOWED_HOST: 'xyzzxyzz.supabase.co',
        STAGING_ALLOW_REMOTE_SUPABASE: 'true',
        STAGING_SUPABASE_PROJECT_REF: 'xyzzxyzz',
      }),
    ).toThrow(/rejected production Supabase target/);
  });

  it('never leaks secret values in error messages', () => {
    let caughtMessage = '';
    try {
      loadServerConfig({
        APP_ENV: 'staging',
        SUPABASE_URL: 'https://prod-db.supabase.co',
        SUPABASE_SECRET_KEY: 'top_secret_token_999',
      });
    } catch (error) {
      caughtMessage = error instanceof Error ? error.message : String(error);
    }
    expect(caughtMessage).toContain('Staging safety guard');
    expect(caughtMessage).not.toContain('top_secret_token_999');
  });

  it('allows explicitly isolated non-production staging project ref when all checks pass', () => {
    const cfg = loadServerConfig({
      APP_ENV: 'staging',
      SUPABASE_URL: 'https://stagingref123.supabase.co',
      SUPABASE_SECRET_KEY: 'staging_only_dummy_key',
      PRODUCTION_SUPABASE_PROJECT_REF: 'prodref999',
      STAGING_SUPABASE_VERIFIED: 'true',
      STAGING_SUPABASE_TARGET_ENV: 'staging',
      STAGING_SUPABASE_ALLOWED_HOST: 'stagingref123.supabase.co',
      STAGING_ALLOW_REMOTE_SUPABASE: 'true',
      STAGING_SUPABASE_PROJECT_REF: 'stagingref123',
    });
    expect(cfg.supabaseConfigured).toBe(true);
  });
});
