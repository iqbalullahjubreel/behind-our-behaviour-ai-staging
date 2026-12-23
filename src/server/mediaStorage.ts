import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { getServerConfig, validateStagingMediaBucketName } from './config.js';

export type MediaStorageMode = 'local-fs' | 'supabase-storage';

export interface StoredMediaObjectRef {
  object_key: string;
  storage_provider: MediaStorageMode;
  storage_durable: boolean;
  bytes: number;
  content_type: string;
}

export interface MediaStorageStatus {
  mode: MediaStorageMode;
  durable: boolean;
  configured: boolean;
  liveVerified: boolean;
  bucket: string | null;
  nonDurableWarning: string | null;
}

export interface MediaStorageProvider {
  readonly mode: MediaStorageMode;
  readonly durable: boolean;
  readonly bucket: string | null;
  putObject(key: string, data: Buffer, contentType: string): Promise<StoredMediaObjectRef>;
  getObject(key: string): Promise<Buffer | null>;
  deleteObject(key: string): Promise<boolean>;
  exists(key: string): Promise<boolean>;
}

const workerSuffix = process.env.VITEST_WORKER_ID
  ? `-w${process.env.VITEST_WORKER_ID.replace(/[^a-zA-Z0-9_-]/g, '')}`
  : '';
export const LOCAL_MEDIA_BASE_DIR = path.resolve(os.tmpdir(), `bob-staging-media${workerSuffix}`);
const DEFAULT_OBJECTS_ROOT = path.resolve(LOCAL_MEDIA_BASE_DIR, 'objects');

const SAFE_SEGMENT_PATTERN = /^[a-zA-Z0-9._-]+$/;

function scrubSecretFromError(raw: string, secret?: string): string {
  let out = String(raw || '');
  if (secret && secret.length >= 4) {
    out = out.split(secret).join('[REDACTED]');
  }
  return out
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [REDACTED]')
    .replace(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, '[REDACTED_JWT]');
}

export function validateObjectKey(rawKey: string): string {
  if (typeof rawKey !== 'string') {
    throw new Error('Media object key must be a string.');
  }
  const key = rawKey.trim();
  if (!key || key.length > 240) {
    throw new Error('Media object key must be between 1 and 240 characters.');
  }
  if (key.startsWith('/') || key.endsWith('/') || key.includes('\\') || key.includes('//')) {
    throw new Error('Media object key contains invalid path delimiters.');
  }
  if (/[\x00-\x1f\x7f]/.test(key)) {
    throw new Error('Media object key contains invalid control characters.');
  }
  const segments = key.split('/');
  for (const segment of segments) {
    if (!segment || segment === '.' || segment === '..' || segment.includes('..')) {
      throw new Error('Media object key contains forbidden traversal segment.');
    }
    if (!SAFE_SEGMENT_PATTERN.test(segment)) {
      throw new Error('Media object key contains unsupported characters.');
    }
  }
  return segments.join('/');
}

function sanitizeKeySegment(raw: string, fallback = 'item'): string {
  const cleaned = String(raw || '')
    .replace(/[^a-zA-Z0-9_-]/g, '')
    .slice(0, 80);
  return cleaned || fallback;
}

function sanitizeFileName(raw: string, fallback: string): string {
  const cleaned = String(raw || '').replace(/[^a-zA-Z0-9._-]/g, '');
  if (!cleaned || cleaned === '.' || cleaned === '..' || cleaned.includes('..')) {
    return fallback;
  }
  return cleaned.slice(0, 120);
}

export function buildVisualAssetObjectKey(assetId: string, extension: 'png' | 'svg'): string {
  const safeId = sanitizeKeySegment(assetId, 'asset');
  return validateObjectKey(`visual-assets/${safeId}.${extension}`);
}

export function buildRenderArtifactObjectKey(
  productionId: string,
  renderId: string,
  extension = 'mp4',
): string {
  const safeProd = sanitizeKeySegment(productionId, 'production');
  const safeRender = sanitizeKeySegment(renderId, 'render');
  const safeExt = sanitizeKeySegment(extension, 'mp4').toLowerCase();
  return validateObjectKey(`renders/${safeProd}/${safeRender}.${safeExt}`);
}

export function buildAmbientObjectKey(productionId: string): string {
  const safeProd = sanitizeKeySegment(productionId, 'production');
  return validateObjectKey(`audio/${safeProd}/ambient.wav`);
}

export function buildNarrationObjectKey(productionId: string, fileName: string): string {
  const safeProd = sanitizeKeySegment(productionId, 'production');
  const safeFile = sanitizeFileName(fileName, 'narration.mp3');
  return validateObjectKey(`audio/${safeProd}/${safeFile}`);
}

