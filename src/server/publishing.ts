import { randomUUID } from 'node:crypto';
import { logEvent } from './logger.js';
import { ProductionActor, ProductionPackage, getProduction } from './production.js';
import { PublishingPlatform, getPublishingAdapterStatuses } from './providers.js';
import {
  PublishHistoryEntry,
  createHistoryId,
  getInMemoryStorageRepository,
  getStorageRepository,
} from './repository.js';

export type PublishMode = 'manual_upload' | 'auto_api';
export type PublishStatus =
  | 'ready_for_manual_upload'
  | 'manual_required'
  | 'simulated_dry_run'
  | 'manually_published'
  | 'failed';

export interface ManualUploadKit {
  platform: PublishingPlatform;
  title: string;
  caption: string;
  hashtags: string[];
  disclosure_line: string;
  aspect_ratio: string;
  subtitles_available: boolean;
  video_mp4_available: boolean;
  character_limit: number;
  checklist: string[];
}

export interface PublishRecord {
  id: string;
  production_id: string;
  story_id: string;
  story_title: string;
  story_genre: string;
  story_classification: string;
  platform: PublishingPlatform;
  mode: PublishMode;
  status: PublishStatus;
  is_live_published: boolean;
  simulated: boolean;
  external_post_id: string | null;
  published_url: string | null;
  attempt_count: number;
  last_error: string | null;
  script_revision: number;
  render_id: string;
  manual_kit: ManualUploadKit;
  created_by: ProductionActor;
  confirmed_by: ProductionActor | null;
  confirmed_at: string | null;
  created_at: string;
  updated_at: string;
}

export class PublishingError extends Error {
  statusCode: number;

  constructor(message: string, statusCode = 400) {
    super(message);
    this.name = 'PublishingError';
    this.statusCode = statusCode;
  }
}

export const VALID_PLATFORMS: ReadonlySet<PublishingPlatform> = new Set([
  'youtube',
  'tiktok',
  'instagram',
  'facebook',
  'x',
]);

const PLATFORM_CHAR_LIMITS: Record<PublishingPlatform, number> = {
  youtube: 100,
  tiktok: 2200,
  instagram: 2200,
  facebook: 5000,
  x: 280,
};

const publishRecordsById = new Map<string, PublishRecord>();

function validateSafeExternalUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new PublishingError('publishedUrl is required.', 400);
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new PublishingError('publishedUrl must be a valid HTTP(S) URL.', 400);
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new PublishingError('publishedUrl must use https:// or http:// scheme.', 400);
  }
  return parsed.toString();
}

