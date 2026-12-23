import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import { promisify } from 'node:util';
import {
  ensureProductionMediaDir,
  resolveSafeMediaPath,
  sanitizeIdSegment,
} from './media.js';
import {
  buildNarrationObjectKey,
  getMediaStorageProvider,
  type MediaStorageMode,
} from './mediaStorage.js';
import { detectMediaToolchain } from './providers.js';

const execFileAsync = promisify(execFile);

export type NarrationStatus = 'unavailable' | 'ready' | 'error';

export interface VoiceSettings {
  voiceId: string;
  gender: 'male' | 'female' | 'neutral';
  style: string;
  speed: number; // 0.7 - 1.3
}

export const DEFAULT_VOICE_SETTINGS: VoiceSettings = {
  voiceId: 'onyx', // calm, deep male default for OpenAI TTS; overridden by ELEVENLABS_VOICE_ID on ElevenLabs
  gender: 'male',
  style: 'calm-deep-narrator',
  speed: 0.95,
};

export interface NarrationSegmentInput {
  sceneNumber: number;
  text: string;
}

export interface NarrationSynthesisResult {
  ok: true;
  buffer: Buffer;
  mimeType: 'audio/mpeg' | 'audio/wav';
  extension: 'mp3' | 'wav';
  durationSeconds: number | null;
  providerId: string;
  providerName: string;
  voiceUsed: string;
}

export interface NarrationFailureResult {
  ok: false;
  status: 'unavailable' | 'error';
  providerId: string;
  providerName: string;
  error: string;
}

export interface TtsNarrationProvider {
  readonly id: string;
  readonly name: string;
  isConfigured(env?: NodeJS.ProcessEnv): boolean;
  synthesize(input: {
    text: string;
    settings: VoiceSettings;
    env?: NodeJS.ProcessEnv;
  }): Promise<NarrationSynthesisResult | NarrationFailureResult>;
}

/**
 * Probes actual audio or video duration via ffprobe when installed.
 */
export async function probeMediaDurationSeconds(filePath: string): Promise<number | null> {
  const toolchain = detectMediaToolchain();
  if (!toolchain.ffprobePath) return null;
  try {
    const { stdout } = await execFileAsync(
      toolchain.ffprobePath,
      [
        '-v',
        'error',
        '-show_entries',
        'format=duration',
        '-of',
        'default=noprint_wrappers=1:nokey=1',
        filePath,
      ],
      { timeout: 10_000 },
    );
    const val = Number(stdout.trim());
    return Number.isFinite(val) && val > 0 ? Number(val.toFixed(2)) : null;
  } catch {
    return null;
  }
}

export class ElevenLabsTtsProvider implements TtsNarrationProvider {
  readonly id = 'tts-elevenlabs';
  readonly name = 'ElevenLabs TTS Provider';

  isConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
    return Boolean(env.ELEVENLABS_API_KEY?.trim());
  }

  async synthesize(input: {
    text: string;
    settings: VoiceSettings;
    env?: NodeJS.ProcessEnv;
  }): Promise<NarrationSynthesisResult | NarrationFailureResult> {
    const env = input.env ?? process.env;
    const apiKey = env.ELEVENLABS_API_KEY?.trim();
    if (!apiKey) {
      return {
        ok: false,
        status: 'unavailable',
        providerId: this.id,
        providerName: this.name,
        error: 'ELEVENLABS_API_KEY is not configured.',
      };
    }

    // Default calm deep narration voice ID (overridable by ELEVENLABS_VOICE_ID or explicit setting)
    const configuredVoice = env.ELEVENLABS_VOICE_ID?.trim();
    const voiceId = (
      input.settings.voiceId && input.settings.voiceId !== 'onyx'
        ? input.settings.voiceId
        : configuredVoice || 'pNInz6obpgDQGcFmaJgB'
    ).replace(/[^a-zA-Z0-9_-]/g, '');
    const speed = Math.max(0.7, Math.min(1.2, input.settings.speed || 0.95));

    try {
      const res = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${voiceId}`, {
        method: 'POST',
        headers: {
          'xi-api-key': apiKey,
          'Content-Type': 'application/json',
          Accept: 'audio/mpeg',
        },
        body: JSON.stringify({
          text: input.text.slice(0, 4800),
          model_id: 'eleven_multilingual_v2',
          voice_settings: {
            stability: 0.62,
            similarity_boost: 0.78,
            style: 0.25,
            use_speaker_boost: true,
            speed,
          },
        }),
        signal: AbortSignal.timeout(45_000),
      });

      if (!res.ok) {
        const body = await res.text().catch(() => '');
        return {
          ok: false,
          status: 'error',
          providerId: this.id,
          providerName: this.name,
          error: `ElevenLabs returned HTTP ${res.status}: ${body.slice(0, 200)}`,
        };
      }

      const buffer = Buffer.from(await res.arrayBuffer());
      if (buffer.length < 256) {
        return {
          ok: false,
          status: 'error',
          providerId: this.id,
          providerName: this.name,
          error: 'ElevenLabs returned an unexpectedly small audio payload.',
        };
      }

      return {
        ok: true,
        buffer,
        mimeType: 'audio/mpeg',
        extension: 'mp3',
        durationSeconds: null,
        providerId: this.id,
        providerName: this.name,
        voiceUsed: voiceId,
      };
    } catch (err) {
      return {
        ok: false,
        status: 'error',
        providerId: this.id,
        providerName: this.name,
        error: err instanceof Error ? err.message : 'ElevenLabs synthesis failed.',
      };
    }
  }
}

export class OpenAiTtsProvider implements TtsNarrationProvider {
  readonly id = 'tts-openai';
  readonly name = 'OpenAI TTS Provider';

  isConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
    return Boolean(env.OPENAI_API_KEY?.trim());
  }

  async synthesize(input: {
    text: string;
    settings: VoiceSettings;
    env?: NodeJS.ProcessEnv;
  }): Promise<NarrationSynthesisResult | NarrationFailureResult> {
    const env = input.env ?? process.env;
    const apiKey = env.OPENAI_API_KEY?.trim();
    if (!apiKey) {
      return {
        ok: false,
        status: 'unavailable',
        providerId: this.id,
        providerName: this.name,
        error: 'OPENAI_API_KEY is not configured.',
      };
    }

    const model = env.OPENAI_TTS_MODEL?.trim() || 'gpt-4o-mini-tts';
    const voice = ['onyx', 'echo', 'ash', 'fable', 'alloy', 'nova', 'shimmer'].includes(input.settings.voiceId)
      ? input.settings.voiceId
      : input.settings.gender === 'female'
        ? 'nova'
        : 'onyx'; // calm, deep male default
    const speed = Math.max(0.7, Math.min(1.3, input.settings.speed || 0.95));

    try {
      const res = await fetch('https://api.openai.com/v1/audio/speech', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model,
          voice,
          input: input.text.slice(0, 4000),
          response_format: 'mp3',
          speed,
        }),
        signal: AbortSignal.timeout(45_000),
      });

      if (!res.ok) {
        const body = await res.text().catch(() => '');
        return {
          ok: false,
          status: 'error',
          providerId: this.id,
          providerName: this.name,
          error: `OpenAI TTS returned HTTP ${res.status}: ${body.slice(0, 200)}`,
        };
      }

      const buffer = Buffer.from(await res.arrayBuffer());
      if (buffer.length < 256) {
        return {
          ok: false,
          status: 'error',
          providerId: this.id,
          providerName: this.name,
          error: 'OpenAI TTS returned an unexpectedly small audio payload.',
        };
      }

      return {
        ok: true,
        buffer,
        mimeType: 'audio/mpeg',
        extension: 'mp3',
        durationSeconds: null,
        providerId: this.id,
        providerName: this.name,
        voiceUsed: voice,
      };
    } catch (err) {
      return {
        ok: false,
        status: 'error',
        providerId: this.id,
        providerName: this.name,
        error: err instanceof Error ? err.message : 'OpenAI TTS synthesis failed.',
      };
    }
  }
}

export class UnavailableTtsProvider implements TtsNarrationProvider {
  readonly id = 'tts-unavailable';
  readonly name = 'No TTS Provider Configured';

  isConfigured(): boolean {
    return false;
  }

  async synthesize(): Promise<NarrationFailureResult> {
    return {
      ok: false,
      status: 'unavailable',
      providerId: this.id,
      providerName: this.name,
      error:
        'No real TTS provider is connected (configure ELEVENLABS_API_KEY or OPENAI_API_KEY on the server). Ambient background audio is never substituted for narration.',
    };
  }
}

export interface TtsProviderAvailability {
  configured: boolean;
  providerId: string;
  providerName: string;
  defaultVoice: string;
  voiceGender: 'male' | 'female' | 'neutral';
  voiceStyle: string;
  missingEnvVars: string[];
  note: string;
}

let customTtsProviderForTests: TtsNarrationProvider | null = null;

export function setTtsProviderForTests(provider: TtsNarrationProvider | null): void {
  customTtsProviderForTests = provider;
}

export function getTtsProviderAvailability(
  env: NodeJS.ProcessEnv = process.env,
): TtsProviderAvailability {
  if (customTtsProviderForTests) {
    const ok = customTtsProviderForTests.isConfigured(env);
    return {
      configured: ok,
      providerId: customTtsProviderForTests.id,
      providerName: customTtsProviderForTests.name,
      defaultVoice: DEFAULT_VOICE_SETTINGS.voiceId,
      voiceGender: DEFAULT_VOICE_SETTINGS.gender,
      voiceStyle: DEFAULT_VOICE_SETTINGS.style,
      missingEnvVars: ok ? [] : ['ELEVENLABS_API_KEY', 'OPENAI_API_KEY'],
      note: ok
        ? `Connected to ${customTtsProviderForTests.name}.`
        : 'No TTS provider configured. Ambient audio is never substituted for spoken narration.',
    };
  }
  const eleven = new ElevenLabsTtsProvider();
  if (eleven.isConfigured(env)) {
    return {
      configured: true,
      providerId: eleven.id,
      providerName: eleven.name,
      defaultVoice: env.ELEVENLABS_VOICE_ID?.trim() || 'pNInz6obpgDQGcFmaJgB',
      voiceGender: 'male',
      voiceStyle: DEFAULT_VOICE_SETTINGS.style,
      missingEnvVars: [],
      note: 'ElevenLabs calm deep male narration is configured on the server.',
    };
  }
  const openai = new OpenAiTtsProvider();
  if (openai.isConfigured(env)) {
    return {
      configured: true,
      providerId: openai.id,
      providerName: openai.name,
      defaultVoice: 'onyx',
      voiceGender: 'male',
      voiceStyle: DEFAULT_VOICE_SETTINGS.style,
      missingEnvVars: [],
      note: 'OpenAI TTS calm deep male narration (onyx) is configured on the server.',
    };
  }
  return {
    configured: false,
    providerId: 'tts-unavailable',
    providerName: 'No TTS Provider Configured',
    defaultVoice: DEFAULT_VOICE_SETTINGS.voiceId,
    voiceGender: DEFAULT_VOICE_SETTINGS.gender,
    voiceStyle: DEFAULT_VOICE_SETTINGS.style,
    missingEnvVars: ['ELEVENLABS_API_KEY', 'OPENAI_API_KEY'],
    note: 'No external TTS provider is configured. Set ELEVENLABS_API_KEY or OPENAI_API_KEY on the server. Ambient background audio is never substituted for narration.',
  };
}

export function resolveTtsProvider(
  preference?: 'auto' | 'elevenlabs' | 'openai',
  env: NodeJS.ProcessEnv = process.env,
): TtsNarrationProvider {
  if (customTtsProviderForTests) return customTtsProviderForTests;
  const eleven = new ElevenLabsTtsProvider();
  const openai = new OpenAiTtsProvider();
  if (preference === 'elevenlabs') return eleven;
  if (preference === 'openai') return openai;
  if (eleven.isConfigured(env)) return eleven;
  if (openai.isConfigured(env)) return openai;
  return new UnavailableTtsProvider();
}

export function estimateSpokenDurationSeconds(text: string, speed = 0.95): number {
  const words = text.trim().split(/\s+/).filter(Boolean).length;
  // Natural calm storytelling cadence ~140 words/min scaled by speed
  const wpm = 140 * Math.max(0.7, Math.min(1.3, speed || 0.95));
  return Math.max(2, Number(((words / wpm) * 60).toFixed(2)));
}

export async function synthesizeProductionNarration(input: {
  productionId: string;
  segments: NarrationSegmentInput[];
  settings?: Partial<VoiceSettings>;
  providerPreference?: 'auto' | 'elevenlabs' | 'openai';
  env?: NodeJS.ProcessEnv;
}): Promise<
  | {
      ok: true;
      providerId: string;
      providerName: string;
      voiceUsed: string;
      settings: VoiceSettings;
      fileName: string;
      object_key: string;
      storage_provider: MediaStorageMode;
      storage_durable: boolean;
      mimeType: 'audio/mpeg' | 'audio/wav';
      bytes: number;
      totalDurationSeconds: number;
      sceneTimings: Array<{ sceneNumber: number; durationSeconds: number; fileName: string; bytes: number }>;
    }
  | {
      ok: false;
      status: 'unavailable' | 'error';
      providerId: string;
      providerName: string;
      settings: VoiceSettings;
      error: string;
    }
> {
  const env = input.env ?? process.env;
  const settings: VoiceSettings = {
    voiceId: (input.settings?.voiceId || env.ELEVENLABS_VOICE_ID || DEFAULT_VOICE_SETTINGS.voiceId).trim().slice(0, 80),
    gender: input.settings?.gender === 'female' || input.settings?.gender === 'neutral' ? input.settings.gender : 'male',
    style: (input.settings?.style || DEFAULT_VOICE_SETTINGS.style).trim().slice(0, 60),
    speed: Math.max(0.7, Math.min(1.3, Number(input.settings?.speed ?? env.DEFAULT_NARRATION_SPEED) || DEFAULT_VOICE_SETTINGS.speed)),
  };

  const provider = resolveTtsProvider(input.providerPreference, env);
  if (!provider.isConfigured(env)) {
    return {
      ok: false,
      status: 'unavailable',
      providerId: provider.id,
      providerName: provider.name,
      settings,
      error:
        'Narration unavailable: no real TTS provider is connected (set ELEVENLABS_API_KEY or OPENAI_API_KEY on the server). Ambient background music is not narration.',
    };
  }

  const nonEmptySegments = input.segments.filter((s) => s.text.trim().length > 0);
  if (nonEmptySegments.length === 0) {
    return {
      ok: false,
      status: 'error',
      providerId: provider.id,
      providerName: provider.name,
      settings,
      error: 'Cannot synthesize narration: script narration text is empty.',
    };
  }

  const safeId = sanitizeIdSegment(input.productionId);
  const dir = await ensureProductionMediaDir(safeId);
  const toolchain = detectMediaToolchain();

  const sceneTimings: Array<{
    sceneNumber: number;
    durationSeconds: number;
    fileName: string;
    bytes: number;
  }> = [];
  let ext: 'mp3' | 'wav' = 'mp3';
  let mimeType: 'audio/mpeg' | 'audio/wav' = 'audio/mpeg';
  let voiceUsed = settings.voiceId;

  for (const seg of nonEmptySegments) {
    const result = await provider.synthesize({ text: seg.text, settings, env });
    if (!result.ok) {
      return {
        ok: false,
        status: result.status,
        providerId: result.providerId,
        providerName: result.providerName,
        settings,
        error: result.error,
      };
    }
    ext = result.extension;
    mimeType = result.mimeType;
    voiceUsed = result.voiceUsed;
    const clipName = `narration-scene-${Math.max(1, Math.floor(seg.sceneNumber))}.${ext}`;
    const clipPath = resolveSafeMediaPath(safeId, clipName);
    await fs.writeFile(clipPath, result.buffer);
    const probed = result.durationSeconds ?? (await probeMediaDurationSeconds(clipPath));
    const durationSeconds = probed ?? estimateSpokenDurationSeconds(seg.text, settings.speed);
    sceneTimings.push({
      sceneNumber: seg.sceneNumber,
      durationSeconds,
      fileName: clipName,
      bytes: result.buffer.length,
    });
  }

  const combinedName = `narration.${ext}`;
  const combinedPath = resolveSafeMediaPath(safeId, combinedName);

  // Concatenate per-scene narration clips cleanly via FFmpeg when available; otherwise copy single / concat buffers
  if (sceneTimings.length === 1) {
    const onlyPath = resolveSafeMediaPath(safeId, sceneTimings[0].fileName);
    await fs.copyFile(onlyPath, combinedPath);
  } else if (toolchain.ffmpegAvailable && toolchain.ffmpegPath) {
    const concatListName = 'narration-concat.txt';
    const concatListPath = resolveSafeMediaPath(safeId, concatListName);
    await fs.writeFile(
      concatListPath,
      `${sceneTimings.map((c) => `file '${c.fileName}'`).join('\n')}\n`,
      'utf8',
    );
    try {
      await execFileAsync(
        toolchain.ffmpegPath,
        [
          '-y',
          '-f',
          'concat',
          '-safe',
          '0',
          '-i',
          concatListName,
          '-c',
          'copy',
          combinedName,
        ],
        { cwd: dir, timeout: 25_000 },
      );
    } catch {
      const parts = await Promise.all(
        sceneTimings.map((c) => fs.readFile(resolveSafeMediaPath(safeId, c.fileName))),
      );
      await fs.writeFile(combinedPath, Buffer.concat(parts));
    }
  } else {
    const parts = await Promise.all(
      sceneTimings.map((c) => fs.readFile(resolveSafeMediaPath(safeId, c.fileName))),
    );
    await fs.writeFile(combinedPath, Buffer.concat(parts));
  }

  const combinedBuffer = await fs.readFile(combinedPath);
  const objectRef = await getMediaStorageProvider().putObject(
    buildNarrationObjectKey(safeId, combinedName),
    combinedBuffer,
    mimeType,
  );
  const combinedDuration =
    (await probeMediaDurationSeconds(combinedPath)) ??
    Number(sceneTimings.reduce((sum, s) => sum + s.durationSeconds, 0).toFixed(2));

  return {
    ok: true,
    providerId: provider.id,
    providerName: provider.name,
    voiceUsed,
    settings,
    fileName: combinedName,
    object_key: objectRef.object_key,
    storage_provider: objectRef.storage_provider,
    storage_durable: objectRef.storage_durable,
    mimeType,
    bytes: combinedBuffer.length,
    totalDurationSeconds: combinedDuration,
    sceneTimings,
  };
}