export function buildStoryboardObjectKey(productionId: string, sceneNumber: number): string {
  const safeProd = sanitizeKeySegment(productionId, 'production');
  const safeScene = Math.max(1, Math.floor(sceneNumber));
  return validateObjectKey(`storyboards/${safeProd}/scene-${safeScene}.svg`);
}

/**
 * Local filesystem media store for offline dev and tests.
 * Explicitly non-durable — objects live under the ephemeral local temp directory.
 */
export class LocalFsMediaStorageProvider implements MediaStorageProvider {
  readonly mode: MediaStorageMode = 'local-fs';
  readonly durable = false;
  readonly bucket: string | null = null;
  private readonly objectsRoot: string;

  constructor(objectsRoot = DEFAULT_OBJECTS_ROOT) {
    this.objectsRoot = path.resolve(objectsRoot);
  }

  private resolveSafeFilePath(rawKey: string): string {
    const safeKey = validateObjectKey(rawKey);
    const resolved = path.resolve(this.objectsRoot, ...safeKey.split('/'));
    if (!resolved.startsWith(this.objectsRoot + path.sep)) {
      throw new Error('Resolved media object path escapes confined storage directory.');
    }
    return resolved;
  }

  async putObject(
    key: string,
    data: Buffer,
    contentType: string,
  ): Promise<StoredMediaObjectRef> {
    const safeKey = validateObjectKey(key);
    const filePath = this.resolveSafeFilePath(safeKey);
    await fs.mkdir(path.dirname(filePath), { recursive: true });
    await fs.writeFile(filePath, data);
    return {
      object_key: safeKey,
      storage_provider: this.mode,
      storage_durable: false,
      bytes: data.length,
      content_type: contentType,
    };
  }

  async getObject(key: string): Promise<Buffer | null> {
    try {
      const filePath = this.resolveSafeFilePath(key);
      return await fs.readFile(filePath);
    } catch {
      return null;
    }
  }

  async deleteObject(key: string): Promise<boolean> {
    try {
      const filePath = this.resolveSafeFilePath(key);
      await fs.unlink(filePath);
      return true;
    } catch {
      return false;
    }
  }

  async exists(key: string): Promise<boolean> {
    try {
      const filePath = this.resolveSafeFilePath(key);
      await fs.access(filePath);
      return true;
    } catch {
      return false;
    }
  }
}

/**
 * Supabase Storage REST adapter for isolated staging buckets only.
 * Enforces staging bucket safety rules, scrubs secrets on errors, and reports
 * liveVerified=false until a real request succeeds against the staging endpoint.
 */
export class SupabaseMediaStorageProvider implements MediaStorageProvider {
  readonly mode: MediaStorageMode = 'supabase-storage';
  readonly durable = true;
  readonly bucket: string;

  private readonly supabaseUrl: string;
  private readonly secretKey: string;
  private readonly fetchImpl: typeof fetch;
  private liveVerified = false;

  constructor(options?: {
    supabaseUrl?: string;
    secretKey?: string;
    bucket?: string;
    fetchImpl?: typeof fetch;
  }) {
    const cfg = getServerConfig();
    const url = (options?.supabaseUrl ?? cfg.supabaseUrl).trim().replace(/\/+$/, '');
    const key = (options?.secretKey ?? cfg.supabaseSecretKey).trim();
    const bucket = (options?.bucket ?? cfg.stagingMediaBucket).trim();

    if (!url || !key) {
      throw new Error('Supabase media storage requires isolated staging SUPABASE_URL and SUPABASE_SECRET_KEY.');
    }
    const validatedBucket = validateStagingMediaBucketName(bucket);

    this.supabaseUrl = url;
    this.secretKey = key;
    this.bucket = validatedBucket;
    this.fetchImpl = options?.fetchImpl ?? globalThis.fetch;
  }

  isLiveVerified(): boolean {
    return this.liveVerified;
  }

  private buildObjectUrl(safeKey: string): string {
    const encodedKey = safeKey
      .split('/')
      .map((seg) => encodeURIComponent(seg))
      .join('/');
    return `${this.supabaseUrl}/storage/v1/object/${encodeURIComponent(this.bucket)}/${encodedKey}`;
  }

  private buildHeaders(extra?: Record<string, string>): Record<string, string> {
    return {
      apikey: this.secretKey,
      Authorization: `Bearer ${this.secretKey}`,
      ...extra,
    };
  }

  async putObject(
    key: string,
    data: Buffer,
    contentType: string,
  ): Promise<StoredMediaObjectRef> {
    const safeKey = validateObjectKey(key);
    const url = this.buildObjectUrl(safeKey);
    const res = await this.fetchImpl(url, {
      method: 'POST',
      headers: this.buildHeaders({
        'Content-Type': contentType || 'application/octet-stream',
        'x-upsert': 'true',
      }),
      body: new Uint8Array(data),
    });

    if (!res.ok) {
      const body = scrubSecretFromError(await res.text().catch(() => ''), this.secretKey);
      throw new Error(`Supabase media upload failed (HTTP ${res.status}): ${body.slice(0, 240)}`);
    }

    this.liveVerified = true;
    return {
      object_key: safeKey,
      storage_provider: this.mode,
      storage_durable: true,
      bytes: data.length,
      content_type: contentType,
    };
  }

