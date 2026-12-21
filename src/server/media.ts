import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { detectMediaToolchain } from './providers.js';

const execFileAsync = promisify(execFile);

export const MEDIA_BASE_DIR = path.resolve(os.tmpdir(), 'bob-staging-media');

export type AspectRatio = '9:16' | '16:9' | '1:1';
export type WatermarkPosition = 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';
export type BgmPreset = 'suspense-drone' | 'mystery-pulse' | 'warm-drama' | 'calm-doc' | 'survival-tension';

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

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${dims.w}" height="${dims.h}" viewBox="0 0 ${dims.w} ${dims.h}">
  <defs>
    <linearGradient id="bg" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="${palette.bgStart}" />
      <stop offset="100%" stop-color="${palette.bgEnd}" />
    </linearGradient>
  </defs>
  <rect width="${dims.w}" height="${dims.h}" fill="url(#bg)" />
  <rect x="24" y="24" width="${dims.w - 48}" height="${dims.h - 48}" rx="18" fill="none" stroke="${palette.accent}" stroke-opacity="0.35" stroke-width="2" />
  <rect x="44" y="46" width="210" height="34" rx="6" fill="${palette.accent}" fill-opacity="0.18" />
  <text x="58" y="68" fill="${palette.accent}" font-family="DejaVu Sans, sans-serif" font-size="14" font-weight="bold">SCENE ${input.sceneNumber}/${input.totalScenes} • ${escapeXml(input.genre.toUpperCase().slice(0, 16))}</text>
  <text x="${dims.w - 44}" y="68" text-anchor="end" fill="${palette.text}" fill-opacity="0.72" font-family="DejaVu Sans, sans-serif" font-size="13">${escapeXml(input.disclosureLabel.slice(0, 28))}</text>
  <text x="44" y="122" fill="${palette.text}" font-family="DejaVu Sans, sans-serif" font-size="22" font-weight="bold">${escapeXml(input.storyTitle.slice(0, 38))}</text>
  <text x="44" y="152" fill="${palette.text}" fill-opacity="0.78" font-family="DejaVu Sans, sans-serif" font-size="14">Location: ${escapeXml(input.location.slice(0, 42))}  |  Mood: ${escapeXml(input.mood.slice(0, 20))}</text>
  <text x="44" y="176" fill="${palette.accent}" fill-opacity="0.9" font-family="DejaVu Sans, sans-serif" font-size="13">Camera: ${escapeXml(input.cameraDirection.slice(0, 52))}</text>
  <line x1="44" y1="${centerY - 90}" x2="${dims.w - 44}" y2="${centerY - 90}" stroke="${palette.accent}" stroke-opacity="0.2" stroke-dasharray="6,6" />
  <text x="${dims.w / 2}" y="${centerY - 40}" text-anchor="middle" fill="${palette.accent}" font-family="DejaVu Sans, sans-serif" font-size="13" letter-spacing="2">STORYBOARD FRAME (SVG PREVIEW — NOT AI RENDERED)</text>
  ${promptLines
    .map(
      (line, idx) =>
        `<text x="${dims.w / 2}" y="${centerY + idx * 24}" text-anchor="middle" fill="${palette.text}" fill-opacity="0.88" font-family="DejaVu Sans, sans-serif" font-size="15">${escapeXml(line)}</text>`,
    )
    .join('\n  ')}
  <rect x="44" y="${dims.h - 210}" width="${dims.w - 88}" height="122" rx="12" fill="#000000" fill-opacity="0.52" />
  ${captionLines
    .map(
      (line, idx) =>
        `<text x="${dims.w / 2}" y="${dims.h - 172 + idx * 26}" text-anchor="middle" fill="#ffffff" font-family="DejaVu Sans, sans-serif" font-size="18" font-weight="bold">${escapeXml(line)}</text>`,
    )
    .join('\n  ')}
  <text x="${dims.w - 44}" y="${dims.h - 46}" text-anchor="end" fill="${palette.text}" fill-opacity="0.6" font-family="DejaVu Sans, sans-serif" font-size="13" font-weight="bold">${escapeXml(input.watermarkText.slice(0, 40))}</text>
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
  scenes: Array<{ duration_seconds: number; narration: string; dialogue: Array<{ speaker: string; line: string }>; caption_text: string }>,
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
}): Promise<{ ok: true; filePath: string; bytes: number } | { ok: false; error: string }> {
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
    const stat = await fs.stat(outPath);
    return { ok: true, filePath: outPath, bytes: stat.size };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Failed to synthesize ambient WAV.',
    };
  }
}

export function buildFfmpegRecipe(input: {
  aspectRatio: AspectRatio;
  watermarkText: string;
  watermarkPosition: WatermarkPosition;
  durationSeconds: number;
}): string {
  const dims = getDimensionsForAspectRatio(input.aspectRatio, false);
  const posExpr =
    input.watermarkPosition === 'top-left'
      ? 'x=36:y=36'
      : input.watermarkPosition === 'top-right'
        ? 'x=w-tw-36:y=36'
        : input.watermarkPosition === 'bottom-left'
          ? 'x=36:y=h-th-36'
          : 'x=w-tw-36:y=h-th-36';
  return `ffmpeg -y -f lavfi -i color=c=0x111827:s=${dims.width}x${dims.height}:d=${input.durationSeconds}:r=24 -i ambient.wav -vf "subtitles=subtitles.srt:force_style='Fontsize=20,Alignment=2,MarginV=80',drawtext=textfile=watermark.txt:${posExpr}:fontsize=24:fontcolor=white@0.65" -c:v libx264 -pix_fmt yuv420p -c:a aac -shortest output.mp4`;
}