export function buildManualUploadKit(
  prod: ProductionPackage,
  platform: PublishingPlatform,
  customCaption?: string,
  customHashtags?: string[],
): ManualUploadKit {
  const limit = PLATFORM_CHAR_LIMITS[platform];
  const baseTags = [
    'BehindOurBehaviour',
    prod.story_genre.replace(/[^a-zA-Z0-9]/g, ''),
    prod.story_classification === 'fictional'
      ? 'OriginalStory'
      : prod.story_classification === 'documented_real'
        ? 'TrueStory'
        : 'InspiredByRealEvents',
    'ShortFormStory',
  ].filter(Boolean);

  const hashtags = (customHashtags && customHashtags.length > 0 ? customHashtags : baseTags)
    .map((t) => t.trim().replace(/^#+/, '').replace(/[^a-zA-Z0-9_]/g, ''))
    .filter(Boolean)
    .slice(0, 8)
    .map((t) => `#${t}`);

  const disclosureLine = `${prod.disclosure_label}: ${prod.disclosure_text}`;
  const rawBody =
    customCaption?.trim() ||
    `${prod.script.hook}\n\n${disclosureLine}`;
  const tagLine = hashtags.join(' ');
  const fullCaption =
    platform === 'x'
      ? `${prod.script.hook.slice(0, Math.max(40, limit - tagLine.length - 4))}\n${tagLine}`.slice(0, limit)
      : `${rawBody}\n\n${tagLine}`.slice(0, limit);

  const checklist = [
    `Verify final video aspect ratio (${prod.aspect_ratio}) and watermark ("${prod.render.watermark.text}").`,
    prod.render.mp4_artifact_ready
      ? 'Download rendered preview MP4 (note: add final TTS/recorded voiceover track if desired).'
      : 'Render final video locally using the FFmpeg recipe and exported SRT subtitles.',
    prod.render.subtitles_generated
      ? `Upload or confirm burned-in subtitles (${prod.render.subtitle_cue_count} cues, SRT/VTT available).`
      : 'Add captions manually before publishing.',
    `Include classification disclosure: "${prod.disclosure_label}".`,
    platform === 'youtube'
      ? 'Select Shorts/Video audience settings and paste title + description.'
      : `Upload via ${platform.toUpperCase()} creator app and paste the prepared caption.`,
    'Return here and paste the live post URL to confirm manual publication.',
  ];

  return {
    platform,
    title: prod.script.title.slice(0, 100),
    caption: fullCaption,
    hashtags,
    disclosure_line: disclosureLine,
    aspect_ratio: prod.aspect_ratio,
    subtitles_available: prod.render.subtitles_generated,
    video_mp4_available: prod.render.mp4_artifact_ready,
    character_limit: limit,
    checklist,
  };
}

function assertProductionPublishReady(prod: ProductionPackage): void {
  if (
    prod.approval.status !== 'approved' ||
    prod.approval.approved_script_revision !== prod.script.revision ||
    prod.approval.approved_render_id !== prod.render.id
  ) {
    throw new PublishingError(
      'Publishing blocked: production package requires current ADMIN human approval matching the latest script and render revision.',
      400,
    );
  }
  if (!prod.qc || prod.qc.blocking_failures.length > 0) {
    throw new PublishingError(
      'Publishing blocked: automated QC has unresolved blocking failure(s).',
      400,
    );
  }
}

export async function createPublishAttempt(input: {
  productionId: string;
  platform: unknown;
  mode?: unknown;
  dryRun?: unknown;
  caption?: unknown;
  hashtags?: unknown;
  actor: ProductionActor;
  canPublish: boolean;
}): Promise<PublishRecord> {
  if (!input.canPublish) {
    throw new PublishingError(
      'Forbidden: publishing requires ADMIN permission (publishing:publish).',
      403,
    );
  }

  const rawPlatform = typeof input.platform === 'string' ? input.platform.trim().toLowerCase() : '';
  if (!VALID_PLATFORMS.has(rawPlatform as PublishingPlatform)) {
    throw new PublishingError(
      'Invalid platform. Expected one of: youtube, tiktok, instagram, facebook, x.',
      400,
    );
  }
  const platform = rawPlatform as PublishingPlatform;

  const mode: PublishMode =
    input.mode === 'auto_api' ? 'auto_api' : 'manual_upload';
  const dryRun = Boolean(input.dryRun);

  let prod: ProductionPackage;
  try {
    prod = await getProduction(input.productionId);
  } catch {
    throw new PublishingError(`Production package "${input.productionId}" not found.`, 404);
  }

  // Strictly enforce human approval and QC before publishing or staging manual upload
  assertProductionPublishReady(prod);

  const customCaption = typeof input.caption === 'string' ? input.caption.slice(0, 5000) : undefined;
  const customHashtags = Array.isArray(input.hashtags)
    ? input.hashtags.map((h) => String(h))
    : undefined;
  const manualKit = buildManualUploadKit(prod, platform, customCaption, customHashtags);
  const adapterStatus = getPublishingAdapterStatuses()[platform];

  let status: PublishStatus;
  let simulated = false;
  let lastError: string | null = null;

  if (mode === 'manual_upload') {
    status = 'ready_for_manual_upload';
    simulated = false;
  } else if (dryRun) {
    status = 'simulated_dry_run';
    simulated = true;
  } else if (!adapterStatus.credentialsConfigured) {
    // Honest fallback: never fabricate live publishing success when credentials are missing
    status = 'manual_required';
    simulated = false;
    lastError = `Missing server credentials (${adapterStatus.missingEnvVars.join(', ')}). Use the prepared manual-upload fallback kit.`;
  } else {
    // Even if env vars exist, staging does not execute unreviewed live external POSTs automatically
    status = 'manual_required';
    simulated = false;
    lastError = `Live ${platform.toUpperCase()} API client is not activated in staging; use manual-upload kit.`;
  }

  const now = new Date().toISOString();
  const record: PublishRecord = {
    id: `pub-${randomUUID()}`,
    production_id: prod.id,
    story_id: prod.story_id,
    story_title: prod.story_title,
    story_genre: prod.story_genre,
    story_classification: prod.story_classification,
    platform,
    mode,
    status,
    is_live_published: false,
    simulated,
    external_post_id: null,
    published_url: null,
    attempt_count: 1,
    last_error: lastError,
    script_revision: prod.script.revision,
    render_id: prod.render.id,
    manual_kit: manualKit,
    created_by: { userId: input.actor.userId, role: input.actor.role },
    confirmed_by: null,
    confirmed_at: null,
    created_at: now,
    updated_at: now,
  };

  const repo = getStorageRepository();
  publishRecordsById.set(record.id, structuredClone(record));
  await repo.savePublishRecord(record);
  await repo.appendPublishHistory({
    id: createHistoryId('pubh'),
    publish_id: record.id,
    production_id: record.production_id,
    platform: record.platform,
    from_status: null,
    to_status: record.status,
    attempt_count: record.attempt_count,
    note: lastError ?? `Created ${mode} publish record.`,
    actor: { userId: input.actor.userId, role: input.actor.role },
    created_at: now,
  });
  logEvent({
    level: lastError ? 'warn' : 'info',
    category: 'publish',
    message: `Created ${platform.toUpperCase()} publish record (${mode} -> ${status}; live_published=false).`,
    storyId: prod.story_id,
    productionId: prod.id,
    actor: input.actor,
  });
  return structuredClone(record);
}

export async function confirmManualUpload(
  publishId: string,
  input: {
    publishedUrl: unknown;
    actor: ProductionActor;
    canPublish: boolean;
  },
): Promise<PublishRecord> {
  if (!input.canPublish) {
    throw new PublishingError(
      'Forbidden: confirming publication requires ADMIN permission (publishing:publish).',
      403,
    );
  }
  const repo = getStorageRepository();
  const existing =
    publishRecordsById.get(publishId) ?? (await repo.getPublishRecord(publishId));
  if (!existing) throw new PublishingError('Publish record not found.', 404);
  const fromStatus = existing.status;

  const safeUrl = validateSafeExternalUrl(String(input.publishedUrl ?? ''));
  const now = new Date().toISOString();
  existing.status = 'manually_published';
  existing.is_live_published = true;
  existing.simulated = false;
  existing.published_url = safeUrl;
  existing.last_error = null;
  existing.confirmed_by = { userId: input.actor.userId, role: input.actor.role };
  existing.confirmed_at = now;
  existing.updated_at = now;

  publishRecordsById.set(existing.id, structuredClone(existing));
  await repo.savePublishRecord(existing);
  await repo.appendPublishHistory({
    id: createHistoryId('pubh'),
    publish_id: existing.id,
    production_id: existing.production_id,
    platform: existing.platform,
    from_status: fromStatus,
    to_status: existing.status,
    attempt_count: existing.attempt_count,
    note: `Confirmed manual upload: ${safeUrl}`,
    actor: { userId: input.actor.userId, role: input.actor.role },
    created_at: now,
  });

  logEvent({
    category: 'publish',
    message: `Confirmed manual upload on ${existing.platform.toUpperCase()}: ${safeUrl}`,
    storyId: existing.story_id,
    productionId: existing.production_id,
    actor: input.actor,
  });
  return structuredClone(existing);
}

export async function retryPublishRecord(
  publishId: string,
  input: { actor: ProductionActor; canPublish: boolean },
): Promise<PublishRecord> {
  if (!input.canPublish) {
    throw new PublishingError(
      'Forbidden: retrying publication requires ADMIN permission (publishing:publish).',
      403,
    );
  }
  const repo = getStorageRepository();
  const existing =
    publishRecordsById.get(publishId) ?? (await repo.getPublishRecord(publishId));
  if (!existing) throw new PublishingError('Publish record not found.', 404);
  if (existing.status === 'manually_published') {
    throw new PublishingError('Cannot retry a record that is already manually published.', 400);
  }
  const fromStatus = existing.status;

  const prod = await getProduction(existing.production_id);
  assertProductionPublishReady(prod);

  const adapterStatus = getPublishingAdapterStatuses()[existing.platform];
  const now = new Date().toISOString();
  existing.attempt_count += 1;
  existing.updated_at = now;
  if (existing.mode === 'manual_upload') {
    existing.status = 'ready_for_manual_upload';
    existing.last_error = null;
  } else if (!adapterStatus.credentialsConfigured) {
    existing.status = 'manual_required';
    existing.last_error = `Still missing server credentials (${adapterStatus.missingEnvVars.join(', ')}). Manual-upload fallback ready.`;
  } else {
    existing.status = 'manual_required';
    existing.last_error = `Staging keeps automated live publishing disabled; use manual-upload kit.`;
  }

  publishRecordsById.set(existing.id, structuredClone(existing));
  await repo.savePublishRecord(existing);
  await repo.appendPublishHistory({
    id: createHistoryId('pubh'),
    publish_id: existing.id,
    production_id: existing.production_id,
    platform: existing.platform,
    from_status: fromStatus,
    to_status: existing.status,
    attempt_count: existing.attempt_count,
    note: existing.last_error ?? 'Retried publish attempt.',
    actor: { userId: input.actor.userId, role: input.actor.role },
    created_at: now,
  });

  logEvent({
    level: 'info',
    category: 'publish',
    message: `Retried ${existing.platform.toUpperCase()} publish record (attempt ${existing.attempt_count} -> ${existing.status}).`,
    storyId: existing.story_id,
    productionId: existing.production_id,
    actor: input.actor,
  });
  return structuredClone(existing);
}

export function listPublishRecords(filters?: {
  productionId?: string;
  platform?: string;
}): PublishRecord[] {
  return Array.from(publishRecordsById.values())
    .filter((r) => {
      if (filters?.productionId && r.production_id !== filters.productionId) return false;
      if (filters?.platform && r.platform !== filters.platform) return false;
      return true;
    })
    .sort((a, b) => Date.parse(b.updated_at) - Date.parse(a.updated_at))
    .map((r) => structuredClone(r));
}

export function getPublishRecord(publishId: string): PublishRecord | null {
  const found = publishRecordsById.get(publishId);
  return found ? structuredClone(found) : null;
}

export async function getPublishHistory(publishId: string): Promise<PublishHistoryEntry[]> {
  return getStorageRepository().listPublishHistory(publishId);
}

export async function hydratePublishingFromStorage(): Promise<number> {
  const persisted = await getStorageRepository().listPublishRecords();
  publishRecordsById.clear();
  for (const record of persisted) {
    publishRecordsById.set(record.id, structuredClone(record));
  }
  return persisted.length;
}

export function clearPublishingCacheForRestart(): void {
  publishRecordsById.clear();
}

export function resetPublishingForTests(): void {
  publishRecordsById.clear();
  const mem = getInMemoryStorageRepository();
  const snap = mem.exportSnapshot();
  mem.importSnapshot({
    ...snap,
    publishRecords: [],
    publishHistory: [],
  });
}
