import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import {
  LOCAL_MEDIA_BASE_DIR,
  buildAmbientObjectKey,
  buildNarrationObjectKey,
  buildRenderArtifactObjectKey,
  buildStoryboardObjectKey,
  getMediaStorageProvider,
  removeLocalMediaObjectsForTests,
  type MediaStorageMode,
} from './mediaStorage.js';
import { detectMediaToolchain } from './providers.js';

const execFileAsync = promisify(execFile);

export const MEDIA_BASE_DIR = LOCAL_MEDIA_BASE_DIR;

export type AspectRatio = '9:16' | '16:9' | '1:1';
export type RenderProfile = 'full_hd' | 'preview';
export type WatermarkPosition = 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';
export type BgmPreset = 'suspense-drone' | 'mystery-pulse' | 'warm-drama' | 'calm-doc' | 'survival-tension';
export type VisualAssemblyMode = 'scene_image_sequence' | 'scene_svg_sequence' | 'placeholder_card' | 'none';

export interface SubtitleCue {
  index: number;
  startSeconds: number;
  endSeconds: number;
  text: string;
  charsPerSecond: number;
}

export interface BuiltSubtitles {
  srt: string;
  vtt: string;
  cues: SubtitleCue[];
  maxCharsPerSecond: number;
}

export interface GenrePalette {
  bgStart: string;
  bgEnd: string;
  accent: string;
  text: string;
  ffmpegColor: string;
}

export interface RenderSceneInput {
  sceneNumber: number;
  title: string;
  durationSeconds: number;
  location: string;
  cameraDirection: string;
  mood: string;
  captionText: string;
  visualPrompt: string;
  svgMarkup?: string;
  pngBuffer?: Buffer;
}

const GENRE_PALETTES: Record<string, GenrePalette> = {
  mystery: { bgStart: '#0f172a', bgEnd: '#1e293b', accent: '#38bdf8', text: '#f8fafc', ffmpegColor: '0x111827' },
  suspense: { bgStart: '#18181b', bgEnd: '#27272a', accent: '#f59e0b', text: '#fafafa', ffmpegColor: '0x1c1917' },
  'psychological-thriller': { bgStart: '#1c1026', bgEnd: '#0f172a', accent: '#c084fc', text: '#faf5ff', ffmpegColor: '0x1f1230' },
  survival: { bgStart: '#1c1917', bgEnd: '#292524', accent: '#fb923c', text: '#fafaf9', ffmpegColor: '0x231b17' },
  'human-drama': { bgStart: '#1e293b', bgEnd: '#334155', accent: '#fca5a5', text: '#f8fafc', ffmpegColor: '0x1f2937' },
  emotional: { bgStart: '#1e1b4b', bgEnd: '#312e81', accent: '#f9a8d4', text: '#eef2ff', ffmpegColor: '0x24204a' },
  'documented-real-life': { bgStart: '#0c192c', bgEnd: '#172554', accent: '#6ee7b7', text: '#f8fafc', ffmpegColor: '0x102033' },
  'original-fiction': { bgStart: '#111827', bgEnd: '#374151', accent: '#a5b4fc', text: '#f9fafb', ffmpegColor: '0x172030' },
};

const BGM_EXPRESSIONS: Record<BgmPreset, string> = {
  'suspense-drone': '0.07*sin(2*PI*55*t)+0.04*sin(2*PI*82.4*t)+0.02*sin(2*PI*110*t)*sin(2*PI*0.35*t)',
  'mystery-pulse': '0.06*sin(2*PI*65.4*t)+0.04*sin(2*PI*98*t)*(0.5+0.5*sin(2*PI*0.8*t))',
  'warm-drama': '0.06*sin(2*PI*130.8*t)+0.04*sin(2*PI*164.8*t)+0.03*sin(2*PI*196*t)',
  'calm-doc': '0.05*sin(2*PI*110*t)+0.04*sin(2*PI*164.8*t)+0.02*sin(2*PI*220*t)',
  'survival-tension': '0.08*sin(2*PI*49*t)+0.03*sin(2*PI*73.4*t)*(0.6+0.4*sin(2*PI*1.2*t))',
};

export function getGenrePalette(genre: string): GenrePalette {
  const key = genre.trim().toLowerCase();
  return GENRE_PALETTES[key] ?? GENRE_PALETTES.suspense;
}

export function getPresetForGenre(genre: string): BgmPreset {
  const key = genre.trim().toLowerCase();
  if (key.includes('mystery')) return 'mystery-pulse';
  if (key.includes('survival')) return 'survival-tension';
  if (key.includes('drama') || key.includes('emotion')) return 'warm-drama';
  if (key.includes('doc')) return 'calm-doc';
  return 'suspense-drone';
}

export function sanitizeIdSegment(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 80);
  if (!cleaned) {
    throw new Error('Invalid media identifier segment.');
  }
  return cleaned;
}

export function resolveSafeMediaPath(...segments: string[]): string {
  const sanitized = segments.map((s) => {
    const clean = s.replace(/[^a-zA-Z0-9._-]/g, '');
    if (!clean || clean === '.' || clean === '..' || clean.includes('..')) {
      throw new Error('Invalid media path segment.');
    }
    return clean;
  });
  const resolved = path.resolve(MEDIA_BASE_DIR, ...sanitized);
  if (!resolved.startsWith(MEDIA_BASE_DIR + path.sep)) {
    throw new Error('Resolved media path escapes confined media directory.');
  }
  return resolved;
}

export async function ensureProductionMediaDir(productionId: string): Promise<string> {
  const dir = resolveSafeMediaPath(sanitizeIdSegment(productionId));
  await fs.mkdir(dir, { recursive: true });
  return dir;
}

