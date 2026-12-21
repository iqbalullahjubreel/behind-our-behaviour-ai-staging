import { execFileSync } from 'node:child_process';
import fs from 'node:fs';

export type ProviderMode = 'operational_local' | 'mock_adapter' | 'awaiting_credentials';

export type PublishingPlatform = 'youtube' | 'tiktok' | 'instagram' | 'facebook' | 'x';

export interface ProviderCapabilityStatus {
  id: string;
  stage: string;
  name: string;
  mode: ProviderMode;
  credentialsConfigured: boolean;
  clientImplemented: boolean;
  missingEnvVars: string[];
  description: string;
}

export interface MediaToolchainStatus {
  ffmpegAvailable: boolean;
  ffmpegPath: string | null;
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
    notes.push(`Local FFmpeg detected at ${ffmpegPath} (${svgNote} ${subNote}).`);
  } else {
    notes.push(
      'FFmpeg binary not found; ambient WAV synthesis and MP4 rendering fall back honestly to downloadable package & command recipe.',
    );
  }
  if (!ttsBinaryAvailable) {
    notes.push(
      'No server TTS binary installed; voiceover remains a mock cue sheet alongside synthesized ambient WAV beds and browser speech preview.',
    );
  }

  cachedToolchain = {
    ffmpegAvailable: Boolean(ffmpegPath),
    ffmpegPath,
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
  // Credentials alone MUST NOT make an unwired external publishing client appear operational.
  return {
    id: `publisher-${platform}`,
    stage: '10 — Publishing',
    name,
    mode: envCheck.ok ? 'mock_adapter' : 'awaiting_credentials',
    credentialsConfigured: envCheck.ok,
    clientImplemented: false,
    missingEnvVars: envCheck.missing,
    description: envCheck.ok
      ? `Credentials detected, but live ${name} API upload client is not wired in staging. Uses real manual-upload kit; never fabricates live publication.`
      : `${extraNote} Live API client is not yet wired.`,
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
  const eleven = hasEnv(env, ['ELEVENLABS_API_KEY']);
  const openai = hasEnv(env, ['OPENAI_API_KEY']);
  const imageGen = hasEnv(env, ['IMAGE_GEN_API_KEY']);
  const publishing = getPublishingAdapterStatuses(env);

  const providers: ProviderCapabilityStatus[] = [
    {
      id: 'research-openalex-crossref',
      stage: '1 — Research Discovery',
      name: 'OpenAlex & Crossref Collectors',
      mode: 'operational_local',
      credentialsConfigured: true,
      clientImplemented: true,
      missingEnvVars: [],
      description:
        'Live academic API collection, DOI deduplication, enrichment, abstract recovery, and rule-based scoring.',
    },
    {
      id: 'dossier-verifier',
      stage: '2 — Verification & Integrity',
      name: 'Deterministic Research Dossier Engine',
      mode: 'operational_local',
      credentialsConfigured: true,
      clientImplemented: true,
      missingEnvVars: [],
      description: 'Verbatim excerpt extraction, citation traceability, and human verification workflow.',
    },
    {
      id: 'story-intelligence',
      stage: '3 — Story Development',
      name: 'Story Bible & Continuity Engine',
      mode: 'operational_local',
      credentialsConfigured: true,
      clientImplemented: true,
      missingEnvVars: [],
      description:
        'Multi-genre briefs, persistent characters, series/episodes, continuity checks, and version-aware approval.',
    },
    {
      id: 'script-local-template',
      stage: '4 — Script Generation',
      name: 'Deterministic Storyboard Script Builder',
      mode: 'operational_local',
      credentialsConfigured: true,
      clientImplemented: true,
      missingEnvVars: [],
      description:
        'Builds editable hooks, narration, dialogue, scene breakdowns, and SRT/VTT subtitles directly from approved story data (no paid LLM required).',
    },
    {
      id: 'audio-voice-adapter',
      stage: '5 — Audio & Voice',
      name: toolchain.ffmpegAvailable
        ? 'Voiceover Mock + Local Ambient WAV Synthesizer'
        : 'Voiceover Mock Cue Sheet (No FFmpeg)',
      mode: 'mock_adapter',
      credentialsConfigured: eleven.ok || openai.ok,
      clientImplemented: false,
      missingEnvVars: eleven.ok || openai.ok ? [] : ['ELEVENLABS_API_KEY', 'OPENAI_API_KEY'],
      description:
        eleven.ok || openai.ok
          ? 'Voice API key detected, but live TTS client is not wired yet. Uses mock voice cue sheets, browser SpeechSynthesis preview, and ambient WAV only when FFmpeg is installed.'
          : toolchain.ffmpegAvailable
            ? 'Generates real ambient background WAV beds locally via FFmpeg plus mock voiceover timing cue sheets and browser SpeechSynthesis preview. Neural narration is not synthesized.'
            : 'FFmpeg is unavailable, so only mock voiceover timing cue sheets and browser SpeechSynthesis preview are active (no WAV synthesized).',
    },
    {
      id: 'visual-storyboard-adapter',
      stage: '6 — Visual & Scene Generation',
      name: 'Genre-Styled SVG Storyboard Generator',
      mode: 'mock_adapter',
      credentialsConfigured: imageGen.ok,
      clientImplemented: false,
      missingEnvVars: imageGen.ok ? [] : ['IMAGE_GEN_API_KEY'],
      description: imageGen.ok
        ? 'Image API key detected, but live AI image/video client is not wired yet. Generates local SVG storyboard preview frames (not AI-generated imagery).'
        : 'Generates real downloadable SVG storyboard preview frames and genre color-graded scene cards locally (not AI-generated imagery).',
    },
    {
      id: 'video-render-ffmpeg',
      stage: '7 — Video Rendering',
      name: toolchain.ffmpegAvailable
        ? toolchain.librsvgAvailable
          ? 'Local FFmpeg Scene-Storyboard MP4 Renderer'
          : 'Local FFmpeg Placeholder-Card MP4 Renderer'
        : 'Render Package & Recipe Builder (No FFmpeg)',
      mode: toolchain.ffmpegAvailable ? 'operational_local' : 'mock_adapter',
      credentialsConfigured: true,
      clientImplemented: toolchain.ffmpegAvailable,
      missingEnvVars: [],
      description: toolchain.ffmpegAvailable
        ? toolchain.librsvgAvailable
          ? 'Assembles per-scene SVG storyboard frames into a playable H.264/AAC storyboard preview MP4 with SRT subtitles, disclosure, brand watermark, and ambient WAV only (no TTS narration or AI cinematic footage).'
          : 'Renders a single-card placeholder preview MP4 with text overlays, subtitles, watermark, and ambient WAV only (librsvg unavailable for SVG scene assembly).'
        : 'FFmpeg unavailable: builds SRT/VTT subtitles, storyboard SVGs, and an FFmpeg command recipe without fabricating an MP4 file.',
    },
    {
      id: 'qc-engine',
      stage: '8 — Automated QC',
      name: '10-Point Production QC Validator',
      mode: 'operational_local',
      credentialsConfigured: true,
      clientImplemented: true,
      missingEnvVars: [],
      description:
        'Validates story approval currency, factual integrity, disclosures, hook pacing, subtitle timing/CPS, audio mix, storyboards, watermark, and continuity.',
    },
    {
      id: 'human-approval-gate',
      stage: '9 — Human Approval',
      name: 'RBAC Version-Aware Approval Gate',
      mode: 'operational_local',
      credentialsConfigured: true,
      clientImplemented: true,
      missingEnvVars: [],
      description:
        'Blocks publishing until ADMIN approves the exact current script and render revision with zero blocking QC failures.',
    },
    ...Object.values(publishing),
    {
      id: 'analytics-local',
      stage: '11 — Analytics & Feedback',
      name: 'Local Analytics & Feedback Analyzer',
      mode: 'operational_local',
      credentialsConfigured: true,
      clientImplemented: true,
      missingEnvVars: [],
      description:
        'Records real performance metrics, retention points, and comments with rule-based sentiment/theme analysis and recommendations. External platform analytics pulls are not wired.',
    },
    {
      id: 'scheduler-orchestrator',
      stage: '12 — Scheduling & Monitoring',
      name: 'Workflow Scheduler, Retries & Logger',
      mode: 'operational_local',
      credentialsConfigured: true,
      clientImplemented: true,
      missingEnvVars: [],
      description:
        'Runs end-to-end production pipelines asynchronously with schedules, retries, failure recovery, concurrency locks, and redacted structured logs.',
    },
  ];

  return { toolchain, providers };
}
