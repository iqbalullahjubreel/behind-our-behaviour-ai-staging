import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  AspectRatio,
  MEDIA_BASE_DIR,
  escapeXml,
  getGenrePalette,
  sanitizeIdSegment,
} from './media.js';
import {
  buildVisualAssetObjectKey,
  getMediaStorageProvider,
  type MediaStorageMode,
} from './mediaStorage.js';
import { validateExternalApiBaseUrl } from './providers.js';
import { getStorageRepository } from './repository.js';

export type VisualAssetSource = 'ai_generated' | 'local_illustration' | 'placeholder_card';

export interface SceneCharacterAppearance {
  id: string;
  name: string;
  visual_appearance: string;
}

export interface VisualAssetRecord {
  id: string;
  story_id: string;
  production_id: string | null;
  scene_number: number | null;
  title: string;
  description: string;
  mood: string;
  location: string;
  aspect_ratio: AspectRatio;
  character_ids: string[];
  character_appearance_snapshot: string;
  mime_type: 'image/svg+xml' | 'image/png';
  file_name: string;
  object_key?: string;
  storage_provider?: MediaStorageMode;
  storage_durable?: boolean;
  bytes: number;
  asset_source: VisualAssetSource;
  is_ai_generated: boolean;
  provider_id: string;
  created_at: string;
}

export interface ImageGenerationInput {
  prompt: string;
  aspectRatio: AspectRatio;
  genre: string;
  mood: string;
  location: string;
  storyTitle: string;
  sceneNumber: number;
  totalScenes: number;
  captionText: string;
  cameraDirection: string;
  disclosureLabel: string;
  watermarkText: string;
  characters: SceneCharacterAppearance[];
  includeWatermark?: boolean;
  includeCaptionBox?: boolean;
}

export interface ImageGenerationResult {
  ok: true;
  buffer: Buffer;
  mimeType: 'image/svg+xml' | 'image/png';
  assetSource: VisualAssetSource;
  isAiGenerated: boolean;
  providerId: string;
}

export interface ImageGenerationProvider {
  readonly id: string;
  readonly name: string;
  readonly isAiProvider: boolean;
  isConfigured(env?: NodeJS.ProcessEnv): boolean;
  generate(input: ImageGenerationInput, env?: NodeJS.ProcessEnv): Promise<ImageGenerationResult>;
}

const LIBRARY_DIR = path.resolve(MEDIA_BASE_DIR, 'library');
const assetsById = new Map<string, VisualAssetRecord>();

function resolveSafeLibraryPath(fileName: string): string {
  const clean = fileName.replace(/[^a-zA-Z0-9._-]/g, '');
  if (!clean || clean === '.' || clean === '..' || clean.includes('..')) {
    throw new Error('Invalid asset library filename.');
  }
  const resolved = path.resolve(LIBRARY_DIR, clean);
  if (!resolved.startsWith(LIBRARY_DIR + path.sep)) {
    throw new Error('Asset path escapes confined library directory.');
  }
  return resolved;
}

function hashSeed(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

function wrapLines(text: string, maxChars: number, maxLines: number): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (candidate.length <= maxChars) {
      current = candidate;
    } else {
      if (current) lines.push(current);
      current = word;
      if (lines.length >= maxLines - 1) break;
    }
  }
  if (current && lines.length < maxLines) lines.push(current);
  return lines;
}

/**
 * Renders a consistent, stylized faceless silhouette SVG for a recurring character.
 * Appearance traits stay stable across scenes/episodes via deterministic hashing + appearance keywords.
 */