export function escapeXml(text: string): string {
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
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

export function getDimensionsForAspectRatio(
  aspectRatio: AspectRatio,
  preview = true,
): { width: number; height: number } {
  if (aspectRatio === '16:9') {
    return preview ? { width: 640, height: 360 } : { width: 1920, height: 1080 };
  }
  if (aspectRatio === '1:1') {
    return preview ? { width: 540, height: 540 } : { width: 1080, height: 1080 };
  }
  return preview ? { width: 360, height: 640 } : { width: 1080, height: 1920 };
}

export function generateStoryboardSvg(input: {
  sceneNumber: number;
  totalScenes: number;
  storyTitle: string;
  genre: string;
  location: string;
  cameraDirection: string;
  mood: string;
  captionText: string;
  visualPrompt: string;
  disclosureLabel: string;
  watermarkText: string;
  aspectRatio: AspectRatio;
  includeWatermark?: boolean;
  includeCaptionBox?: boolean;
}): string {
  const dims =
    input.aspectRatio === '16:9'
      ? { w: 960, h: 540 }
      : input.aspectRatio === '1:1'
        ? { w: 720, h: 720 }
        : { w: 540, h: 960 };
  const palette = getGenrePalette(input.genre);
  const captionLines = wrapLines(input.captionText || input.visualPrompt, dims.w > 700 ? 48 : 30, 4);
  const promptLines = wrapLines(input.visualPrompt, dims.w > 700 ? 60 : 38, 3);
  const centerY = Math.round(dims.h * 0.44);
  const showWatermark = input.includeWatermark !== false && Boolean(input.watermarkText.trim());
  const showCaptionBox = input.includeCaptionBox !== false;

  // Give each scene a distinct subtle geometric motif so frames are visually distinguishable in sequence
  const cx = Math.round(dims.w * (0.28 + ((input.sceneNumber * 19) % 44) / 100));
  const cy = Math.round(dims.h * (0.34 + ((input.sceneNumber * 13) % 26) / 100));
  const radius = Math.round(Math.min(dims.w, dims.h) * (0.16 + ((input.sceneNumber % 3) * 0.05)));

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${dims.w}" height="${dims.h}" viewBox="0 0 ${dims.w} ${dims.h}">
  <defs>
    <linearGradient id="bg" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="${palette.bgStart}" />
      <stop offset="100%" stop-color="${palette.bgEnd}" />
    </linearGradient>
  </defs>
  <rect width="${dims.w}" height="${dims.h}" fill="url(#bg)" />
  <circle cx="${cx}" cy="${cy}" r="${radius}" fill="${palette.accent}" fill-opacity="0.11" />
  <rect x="24" y="24" width="${dims.w - 48}" height="${dims.h - 48}" rx="18" fill="none" stroke="${palette.accent}" stroke-opacity="0.38" stroke-width="2" />
  <rect x="44" y="46" width="230" height="34" rx="6" fill="${palette.accent}" fill-opacity="0.2" />
  <text x="58" y="68" fill="${palette.accent}" font-family="DejaVu Sans, sans-serif" font-size="14" font-weight="bold">SCENE ${input.sceneNumber}/${input.totalScenes} • ${escapeXml(input.genre.toUpperCase().slice(0, 16))}</text>
  <text x="${dims.w - 44}" y="68" text-anchor="end" fill="${palette.text}" fill-opacity="0.78" font-family="DejaVu Sans, sans-serif" font-size="13">${escapeXml(input.disclosureLabel.slice(0, 28))}</text>
  <text x="44" y="122" fill="${palette.text}" font-family="DejaVu Sans, sans-serif" font-size="22" font-weight="bold">${escapeXml(input.storyTitle.slice(0, 38))}</text>
  <text x="44" y="152" fill="${palette.text}" fill-opacity="0.82" font-family="DejaVu Sans, sans-serif" font-size="14">Location: ${escapeXml(input.location.slice(0, 42))}  |  Mood: ${escapeXml(input.mood.slice(0, 20))}</text>
  <text x="44" y="176" fill="${palette.accent}" fill-opacity="0.92" font-family="DejaVu Sans, sans-serif" font-size="13">Camera: ${escapeXml(input.cameraDirection.slice(0, 52))}</text>
  <line x1="44" y1="${centerY - 90}" x2="${dims.w - 44}" y2="${centerY - 90}" stroke="${palette.accent}" stroke-opacity="0.25" stroke-dasharray="6,6" />
  <text x="${dims.w / 2}" y="${centerY - 40}" text-anchor="middle" fill="${palette.accent}" font-family="DejaVu Sans, sans-serif" font-size="13" letter-spacing="1.5">STORYBOARD PREVIEW (NOT AI-GENERATED)</text>
  ${promptLines
    .map(
      (line, idx) =>
        `<text x="${dims.w / 2}" y="${centerY + idx * 24}" text-anchor="middle" fill="${palette.text}" fill-opacity="0.9" font-family="DejaVu Sans, sans-serif" font-size="15">${escapeXml(line)}</text>`,
    )
    .join('\n  ')}
  ${
    showCaptionBox
      ? `<rect x="44" y="${dims.h - 210}" width="${dims.w - 88}" height="122" rx="12" fill="#000000" fill-opacity="0.54" />
  ${captionLines
    .map(
      (line, idx) =>
        `<text x="${dims.w / 2}" y="${dims.h - 172 + idx * 26}" text-anchor="middle" fill="#ffffff" font-family="DejaVu Sans, sans-serif" font-size="18" font-weight="bold">${escapeXml(line)}</text>`,
    )
    .join('\n  ')}`
      : ''
  }
  ${
    showWatermark
      ? `<text x="${dims.w - 44}" y="${dims.h - 46}" text-anchor="end" fill="${palette.text}" fill-opacity="0.65" font-family="DejaVu Sans, sans-serif" font-size="13" font-weight="bold">${escapeXml(input.watermarkText.slice(0, 40))}</text>`
      : ''
  }
</svg>`;
}

function pad(n: number, width = 2): string {
  return String(Math.floor(Math.max(0, n))).padStart(width, '0');
}

export function formatSrtTimestamp(seconds: number): string {
  const safe = Math.max(0, seconds);
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = Math.floor(safe % 60);
  const ms = Math.round((safe - Math.floor(safe)) * 1000) % 1000;
  return `${pad(hrs)}:${pad(mins)}:${pad(secs)},${pad(ms, 3)}`;
}

export function formatVttTimestamp(seconds: number): string {
  return formatSrtTimestamp(seconds).replace(',', '.');
}

export function buildSubtitles(
  scenes: Array<{
    duration_seconds: number;
    narration: string;
    dialogue: Array<{ speaker: string; line: string }>;
    caption_text: string;
  }>,
): BuiltSubtitles {
  const cues: SubtitleCue[] = [];
  let cursor = 0;

  for (const scene of scenes) {
    const dur = Math.max(1, scene.duration_seconds);
    const parts: string[] = [];
    if (scene.narration.trim()) parts.push(scene.narration.trim());
    for (const d of scene.dialogue) {
      if (d.line.trim()) {
        parts.push(d.speaker.trim() ? `${d.speaker.trim()}: ${d.line.trim()}` : d.line.trim());
      }
    }
    if (parts.length === 0 && scene.caption_text.trim()) {
      parts.push(scene.caption_text.trim());
    }
    if (parts.length === 0) {
      cursor += dur;
      continue;
    }

    const sliceDur = dur / parts.length;
    for (const rawText of parts) {
      const startSeconds = Number(cursor.toFixed(3));
      const endSeconds = Number((cursor + sliceDur).toFixed(3));
      const text = rawText.slice(0, 200);
      const charsPerSecond = Number((text.length / Math.max(0.5, sliceDur)).toFixed(1));
      cues.push({
        index: cues.length + 1,
        startSeconds,
        endSeconds,
        text,
        charsPerSecond,
      });
      cursor += sliceDur;
    }
  }

  const srt = cues
    .map(
      (cue) =>
        `${cue.index}\n${formatSrtTimestamp(cue.startSeconds)} --> ${formatSrtTimestamp(cue.endSeconds)}\n${cue.text}\n`,
    )
    .join('\n');

  const vtt =
    'WEBVTT\n\n' +
    cues
      .map(
        (cue) =>
          `${formatVttTimestamp(cue.startSeconds)} --> ${formatVttTimestamp(cue.endSeconds)}\n${cue.text}\n`,
      )
      .join('\n');

  const maxCharsPerSecond = cues.reduce((max, c) => Math.max(max, c.charsPerSecond), 0);
  return { srt, vtt, cues, maxCharsPerSecond };
}

export async function renderAmbientAudioWav(input: {
  productionId: string;
  durationSeconds: number;
  preset: BgmPreset;
}): Promise<
  | {
      ok: true;
      filePath: string;
      bytes: number;
      object_key: string;
      storage_provider: MediaStorageMode;
      storage_durable: boolean;
    }
  | { ok: false; error: string }
> {
  const toolchain = detectMediaToolchain();
  if (!toolchain.ffmpegAvailable || !toolchain.ffmpegPath) {
    return { ok: false, error: 'FFmpeg not available for ambient WAV synthesis.' };
  }

  const dir = await ensureProductionMediaDir(input.productionId);
  const outPath = resolveSafeMediaPath(sanitizeIdSegment(input.productionId), 'ambient.wav');
  const dur = Math.max(3, Math.min(180, Math.round(input.durationSeconds)));
  const expr = BGM_EXPRESSIONS[input.preset] ?? BGM_EXPRESSIONS['suspense-drone'];
  const fadeOutStart = Math.max(0.5, dur - 1.5).toFixed(2);

  try {
    await execFileAsync(
      toolchain.ffmpegPath,
      [
        '-y',
        '-f',
        'lavfi',
        '-i',
        `aevalsrc=${expr}:s=22050:d=${dur}`,
        '-af',
        `afade=t=in:st=0:d=1.0,afade=t=out:st=${fadeOutStart}:d=1.5`,
        '-ac',
        '1',
        '-ar',
        '22050',
        'ambient.wav',
      ],
      { cwd: dir, timeout: 20_000 },
    );
    const wavBuffer = await fs.readFile(outPath);
    const objectRef = await getMediaStorageProvider().putObject(
      buildAmbientObjectKey(input.productionId),
      wavBuffer,
      'audio/wav',
    );
    return {
      ok: true,
      filePath: outPath,
      bytes: wavBuffer.length,
      object_key: objectRef.object_key,
      storage_provider: objectRef.storage_provider,
      storage_durable: objectRef.storage_durable,
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Failed to synthesize ambient WAV.',
    };
  }
}

export function buildFfmpegRecipe(input: {
  aspectRatio: AspectRatio;
  renderProfile?: RenderProfile;
  watermarkText: string;
  watermarkPosition: WatermarkPosition;
  durationSeconds: number;
  sceneCount?: number;
  hasNarration?: boolean;
  transition?: 'cut' | 'fade';
}): string {
  const isPreview = input.renderProfile === 'preview';
  const dims = getDimensionsForAspectRatio(input.aspectRatio, isPreview);
  const wmMargin = Math.max(16, Math.round(Math.min(dims.width, dims.height) * 0.035));
  const wmFont = Math.max(12, Math.round(Math.min(dims.width, dims.height) * 0.025));
  const posExpr =
    input.watermarkPosition === 'top-left'
      ? `x=${wmMargin}:y=${wmMargin}`
      : input.watermarkPosition === 'top-right'
        ? `x=w-tw-${wmMargin}:y=${wmMargin}`
        : input.watermarkPosition === 'bottom-left'
          ? `x=${wmMargin}:y=h-th-${wmMargin}`
          : `x=w-tw-${wmMargin}:y=h-th-${wmMargin}`;
  const sceneCount = Math.max(1, input.sceneCount ?? 1);
  const transitionNote = input.transition === 'cut' ? 'hard cuts' : 'fade-in/out per scene';
  const audioStep = input.hasNarration
    ? 'narration.mp3 + ducked ambient.wav (amix)'
    : 'ambient.wav only (preview — no narration)';
  return `# 1) Prepare ${sceneCount} scene frame(s) at ${dims.width}x${dims.height} (AI PNGs cropped to fill; SVG fallbacks scaled)\n# 2) Render per-scene Ken Burns motion clips (${transitionNote}) to clip-scene-*.mp4\n# 3) Concatenate clips + ${audioStep} + burned-in SRT subtitles + watermark\nffmpeg -y -f concat -safe 0 -i clips-concat.txt -i narration.mp3 -i ambient.wav -filter_complex "[1:a]volume=1.0[narr];[2:a]volume=0.14[bgm];[narr][bgm]amix=inputs=2:duration=first[aout]" -vf "subtitles=subtitles.srt:force_style='Fontsize=11,BorderStyle=3,Outline=1,Alignment=2,MarginV=38',drawtext=textfile=watermark.txt:${posExpr}:fontsize=${wmFont}:fontcolor=white@0.65" -map 0:v:0 -map "[aout]" -c:v libx264 -pix_fmt yuv420p -c:a aac -shortest -movflags +faststart render.mp4`;
}

function buildKenBurnsFilter(input: {
  sceneNumber: number;
  cameraDirection: string;
  width: number;
  height: number;
  frames: number;
  fps: number;
}): string {
  const dir = input.cameraDirection.toLowerCase();
  const frames = Math.max(8, Math.floor(input.frames));
  const denom = Math.max(1, frames - 1);
  if (/pan\s*right|left\s*to\s*right|track/.test(dir)) {
    return `zoompan=z='1.06':d=${frames}:x='(iw-iw/zoom)*on/${denom}':y='ih/2-(ih/zoom/2)':s=${input.width}x${input.height}:fps=${input.fps}`;
  }
  if (/pan\s*left|right\s*to\s*left/.test(dir)) {
    return `zoompan=z='1.06':d=${frames}:x='(iw-iw/zoom)*(1-on/${denom})':y='ih/2-(ih/zoom/2)':s=${input.width}x${input.height}:fps=${input.fps}`;
  }
  if (/pull|zoom\s*out|wide|reveal/.test(dir)) {
    return `zoompan=z='if(eq(on,1),1.08,max(1.0,zoom-0.0012))':d=${frames}:x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':s=${input.width}x${input.height}:fps=${input.fps}`;
  }
  if (/push|zoom\s*in|close|tight/.test(dir)) {
    return `zoompan=z='min(zoom+0.0012,1.08)':d=${frames}:x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':s=${input.width}x${input.height}:fps=${input.fps}`;
  }
  // Alternate subtle zoom/pan so consecutive scenes always feel alive and distinct
  const mod = input.sceneNumber % 4;
  if (mod === 1) {
    return `zoompan=z='min(zoom+0.0010,1.07)':d=${frames}:x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':s=${input.width}x${input.height}:fps=${input.fps}`;
  }
  if (mod === 2) {
    return `zoompan=z='1.05':d=${frames}:x='(iw-iw/zoom)*on/${denom}':y='ih/2-(ih/zoom/2)':s=${input.width}x${input.height}:fps=${input.fps}`;
  }
  if (mod === 3) {
    return `zoompan=z='if(eq(on,1),1.07,max(1.0,zoom-0.0010))':d=${frames}:x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':s=${input.width}x${input.height}:fps=${input.fps}`;
  }
  return `zoompan=z='1.05':d=${frames}:x='(iw-iw/zoom)*(1-on/${denom})':y='ih/2-(ih/zoom/2)':s=${input.width}x${input.height}:fps=${input.fps}`;
}

export async function renderMp4Video(input: {
  productionId: string;
  storyTitle: string;
  genre: string;
  disclosureLabel: string;
  srtContent: string;
  aspectRatio: AspectRatio;
  renderProfile?: RenderProfile;
  durationSeconds: number;
  watermarkText: string;
  watermarkPosition: WatermarkPosition;
  watermarkOpacity: number;
  bgmPreset: BgmPreset;
  bgmVolume: number;
  renderId?: string;
  narrationAudioFileName?: string | null;
  includeAmbientBed?: boolean;
  transition?: 'cut' | 'fade';
  enableMotion?: boolean;
  scenes?: RenderSceneInput[];
}): Promise<
  | {
      ok: true;
      filePath: string;
      bytes: number;
      object_key: string;
      storage_provider: MediaStorageMode;
      storage_durable: boolean;
      width: number;
      height: number;
      renderProfile: RenderProfile;
      durationSeconds: number;
      visualAssemblyMode: VisualAssemblyMode;
      sceneFramesAssembled: number;
      subtitlesBurnedIn: boolean;
      narrationMixedIn: boolean;
      hasAudioStream: boolean;
      hasVideoStream: boolean;
      videoCodec: string | null;
      audioCodec: string | null;
      motionApplied: boolean;
      transitionsApplied: boolean;
      verifiedMp4: boolean;
    }
  | { ok: false; error: string }
> {
  const toolchain = detectMediaToolchain();
  if (!toolchain.ffmpegAvailable || !toolchain.ffmpegPath) {
    return { ok: false, error: 'FFmpeg not available in this runtime.' };
  }

  const safeId = sanitizeIdSegment(input.productionId);
  const dir = await ensureProductionMediaDir(safeId);
  const renderProfile: RenderProfile = input.renderProfile === 'preview' ? 'preview' : 'full_hd';
  const isPreview = renderProfile === 'preview';
  const dims = getDimensionsForAspectRatio(input.aspectRatio, isPreview);
  const fps = isPreview ? 15 : 24;
  const maxDurationCap = isPreview ? 60 : 180;
  const palette = getGenrePalette(input.genre);
  const scenes = Array.isArray(input.scenes) ? input.scenes : [];
  const rawTotalDuration =
    scenes.length > 0
      ? scenes.reduce((sum, s) => sum + Math.max(0.4, s.durationSeconds), 0)
      : input.durationSeconds;
  const renderDuration = Math.max(1.5, Math.min(maxDurationCap, Number(rawTotalDuration.toFixed(2))));
  const durationScale = rawTotalDuration > maxDurationCap ? maxDurationCap / rawTotalDuration : 1;

  const opacity = Math.max(0.1, Math.min(1, input.watermarkOpacity)).toFixed(2);
  const volume = Math.max(0.05, Math.min(1, input.bgmVolume)).toFixed(2);

  const srtPath = resolveSafeMediaPath(safeId, 'subtitles.srt');
  const titlePath = resolveSafeMediaPath(safeId, 'title.txt');
  const watermarkPath = resolveSafeMediaPath(safeId, 'watermark.txt');
  const disclosurePath = resolveSafeMediaPath(safeId, 'disclosure.txt');
  const outPath = resolveSafeMediaPath(safeId, 'render.mp4');

  await Promise.all([
    fs.writeFile(srtPath, input.srtContent, 'utf8'),
    fs.writeFile(titlePath, input.storyTitle.slice(0, 60), 'utf8'),
    fs.writeFile(watermarkPath, input.watermarkText.slice(0, 48), 'utf8'),
    fs.writeFile(disclosurePath, input.disclosureLabel.slice(0, 48), 'utf8'),
  ]);

  let narrationAudioPath: string | null = null;
  let narrationFileName: string | null = null;
  if (input.narrationAudioFileName?.trim()) {
    try {
      const candidateName = input.narrationAudioFileName.trim().replace(/[^a-zA-Z0-9._-]/g, '');
      const candidatePath = resolveSafeMediaPath(safeId, candidateName);
      const stat = await fs.stat(candidatePath);
      if (stat.size >= 256) {
        narrationAudioPath = candidatePath;
        narrationFileName = candidateName;
      }
    } catch {
      narrationAudioPath = null;
      narrationFileName = null;
    }
  }

  const includeAmbient = input.includeAmbientBed !== false;
  if (includeAmbient || !narrationAudioPath) {
    const wavResult = await renderAmbientAudioWav({
      productionId: safeId,
      durationSeconds: Math.ceil(renderDuration),
      preset: input.bgmPreset,
    });
    if (!wavResult.ok && !narrationAudioPath) {
      return { ok: false, error: wavResult.error };
    }
  }

  // Assemble scene-specific visual frames (direct AI PNG assets or librsvg-rasterized SVG illustrations)
  let visualAssemblyMode: VisualAssemblyMode = 'placeholder_card';
  let sceneFramesAssembled = 0;
  let useConcatSequence = false;
  let concatFileName = 'concat.txt';
  let motionApplied = false;
  let transitionsApplied = false;
  let pngSceneCount = 0;

  if (scenes.length > 0) {
    try {
      const renderedFrames: Array<{
        fileName: string;
        duration: number;
        cameraDirection: string;
        sceneNumber: number;
        isPng: boolean;
      }> = [];
      for (const scene of scenes) {
        const num = Math.max(1, Math.floor(scene.sceneNumber));
        const slidePngName = `render-scene-${num}.png`;
        const slidePngPath = resolveSafeMediaPath(safeId, slidePngName);
        let prepared = false;
        let isPng = false;

        // Pre-scale slightly oversized only if Ken Burns motion is enabled so zoompan has crisp headroom
        const kbOverscan = input.enableMotion !== false ? 1.1 : 1.0;
        const prepW = Math.round((dims.width * kbOverscan) / 2) * 2;
        const prepH = Math.round((dims.height * kbOverscan) / 2) * 2;

        if (scene.pngBuffer && scene.pngBuffer.length >= 64) {
          const rawPngName = `raw-scene-${num}.png`;
          const rawPngPath = resolveSafeMediaPath(safeId, rawPngName);
          await fs.writeFile(rawPngPath, scene.pngBuffer);
          await execFileAsync(
            toolchain.ffmpegPath,
            [
              '-y',
              '-i',
              rawPngName,
              '-vf',
              // Fill vertical frame cleanly for AI-generated PNGs (avoids thick black letterbox bars)
              `scale=${prepW}:${prepH}:force_original_aspect_ratio=increase,crop=${prepW}:${prepH}`,
              '-frames:v',
              '1',
              slidePngName,
            ],
            { cwd: dir, timeout: 20_000 },
          );
          prepared = true;
          isPng = true;
          pngSceneCount += 1;
        } else if (toolchain.librsvgAvailable) {
          const slideSvgName = `render-scene-${num}.svg`;
          const slideSvgPath = resolveSafeMediaPath(safeId, slideSvgName);
          const svgMarkup =
            scene.svgMarkup ||
            generateStoryboardSvg({
              sceneNumber: num,
              totalScenes: scenes.length,
              storyTitle: input.storyTitle,
              genre: input.genre,
              location: scene.location,
              cameraDirection: scene.cameraDirection,
              mood: scene.mood,
              captionText: scene.captionText,
              visualPrompt: scene.visualPrompt,
              disclosureLabel: input.disclosureLabel,
              watermarkText: input.watermarkText,
              aspectRatio: input.aspectRatio,
              includeWatermark: false,
              includeCaptionBox: false,
            });
          await fs.writeFile(slideSvgPath, svgMarkup, 'utf8');

          await execFileAsync(
            toolchain.ffmpegPath,
            [
              '-y',
              '-i',
              slideSvgName,
              '-vf',
              `scale=${prepW}:${prepH}:force_original_aspect_ratio=decrease,pad=${prepW}:${prepH}:(ow-iw)/2:(oh-ih)/2:color=${palette.ffmpegColor}`,
              '-frames:v',
              '1',
              slidePngName,
            ],
            { cwd: dir, timeout: 20_000 },
          );
          prepared = true;
        }

        if (prepared) {
          const scaledDur = Math.max(0.4, Number((scene.durationSeconds * durationScale).toFixed(3)));
          renderedFrames.push({
            fileName: slidePngName,
            duration: scaledDur,
            cameraDirection: scene.cameraDirection || '',
            sceneNumber: num,
            isPng,
          });
          await fs.stat(slidePngPath);
        }
      }

      if (renderedFrames.length === scenes.length) {
        const wantMotion = input.enableMotion !== false;
        const wantFade = input.transition === 'fade';
        let builtMotionClips = false;

        if (wantMotion || wantFade) {
          try {
            const clipNames: string[] = [];
            for (const item of renderedFrames) {
              const clipName = `clip-scene-${item.sceneNumber}.mp4`;
              const frames = Math.max(6, Math.round(item.duration * fps));
              const clipFilters: string[] = [];
              if (wantMotion) {
                clipFilters.push(
                  buildKenBurnsFilter({
                    sceneNumber: item.sceneNumber,
                    cameraDirection: item.cameraDirection,
                    width: dims.width,
                    height: dims.height,
                    frames,
                    fps,
                  }),
                );
              } else {
                clipFilters.push(
                  `scale=${dims.width}:${dims.height}:force_original_aspect_ratio=increase,crop=${dims.width}:${dims.height}`,
                );
              }
              if (wantFade && item.duration >= 0.9) {
                const fadeDur = Number(Math.min(0.35, item.duration * 0.22).toFixed(2));
                const fadeOutStart = Number(Math.max(fadeDur, item.duration - fadeDur).toFixed(2));
                clipFilters.push(`fade=t=in:st=0:d=${fadeDur},fade=t=out:st=${fadeOutStart}:d=${fadeDur}`);
              }

              await execFileAsync(
                toolchain.ffmpegPath,
                [
                  '-y',
                  '-i',
                  item.fileName,
                  '-vf',
                  clipFilters.join(','),
                  '-frames:v',
                  String(frames),
                  '-r',
                  String(fps),
                  '-an',
                  '-c:v',
                  'libx264',
                  '-preset',
                  'ultrafast',
                  '-crf',
                  isPreview ? '28' : '24',
                  '-pix_fmt',
                  'yuv420p',
                  clipName,
                ],
                { cwd: dir, timeout: 45_000 },
              );
              await fs.stat(resolveSafeMediaPath(safeId, clipName));
              clipNames.push(clipName);
            }

            const clipsConcatPath = resolveSafeMediaPath(safeId, 'clips-concat.txt');
            await fs.writeFile(
              clipsConcatPath,
              `${clipNames.map((n) => `file '${n}'`).join('\n')}\n`,
              'utf8',
            );
            concatFileName = 'clips-concat.txt';
            useConcatSequence = true;
            builtMotionClips = true;
            motionApplied = wantMotion;
            transitionsApplied = wantFade;
          } catch {
            builtMotionClips = false;
            motionApplied = false;
            transitionsApplied = false;
          }
        }

        if (!builtMotionClips) {
          const lines: string[] = [];
          for (const item of renderedFrames) {
            lines.push(`file '${item.fileName}'`);
            lines.push(`duration ${item.duration}`);
          }
          lines.push(`file '${renderedFrames[renderedFrames.length - 1].fileName}'`);
          const concatPath = resolveSafeMediaPath(safeId, 'concat.txt');
          await fs.writeFile(concatPath, `${lines.join('\n')}\n`, 'utf8');
          concatFileName = 'concat.txt';
          useConcatSequence = true;
        }

        visualAssemblyMode = pngSceneCount === scenes.length ? 'scene_image_sequence' : 'scene_svg_sequence';
        sceneFramesAssembled = renderedFrames.length;
      }
    } catch {
      useConcatSequence = false;
      visualAssemblyMode = 'placeholder_card';
      sceneFramesAssembled = 0;
      motionApplied = false;
      transitionsApplied = false;
    }
  }

  const wmMargin = Math.max(16, Math.round(Math.min(dims.width, dims.height) * 0.035));
  const wmFont = Math.max(12, Math.round(Math.min(dims.width, dims.height) * 0.025));
  const posExpr =
    input.watermarkPosition === 'top-left'
      ? `x=${wmMargin}:y=${wmMargin}`
      : input.watermarkPosition === 'top-right'
        ? `x=w-tw-${wmMargin}:y=${wmMargin}`
        : input.watermarkPosition === 'bottom-left'
          ? `x=${wmMargin}:y=h-th-${wmMargin}`
          : `x=w-tw-${wmMargin}:y=h-th-${wmMargin}`;

  const fontArg = toolchain.fontPath ? `:fontfile=${toolchain.fontPath}` : '';
  const vfParts: string[] = [];

  if (!useConcatSequence) {
    const titleFont = Math.max(20, Math.round(dims.width * 0.045));
    const discFont = Math.max(12, Math.round(dims.width * 0.025));
    vfParts.push(
      `drawtext=textfile=title.txt${fontArg}:x=(w-text_w)/2:y=h*0.18:fontsize=${titleFont}:fontcolor=white@0.95`,
      `drawtext=textfile=disclosure.txt${fontArg}:x=(w-text_w)/2:y=h*0.24:fontsize=${discFont}:fontcolor=${palette.accent}@0.9`,
    );
  }
  if (!useConcatSequence && input.transition === 'fade') {
    const fadeDur = Number(Math.min(0.45, renderDuration * 0.2).toFixed(2));
    vfParts.push(
      `fade=t=in:st=0:d=${fadeDur},fade=t=out:st=${Math.max(fadeDur, renderDuration - fadeDur).toFixed(2)}:d=${fadeDur}`,
    );
    transitionsApplied = true;
  } else if (useConcatSequence && !transitionsApplied && input.transition === 'fade') {
    const fadeDur = Number(Math.min(0.45, renderDuration * 0.2).toFixed(2));
    vfParts.push(
      `fade=t=in:st=0:d=${fadeDur},fade=t=out:st=${Math.max(fadeDur, renderDuration - fadeDur).toFixed(2)}:d=${fadeDur}`,
    );
    transitionsApplied = true;
  }
  if (input.watermarkText.trim()) {
    vfParts.push(
      `drawtext=textfile=watermark.txt${fontArg}:${posExpr}:fontsize=${wmFont}:fontcolor=white@${opacity}`,
    );
  }
  const subtitlesBurnedIn = Boolean(input.srtContent.trim() && toolchain.subtitlesFilterAvailable);
  if (subtitlesBurnedIn) {
    // libass renders SRT onto a 384x288 virtual canvas by default; MarginV & Fontsize scale cleanly by ratio
    const subFont = input.aspectRatio === '16:9' ? 14 : input.aspectRatio === '1:1' ? 12 : 11;
    const subMarginV = input.aspectRatio === '16:9' ? 22 : input.aspectRatio === '1:1' ? 26 : 38;
    vfParts.push(
      `subtitles=subtitles.srt:force_style='Fontsize=${subFont},PrimaryColour=&H00FFFFFF,OutlineColour=&H00000000,BackColour=&H99000000,BorderStyle=3,Outline=1,Shadow=0,Alignment=2,MarginV=${subMarginV}'`,
    );
  }
  if (useConcatSequence) {
    vfParts.push(`scale=${dims.width}:${dims.height}`);
  }
  const vf = vfParts.length > 0 ? vfParts.join(',') : 'null';

  const videoInputArgs = useConcatSequence
    ? ['-f', 'concat', '-safe', '0', '-i', concatFileName]
    : [
        '-f',
        'lavfi',
        '-i',
        `color=c=${palette.ffmpegColor}:s=${dims.width}x${dims.height}:d=${renderDuration}:r=${fps}`,
      ];

  let ambientExists = false;
  try {
    await fs.stat(resolveSafeMediaPath(safeId, 'ambient.wav'));
    ambientExists = includeAmbient;
  } catch {
    ambientExists = false;
  }

  const narrationMixedIn = Boolean(narrationAudioPath && narrationFileName);
  const audioArgs: string[] = [];
  if (narrationMixedIn && narrationFileName && ambientExists) {
    audioArgs.push(
      '-i',
      narrationFileName,
      '-i',
      'ambient.wav',
      '-filter_complex',
      `[1:a]volume=1.0[narr];[2:a]volume=${(Number(volume) * 0.35).toFixed(2)}[bgm];[narr][bgm]amix=inputs=2:duration=first:dropout_transition=2[aout]`,
      '-map',
      '0:v:0',
      '-map',
      '[aout]',
    );
  } else if (narrationMixedIn && narrationFileName) {
    audioArgs.push('-i', narrationFileName, '-map', '0:v:0', '-map', '1:a:0');
  } else {
    audioArgs.push('-i', 'ambient.wav', '-af', `volume=${volume}`);
  }

  try {
    await execFileAsync(
      toolchain.ffmpegPath,
      [
        '-y',
        ...videoInputArgs,
        ...audioArgs,
        '-vf',
        vf,
        '-r',
        String(fps),
        '-c:v',
        'libx264',
        '-preset',
        'ultrafast',
        '-crf',
        isPreview ? '28' : '23',
        '-pix_fmt',
        'yuv420p',
        '-c:a',
        'aac',
        '-b:a',
        isPreview ? '96k' : '128k',
        '-shortest',
        '-movflags',
        '+faststart',
        'render.mp4',
      ],
      { cwd: dir, timeout: 120_000 },
    );

    const verification = await verifyMp4FileIntegrity(outPath);
    if (!verification.valid) {
      return { ok: false, error: verification.reason || 'Rendered MP4 failed integrity verification.' };
    }
    const mp4Buffer = await fs.readFile(outPath);
    const objectRef = await getMediaStorageProvider().putObject(
      buildRenderArtifactObjectKey(safeId, input.renderId || 'latest', 'mp4'),
      mp4Buffer,
      'video/mp4',
    );
    return {
      ok: true,
      filePath: outPath,
      bytes: verification.bytes,
      object_key: objectRef.object_key,
      storage_provider: objectRef.storage_provider,
      storage_durable: objectRef.storage_durable,
      width: verification.width ?? dims.width,
      height: verification.height ?? dims.height,
      renderProfile,
      durationSeconds: verification.durationSeconds ?? renderDuration,
      visualAssemblyMode,
      sceneFramesAssembled,
      subtitlesBurnedIn,
      narrationMixedIn,
      hasAudioStream: verification.hasAudioStream,
      hasVideoStream: verification.hasVideoStream,
      videoCodec: verification.videoCodec,
      audioCodec: verification.audioCodec,
      motionApplied,
      transitionsApplied,
      verifiedMp4: verification.valid,
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'FFmpeg MP4 render failed.',
    };
  }
}

export async function verifyMp4FileIntegrity(filePath: string): Promise<{
  valid: boolean;
  bytes: number;
  durationSeconds: number | null;
  width: number | null;
  height: number | null;
  videoCodec: string | null;
  audioCodec: string | null;
  hasVideoStream: boolean;
  hasAudioStream: boolean;
  reason?: string;
}> {
  try {
    const buf = await fs.readFile(filePath);
    if (buf.length < 512) {
      return {
        valid: false,
        bytes: buf.length,
        durationSeconds: null,
        width: null,
        height: null,
        videoCodec: null,
        audioCodec: null,
        hasVideoStream: false,
        hasAudioStream: false,
        reason: 'MP4 file is unexpectedly small.',
      };
    }
    const ftyp = buf.subarray(4, 8).toString('ascii');
    if (ftyp !== 'ftyp') {
      return {
        valid: false,
        bytes: buf.length,
        durationSeconds: null,
        width: null,
        height: null,
        videoCodec: null,
        audioCodec: null,
        hasVideoStream: false,
        hasAudioStream: false,
        reason: 'MP4 header missing ftyp box.',
      };
    }
    let durationSeconds: number | null = null;
    let width: number | null = null;
    let height: number | null = null;
    let videoCodec: string | null = null;
    let audioCodec: string | null = null;
    let hasVideoStream = false;
    let hasAudioStream = false;
    const tc = detectMediaToolchain();
    if (tc.ffprobePath) {
      try {
        const { stdout } = await execFileAsync(
          tc.ffprobePath,
          [
            '-v',
            'error',
            '-show_entries',
            'stream=codec_type,codec_name,width,height:format=duration',
            '-of',
            'json',
            filePath,
          ],
          { timeout: 10_000 },
        );
        const parsed = JSON.parse(stdout) as {
          streams?: Array<{ codec_type?: string; codec_name?: string; width?: number; height?: number }>;
          format?: { duration?: string };
        };
        const durVal = Number(parsed.format?.duration);
        if (Number.isFinite(durVal) && durVal > 0) {
          durationSeconds = Number(durVal.toFixed(2));
        }
        for (const stream of parsed.streams ?? []) {
          if (stream.codec_type === 'video' && !hasVideoStream) {
            hasVideoStream = true;
            videoCodec = stream.codec_name ?? null;
            width = typeof stream.width === 'number' && stream.width > 0 ? stream.width : null;
            height = typeof stream.height === 'number' && stream.height > 0 ? stream.height : null;
          } else if (stream.codec_type === 'audio' && !hasAudioStream) {
            hasAudioStream = true;
            audioCodec = stream.codec_name ?? null;
          }
        }
      } catch {
        durationSeconds = null;
      }
    }
    return {
      valid: true,
      bytes: buf.length,
      durationSeconds,
      width,
      height,
      videoCodec,
      audioCodec,
      hasVideoStream,
      hasAudioStream,
    };
  } catch (err) {
    return {
      valid: false,
      bytes: 0,
      durationSeconds: null,
      width: null,
      height: null,
      videoCodec: null,
      audioCodec: null,
      hasVideoStream: false,
      hasAudioStream: false,
      reason: err instanceof Error ? err.message : 'Unable to verify MP4 file.',
    };
  }
}

export async function writeStoryboardSvgFile(
  productionId: string,
  sceneNumber: number,
  svg: string,
): Promise<string> {
  await ensureProductionMediaDir(productionId);
  const filePath = resolveSafeMediaPath(
    sanitizeIdSegment(productionId),
    `scene-${Math.max(1, Math.floor(sceneNumber))}.svg`,
  );
  await fs.writeFile(filePath, svg, 'utf8');
  await getMediaStorageProvider().putObject(
    buildStoryboardObjectKey(productionId, sceneNumber),
    Buffer.from(svg, 'utf8'),
    'image/svg+xml',
  );
  return filePath;
}

export async function readMediaBuffer(
  productionId: string,
  fileName: string,
  objectKey?: string | null,
): Promise<Buffer | null> {
  const storage = getMediaStorageProvider();
  if (objectKey) {
    const stored = await storage.getObject(objectKey);
    if (stored) return stored;
  }

  try {
    if (fileName === 'ambient.wav') {
      const stored = await storage.getObject(buildAmbientObjectKey(productionId));
      if (stored) return stored;
    } else if (/^scene-\d+\.svg$/.test(fileName)) {
      const num = Number(fileName.replace(/^scene-(\d+)\.svg$/, '$1'));
      if (Number.isInteger(num) && num > 0) {
        const stored = await storage.getObject(buildStoryboardObjectKey(productionId, num));
        if (stored) return stored;
      }
    } else if (fileName.startsWith('narration')) {
      const stored = await storage.getObject(buildNarrationObjectKey(productionId, fileName));
      if (stored) return stored;
    }
  } catch {
    // Fall through to local temp fallback for legacy/unmigrated files
  }

  try {
    const filePath = resolveSafeMediaPath(sanitizeIdSegment(productionId), fileName);
    return await fs.readFile(filePath);
  } catch {
    return null;
  }
}

export async function removeAllMediaForTests(): Promise<void> {
  await removeLocalMediaObjectsForTests();
  await fs.rm(MEDIA_BASE_DIR, { recursive: true, force: true }).catch(() => undefined);
}
