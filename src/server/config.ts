export type AppEnv = 'staging' | 'development' | 'test' | 'production';

export interface ServerConfig {
  appEnv: AppEnv;
  nodeEnv: string;
  port: number;
  host: string;
  defaultContentId: string;
  supabaseUrl: string;
  supabaseSecretKey: string;
  supabaseConfigured: boolean;
  stagingMediaBucket: string;
}

const VALID_APP_ENVS: ReadonlySet<string> = new Set([
  'staging',
  'development',
  'test',
  'production',
]);

const REMOTE_SUPABASE_HOST_PATTERN = /(^|\.)(supabase\.co|supabase\.in|supabase\.net)$/i;
const PRODUCTION_HOST_LABEL_PATTERN = /(^|[.-])(prod|production|live)([.-]|$)/i;
const PRODUCTION_BUCKET_LABEL_PATTERN = /(^|[._-])(prod|production|live)([._-]|$)/i;
const VALID_BUCKET_NAME_PATTERN = /^[a-z0-9][a-z0-9._-]{1,62}$/;
const LOCAL_DEV_HOSTS: ReadonlySet<string> = new Set(['localhost', '127.0.0.1', '::1']);

export function validateStagingMediaBucketName(rawBucket: string): string {
  const bucket = rawBucket.trim();
  if (!bucket) {
    throw new Error('STAGING_MEDIA_BUCKET is required when configuring staging object storage.');
  }
  if (!VALID_BUCKET_NAME_PATTERN.test(bucket)) {
    throw new Error(
      `Invalid STAGING_MEDIA_BUCKET "${bucket}". Expected 2-63 lowercase letters, numbers, dots, underscores, or hyphens.`,
    );
  }
  if (PRODUCTION_BUCKET_LABEL_PATTERN.test(bucket)) {
    throw new Error(
      `Staging safety guard rejected production-labeled media bucket "${bucket}" while APP_ENV=staging.`,
    );
  }
  return bucket;
}

function parseAppEnv(raw: string | undefined): AppEnv {
  const normalized = raw?.trim().toLowerCase() || 'staging';
  if (!VALID_APP_ENVS.has(normalized)) {
    throw new Error(
      `Invalid APP_ENV "${normalized}". Expected one of: staging, development, test, production.`,
    );
  }
  return normalized as AppEnv;
}

function parseSupabaseUrl(rawUrl: string): { hostname: string; projectRef: string } {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      throw new Error('Invalid URL protocol.');
    }
    const hostname = parsed.hostname.toLowerCase();
    const projectRef = REMOTE_SUPABASE_HOST_PATTERN.test(hostname)
      ? hostname.split('.')[0] || ''
      : '';
    return { hostname, projectRef };
  } catch {
    throw new Error('SUPABASE_URL is not a valid HTTP(S) URL.');
  }
}

