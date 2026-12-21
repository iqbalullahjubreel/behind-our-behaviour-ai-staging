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
  missingEnvVars: string[];
  description: string;
}

export interface MediaToolchainStatus {
  ffmpegAvailable: boolean;
  ffmpegPath: string | null;
  fontPath: string | null;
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

export function detectMediaToolchain(forceRefresh = false): MediaToolchainStatus {
  if (cachedToolchain && !forceRefresh) return { ...cachedToolchain, notes: [...cachedToolchain.notes] };

  let ffmpegPath: string | null = null;
  try {
    const out = execFileSync('which', ['ffmpeg'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    if (out) ffmpegPath = out.split('\n')[0].trim();
  } catch {
    ffmpegPath = null;
  }

  let ttsBinaryAvailable = false;
  try {
    const ttsOut = execFileSync('which', ['espeak-ng'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    ttsBinaryAvailable = Boolean(ttsOut);
  } catch {
    ttsBinaryAvailable = false;
  }

  const fontPath = CANDIDATE_FONTS.find((candidate) => fs.existsSync(candidate)) ?? null;
  const notes: string[] = [];
  if (ffmpegPath) {
    notes.push(`Local FFmpeg renderer detected at ${ffmpegPath}.`);
  } else {
    notes.push('FFmpeg binary not found; video rendering falls back to downloadable package & command recipe.');
  }
  if (!ttsBinaryAvailable) {
    notes.push('No server TTS binary installed; audio exports include synthesized ambient WAV beds and browser speech preview.');
  }

  cachedToolchain = {
    ffmpegAvailable: Boolean(ffmpegPath),
    ffmpegPath,
    fontPath,
    ttsBinaryAvailable,
    notes,
  };
  return { ...cachedToolchain, notes: [...cachedToolchain.notes] };
}

function hasEnv(env: NodeJS.ProcessEnv, keys: string[]): { ok: boolean; missing: string[] } {
  const missing = keys.filter((k) => !env[k]?.trim());
  return { ok: missing.length === 0, missing };
}

export function getPublishingAdapterStatuses(
  env: NodeJS.ProcessEnv = process.env,
): Record<PublishingPlatform, ProviderCapabilityStatus> {
  const yt = hasEnv(env, ['YOUTUBE_CLIENT_ID', 'YOUTUBE_REFRESH_TOKEN']);
  const tt = hasEnv(env, ['TIKTOK_ACCESS_TOKEN']);
  const ig = hasEnv(env, ['INSTAGRAM_ACCESS_TOKEN']);
  const fb = hasEnv(env, ['FACEBOOK_PAGE_ACCESS_TOKEN']);
  const x = hasEnv(env, ['X_API_KEY']);

  return {
    youtube: {
      id: 'publisher-youtube',
      stage: '10 — Publishing',
      name: 'YouTube Shorts / Video Adapter',
      mode: yt.ok ? 'operational_local' : 'awaiting_credentials',
      credentialsConfigured: yt.ok,
      missingEnvVars: yt.missing,
      description: yt.ok
        ? 'YouTube API credentials detected (staging keeps uploads behind explicit approval).'
        : 'Uses real manual-upload fallback kit (title, description, hashtags, SRT, checklist) until credentials are added.',
    },
    tiktok: {
      id: 'publisher-tiktok',
      stage: '10 — Publishing',
      name: 'TikTok Content Adapter',
      mode: tt.ok ? 'operational_local' : 'awaiting_credentials',
      credentialsConfigured: tt.ok,
      missingEnvVars: tt.missing,
      description: tt.ok
        ? 'TikTok API token detected.'
        : 'Uses real manual-upload fallback kit until TIKTOK_ACCESS_TOKEN is configured.',
    },
    instagram: {
      id: 'publisher-instagram',
      stage: '10 — Publishing',
      name: 'Instagram Reels Adapter',
      mode: ig.ok ? 'operational_local' : 'awaiting_credentials',
      credentialsConfigured: ig.ok,
      missingEnvVars: ig.missing,
      description: ig.ok
        ? 'Instagram Graph token detected.'
        : 'Uses real manual-upload fallback kit until INSTAGRAM_ACCESS_TOKEN is configured.',
    },
    facebook: {
      id: 'publisher-facebook',
      stage: '10 — Publishing',
      name: 'Facebook Reels / Video Adapter',
      mode: fb.ok ? 'operational_local' : 'awaiting_credentials',
      credentialsConfigured: fb.ok,
      missingEnvVars: fb.missing,
      description: fb.ok
        ? 'Facebook Page token detected.'
        : 'Uses real manual-upload fallback kit until FACEBOOK_PAGE_ACCESS_TOKEN is configured.',
    },
    x: {
      id: 'publisher-x',
      stage: '10 — Publishing',
      name: 'X (Twitter) Video Adapter',
      mode: x.ok ? 'operational_local' : 'awaiting_credentials',
      credentialsConfigured: x.ok,
      missingEnvVars: x.missing,
      description: x.ok
        ? 'X API credentials detected.'
        : 'Uses real manual-upload fallback kit (280-char safe caption) until X_API_KEY is configured.',
    },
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
      missingEnvVars: [],
      description: 'Live academic API collection, DOI deduplication, enrichment, abstract recovery, and rule-based scoring.',
    },
    {
      id: 'dossier-verifier',
      stage: '2 — Verification & Integrity',
      name: 'Deterministic Research Dossier Engine',
      mode: 'operational_local',
      credentialsConfigured: true,
      missingEnvVars: [],
      description: 'Verbatim excerpt extraction, citation traceability, and human verification workflow.',
    },
    {
      id: 'story-intelligence',
      stage: '3 — Story Development',
      name: 'Story Bible & Continuity Engine',
      mode: 'operational_local',
      credentialsConfigured: true,
      missingEnvVars: [],
      description: 'Multi-genre briefs, persistent characters, series/episodes, continuity checks, and version-aware approval.',
    },
    {
      id: 'script-local-template',
      stage: '4 — Script Generation',
      name: 'Deterministic Storyboard Script Builder',
      mode: 'operational_local',
      credentialsConfigured: true,
      missingEnvVars: [],
      description: 'Builds editable hooks, narration, dialogue, scene breakdowns, and SRT/VTT subtitles directly from approved story data (no paid LLM required).',
    },
    {
      id: 'audio-voice-adapter',
      stage: '5 — Audio & Voice',
      name: 'Voiceover Mock + Real Ambient Audio Bed',
      mode: 'mock_adapter',
      credentialsConfigured: eleven.ok || openai.ok,
      missingEnvVars: eleven.ok || openai.ok ? [] : ['ELEVENLABS_API_KEY', 'OPENAI_API_KEY'],
      description:
        eleven.ok || openai.ok
          ? 'Voice API key detected in environment; live TTS client is not wired yet, so this stage uses mock cue sheets, real local ambient WAV beds, and browser SpeechSynthesis preview.'
          : 'Generates genuine ambient background WAV audio locally plus timing cue sheets and browser SpeechSynthesis preview. Neural voiceover synthesis uses a mock manifest until voice API credentials are connected.',
    },
    {
      id: 'visual-storyboard-adapter',
      stage: '6 — Visual & Scene Generation',
      name: 'Genre-Styled SVG Storyboard Generator',
      mode: 'mock_adapter',
      credentialsConfigured: imageGen.ok,
      missingEnvVars: imageGen.ok ? [] : ['IMAGE_GEN_API_KEY'],
      description:
        imageGen.ok
          ? 'Image API key detected in environment; live image client is not wired yet, so this stage uses real local SVG storyboard frames.'
          : 'Generates real downloadable SVG storyboard frames and genre color-graded scene cards locally. External AI image/video generation is mocked until IMAGE_GEN_API_KEY is connected.',
    },
    {
      id: 'video-render-ffmpeg',
      stage: '7 — Video Rendering',
      name: toolchain.ffmpegAvailable ? 'Local FFmpeg MP4 Renderer' : 'Render Package & Recipe Builder',
      mode: toolchain.ffmpegAvailable ? 'operational_local' : 'mock_adapter',
      credentialsConfigured: true,
      missingEnvVars: [],
      description: toolchain.ffmpegAvailable
        ? 'Renders real playable H.264/AAC MP4 videos with burned-in SRT subtitles, synthesized ambient background audio, and brand watermark. Note: voiceover narration track is not TTS-synthesized.'
        : 'Builds SRT/VTT subtitles, audio mix spec, watermark spec, and FFmpeg command recipe.',
    },
    {
      id: 'qc-engine',
      stage: '8 — Automated QC',
      name: '10-Point Production QC Validator',
      mode: 'operational_local',
      credentialsConfigured: true,
      missingEnvVars: [],
      description: 'Validates story approval currency, factual integrity, disclosures, hook pacing, subtitle timing/CPS, audio mix, storyboards, watermark, and continuity.',
    },
    {
      id: 'human-approval-gate',
      stage: '9 — Human Approval',
      name: 'RBAC Version-Aware Approval Gate',
      mode: 'operational_local',
      credentialsConfigured: true,
      missingEnvVars: [],
      description: 'Blocks publishing until ADMIN approves the exact current script and render revision with zero blocking QC failures.',
    },
    ...Object.values(publishing),
    {
      id: 'analytics-local',
      stage: '11 — Analytics & Feedback',
      name: 'Local Analytics & Feedback Analyzer',
      mode: 'operational_local',
      credentialsConfigured: true,
      missingEnvVars: [],
      description: 'Records real performance metrics, retention points, and comments with rule-based sentiment/theme analysis and recommendations. External platform analytics pulls await API credentials.',
    },
    {
      id: 'scheduler-orchestrator',
      stage: '12 — Scheduling & Monitoring',
      name: 'Workflow Scheduler, Retries & Logger',
      mode: 'operational_local',
      credentialsConfigured: true,
      missingEnvVars: [],
      description: 'Runs end-to-end production pipelines asynchronously with schedules, retries, failure recovery, concurrency locks, and redacted structured logs.',
    },
  ];

  return { toolchain, providers };
}
