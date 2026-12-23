import { execFileSync } from 'node:child_process';
import fs from 'node:fs';

export type ProviderMode =
  | 'operational_local'
  | 'configured_unverified'
  | 'mock_adapter'
  | 'unimplemented'
  | 'awaiting_credentials';

export type ProviderCategory =
  | 'research'
  | 'llm_story'
  | 'image_generation'
  | 'tts_narration'
  | 'video_composition'
  | 'qc_approval'
  | 'publishing'
  | 'analytics_ops';

export type PublishingPlatform = 'youtube' | 'tiktok' | 'instagram' | 'facebook' | 'x';

export interface ProviderCapabilityStatus {
  id: string;
  category: ProviderCategory;
  stage: string;
  name: string;
  mode: ProviderMode;
  credentialsConfigured: boolean;
  clientImplemented: boolean;
  liveVerified: boolean;
  missingEnvVars: string[];
  description: string;
}

export interface MediaToolchainStatus {
  ffmpegAvailable: boolean;
  ffmpegPath: string | null;
  ffprobePath: string | null;
  fontPath: string | null;
  librsvgAvailable: boolean;
  subtitlesFilterAvailable: boolean;
  ttsBinaryAvailable: boolean;
  notes: string[];
}

const CANDIDATE_FONTS = [
  '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf',
  '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf',
  '/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf',
  '/usr/share/fonts/truetype/noto/NotoSans-Regular.ttf',
];

let cachedToolchain: MediaToolchainStatus | null = null;
let testToolchainOverride: MediaToolchainStatus | null = null;

export function setMediaToolchainOverrideForTests(override: MediaToolchainStatus | null): void {
  testToolchainOverride = override
    ? { ...override, notes: [...override.notes] }
    : null;
}

function isPrivateOrLocalHostname(hostname: string): boolean {
  const h = hostname.trim().toLowerCase();
  if (
    h === 'localhost' ||
    h === '127.0.0.1' ||
    h === '::1' ||
    h === '0.0.0.0' ||
    h === '169.254.169.254' ||
    h.endsWith('.local') ||
    h.endsWith('.internal')
  ) {
    return true;
  }
  const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h);
  if (ipv4) {
    const a = Number(ipv4[1]);
    const b = Number(ipv4[2]);
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
  }
  return false;
}

/**
 * Validates configurable external provider API base URLs (HTTPS only, blocks private/loopback/metadata hosts).
 */
export function validateExternalApiBaseUrl(rawUrl: string | undefined, fallbackUrl: string): string {
  const candidate = (rawUrl?.trim() || fallbackUrl).replace(/\/+$/, '');
  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    throw new Error(`Invalid external provider base URL: "${candidate}".`);
  }
  if (parsed.protocol !== 'https:') {
    throw new Error('External provider base URL must use HTTPS.');
  }
  if (isPrivateOrLocalHostname(parsed.hostname)) {
    throw new Error(`External provider base URL host "${parsed.hostname}" is not allowed.`);
  }
  return candidate;
}