function assertStagingSupabaseSafe(
  env: NodeJS.ProcessEnv,
  supabaseUrl: string,
  supabaseSecretKey: string,
): void {
  const extraSupabaseEnvKeys = Object.keys(env).filter(
    (key) =>
      key.startsWith('SUPABASE_') &&
      key !== 'SUPABASE_URL' &&
      key !== 'SUPABASE_SECRET_KEY' &&
      Boolean(env[key]?.trim()),
  );

  const hasAnySupabaseConfig =
    Boolean(supabaseUrl) || Boolean(supabaseSecretKey) || extraSupabaseEnvKeys.length > 0;

  if (!hasAnySupabaseConfig) {
    return;
  }

  if (!supabaseUrl || !supabaseSecretKey) {
    throw new Error(
      'Staging safety guard blocked startup: Incomplete Supabase configuration detected while APP_ENV=staging.',
    );
  }

  const { hostname, projectRef } = parseSupabaseUrl(supabaseUrl);

  // Explicit production rejection rules (cannot be bypassed by matching allowedHost alone)
  const blockedProdHosts = new Set<string>();
  const blockedProdRefs = new Set<string>();

  if (env.PRODUCTION_SUPABASE_URL?.trim()) {
    const prodParsed = parseSupabaseUrl(env.PRODUCTION_SUPABASE_URL.trim());
    blockedProdHosts.add(prodParsed.hostname);
    if (prodParsed.projectRef) blockedProdRefs.add(prodParsed.projectRef);
  }
  if (env.PRODUCTION_SUPABASE_HOST?.trim()) {
    blockedProdHosts.add(env.PRODUCTION_SUPABASE_HOST.trim().toLowerCase());
  }
  if (env.PRODUCTION_SUPABASE_PROJECT_REF?.trim()) {
    blockedProdRefs.add(env.PRODUCTION_SUPABASE_PROJECT_REF.trim().toLowerCase());
  }

  if (blockedProdHosts.has(hostname) || (projectRef && blockedProdRefs.has(projectRef))) {
    throw new Error(
      `Staging safety guard rejected production Supabase target "${hostname}" while APP_ENV=staging.`,
    );
  }

  if (PRODUCTION_HOST_LABEL_PATTERN.test(hostname)) {
    throw new Error(
      `Staging safety guard rejected production-labeled Supabase hostname "${hostname}" while APP_ENV=staging.`,
    );
  }

  // Hostname matching alone is never sufficient to authorize a Supabase connection in staging.
  const verifiedFlag = env.STAGING_SUPABASE_VERIFIED?.trim().toLowerCase() === 'true';
  const targetEnvAttestation = env.STAGING_SUPABASE_TARGET_ENV?.trim().toLowerCase() === 'staging';
  const allowedHost = env.STAGING_SUPABASE_ALLOWED_HOST?.trim().toLowerCase() || '';

  if (!verifiedFlag || !targetEnvAttestation || !allowedHost || allowedHost === '*') {
    throw new Error(
      'Staging safety guard blocked startup: Supabase connection requires STAGING_SUPABASE_VERIFIED=true, STAGING_SUPABASE_TARGET_ENV=staging, and an explicit non-wildcard STAGING_SUPABASE_ALLOWED_HOST.',
    );
  }

  if (hostname !== allowedHost) {
    throw new Error(
      `Staging safety guard blocked startup: Supabase hostname "${hostname}" does not match STAGING_SUPABASE_ALLOWED_HOST.`,
    );
  }

  // Hosted Supabase project URLs (*.supabase.co / .in / .net) are rejected unless explicitly isolated as a verified staging project ref.
  if (REMOTE_SUPABASE_HOST_PATTERN.test(hostname) && !LOCAL_DEV_HOSTS.has(hostname)) {
    const allowRemote = env.STAGING_ALLOW_REMOTE_SUPABASE?.trim().toLowerCase() === 'true';
    const declaredStagingRef = env.STAGING_SUPABASE_PROJECT_REF?.trim().toLowerCase() || '';

    if (!allowRemote || !declaredStagingRef) {
      throw new Error(
        `Staging safety guard rejected hosted Supabase project URL "${hostname}": remote Supabase projects require explicit STAGING_ALLOW_REMOTE_SUPABASE=true and matching STAGING_SUPABASE_PROJECT_REF.`,
      );
    }

    if (!projectRef || projectRef !== declaredStagingRef) {
      throw new Error(
        'Staging safety guard rejected Supabase project URL: project ref does not match STAGING_SUPABASE_PROJECT_REF.',
      );
    }

    if (blockedProdRefs.has(declaredStagingRef)) {
      throw new Error(
        'Staging safety guard rejected Supabase project URL: STAGING_SUPABASE_PROJECT_REF matches blocked production ref.',
      );
    }
  }
}