  async getObject(key: string): Promise<Buffer | null> {
    const safeKey = validateObjectKey(key);
    const url = this.buildObjectUrl(safeKey);
    const res = await this.fetchImpl(url, {
      method: 'GET',
      headers: this.buildHeaders(),
    });

    if (res.status === 404) {
      this.liveVerified = true;
      return null;
    }

    if (!res.ok) {
      const body = scrubSecretFromError(await res.text().catch(() => ''), this.secretKey);
      throw new Error(`Supabase media download failed (HTTP ${res.status}): ${body.slice(0, 240)}`);
    }

    this.liveVerified = true;
    const arrayBuf = await res.arrayBuffer();
    return Buffer.from(arrayBuf);
  }

  async deleteObject(key: string): Promise<boolean> {
    const safeKey = validateObjectKey(key);
    const url = this.buildObjectUrl(safeKey);
    const res = await this.fetchImpl(url, {
      method: 'DELETE',
      headers: this.buildHeaders(),
    });

    if (res.status === 404) {
      this.liveVerified = true;
      return false;
    }

    if (!res.ok) {
      const body = scrubSecretFromError(await res.text().catch(() => ''), this.secretKey);
      throw new Error(`Supabase media delete failed (HTTP ${res.status}): ${body.slice(0, 240)}`);
    }

    this.liveVerified = true;
    return true;
  }

  async exists(key: string): Promise<boolean> {
    const safeKey = validateObjectKey(key);
    const url = this.buildObjectUrl(safeKey);
    const res = await this.fetchImpl(url, {
      method: 'HEAD',
      headers: this.buildHeaders(),
    });

    if (res.status === 404) {
      this.liveVerified = true;
      return false;
    }

    if (!res.ok) {
      const body = scrubSecretFromError(await res.text().catch(() => ''), this.secretKey);
      throw new Error(`Supabase media exists check failed (HTTP ${res.status}): ${body.slice(0, 240)}`);
    }

    this.liveVerified = true;
    return true;
  }
}

const defaultLocalMediaProvider = new LocalFsMediaStorageProvider();
let cachedSupabaseMediaProvider: {
  cacheKey: string;
  provider: SupabaseMediaStorageProvider;
} | null = null;
let activeMediaProviderOverride: MediaStorageProvider | null = null;

export function getMediaStorageProvider(): MediaStorageProvider {
  if (activeMediaProviderOverride) return activeMediaProviderOverride;
  const cfg = getServerConfig();
  if (cfg.supabaseConfigured && cfg.stagingMediaBucket) {
    const cacheKey = `${cfg.supabaseUrl}::${cfg.stagingMediaBucket}`;
    if (!cachedSupabaseMediaProvider || cachedSupabaseMediaProvider.cacheKey !== cacheKey) {
      cachedSupabaseMediaProvider = {
        cacheKey,
        provider: new SupabaseMediaStorageProvider({
          supabaseUrl: cfg.supabaseUrl,
          secretKey: cfg.supabaseSecretKey,
          bucket: cfg.stagingMediaBucket,
        }),
      };
    }
    return cachedSupabaseMediaProvider.provider;
  }
  return defaultLocalMediaProvider;
}

export function setMediaStorageProviderForTests(provider: MediaStorageProvider | null): void {
  activeMediaProviderOverride = provider;
}

export function getMediaStorageStatus(): MediaStorageStatus {
  const cfg = getServerConfig();
  const provider = getMediaStorageProvider();
  const isSupabase = provider instanceof SupabaseMediaStorageProvider;
  const configured =
    provider.mode === 'supabase-storage'
      ? Boolean(activeMediaProviderOverride || (cfg.supabaseConfigured && cfg.stagingMediaBucket))
      : false;
  const liveVerified = isSupabase ? provider.isLiveVerified() : false;

  return {
    mode: provider.mode,
    durable: provider.durable,
    configured,
    liveVerified,
    bucket: provider.bucket,
    nonDurableWarning: provider.durable
      ? null
      : 'Generated media assets (MP4, WAV, PNG, SVG) are stored on the ephemeral local filesystem and are NOT durable across container restarts. Configure an isolated staging STAGING_MEDIA_BUCKET with staging Supabase credentials to enable durable object storage.',
  };
}

export async function removeLocalMediaObjectsForTests(): Promise<void> {
  await fs.rm(DEFAULT_OBJECTS_ROOT, { recursive: true, force: true }).catch(() => undefined);
}