export function detectMediaToolchain(forceRefresh = false): MediaToolchainStatus {
  if (testToolchainOverride) {
    return { ...testToolchainOverride, notes: [...testToolchainOverride.notes] };
  }
  if (cachedToolchain && !forceRefresh) {
    return { ...cachedToolchain, notes: [...cachedToolchain.notes] };
  }

  let ffmpegPath: string | null = null;
  try {
    const out = execFileSync('which', ['ffmpeg'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    if (out) ffmpegPath = out.split('\n')[0].trim();
  } catch {
    ffmpegPath = null;
  }

  let ffprobePath: string | null = null;
  try {
    const out = execFileSync('which', ['ffprobe'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    if (out) ffprobePath = out.split('\n')[0].trim();
  } catch {
    ffprobePath = null;
  }

  let librsvgAvailable = false;
  let subtitlesFilterAvailable = false;
  if (ffmpegPath) {
    try {
      const decoders = execFileSync(ffmpegPath, ['-hide_banner', '-decoders'], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
        timeout: 5000,
      });
      librsvgAvailable = /\blibrsvg\b/i.test(decoders);
    } catch {
      librsvgAvailable = false;
    }

    try {
      const filters = execFileSync(ffmpegPath, ['-hide_banner', '-filters'], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
        timeout: 5000,
      });
      subtitlesFilterAvailable = /\bsubtitles\b/i.test(filters);
    } catch {
      subtitlesFilterAvailable = false;
    }
  }

  let ttsBinaryAvailable = false;
  try {
    const ttsOut = execFileSync('which', ['espeak-ng'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    ttsBinaryAvailable = Boolean(ttsOut);
  } catch {
    ttsBinaryAvailable = false;
  }

  const fontPath = CANDIDATE_FONTS.find((candidate) => fs.existsSync(candidate)) ?? null;
  const notes: string[] = [];
  if (ffmpegPath) {
    const svgNote = librsvgAvailable
      ? 'with librsvg scene-by-scene SVG rasterization'
      : 'without librsvg (falls back to single-card storyboard preview)';
    const subNote = subtitlesFilterAvailable
      ? 'and libass subtitle burn-in'
      : 'without subtitle burn-in filter';
    const probeNote = ffprobePath ? ' + ffprobe verification' : '';
    notes.push(`Local FFmpeg detected at ${ffmpegPath} (${svgNote} ${subNote}${probeNote}).`);
  } else {
    notes.push(
      'FFmpeg binary not found; ambient WAV synthesis and MP4 rendering fall back honestly to downloadable package & command recipe.',
    );
  }
  if (!ttsBinaryAvailable) {
    notes.push(
      'No local TTS binary installed; voiceover narration honestly reports unavailable unless ELEVENLABS_API_KEY or OPENAI_API_KEY is configured.',
    );
  }

  cachedToolchain = {
    ffmpegAvailable: Boolean(ffmpegPath),
    ffmpegPath,
    ffprobePath,
    fontPath,
    librsvgAvailable,
    subtitlesFilterAvailable,
    ttsBinaryAvailable,
    notes,
  };
  return { ...cachedToolchain, notes: [...cachedToolchain.notes] };
}

function hasEnv(env: NodeJS.ProcessEnv, keys: string[]): { ok: boolean; missing: string[] } {
  const missing = keys.filter((k) => !env[k]?.trim());
  return { ok: missing.length === 0, missing };
}

function buildUnwiredPublishingAdapter(
  platform: PublishingPlatform,
  name: string,
  envCheck: { ok: boolean; missing: string[] },
  extraNote: string,
): ProviderCapabilityStatus {
  // Credentials alone MUST NEVER make an unimplemented publishing client appear operational.
  return {
    id: `publisher-${platform}`,
    category: 'publishing',
    stage: '10 — Publishing',
    name,
    mode: envCheck.ok ? 'unimplemented' : 'awaiting_credentials',
    credentialsConfigured: envCheck.ok,
    clientImplemented: false,
    liveVerified: false,
    missingEnvVars: envCheck.missing,
    description: envCheck.ok
      ? `Credentials detected, but live ${name} API upload client is not implemented in staging. Manual-upload kit remains active; never fabricates live publication.`
      : `${extraNote} Live API client is not implemented yet.`,
  };
}

export function getPublishingAdapterStatuses(
  env: NodeJS.ProcessEnv = process.env,
): Record<PublishingPlatform, ProviderCapabilityStatus> {
  return {
    youtube: buildUnwiredPublishingAdapter(
      'youtube',
      'YouTube Shorts / Video Adapter',
      hasEnv(env, ['YOUTUBE_CLIENT_ID', 'YOUTUBE_REFRESH_TOKEN']),
      'Uses real manual-upload fallback kit (title, description, hashtags, SRT, checklist) until credentials and API client are active.',
    ),
    tiktok: buildUnwiredPublishingAdapter(
      'tiktok',
      'TikTok Content Adapter',
      hasEnv(env, ['TIKTOK_ACCESS_TOKEN']),
      'Uses real manual-upload fallback kit until TIKTOK_ACCESS_TOKEN and API client are active.',
    ),
    instagram: buildUnwiredPublishingAdapter(
      'instagram',
      'Instagram Reels Adapter',
      hasEnv(env, ['INSTAGRAM_ACCESS_TOKEN']),
      'Uses real manual-upload fallback kit until INSTAGRAM_ACCESS_TOKEN and API client are active.',
    ),
    facebook: buildUnwiredPublishingAdapter(
      'facebook',
      'Facebook Reels / Video Adapter',
      hasEnv(env, ['FACEBOOK_PAGE_ACCESS_TOKEN']),
      'Uses real manual-upload fallback kit until FACEBOOK_PAGE_ACCESS_TOKEN and API client are active.',
    ),
    x: buildUnwiredPublishingAdapter(
      'x',
      'X (Twitter) Video Adapter',
      hasEnv(env, ['X_API_KEY']),
      'Uses real manual-upload fallback kit (280-char safe caption) until X_API_KEY and API client are active.',
    ),
  };
}

export function getProviderRegistryStatus(env: NodeJS.ProcessEnv = process.env): {
  toolchain: MediaToolchainStatus;
  providers: ProviderCapabilityStatus[];
} {
  const toolchain = detectMediaToolchain();
  const gemini = hasEnv(env, ['GEMINI_API_KEY']);
  const openai = hasEnv(env, ['OPENAI_API_KEY']);
  const eleven = hasEnv(env, ['ELEVENLABS_API_KEY']);
  const imageGen = hasEnv(env, ['IMAGE_GEN_API_KEY']);
  const geminiModel = env.GEMINI_MODEL?.trim() || 'gemini-4-hydrogen';
  const publishing = getPublishingAdapterStatuses(env);

  const providers: ProviderCapabilityStatus[] = [
    {
      id: 'research-openalex-crossref',
      category: 'research',
      stage: '1 — Research Discovery',
      name: 'OpenAlex & Crossref Collectors',
      mode: 'operational_local',
      credentialsConfigured: true,
      clientImplemented: true,
      liveVerified: false,
      missingEnvVars: [],
      description:
        'Live academic API collection, DOI deduplication, enrichment, abstract recovery, and rule-based scoring.',
    },
    {
      id: 'dossier-verifier',
      category: 'research',
      stage: '2 — Verification & Integrity',
      name: 'Deterministic Research Dossier Engine',
      mode: 'operational_local',
      credentialsConfigured: true,
      clientImplemented: true,
      liveVerified: true,
      missingEnvVars: [],
      description: 'Verbatim excerpt extraction, citation traceability, and human verification workflow.',
    },
    {
      id: 'story-intelligence',
      category: 'llm_story',
      stage: '3 — Story Universe & Continuity',
      name: 'Story Bible, Characters & Continuity Engine',
      mode: 'operational_local',
      credentialsConfigured: true,
      clientImplemented: true,
      liveVerified: true,
      missingEnvVars: [],
      description:
        'Multi-genre briefs, persistent characters with visual appearance notes, relationships, arcs, episodes, and contradiction checks.',
    },
    {
      id: 'story-llm-local',
      category: 'llm_story',
      stage: '4 — Story-to-Script Engine (Local)',
      name: 'Deterministic Spoken-Word Story Builder',
      mode: 'operational_local',
      credentialsConfigured: true,
      clientImplemented: true,
      liveVerified: true,
      missingEnvVars: [],
      description:
        'Generates story concepts, opening hooks, spoken-word scripts, emotional progression, and curiosity loops locally with zero paid API keys. Clearly labeled non-AI.',
    },
    {
      id: 'story-llm-gemini',
      category: 'llm_story',
      stage: '4 — Story-to-Script Engine (Gemini)',
      name: 'Google Gemini Story LLM Adapter',
      mode: gemini.ok ? 'configured_unverified' : 'awaiting_credentials',
      credentialsConfigured: gemini.ok,
      clientImplemented: true,
      liveVerified: false,
      missingEnvVars: gemini.missing,
      description: gemini.ok
        ? `GEMINI_API_KEY detected and OpenAI-compatible client implemented (not yet live-verified). Uses model "${geminiModel}" at https://generativelanguage.googleapis.com/v1beta/openai/chat/completions (separate from OPENAI_API_KEY).`
        : 'Optional Google Gemini story LLM adapter via OpenAI-compatible endpoint. Set GEMINI_API_KEY (and optional GEMINI_MODEL, default "gemini-4-hydrogen") on the server. Kept completely separate from OPENAI_API_KEY.',
    },
    {
      id: 'story-llm-openai-compat',
      category: 'llm_story',
      stage: '4 — Story-to-Script Engine (OpenAI-Compatible)',
      name: 'OpenAI-Compatible LLM Adapter',
      mode: openai.ok ? 'configured_unverified' : 'awaiting_credentials',
      credentialsConfigured: openai.ok,
      clientImplemented: true,
      liveVerified: false,
      missingEnvVars: openai.missing,
      description: openai.ok
        ? 'OPENAI_API_KEY detected and REST client implemented (not yet live-verified in this session). Uses configured LLM_BASE_URL / LLM_MODEL.'
        : 'Optional replaceable LLM adapter for AI-assisted concepts and scripts. Set OPENAI_API_KEY (and optional LLM_BASE_URL / LLM_MODEL) on the server to activate.',
    },
    {
      id: 'tts-elevenlabs',
      category: 'tts_narration',
      stage: '5 — AI Narration (ElevenLabs)',
      name: 'ElevenLabs TTS Adapter',
      mode: eleven.ok ? 'configured_unverified' : 'awaiting_credentials',
      credentialsConfigured: eleven.ok,
      clientImplemented: true,
      liveVerified: false,
      missingEnvVars: eleven.missing,
      description: eleven.ok
        ? 'ELEVENLABS_API_KEY detected and REST client implemented (not yet live-verified). Defaults to calm, deep male narration.'
        : 'Optional natural voice narration adapter. Leave empty to honestly report narration unavailable (no silence/ambient faked as voiceover).',
    },
    {
      id: 'tts-openai',
      category: 'tts_narration',
      stage: '5 — AI Narration (OpenAI TTS)',
      name: 'OpenAI Audio Speech Adapter',
      mode: openai.ok ? 'configured_unverified' : 'awaiting_credentials',
      credentialsConfigured: openai.ok,
      clientImplemented: true,
      liveVerified: false,
      missingEnvVars: openai.missing,
      description: openai.ok
        ? 'OPENAI_API_KEY detected and REST client implemented (not yet live-verified). Defaults to calm deep male voice ("onyx").'
        : 'Optional natural voice narration adapter with speed control. Leave empty to honestly report narration unavailable.',
    },
    {
      id: 'audio-ambient-ffmpeg',
      category: 'tts_narration',
      stage: '5 — Ambient Bed (Local)',
      name: toolchain.ffmpegAvailable
        ? 'Local FFmpeg Ambient WAV Synthesizer'
        : 'Ambient WAV Unavailable (No FFmpeg)',
      mode: toolchain.ffmpegAvailable ? 'operational_local' : 'mock_adapter',
      credentialsConfigured: true,
      clientImplemented: toolchain.ffmpegAvailable,
      liveVerified: toolchain.ffmpegAvailable,
      missingEnvVars: [],
      description: toolchain.ffmpegAvailable
        ? 'Generates subtle ambient background music beds locally (clearly separated from voiceover narration — never counted as narration).'
        : 'FFmpeg unavailable; ambient background WAV cannot be synthesized locally.',
    },
    {
      id: 'visual-local-illustrator',
      category: 'image_generation',
      stage: '6 — Visuals (Local)',
      name: 'Scene-Illustrated SVG Generator & Asset Library',
      mode: 'operational_local',
      credentialsConfigured: true,
      clientImplemented: true,
      liveVerified: true,
      missingEnvVars: [],
      description:
        'Produces layered genre-styled SVG scene illustrations with consistent faceless character silhouettes and reusable asset library. Clearly labeled local illustration (not AI-generated images).',
    },
    {
      id: 'visual-image-gen-api',
      category: 'image_generation',
      stage: '6 — Visuals (AI Image API)',
      name: 'OpenAI-Compatible Image Generation Adapter',
      mode: imageGen.ok ? 'configured_unverified' : 'awaiting_credentials',
      credentialsConfigured: imageGen.ok,
      clientImplemented: true,
      liveVerified: false,
      missingEnvVars: imageGen.missing,
      description: imageGen.ok
        ? 'IMAGE_GEN_API_KEY detected and REST client implemented (not yet live-verified). Generates real PNG scene assets into the confined asset library.'
        : 'Optional scene-specific AI image generation adapter. When absent, local illustrated SVG scenes are used and clearly labeled non-AI.',
    },
    {
      id: 'video-render-ffmpeg',
      category: 'video_composition',
      stage: '7 — Video Composition',
      name: toolchain.ffmpegAvailable
        ? toolchain.librsvgAvailable
          ? 'Local FFmpeg Scene-to-Video Composer'
          : 'Local FFmpeg Placeholder-Card Composer'
        : 'Composition Recipe Builder (No FFmpeg)',
      mode: toolchain.ffmpegAvailable ? 'operational_local' : 'mock_adapter',
      credentialsConfigured: true,
      clientImplemented: toolchain.ffmpegAvailable,
      liveVerified: toolchain.ffmpegAvailable,
      missingEnvVars: [],
      description: toolchain.ffmpegAvailable
        ? toolchain.librsvgAvailable
          ? 'Composes ordered scene visuals (PNG/SVG), synced narration audio (when present), optional ambient bed, SRT subtitles, watermark, and transitions into H.264/AAC MP4 (9:16, 16:9, 1:1).'
          : 'Renders single-card preview MP4 with overlays, subtitles, and audio (librsvg unavailable for SVG scene assembly).'
        : 'FFmpeg unavailable: builds SRT/VTT subtitles, SVG scenes, and an FFmpeg recipe without fabricating an MP4 file.',
    },
    {
      id: 'qc-engine',
      category: 'qc_approval',
      stage: '8 — Automated QC & Readiness',
      name: 'Production-Readiness QC Validator',
      mode: 'operational_local',
      credentialsConfigured: true,
      clientImplemented: true,
      liveVerified: true,
      missingEnvVars: [],
      description:
        'Enforces script approval, scene visual coverage, character consistency, actual narration audio presence, subtitle timing/CPS, MP4 verification, and separates storyboard previews from completed narrated videos.',
    },
    {
      id: 'human-approval-gate',
      category: 'qc_approval',
      stage: '9 — Human Approval Gate',
      name: 'RBAC Version-Aware Approval Gate',
      mode: 'operational_local',
      credentialsConfigured: true,
      clientImplemented: true,
      liveVerified: true,
      missingEnvVars: [],
      description:
        'Blocks publishing without ADMIN approval of the exact current revision. Enforces strict narration + video readiness before approving as a completed production.',
    },
    ...Object.values(publishing),
    {
      id: 'analytics-local',
      category: 'analytics_ops',
      stage: '11 — Analytics & Feedback',
      name: 'Local Analytics & Feedback Analyzer',
      mode: 'operational_local',
      credentialsConfigured: true,
      clientImplemented: true,
      liveVerified: true,
      missingEnvVars: [],
      description:
        'Records real performance metrics, retention points, and comments with rule-based sentiment/theme analysis and recommendations. External platform analytics pulls are not implemented.',
    },
    {
      id: 'scheduler-orchestrator',
      category: 'analytics_ops',
      stage: '12 — Scheduling & Monitoring',
      name: 'Workflow Scheduler, Retries & Logger',
      mode: 'operational_local',
      credentialsConfigured: true,
      clientImplemented: true,
      liveVerified: true,
      missingEnvVars: [],
      description:
        'Runs end-to-end production pipelines asynchronously with schedules, retries, failure recovery, concurrency locks, and redacted structured logs.',
    },
  ];

  return { toolchain, providers };
}