function assertStagingDatabaseUrlsSafe(env: NodeJS.ProcessEnv): void {
  const candidates = [
    'DATABASE_URL',
    'DIRECT_URL',
    'POSTGRES_URL',
    'STAGING_DATABASE_URL',
  ] as const;

  const blockedHosts = new Set<string>();
  const blockedRefs = new Set<string>();
  if (env.PRODUCTION_DATABASE_URL?.trim()) {
    try {
      const parsed = new URL(env.PRODUCTION_DATABASE_URL.trim());
      if (parsed.hostname) blockedHosts.add(parsed.hostname.toLowerCase());
    } catch {
      // Ignore malformed reference URL; still enforce host label check
    }
  }
  if (env.PRODUCTION_SUPABASE_URL?.trim()) {
    try {
      const parsed = parseSupabaseUrl(env.PRODUCTION_SUPABASE_URL.trim());
      blockedHosts.add(parsed.hostname);
      if (parsed.projectRef) blockedRefs.add(parsed.projectRef);
    } catch {
      // handled in assertStagingSupabaseSafe when Supabase is configured
    }
  }
  if (env.PRODUCTION_SUPABASE_HOST?.trim()) {
    blockedHosts.add(env.PRODUCTION_SUPABASE_HOST.trim().toLowerCase());
  }
  if (env.PRODUCTION_SUPABASE_PROJECT_REF?.trim()) {
    blockedRefs.add(env.PRODUCTION_SUPABASE_PROJECT_REF.trim().toLowerCase());
  }

  for (const key of candidates) {
    const raw = env[key]?.trim();
    if (!raw) continue;
    let parsed: URL;
    try {
      parsed = new URL(raw);
    } catch {
      throw new Error(`Staging safety guard rejected invalid ${key} format while APP_ENV=staging.`);
    }
    const hostname = parsed.hostname.toLowerCase();
    const projectRef = REMOTE_SUPABASE_HOST_PATTERN.test(hostname)
      ? hostname.split('.')[0] || ''
      : '';
    if (blockedHosts.has(hostname) || (projectRef && blockedRefs.has(projectRef))) {
      throw new Error(
        `Staging safety guard rejected production database target "${hostname}" in ${key} while APP_ENV=staging.`,
      );
    }
    if (PRODUCTION_HOST_LABEL_PATTERN.test(hostname)) {
      throw new Error(
        `Staging safety guard rejected production-labeled database hostname "${hostname}" in ${key} while APP_ENV=staging.`,
      );
    }
  }
}

export function loadServerConfig(env: NodeJS.ProcessEnv = process.env): ServerConfig {
  const appEnv = parseAppEnv(env.APP_ENV);
  const nodeEnv = env.NODE_ENV?.trim() || 'development';
  const defaultContentId =
    env.RESEARCH_CONTENT_ID?.trim() || 'cc8c1312-3167-4af1-a4d5-e833ccce701b';

  const supabaseUrl = env.SUPABASE_URL?.trim().replace(/\/+$/, '') || '';
  const supabaseSecretKey = env.SUPABASE_SECRET_KEY?.trim() || '';
  const rawStagingMediaBucket = env.STAGING_MEDIA_BUCKET?.trim() || '';

  if (appEnv === 'staging') {
    assertStagingSupabaseSafe(env, supabaseUrl, supabaseSecretKey);
    assertStagingDatabaseUrlsSafe(env);
    if (rawStagingMediaBucket) {
      validateStagingMediaBucketName(rawStagingMediaBucket);
    }
  }

  const parsedServerPort = env.SERVER_PORT ? Number(env.SERVER_PORT) : 3000;
  const port =
    Number.isInteger(parsedServerPort) && parsedServerPort > 0 && parsedServerPort <= 65535
      ? parsedServerPort
      : 3000;

  return {
    appEnv,
    nodeEnv,
    port,
    host: '0.0.0.0',
    defaultContentId,
    supabaseUrl,
    supabaseSecretKey,
    supabaseConfigured: Boolean(supabaseUrl && supabaseSecretKey),
    stagingMediaBucket: rawStagingMediaBucket,
  };
}

let cachedConfig: ServerConfig | null = null;

export function getServerConfig(): ServerConfig {
  if (!cachedConfig) {
    cachedConfig = loadServerConfig();
  }
  return cachedConfig;
}

export function assertSafeEnvironmentConfig(): ServerConfig {
  cachedConfig = loadServerConfig();
  return cachedConfig;
}

export function isServerlessRuntime(env: NodeJS.ProcessEnv = process.env): boolean {
  const vercelFlag = env.VERCEL?.trim().toLowerCase();
  return vercelFlag === '1' || vercelFlag === 'true';
}