function renderCharacterSilhouette(
  ch: SceneCharacterAppearance,
  centerX: number,
  groundY: number,
  scale: number,
  accentColor: string,
  silhouetteFill: string,
): string {
  const app = ch.visual_appearance.toLowerCase();
  const seed = hashSeed(ch.id);
  const hasCoat = /coat|trench|jacket|blazer|hood/.test(app) || seed % 2 === 0;
  const hasHat = /hat|cap|fedora|beanie/.test(app);
  const hasGlasses = /glass|spectacle/.test(app);
  const shoulderW = Math.round((hasCoat ? 62 : 48) * scale);
  const torsoH = Math.round((hasCoat ? 155 : 122) * scale);
  const headR = Math.round(24 * scale);
  const headY = groundY - torsoH - Math.round(16 * scale);
  const bodyTop = headY + headR - 2;
  const rim = seed % 3 === 0 ? accentColor : '#e2e8f0';

  return `
  <g opacity="0.96">
    <!-- Rim glow -->
    <ellipse cx="${centerX}" cy="${headY + 12 * scale}" rx="${shoulderW * 0.9}" ry="${torsoH * 0.65}" fill="${rim}" fill-opacity="0.09" />
    <!-- Legs / Long coat -->
    <path d="M ${centerX - shoulderW} ${bodyTop + 14 * scale} Q ${centerX - shoulderW * 0.8} ${bodyTop - 4 * scale} ${centerX - 18 * scale} ${bodyTop} L ${centerX + 18 * scale} ${bodyTop} Q ${centerX + shoulderW * 0.8} ${bodyTop - 4 * scale} ${centerX + shoulderW} ${bodyTop + 14 * scale} L ${centerX + shoulderW * (hasCoat ? 0.92 : 0.68)} ${groundY} L ${centerX - shoulderW * (hasCoat ? 0.92 : 0.68)} ${groundY} Z" fill="${silhouetteFill}" stroke="${rim}" stroke-opacity="0.45" stroke-width="1.5" />
    <!-- Head (faceless) -->
    <circle cx="${centerX}" cy="${headY}" r="${headR}" fill="${silhouetteFill}" stroke="${rim}" stroke-opacity="0.55" stroke-width="1.8" />
    ${hasHat ? `<rect x="${centerX - headR * 1.4}" y="${headY - headR * 0.65}" width="${headR * 2.8}" height="${Math.round(6 * scale)}" rx="2" fill="${silhouetteFill}" stroke="${rim}" stroke-opacity="0.45" /><path d="M ${centerX - headR * 0.9} ${headY - headR * 0.65} L ${centerX - headR * 0.72} ${headY - headR * 1.4} L ${centerX + headR * 0.72} ${headY - headR * 1.4} L ${centerX + headR * 0.9} ${headY - headR * 0.65} Z" fill="${silhouetteFill}" />` : ''}
    ${hasGlasses ? `<rect x="${centerX - headR * 0.55}" y="${headY - 3 * scale}" width="${headR * 0.42}" height="${5 * scale}" rx="1.5" fill="none" stroke="${accentColor}" stroke-opacity="0.7" stroke-width="1.5" /><rect x="${centerX + headR * 0.13}" y="${headY - 3 * scale}" width="${headR * 0.42}" height="${5 * scale}" rx="1.5" fill="none" stroke="${accentColor}" stroke-opacity="0.7" stroke-width="1.5" />` : ''}
  </g>`;
}

/**
 * Generates layered, moody, faceless-storytelling SVG scene art tailored to location, mood, and genre.
 * Honestly labeled as local illustration (never AI-generated).
 */