export async function renderMp4Video(input: {
  productionId: string;
  storyTitle: string;
  genre: string;
  disclosureLabel: string;
  srtContent: string;
  aspectRatio: AspectRatio;
  durationSeconds: number;
  watermarkText: string;
  watermarkPosition: WatermarkPosition;
  watermarkOpacity: number;
  bgmPreset: BgmPreset;
  bgmVolume: number;
}): Promise<
  | { ok: true; filePath: string; bytes: number; width: number; height: number; durationSeconds: number }
  | { ok: false; error: string }
> {
  const toolchain = detectMediaToolchain();
  if (!toolchain.ffmpegAvailable || !toolchain.ffmpegPath) {
    return { ok: false, error: 'FFmpeg not available in this runtime.' };
  }

  const dir = await ensureProductionMediaDir(input.productionId);
  const dims = getDimensionsForAspectRatio(input.aspectRatio, true);
  const palette = getGenrePalette(input.genre);
  // Keep preview render fast and responsive while preserving full SRT/audio durations in metadata
  const renderDuration = Math.max(3, Math.min(60, Math.round(input.durationSeconds)));
  const opacity = Math.max(0.1, Math.min(1, input.watermarkOpacity)).toFixed(2);
  const volume = Math.max(0.05, Math.min(1, input.bgmVolume)).toFixed(2);

  const srtPath = resolveSafeMediaPath(sanitizeIdSegment(input.productionId), 'subtitles.srt');
  const titlePath = resolveSafeMediaPath(sanitizeIdSegment(input.productionId), 'title.txt');
  const watermarkPath = resolveSafeMediaPath(sanitizeIdSegment(input.productionId), 'watermark.txt');
  const disclosurePath = resolveSafeMediaPath(sanitizeIdSegment(input.productionId), 'disclosure.txt');
  const outPath = resolveSafeMediaPath(sanitizeIdSegment(input.productionId), 'render.mp4');

  await Promise.all([
    fs.writeFile(srtPath, input.srtContent, 'utf8'),
    fs.writeFile(titlePath, input.storyTitle.slice(0, 60), 'utf8'),
    fs.writeFile(watermarkPath, input.watermarkText.slice(0, 48), 'utf8'),
    fs.writeFile(disclosurePath, input.disclosureLabel.slice(0, 48), 'utf8'),
  ]);

  // Ensure ambient WAV exists for this production
  const wavResult = await renderAmbientAudioWav({
    productionId: input.productionId,
    durationSeconds: renderDuration,
    preset: input.bgmPreset,
  });
  if (!wavResult.ok) {
    return { ok: false, error: wavResult.error };
  }

  const posExpr =
    input.watermarkPosition === 'top-left'
      ? 'x=16:y=16'
      : input.watermarkPosition === 'top-right'
        ? 'x=w-tw-16:y=16'
        : input.watermarkPosition === 'bottom-left'
          ? 'x=16:y=h-th-16'
          : 'x=w-tw-16:y=h-th-16';

  const fontArg = toolchain.fontPath ? `:fontfile=${toolchain.fontPath}` : '';
  const vfParts = [
    `drawtext=textfile=title.txt${fontArg}:x=(w-text_w)/2:y=h*0.18:fontsize=20:fontcolor=white@0.95`,
    `drawtext=textfile=disclosure.txt${fontArg}:x=(w-text_w)/2:y=h*0.24:fontsize=11:fontcolor=${palette.accent}@0.9`,
    `drawtext=textfile=watermark.txt${fontArg}:${posExpr}:fontsize=12:fontcolor=white@${opacity}`,
  ];
  if (input.srtContent.trim()) {
    vfParts.push(
      `subtitles=subtitles.srt:force_style='Fontsize=13,PrimaryColour=&H00FFFFFF,OutlineColour=&H00000000,BorderStyle=3,Outline=1,Alignment=2,MarginV=48'`,
    );
  }
  const vf = vfParts.join(',');

  try {
    await execFileAsync(
      toolchain.ffmpegPath,
      [
        '-y',
        '-f',
        'lavfi',
        '-i',
        `color=c=${palette.ffmpegColor}:s=${dims.width}x${dims.height}:d=${renderDuration}:r=15`,
        '-i',
        'ambient.wav',
        '-vf',
        vf,
        '-af',
        `volume=${volume}`,
        '-c:v',
        'libx264',
        '-preset',
        'ultrafast',
        '-crf',
        '28',
        '-pix_fmt',
        'yuv420p',
        '-c:a',
        'aac',
        '-b:a',
        '96k',
        '-shortest',
        '-movflags',
        '+faststart',
        'render.mp4',
      ],
      { cwd: dir, timeout: 30_000 },
    );

    const stat = await fs.stat(outPath);
    return {
      ok: true,
      filePath: outPath,
      bytes: stat.size,
      width: dims.width,
      height: dims.height,
      durationSeconds: renderDuration,
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'FFmpeg MP4 render failed.',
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
  return filePath;
}

export async function readMediaBuffer(productionId: string, fileName: string): Promise<Buffer | null> {
  try {
    const filePath = resolveSafeMediaPath(sanitizeIdSegment(productionId), fileName);
    return await fs.readFile(filePath);
  } catch {
    return null;
  }
}

export async function removeAllMediaForTests(): Promise<void> {
  await fs.rm(MEDIA_BASE_DIR, { recursive: true, force: true }).catch(() => undefined);
}