export function generateIllustratedSceneSvg(input: ImageGenerationInput): string {
  const dims =
    input.aspectRatio === '16:9'
      ? { w: 960, h: 540 }
      : input.aspectRatio === '1:1'
        ? { w: 720, h: 720 }
        : { w: 540, h: 960 };
  const palette = getGenrePalette(input.genre);
  const horizonY = Math.round(dims.h * 0.67);
  const locLower = `${input.location} ${input.prompt}`.toLowerCase();
  const showWatermark = input.includeWatermark !== false && Boolean(input.watermarkText.trim());
  const showCaptionBox = input.includeCaptionBox !== false;
  const seed = hashSeed(`${input.storyTitle}-${input.sceneNumber}-${input.mood}`);

  // Environment backdrop layer
  let envSvg = '';
  if (/city|skyline|street|building|office|balcony/.test(locLower)) {
    const bars = Array.from({ length: 11 }, (_, i) => {
      const bw = Math.round(dims.w / 10);
      const bh = Math.round(dims.h * (0.16 + (((seed + i * 37) % 30) / 100)));
      const bx = i * Math.round(dims.w / 10) - 10;
      return `<rect x="${bx}" y="${horizonY - bh}" width="${bw - 6}" height="${bh}" fill="#020617" fill-opacity="0.82" />
      <rect x="${bx + 12}" y="${horizonY - bh + 20}" width="6" height="8" fill="${palette.accent}" fill-opacity="0.38" />
      <rect x="${bx + 26}" y="${horizonY - bh + 44}" width="6" height="8" fill="#fef3c7" fill-opacity="0.32" />`;
    }).join('');
    envSvg = `${bars}`;
  } else if (/door|hall|corridor|room|house|home|apartment|kitchen/.test(locLower)) {
    const doorW = Math.round(dims.w * 0.28);
    const doorH = Math.round(dims.h * 0.42);
    const dx = Math.round(dims.w * 0.5 - doorW / 2);
    const dy = horizonY - doorH;
    envSvg = `
    <polygon points="0,0 ${dx},${dy} ${dx},${horizonY} 0,${dims.h}" fill="#020617" fill-opacity="0.45" />
    <polygon points="${dims.w},0 ${dx + doorW},${dy} ${dx + doorW},${horizonY} ${dims.w},${dims.h}" fill="#020617" fill-opacity="0.45" />
    <rect x="${dx}" y="${dy}" width="${doorW}" height="${doorH}" fill="#09090b" stroke="${palette.accent}" stroke-opacity="0.45" stroke-width="2" />
    <rect x="${dx + doorW - 22}" y="${dy + Math.round(doorH * 0.14)}" width="14" height="${Math.round(doorH * 0.86)}" fill="${palette.accent}" fill-opacity="0.22" />
    <polygon points="${dx + doorW - 18},${horizonY} ${dx + doorW + 100},${dims.h} ${dx - 40},${dims.h} ${dx + doorW - 22},${horizonY}" fill="${palette.accent}" fill-opacity="0.11" />`;
  } else if (/forest|woods|mountain|island|fog|field|road|survival/.test(locLower)) {
    envSvg = `
    <path d="M 0 ${horizonY} Q ${dims.w * 0.25} ${horizonY - 120} ${dims.w * 0.5} ${horizonY - 40} T ${dims.w} ${horizonY - 90} L ${dims.w} ${horizonY} Z" fill="#020617" fill-opacity="0.58" />
    <circle cx="${Math.round(dims.w * 0.72)}" cy="${Math.round(dims.h * 0.28)}" r="${Math.round(Math.min(dims.w, dims.h) * 0.09)}" fill="${palette.accent}" fill-opacity="0.24" />`;
  } else {
    // Cinematic window + angled spotlight shaft
    const wx = Math.round(dims.w * 0.62);
    const wy = Math.round(dims.h * 0.22);
    const ww = Math.round(dims.w * 0.26);
    const wh = Math.round(dims.h * 0.34);
    envSvg = `
    <rect x="${wx}" y="${wy}" width="${ww}" height="${wh}" fill="${palette.accent}" fill-opacity="0.16" stroke="${palette.accent}" stroke-opacity="0.42" stroke-width="2" />
    <line x1="${wx + ww / 2}" y1="${wy}" x2="${wx + ww / 2}" y2="${wy + wh}" stroke="#020617" stroke-opacity="0.7" stroke-width="4" />
    <line x1="${wx}" y1="${wy + wh / 2}" x2="${wx + ww}" y2="${wy + wh / 2}" stroke="#020617" stroke-opacity="0.7" stroke-width="4" />
    <polygon points="${wx},${wy + wh} ${wx + ww},${wy + wh} ${dims.w * 0.35},${dims.h} 0,${dims.h}" fill="${palette.accent}" fill-opacity="0.09" />`;
  }

  // Atmospheric rain / dust particles
  const particles = Array.from({ length: 18 }, (_, i) => {
    const px = (seed * (i + 3) * 29) % dims.w;
    const py = (seed * (i + 7) * 17) % horizonY;
    return /rain|night|storm|mystery|suspense/.test(locLower)
      ? `<line x1="${px}" y1="${py}" x2="${px - 4}" y2="${py + 18}" stroke="${palette.text}" stroke-opacity="0.14" stroke-width="1" />`
      : `<circle cx="${px}" cy="${py}" r="${(i % 2) + 1}" fill="${palette.accent}" fill-opacity="0.22" />`;
  }).join('');

  // Consistent recurring character silhouettes
  const chars = input.characters.slice(0, 2);
  const scale = dims.w > 700 ? 0.95 : 1.0;
  let charSvg = '';
  if (chars.length === 1) {
    charSvg = renderCharacterSilhouette(
      chars[0],
      Math.round(dims.w * 0.42),
      horizonY + 26,
      scale,
      palette.accent,
      '#090b10',
    );
  } else if (chars.length === 2) {
    charSvg =
      renderCharacterSilhouette(chars[0], Math.round(dims.w * 0.34), horizonY + 26, scale * 0.96, palette.accent, '#090b10') +
      renderCharacterSilhouette(chars[1], Math.round(dims.w * 0.68), horizonY + 20, scale * 0.9, '#94a3b8', '#0d111a');
  }

  // Perspective floor lines for depth
  const floorLines = `
  <rect x="0" y="${horizonY}" width="${dims.w}" height="${dims.h - horizonY}" fill="url(#floor)" />
  <line x1="0" y1="${horizonY}" x2="${dims.w}" y2="${horizonY}" stroke="${palette.accent}" stroke-opacity="0.3" stroke-width="1.5" />`;

  const captionLines = wrapLines(input.captionText || input.prompt, dims.w > 700 ? 48 : 30, 3);
  const promptLines = wrapLines(input.prompt, dims.w > 700 ? 58 : 38, 2);
  const charLabel = chars.length > 0 ? chars.map((c) => c.name).join(' • ') : 'Environmental Frame';

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${dims.w}" height="${dims.h}" viewBox="0 0 ${dims.w} ${dims.h}">
  <defs>
    <linearGradient id="sky" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="${palette.bgStart}" />
      <stop offset="55%" stop-color="${palette.bgEnd}" />
      <stop offset="100%" stop-color="#020617" />
    </linearGradient>
    <linearGradient id="floor" x1="0%" y1="0%" x2="0%" y2="100%">
      <stop offset="0%" stop-color="#020617" stop-opacity="0.72" />
      <stop offset="100%" stop-color="#000000" stop-opacity="0.96" />
    </linearGradient>
    <radialGradient id="spot" cx="50%" cy="35%" r="60%">
      <stop offset="0%" stop-color="${palette.accent}" stop-opacity="0.28" />
      <stop offset="100%" stop-color="${palette.accent}" stop-opacity="0" />
    </radialGradient>
  </defs>
  <rect width="${dims.w}" height="${dims.h}" fill="url(#sky)" />
  <rect width="${dims.w}" height="${dims.h}" fill="url(#spot)" />
  ${envSvg}
  ${particles}
  ${floorLines}
  ${charSvg}

  <!-- Subtle cinematic letterbox vignette -->
  <rect x="0" y="0" width="${dims.w}" height="92" fill="#000000" fill-opacity="0.34" />
  <rect x="24" y="24" width="${dims.w - 48}" height="28" rx="4" fill="#000000" fill-opacity="0.45" />
  <text x="36" y="42" fill="${palette.accent}" font-family="DejaVu Sans, sans-serif" font-size="12" font-weight="bold">SCENE ${input.sceneNumber}/${input.totalScenes} • ${escapeXml(input.genre.toUpperCase().slice(0, 16))}</text>
  <text x="${dims.w - 36}" y="42" text-anchor="end" fill="#e2e8f0" fill-opacity="0.88" font-family="DejaVu Sans, sans-serif" font-size="11">LOCAL ILLUSTRATION • NOT AI IMAGE</text>
  <text x="28" y="76" fill="#f8fafc" font-family="DejaVu Sans, sans-serif" font-size="18" font-weight="bold">${escapeXml(input.storyTitle.slice(0, 36))}</text>
  <text x="28" y="96" fill="${palette.accent}" fill-opacity="0.9" font-family="DejaVu Sans, sans-serif" font-size="11">${escapeXml(input.location.slice(0, 42))} • ${escapeXml(charLabel.slice(0, 36))}</text>
  ${promptLines
    .map(
      (line, idx) =>
        `<text x="28" y="${horizonY + 54 + idx * 18}" fill="#cbd5e1" fill-opacity="0.72" font-family="DejaVu Sans, sans-serif" font-size="11">${escapeXml(line)}</text>`,
    )
    .join('\n  ')}
  ${
    showCaptionBox
      ? `<rect x="28" y="${dims.h - 178}" width="${dims.w - 56}" height="106" rx="10" fill="#000000" fill-opacity="0.62" stroke="${palette.accent}" stroke-opacity="0.25" />
  ${captionLines
    .map(
      (line, idx) =>
        `<text x="${dims.w / 2}" y="${dims.h - 140 + idx * 24}" text-anchor="middle" fill="#ffffff" font-family="DejaVu Sans, sans-serif" font-size="16" font-weight="bold">${escapeXml(line)}</text>`,
    )
    .join('\n  ')}`
      : ''
  }
  ${
    showWatermark
      ? `<text x="${dims.w - 28}" y="${dims.h - 26}" text-anchor="end" fill="#ffffff" fill-opacity="0.68" font-family="DejaVu Sans, sans-serif" font-size="12" font-weight="bold">${escapeXml(input.watermarkText.slice(0, 40))}</text>`
      : ''
  }
</svg>`;
}

export class LocalIllustratedSceneProvider implements ImageGenerationProvider {
  readonly id = 'visual-local-illustrator';
  readonly name = 'Local Illustrated SVG Scene Generator';
  readonly isAiProvider = false;

  isConfigured(): boolean {
    return true;
  }

  async generate(input: ImageGenerationInput): Promise<ImageGenerationResult> {
    const svg = generateIllustratedSceneSvg(input);
    return {
      ok: true,
      buffer: Buffer.from(svg, 'utf8'),
      mimeType: 'image/svg+xml',
      assetSource: 'local_illustration',
      isAiGenerated: false,
      providerId: this.id,
    };
  }
}

export class OpenAiCompatibleImageProvider implements ImageGenerationProvider {
  readonly id = 'visual-image-gen-api';
  readonly name = 'OpenAI-Compatible Image Generation Provider';
  readonly isAiProvider = true;

  isConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
    return Boolean(env.IMAGE_GEN_API_KEY?.trim());
  }

  async generate(
    input: ImageGenerationInput,
    env: NodeJS.ProcessEnv = process.env,
  ): Promise<ImageGenerationResult> {
    const apiKey = env.IMAGE_GEN_API_KEY?.trim();
    if (!apiKey) {
      throw new Error('IMAGE_GEN_API_KEY is not configured.');
    }
    const baseUrl = validateExternalApiBaseUrl(env.IMAGE_GEN_BASE_URL, 'https://api.openai.com/v1');
    const model = env.IMAGE_GEN_MODEL?.trim() || 'gpt-image-1';
    const size =
      input.aspectRatio === '16:9'
        ? '1536x1024'
        : input.aspectRatio === '1:1'
          ? '1024x1024'
          : '1024x1536';
    const charDesc = input.characters
      .map((c) => `${c.name}: ${c.visual_appearance || 'faceless silhouette'}`)
      .join('; ');
    const fullPrompt = [
      `Scene ${input.sceneNumber}/${input.totalScenes} of "${input.storyTitle}".`,
      `Action & event: ${input.prompt}.`,
      `Environment & location: ${input.location}.`,
      `Emotion & mood: ${input.mood}.`,
      `Genre aesthetic: cinematic faceless ${input.genre} short-form vertical storytelling, realistic moody lighting, high contrast, film grain.`,
      `Camera framing: ${input.cameraDirection || 'cinematic medium shot'}.`,
      `Recurring characters (maintain consistent appearance across scenes): ${charDesc || 'no visible face, silhouette framing'}.`,
      'No text, no captions, no speech bubbles, no watermark, no logos inside image.',
    ].join(' ');

    const res = await fetch(`${baseUrl}/images/generations`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model,
        prompt: fullPrompt.slice(0, 1800),
        size,
        response_format: 'b64_json',
      }),
      signal: AbortSignal.timeout(60_000),
    });

    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`Image generation API returned HTTP ${res.status}: ${text.slice(0, 200)}`);
    }
    const json = (await res.json()) as { data?: Array<{ b64_json?: string }> };
    const b64 = json.data?.[0]?.b64_json;
    if (!b64) {
      throw new Error('Image generation API returned no base64 image data.');
    }
    const buffer = Buffer.from(b64, 'base64');
    // Verify PNG magic signature (89 50 4E 47)
    if (buffer.length < 64 || buffer[0] !== 0x89 || buffer[1] !== 0x50 || buffer[2] !== 0x4e || buffer[3] !== 0x47) {
      throw new Error('Image generation API did not return a valid PNG image.');
    }
    return {
      ok: true,
      buffer,
      mimeType: 'image/png',
      assetSource: 'ai_generated',
      isAiGenerated: true,
      providerId: this.id,
    };
  }
}

export interface ImageProviderAvailability {
  configured: boolean;
  providerId: string;
  providerName: string;
  isAiProvider: boolean;
  missingEnvVars: string[];
  model: string | null;
  note: string;
}

let customImageProviderForTests: ImageGenerationProvider | null = null;

export function setImageProviderForTests(provider: ImageGenerationProvider | null): void {
  customImageProviderForTests = provider;
}

export function getImageProviderAvailability(
  env: NodeJS.ProcessEnv = process.env,
): ImageProviderAvailability {
  if (customImageProviderForTests) {
    const ok = customImageProviderForTests.isConfigured(env);
    return {
      configured: ok && customImageProviderForTests.isAiProvider,
      providerId: customImageProviderForTests.id,
      providerName: customImageProviderForTests.name,
      isAiProvider: customImageProviderForTests.isAiProvider,
      missingEnvVars: ok ? [] : ['IMAGE_GEN_API_KEY'],
      model: env.IMAGE_GEN_MODEL?.trim() || 'custom-test-provider',
      note: customImageProviderForTests.isAiProvider
        ? `Connected to ${customImageProviderForTests.name}.`
        : 'Using local SVG illustration fallback — NOT AI-generated imagery.',
    };
  }
  const remote = new OpenAiCompatibleImageProvider();
  if (remote.isConfigured(env)) {
    return {
      configured: true,
      providerId: remote.id,
      providerName: remote.name,
      isAiProvider: true,
      missingEnvVars: [],
      model: env.IMAGE_GEN_MODEL?.trim() || 'gpt-image-1',
      note: 'External AI image generation is configured on the server.',
    };
  }
  return {
    configured: false,
    providerId: 'visual-local-illustrator',
    providerName: 'Local Illustrated SVG Scene Generator (Fallback)',
    isAiProvider: false,
    missingEnvVars: ['IMAGE_GEN_API_KEY'],
    model: null,
    note: 'IMAGE_GEN_API_KEY is not configured. Scenes use local SVG illustrations as a clearly labelled fallback — NOT AI-generated imagery.',
  };
}

export function resolveImageProvider(
  preference?: 'auto' | 'local' | 'api',
  env: NodeJS.ProcessEnv = process.env,
): ImageGenerationProvider {
  if (customImageProviderForTests) return customImageProviderForTests;
  const local = new LocalIllustratedSceneProvider();
  const remote = new OpenAiCompatibleImageProvider();
  if (preference === 'local') return local;
  if (preference === 'api') return remote;
  return remote.isConfigured(env) ? remote : local;
}

export interface SceneVisualGenerationOutcome {
  result: ImageGenerationResult;
  fallbackUsed: boolean;
  providerError: string | null;
}

/**
 * Generates a single scene visual while honestly recording whether a local SVG fallback was used
 * due to a missing key or external provider error. Never masks failures as AI-generated imagery.
 */
export async function generateSceneVisualWithMeta(
  input: ImageGenerationInput,
  options?: {
    preference?: 'auto' | 'local' | 'api';
    allowFallbackOnError?: boolean;
    env?: NodeJS.ProcessEnv;
  },
): Promise<SceneVisualGenerationOutcome> {
  const env = options?.env ?? process.env;
  const pref = options?.preference ?? 'auto';
  const allowFallback = options?.allowFallbackOnError ?? pref !== 'api';
  const provider = resolveImageProvider(pref, env);

  if (pref === 'api' && !provider.isConfigured(env)) {
    throw new Error('External AI image provider is not configured (missing IMAGE_GEN_API_KEY).');
  }

  if (pref === 'auto' && !provider.isAiProvider) {
    const localResult = await provider.generate(input, env);
    return {
      result: localResult,
      fallbackUsed: true,
      providerError:
        'No external AI image provider configured (missing IMAGE_GEN_API_KEY). Using local SVG illustration fallback — NOT AI-generated imagery.',
    };
  }

  try {
    const result = await provider.generate(input, env);
    return {
      result,
      fallbackUsed: !result.isAiGenerated && pref !== 'local',
      providerError: null,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'External image generation failed.';
    if (!allowFallback) {
      throw new Error(message);
    }
    const local = new LocalIllustratedSceneProvider();
    const fallbackResult = await local.generate(input);
    return {
      result: fallbackResult,
      fallbackUsed: true,
      providerError: `AI image provider failed (${message}). Used local SVG illustration fallback — NOT AI-generated imagery.`,
    };
  }
}

export async function saveVisualAssetToLibrary(input: {
  storyId: string;
  productionId: string | null;
  sceneNumber: number | null;
  title: string;
  description: string;
  mood: string;
  location: string;
  aspectRatio: AspectRatio;
  characters: SceneCharacterAppearance[];
  result: ImageGenerationResult;
}): Promise<VisualAssetRecord> {
  const id = `ast-${randomUUID()}`;
  const ext = input.result.mimeType === 'image/png' ? 'png' : 'svg';
  const fileName = `${sanitizeIdSegment(id)}.${ext}`;
  const objectKey = buildVisualAssetObjectKey(id, ext);
  const objectRef = await getMediaStorageProvider().putObject(
    objectKey,
    input.result.buffer,
    input.result.mimeType,
  );

  // Keep a local library copy only when using local-fs storage for backward compatibility with local dev tooling.
  if (objectRef.storage_provider === 'local-fs') {
    await fs.mkdir(LIBRARY_DIR, { recursive: true });
    const filePath = resolveSafeLibraryPath(fileName);
    await fs.writeFile(filePath, input.result.buffer);
  }

  const record: VisualAssetRecord = {
    id,
    story_id: input.storyId,
    production_id: input.productionId,
    scene_number: input.sceneNumber,
    title: input.title.slice(0, 140),
    description: input.description.slice(0, 500),
    mood: input.mood.slice(0, 60),
    location: input.location.slice(0, 160),
    aspect_ratio: input.aspectRatio,
    character_ids: input.characters.map((c) => c.id),
    character_appearance_snapshot: input.characters
      .map((c) => `${c.name}: ${c.visual_appearance || 'unspecified'}`)
      .join(' | '),
    mime_type: input.result.mimeType,
    file_name: fileName,
    object_key: objectRef.object_key,
    storage_provider: objectRef.storage_provider,
    storage_durable: objectRef.storage_durable,
    bytes: input.result.buffer.length,
    asset_source: input.result.assetSource,
    is_ai_generated: input.result.isAiGenerated,
    provider_id: input.result.providerId,
    created_at: new Date().toISOString(),
  };

  assetsById.set(id, structuredClone(record));
  await getStorageRepository().saveVisualAsset(record);
  return structuredClone(record);
}

export function listVisualAssets(filters?: {
  storyId?: string;
  productionId?: string;
  assetSource?: VisualAssetSource;
}): VisualAssetRecord[] {
  return Array.from(assetsById.values())
    .filter((a) => {
      if (filters?.storyId && a.story_id !== filters.storyId) return false;
      if (filters?.productionId && a.production_id !== filters.productionId) return false;
      if (filters?.assetSource && a.asset_source !== filters.assetSource) return false;
      return true;
    })
    .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))
    .map((a) => structuredClone(a));
}

export function getVisualAsset(assetId: string): VisualAssetRecord | null {
  const found = assetsById.get(assetId);
  return found ? structuredClone(found) : null;
}

export async function readVisualAssetBuffer(assetId: string): Promise<{ asset: VisualAssetRecord; buffer: Buffer } | null> {
  const asset = assetsById.get(assetId);
  if (!asset) return null;
  if (asset.object_key) {
    try {
      const stored = await getMediaStorageProvider().getObject(asset.object_key);
      if (stored) {
        return { asset: structuredClone(asset), buffer: stored };
      }
    } catch {
      // Fall through to legacy local file lookup if object storage read fails transiently
    }
  }
  try {
    const filePath = resolveSafeLibraryPath(asset.file_name);
    const buffer = await fs.readFile(filePath);
    return { asset: structuredClone(asset), buffer };
  } catch {
    return null;
  }
}

export async function hydrateVisualAssetsFromStorage(): Promise<number> {
  const persisted = await getStorageRepository().listVisualAssets();
  assetsById.clear();
  for (const asset of persisted) {
    assetsById.set(asset.id, structuredClone(asset));
  }
  return persisted.length;
}

export function clearVisualAssetCacheForRestart(): void {
  assetsById.clear();
}

export async function resetVisualAssetLibraryForTests(): Promise<void> {
  const existingIds = Array.from(assetsById.keys());
  assetsById.clear();
  const repo = getStorageRepository();
  for (const id of existingIds) {
    await repo.deleteVisualAsset(id).catch(() => undefined);
  }
  await fs.rm(LIBRARY_DIR, { recursive: true, force: true }).catch(() => undefined);
}
