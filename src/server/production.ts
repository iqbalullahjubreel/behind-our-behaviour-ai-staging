import { randomUUID } from 'node:crypto';
import { logEvent } from './logger.js';
import {
  AspectRatio,
  BgmPreset,
  VisualAssemblyMode,
  WatermarkPosition,
  buildFfmpegRecipe,
  buildSubtitles,
  generateStoryboardSvg,
  getDimensionsForAspectRatio,
  getGenrePalette,
  getPresetForGenre,
  removeAllMediaForTests,
  renderAmbientAudioWav,
  renderMp4Video,
  writeStoryboardSvgFile,
} from './media.js';
import { detectMediaToolchain } from './providers.js';
import { StoryClassification, StoryProject, buildContinuityReport, getStoryProject } from './stories.js';

export type ApprovalStatus = 'pending' | 'approved' | 'rejected' | 'invalidated';
export type QcOverallStatus = 'pass' | 'pass_with_warnings' | 'fail';

export interface ProductionActor {
  userId: string;
  role: string;
}

export interface DialogueLine {
  speaker: string;
  character_id: string | null;
  line: string;
  emotion: string;
}

export interface ScriptScene {
  scene_number: number;
  title: string;
  duration_seconds: number;
  location: string;
  camera_direction: string;
  mood: string;
  narration: string;
  dialogue: DialogueLine[];
  caption_text: string;
  visual_prompt: string;
  sfx_cue: string;
  character_ids: string[];
  source_reference_ids: string[];
}

export interface ProductionScript {
  revision: number;
  title: string;
  hook: string;
  opening_beat: string;
  twist_or_revelation: string;
  ending_payoff: string;
  cliffhanger_or_cta: string;
  scenes: ScriptScene[];
  word_count: number;
  estimated_duration_seconds: number;
  provider: string;
  generated_at: string;
  updated_at: string;
}

export interface AudioCueItem {
  id: string;
  scene_number: number;
  speaker: string;
  text: string;
  start_seconds: number;
  end_seconds: number;
  voice_profile: string;
  is_simulated: true;
}

export interface AudioProduction {
  revision: number;
  narrator_voice: string;
  character_voices: Record<string, string>;
  bgm_preset: BgmPreset;
  bgm_volume: number;
  ducking_level: number;
  total_duration_seconds: number;
  word_count: number;
  cue_sheet: AudioCueItem[];
  ambient_wav_ready: boolean;
  ambient_wav_bytes: number;
  ambient_error: string | null;
  voiceover_status: 'mock_cue_sheet_awaiting_tts';
  is_simulated_voice: true;
  provider: string;
  generated_at: string;
}

export interface VisualStoryboardFrame {
  scene_number: number;
  shot_type: string;
  aspect_ratio: AspectRatio;
  mood: string;
  visual_prompt: string;
  caption_text: string;
  camera_direction: string;
  location: string;
  accent_color: string;
  bg_start: string;
  bg_end: string;
  svg_ready: boolean;
  asset_kind: 'svg_storyboard_preview';
  is_ai_generated: false;
}

export interface VisualProduction {
  revision: number;
  style_preset: string;
  aspect_ratio: AspectRatio;
  palette: { bgStart: string; bgEnd: string; accent: string; text: string };
  frames: VisualStoryboardFrame[];
  is_ai_generated: false;
  provider: string;
  generated_at: string;
}

export interface WatermarkConfig {
  enabled: boolean;
  text: string;
  position: WatermarkPosition;
  opacity: number;
}

export interface RenderArtifact {
  id: string;
  revision: number;
  status: 'not_rendered' | 'rendered' | 'package_only' | 'failed';
  encoding_mode: 'ffmpeg_local_mp4' | 'local_package_only';
  video_file_generated: boolean;
  mp4_artifact_ready: boolean;
  mp4_size_bytes: number;
  mp4_duration_seconds: number;
  render_kind: 'storyboard_preview_mp4' | 'package_only';
  visual_assembly_mode: VisualAssemblyMode;
  scene_frames_assembled: number;
  subtitles_burned_in: boolean;
  is_ai_generated_video: false;
  resolution: string;
  fps: number;
  codec: string;
  voiceover_track_status: 'placeholder_ambient_only_no_tts';
  subtitles_generated: boolean;
  subtitle_cue_count: number;
  max_subtitle_cps: number;
  srt_content: string;
  vtt_content: string;
  background_audio_configured: boolean;
  watermark: WatermarkConfig;
  ffmpeg_recipe: string;
  error_message: string | null;
  rendered_at: string | null;
}

export interface QcCheckItem {
  id: string;
  label: string;
  status: 'pass' | 'warn' | 'fail';
  blocking: boolean;
  message: string;
}

export interface QcReport {
  overall_status: QcOverallStatus;
  score: number;
  checks: QcCheckItem[];
  blocking_failures: string[];
  warnings: string[];
  checked_at: string;
}

export interface ApprovalHistoryEntry {
  id: string;
  from_status: ApprovalStatus;
  to_status: ApprovalStatus;
  notes: string | null;
  actor: ProductionActor;
  script_revision: number;
  render_id: string | null;
  timestamp: string;
}

export interface ProductionApproval {
  status: ApprovalStatus;
  approved_script_revision: number | null;
  approved_render_id: string | null;
  approved_by: ProductionActor | null;
  approved_at: string | null;
  notes: string | null;
  invalidated_at: string | null;
  invalidation_reason: string | null;
  history: ApprovalHistoryEntry[];
}

export interface ProductionPackage {
  id: string;
  story_id: string;
  story_title: string;
  story_classification: StoryClassification;
  story_genre: string;
  episode_id: string | null;
  story_content_revision: number;
  aspect_ratio: AspectRatio;
  target_duration_seconds: number;
  disclosure_label: string;
  disclosure_text: string;
  script: ProductionScript;
  audio: AudioProduction | null;
  visuals: VisualProduction | null;
  render: RenderArtifact;
  qc: QcReport | null;
  approval: ProductionApproval;
  created_by: ProductionActor | null;
  created_at: string;
  updated_at: string;
}

export class ProductionError extends Error {
  statusCode: number;

  constructor(message: string, statusCode = 400) {
    super(message);
    this.name = 'ProductionError';
    this.statusCode = statusCode;
  }
}

const VALID_ASPECT_RATIOS: ReadonlySet<AspectRatio> = new Set(['9:16', '16:9', '1:1']);
const VALID_WATERMARK_POSITIONS: ReadonlySet<WatermarkPosition> = new Set([
  'top-left',
  'top-right',
  'bottom-left',
  'bottom-right',
]);
const VALID_BGM_PRESETS: ReadonlySet<BgmPreset> = new Set([
  'suspense-drone',
  'mystery-pulse',
  'warm-drama',
  'calm-doc',
  'survival-tension',
]);

const productionsById = new Map<string, ProductionPackage>();

function countWords(text: string): number {
  return text.trim().split(/\s+/).filter(Boolean).length;
}

function getDisclosureForClassification(classification: StoryClassification): {
  label: string;
  text: string;
} {
  if (classification === 'documented_real') {
    return {
      label: 'Documented Real Story',
      text: 'Based on linked research sources. Factual accuracy remains subject to human editorial verification.',
    };
  }
  if (classification === 'inspired_by_real_events') {
    return {
      label: 'Inspired by Real Events',
      text: 'Inspired by real events or research with clearly separated dramatized characters and dialogue.',
    };
  }
  return {
    label: 'Original Fiction',
    text: 'An original fictional story created for entertainment.',
  };
}

function cleanStr(v: unknown, maxLen = 1000): string {
  if (typeof v !== 'string') return '';
  return v.trim().slice(0, maxLen);
}

function buildDeterministicScript(story: StoryProject, episodeId: string | null): ProductionScript {
  const now = new Date().toISOString();
  const episode = episodeId ? story.episodes.find((e) => e.id === episodeId) ?? null : story.episodes[0] ?? null;
  const target = Math.max(15, Math.min(300, story.target_duration_seconds || 45));
  const primaryChars = episode && episode.character_ids.length > 0
    ? story.characters.filter((c) => episode.character_ids.includes(c.id))
    : story.characters.slice(0, 2);
  const lead = primaryChars[0] ?? null;
  const foil = primaryChars[1] ?? null;
  const setting = story.story_bible.setting || 'an atmospheric interior setting';
  const docRefs = story.research_integration.factual_claims
    .filter((c) => c.verification_status === 'source_linked_requires_human_review')
    .flatMap((c) => c.reference_ids)
    .filter((v, i, a) => a.indexOf(v) === i);

  const hook =
    story.brief.opening_hook ||
    (episode
      ? `${episode.title}: what happens when the quiet truth refuses to stay buried?`
      : `${story.title}: most people miss the first warning sign until it is too late.`);

  const openingBeat =
    story.brief.premise ||
    episode?.summary ||
    story.description ||
    `Inside ${setting}, a single unexpected moment shifts everything.`;

  const conflict =
    story.brief.central_conflict ||
    `Tension escalates as ${lead ? lead.name : 'the protagonist'} confronts rising stakes.`;

  const twist =
    story.brief.major_revelations_or_twists ||
    (story.research_integration.factual_claims[0]?.claim_text ??
      `The detail everyone ignored turns out to be the key to ${story.title}.`);

  const payoff =
    story.brief.ending_and_payoff ||
    story.brief.unresolved_questions_or_cliffhangers ||
    `By the final beat, nothing about the opening moment looks the same.`;

  const cliffhanger =
    story.brief.unresolved_questions_or_cliffhangers ||
    (story.structure_type === 'series'
      ? 'Follow for the next episode as the story unfolds.'
      : 'What would you have done in that moment?');

  const sceneDurations = [
    Math.max(3, Math.round(target * 0.16)),
    Math.max(4, Math.round(target * 0.22)),
    Math.max(4, Math.round(target * 0.24)),
    Math.max(4, Math.round(target * 0.22)),
    Math.max(3, target - Math.round(target * 0.16) - Math.round(target * 0.22) - Math.round(target * 0.24) - Math.round(target * 0.22)),
  ];

  const scenes: ScriptScene[] = [
    {
      scene_number: 1,
      title: 'Cold Open Hook',
      duration_seconds: sceneDurations[0],
      location: setting,
      camera_direction: 'Slow push-in close-up, high contrast',
      mood: story.genre.includes('drama') ? 'intimate' : 'tense',
      narration: hook,
      dialogue: [],
      caption_text: hook,
      visual_prompt: `Cinematic ${story.genre} opening shot in ${setting}, moody lighting, immediate focal tension`,
      sfx_cue: 'Low atmospheric hit',
      character_ids: lead ? [lead.id] : [],
      source_reference_ids: [],
    },
    {
      scene_number: 2,
      title: 'Setup & World',
      duration_seconds: sceneDurations[1],
      location: setting,
      camera_direction: 'Wide establishing frame transitioning to medium shot',
      mood: 'intriguing',
      narration: openingBeat,
      dialogue: lead
        ? [
            {
              speaker: lead.name,
              character_id: lead.id,
              line:
                story.classification === 'documented_real'
                  ? `[Narrator quoting documented context for ${lead.name}]`
                  : `Something about tonight feels wrong.`,
              emotion: 'uneasy',
            },
          ]
        : [],
      caption_text: openingBeat.slice(0, 120),
      visual_prompt: `Establishing frame showing ${setting} and ${lead ? lead.name : 'central focal object'}, ${story.genre} tone`,
      sfx_cue: 'Subtle ambient room tone',
      character_ids: lead ? [lead.id] : [],
      source_reference_ids: story.classification === 'documented_real' ? docRefs.slice(0, 2) : [],
    },
    {
      scene_number: 3,
      title: 'Escalation & Stakes',
      duration_seconds: sceneDurations[2],
      location: setting,
      camera_direction: 'Tight over-the-shoulder, subtle handheld movement',
      mood: 'escalating',
      narration: `${conflict} ${story.brief.stakes ? `The stakes: ${story.brief.stakes}` : ''}`.trim(),
      dialogue:
        foil && story.classification !== 'documented_real'
          ? [
              {
                speaker: foil.name,
                character_id: foil.id,
                line: `You were not supposed to look closer.`,
                emotion: 'guarded',
              },
            ]
          : [],
      caption_text: conflict.slice(0, 120),
      visual_prompt: `Rising tension shot, tight framing, shadows sharpening across ${setting}`,
      sfx_cue: 'Distant pulse build',
      character_ids: primaryChars.map((c) => c.id),
      source_reference_ids: story.classification !== 'fictional' ? docRefs.slice(0, 3) : [],
    },
    {
      scene_number: 4,
      title: 'Revelation / Turn',
      duration_seconds: sceneDurations[3],
      location: setting,
      camera_direction: 'Static dramatic hold, slow rack focus',
      mood: 'revelation',
      narration: twist,
      dialogue: [],
      caption_text: twist.slice(0, 120),
      visual_prompt: `Dramatic turn reveal inside ${setting}, crisp contrast spotlight on key clue`,
      sfx_cue: 'Subtle drop into silence',
      character_ids: lead ? [lead.id] : [],
      source_reference_ids: story.classification !== 'fictional' ? docRefs : [],
    },
    {
      scene_number: 5,
      title: 'Payoff & Lingering Question',
      duration_seconds: Math.max(3, sceneDurations[4]),
      location: setting,
      camera_direction: 'Slow pull-back fade to brand frame',
      mood: 'reflective',
      narration: `${payoff} ${cliffhanger}`.trim(),
      dialogue: [],
      caption_text: cliffhanger.slice(0, 120),
      visual_prompt: `Closing atmospheric shot fading softly into Behind Our Behaviour brand end-card`,
      sfx_cue: 'Ambient tail fade out',
      character_ids: primaryChars.map((c) => c.id),
      source_reference_ids: [],
    },
  ];

  const allText = scenes
    .map((s) => `${s.narration} ${s.dialogue.map((d) => d.line).join(' ')}`)
    .join(' ');
  const wordCount = countWords(allText);
  const totalDur = scenes.reduce((sum, s) => sum + s.duration_seconds, 0);

  return {
    revision: 1,
    title: episode ? `${story.title} — EP ${episode.episode_number}: ${episode.title}` : story.title,
    hook,
    opening_beat: openingBeat,
    twist_or_revelation: twist,
    ending_payoff: payoff,
    cliffhanger_or_cta: cliffhanger,
    scenes,
    word_count: wordCount,
    estimated_duration_seconds: totalDur,
    provider: 'local-deterministic-script-builder',
    generated_at: now,
    updated_at: now,
  };
}

function invalidateProductionApproval(prod: ProductionPackage, reason: string, now: string): void {
  if (prod.approval.status === 'approved') {
    prod.approval.history.push({
      id: `aprev-${randomUUID()}`,
      from_status: 'approved',
      to_status: 'invalidated',
      notes: reason,
      actor: { userId: 'system', role: 'SYSTEM' },
      script_revision: prod.script.revision,
      render_id: prod.render.id,
      timestamp: now,
    });
    prod.approval.status = 'invalidated';
    prod.approval.approved_by = null;
    prod.approval.approved_at = null;
    prod.approval.approved_script_revision = null;
    prod.approval.approved_render_id = null;
    prod.approval.invalidated_at = now;
    prod.approval.invalidation_reason = reason;
    logEvent({
      level: 'warn',
      category: 'approval',
      message: `Production approval invalidated: ${reason}`,
      storyId: prod.story_id,
      productionId: prod.id,
      actor: { userId: 'system', role: 'SYSTEM' },
    });
  }
}

export async function listProductions(filters?: { storyId?: string }): Promise<ProductionPackage[]> {
  const list = Array.from(productionsById.values());
  const filtered = filters?.storyId ? list.filter((p) => p.story_id === filters.storyId) : list;
  return filtered
    .sort((a, b) => Date.parse(b.updated_at) - Date.parse(a.updated_at))
    .map((p) => structuredClone(p));
}

export async function getProduction(productionId: string): Promise<ProductionPackage> {
  const found = productionsById.get(productionId);
  if (!found) {
    throw new ProductionError('Production package not found.', 404);
  }
  return structuredClone(found);
}

export async function createProductionFromStory(
  storyId: string,
  options?: {
    episodeId?: string | null;
    aspectRatio?: AspectRatio;
    watermarkText?: string;
    watermarkPosition?: WatermarkPosition;
    actor?: ProductionActor | null;
  },
): Promise<ProductionPackage> {
  let story: StoryProject;
  try {
    story = await getStoryProject(storyId);
  } catch {
    throw new ProductionError(`Story "${storyId}" not found.`, 404);
  }

  if (!story.script_production_eligible) {
    throw new ProductionError(
      'Story is not eligible for script production. It must be ADMIN-approved at its latest revision with no unsupported factual claims (and linked research dossiers if documented_real).',
      400,
    );
  }

  const aspectRatio: AspectRatio =
    options?.aspectRatio && VALID_ASPECT_RATIOS.has(options.aspectRatio)
      ? options.aspectRatio
      : '9:16';
  const watermarkPosition: WatermarkPosition =
    options?.watermarkPosition && VALID_WATERMARK_POSITIONS.has(options.watermarkPosition)
      ? options.watermarkPosition
      : 'bottom-right';
  const watermarkText = cleanStr(options?.watermarkText, 60) || 'Behind Our Behaviour';

  const episodeId = options?.episodeId ? cleanStr(options.episodeId, 100) || null : null;
  if (episodeId && !story.episodes.some((e) => e.id === episodeId)) {
    throw new ProductionError(`Episode "${episodeId}" does not exist in story "${storyId}".`, 400);
  }

  const now = new Date().toISOString();
  const disclosure = getDisclosureForClassification(story.classification);
  const script = buildDeterministicScript(story, episodeId);
  const subs = buildSubtitles(script.scenes);
  const dims = getDimensionsForAspectRatio(aspectRatio, true);

  const prod: ProductionPackage = {
    id: `prod-${randomUUID()}`,
    story_id: story.id,
    story_title: story.title,
    story_classification: story.classification,
    story_genre: story.genre,
    episode_id: episodeId,
    story_content_revision: story.content_revision,
    aspect_ratio: aspectRatio,
    target_duration_seconds: script.estimated_duration_seconds,
    disclosure_label: disclosure.label,
    disclosure_text: disclosure.text,
    script,
    audio: null,
    visuals: null,
    render: {
      id: `rnd-${randomUUID()}`,
      revision: 0,
      status: 'not_rendered',
      encoding_mode: detectMediaToolchain().ffmpegAvailable
        ? 'ffmpeg_local_mp4'
        : 'local_package_only',
      video_file_generated: false,
      mp4_artifact_ready: false,
      mp4_size_bytes: 0,
      mp4_duration_seconds: 0,
      render_kind: 'package_only',
      visual_assembly_mode: 'none',
      scene_frames_assembled: 0,
      subtitles_burned_in: false,
      is_ai_generated_video: false,
      resolution: `${dims.width}x${dims.height}`,
      fps: 15,
      codec: 'H.264 / AAC',
      voiceover_track_status: 'placeholder_ambient_only_no_tts',
      subtitles_generated: true,
      subtitle_cue_count: subs.cues.length,
      max_subtitle_cps: subs.maxCharsPerSecond,
      srt_content: subs.srt,
      vtt_content: subs.vtt,
      background_audio_configured: false,
      watermark: {
        enabled: true,
        text: watermarkText,
        position: watermarkPosition,
        opacity: 0.72,
      },
      ffmpeg_recipe: buildFfmpegRecipe({
        aspectRatio,
        watermarkText,
        watermarkPosition,
        durationSeconds: script.estimated_duration_seconds,
        sceneCount: script.scenes.length,
      }),
      error_message: null,
      rendered_at: null,
    },
    qc: null,
    approval: {
      status: 'pending',
      approved_script_revision: null,
      approved_render_id: null,
      approved_by: null,
      approved_at: null,
      notes: null,
      invalidated_at: null,
      invalidation_reason: null,
      history: [],
    },
    created_by: options?.actor ? { userId: options.actor.userId, role: options.actor.role } : null,
    created_at: now,
    updated_at: now,
  };

  productionsById.set(prod.id, structuredClone(prod));
  logEvent({
    category: 'script',
    message: `Generated script production package for "${story.title}" (story rev v${story.content_revision}, ${script.scenes.length} scenes).`,
    storyId: story.id,
    productionId: prod.id,
    actor: options?.actor ?? null,
  });
  return structuredClone(prod);
}

export async function updateProductionScript(
  productionId: string,
  updates: {
    title?: unknown;
    hook?: unknown;
    opening_beat?: unknown;
    twist_or_revelation?: unknown;
    ending_payoff?: unknown;
    cliffhanger_or_cta?: unknown;
    scenes?: unknown;
  },
  actor?: ProductionActor | null,
): Promise<ProductionPackage> {
  const prod = productionsById.get(productionId);
  if (!prod) throw new ProductionError('Production package not found.', 404);

  if (updates.title !== undefined) {
    const next = cleanStr(updates.title, 200);
    if (!next) throw new ProductionError('Script title cannot be empty.', 400);
    prod.script.title = next;
  }
  if (updates.hook !== undefined) prod.script.hook = cleanStr(updates.hook, 500);
  if (updates.opening_beat !== undefined) prod.script.opening_beat = cleanStr(updates.opening_beat, 1000);
  if (updates.twist_or_revelation !== undefined) {
    prod.script.twist_or_revelation = cleanStr(updates.twist_or_revelation, 1000);
  }
  if (updates.ending_payoff !== undefined) prod.script.ending_payoff = cleanStr(updates.ending_payoff, 1000);
  if (updates.cliffhanger_or_cta !== undefined) {
    prod.script.cliffhanger_or_cta = cleanStr(updates.cliffhanger_or_cta, 500);
  }

  if (Array.isArray(updates.scenes)) {
    if (updates.scenes.length === 0) {
      throw new ProductionError('Script must contain at least one scene.', 400);
    }
    const nextScenes: ScriptScene[] = updates.scenes
      .filter((s): s is Record<string, unknown> => Boolean(s && typeof s === 'object'))
      .map((s, idx) => {
        const dur = Math.max(1, Math.min(120, Math.round(Number(s.duration_seconds) || 6)));
        const dialogue: DialogueLine[] = Array.isArray(s.dialogue)
          ? s.dialogue
              .filter((d): d is Record<string, unknown> => Boolean(d && typeof d === 'object'))
              .map((d) => ({
                speaker: cleanStr(d.speaker, 80) || 'Narrator',
                character_id: typeof d.character_id === 'string' ? d.character_id : null,
                line: cleanStr(d.line, 500),
                emotion: cleanStr(d.emotion, 40) || 'neutral',
              }))
              .filter((d) => Boolean(d.line))
          : [];
        return {
          scene_number: idx + 1,
          title: cleanStr(s.title, 120) || `Scene ${idx + 1}`,
          duration_seconds: dur,
          location: cleanStr(s.location, 160),
          camera_direction: cleanStr(s.camera_direction, 200),
          mood: cleanStr(s.mood, 60) || 'tense',
          narration: cleanStr(s.narration, 1000),
          dialogue,
          caption_text: cleanStr(s.caption_text, 240) || cleanStr(s.narration, 120),
          visual_prompt: cleanStr(s.visual_prompt, 500),
          sfx_cue: cleanStr(s.sfx_cue, 160),
          character_ids: Array.isArray(s.character_ids)
            ? s.character_ids.filter((x): x is string => typeof x === 'string')
            : [],
          source_reference_ids: Array.isArray(s.source_reference_ids)
            ? s.source_reference_ids.filter((x): x is string => typeof x === 'string')
            : [],
        };
      });
    prod.script.scenes = nextScenes;
  }

  const now = new Date().toISOString();
  const allText = prod.script.scenes
    .map((s) => `${s.narration} ${s.dialogue.map((d) => d.line).join(' ')}`)
    .join(' ');
  prod.script.word_count = countWords(allText);
  prod.script.estimated_duration_seconds = prod.script.scenes.reduce(
    (sum, s) => sum + s.duration_seconds,
    0,
  );
  prod.script.revision += 1;
  prod.script.updated_at = now;

  // Rebuild subtitles to stay in sync
  const subs = buildSubtitles(prod.script.scenes);
  prod.render.srt_content = subs.srt;
  prod.render.vtt_content = subs.vtt;
  prod.render.subtitle_cue_count = subs.cues.length;
  prod.render.max_subtitle_cps = subs.maxCharsPerSecond;
  prod.render.subtitles_generated = subs.cues.length > 0;
  prod.render.mp4_artifact_ready = false;
  prod.render.video_file_generated = false;
  prod.render.render_kind = 'package_only';
  prod.render.visual_assembly_mode = 'none';
  prod.render.scene_frames_assembled = 0;
  prod.render.subtitles_burned_in = false;
  prod.render.ffmpeg_recipe = buildFfmpegRecipe({
    aspectRatio: prod.aspect_ratio,
    watermarkText: prod.render.watermark.text,
    watermarkPosition: prod.render.watermark.position,
    durationSeconds: prod.script.estimated_duration_seconds,
    sceneCount: prod.script.scenes.length,
  });

  invalidateProductionApproval(prod, `Script edited to revision v${prod.script.revision}.`, now);
  prod.updated_at = now;

  logEvent({
    category: 'script',
    message: `Updated script to revision v${prod.script.revision} (${prod.script.word_count} words, ${prod.script.scenes.length} scenes).`,
    storyId: prod.story_id,
    productionId: prod.id,
    actor: actor ?? null,
  });
  return structuredClone(prod);
}

export async function generateAudioProduction(
  productionId: string,
  options?: {
    narratorVoice?: string;
    bgmPreset?: BgmPreset;
    bgmVolume?: number;
    duckingLevel?: number;
    actor?: ProductionActor | null;
  },
): Promise<ProductionPackage> {
  const prod = productionsById.get(productionId);
  if (!prod) throw new ProductionError('Production package not found.', 404);

  const narratorVoice = cleanStr(options?.narratorVoice, 80) || 'warm-baritone-narrator';
  const bgmPreset: BgmPreset =
    options?.bgmPreset && VALID_BGM_PRESETS.has(options.bgmPreset)
      ? options.bgmPreset
      : getPresetForGenre(prod.story_genre);
  const bgmVolume = Math.max(0.05, Math.min(1, Number(options?.bgmVolume ?? 0.35)));
  const duckingLevel = Math.max(0.05, Math.min(0.8, Number(options?.duckingLevel ?? 0.2)));

  let cursor = 0;
  const cueSheet: AudioCueItem[] = [];
  for (const scene of prod.script.scenes) {
    const segs: Array<{ speaker: string; text: string; voice: string }> = [];
    if (scene.narration.trim()) {
      segs.push({ speaker: 'Narrator', text: scene.narration.trim(), voice: narratorVoice });
    }
    for (const d of scene.dialogue) {
      segs.push({
        speaker: d.speaker,
        text: d.line,
        voice: `${d.speaker.toLowerCase().replace(/\s+/g, '-')}-voice`,
      });
    }
    const perSeg = scene.duration_seconds / Math.max(1, segs.length);
    for (const seg of segs) {
      cueSheet.push({
        id: `acue-${randomUUID().slice(0, 8)}`,
        scene_number: scene.scene_number,
        speaker: seg.speaker,
        text: seg.text,
        start_seconds: Number(cursor.toFixed(2)),
        end_seconds: Number((cursor + perSeg).toFixed(2)),
        voice_profile: seg.voice,
        is_simulated: true,
      });
      cursor += perSeg;
    }
  }

  const totalDur = Math.max(3, Math.min(60, prod.script.estimated_duration_seconds));
  const wavResult = await renderAmbientAudioWav({
    productionId: prod.id,
    durationSeconds: totalDur,
    preset: bgmPreset,
  });

  const now = new Date().toISOString();
  prod.audio = {
    revision: (prod.audio?.revision ?? 0) + 1,
    narrator_voice: narratorVoice,
    character_voices: Object.fromEntries(
      cueSheet.filter((c) => c.speaker !== 'Narrator').map((c) => [c.speaker, c.voice_profile]),
    ),
    bgm_preset: bgmPreset,
    bgm_volume: Number(bgmVolume.toFixed(2)),
    ducking_level: Number(duckingLevel.toFixed(2)),
    total_duration_seconds: prod.script.estimated_duration_seconds,
    word_count: prod.script.word_count,
    cue_sheet: cueSheet,
    ambient_wav_ready: wavResult.ok,
    ambient_wav_bytes: wavResult.ok ? wavResult.bytes : 0,
    ambient_error: wavResult.ok ? null : wavResult.error,
    voiceover_status: 'mock_cue_sheet_awaiting_tts',
    is_simulated_voice: true,
    provider: 'mock-voice-adapter+ffmpeg-ambient-wav',
    generated_at: now,
  };
  prod.render.background_audio_configured = true;
  invalidateProductionApproval(prod, `Audio production updated to revision v${prod.audio.revision}.`, now);
  prod.updated_at = now;

  logEvent({
    category: 'audio',
    message: wavResult.ok
      ? `Audio cue sheet built (${cueSheet.length} cues, mock TTS) and ambient WAV synthesized (${wavResult.bytes} bytes).`
      : `Audio cue sheet built (${cueSheet.length} cues, mock TTS); ambient WAV unavailable: ${wavResult.error}`,
    storyId: prod.story_id,
    productionId: prod.id,
    actor: options?.actor ?? null,
    level: wavResult.ok ? 'info' : 'warn',
  });
  return structuredClone(prod);
}

export async function generateVisualStoryboards(
  productionId: string,
  options?: {
    aspectRatio?: AspectRatio;
    stylePreset?: string;
    actor?: ProductionActor | null;
  },
): Promise<ProductionPackage> {
  const prod = productionsById.get(productionId);
  if (!prod) throw new ProductionError('Production package not found.', 404);

  const aspectRatio: AspectRatio =
    options?.aspectRatio && VALID_ASPECT_RATIOS.has(options.aspectRatio)
      ? options.aspectRatio
      : prod.aspect_ratio;
  const stylePreset = cleanStr(options?.stylePreset, 80) || `${prod.story_genre}-cinematic-storyboard`;
  const palette = getGenrePalette(prod.story_genre);

  const frames: VisualStoryboardFrame[] = [];
  for (const scene of prod.script.scenes) {
    const svg = generateStoryboardSvg({
      sceneNumber: scene.scene_number,
      totalScenes: prod.script.scenes.length,
      storyTitle: prod.story_title,
      genre: prod.story_genre,
      location: scene.location,
      cameraDirection: scene.camera_direction,
      mood: scene.mood,
      captionText: scene.caption_text,
      visualPrompt: scene.visual_prompt,
      disclosureLabel: prod.disclosure_label,
      watermarkText: prod.render.watermark.text,
      aspectRatio,
    });
    await writeStoryboardSvgFile(prod.id, scene.scene_number, svg);
    frames.push({
      scene_number: scene.scene_number,
      shot_type: scene.scene_number === 1 ? 'close-up-hook' : scene.scene_number === prod.script.scenes.length ? 'outro-endcard' : 'narrative-medium',
      aspect_ratio: aspectRatio,
      mood: scene.mood,
      visual_prompt: scene.visual_prompt,
      caption_text: scene.caption_text,
      camera_direction: scene.camera_direction,
      location: scene.location,
      accent_color: palette.accent,
      bg_start: palette.bgStart,
      bg_end: palette.bgEnd,
      svg_ready: true,
      asset_kind: 'svg_storyboard_preview',
      is_ai_generated: false,
    });
  }

  const now = new Date().toISOString();
  prod.aspect_ratio = aspectRatio;
  prod.visuals = {
    revision: (prod.visuals?.revision ?? 0) + 1,
    style_preset: stylePreset,
    aspect_ratio: aspectRatio,
    palette: {
      bgStart: palette.bgStart,
      bgEnd: palette.bgEnd,
      accent: palette.accent,
      text: palette.text,
    },
    frames,
    is_ai_generated: false,
    provider: 'local-svg-storyboard-generator',
    generated_at: now,
  };
  invalidateProductionApproval(prod, `Visual storyboards regenerated (v${prod.visuals.revision}).`, now);
  prod.updated_at = now;

  logEvent({
    category: 'visual',
    message: `Generated ${frames.length} SVG storyboard preview frames (${aspectRatio}, ${stylePreset}).`,
    storyId: prod.story_id,
    productionId: prod.id,
    actor: options?.actor ?? null,
  });
  return structuredClone(prod);
}

export async function renderProductionVideo(
  productionId: string,
  options?: {
    watermarkText?: string;
    watermarkPosition?: WatermarkPosition;
    watermarkOpacity?: number;
    watermarkEnabled?: boolean;
    aspectRatio?: AspectRatio;
    actor?: ProductionActor | null;
  },
): Promise<ProductionPackage> {
  const prod = productionsById.get(productionId);
  if (!prod) throw new ProductionError('Production package not found.', 404);

  const aspectRatio: AspectRatio =
    options?.aspectRatio && VALID_ASPECT_RATIOS.has(options.aspectRatio)
      ? options.aspectRatio
      : prod.aspect_ratio;
  const watermarkText =
    options?.watermarkText !== undefined
      ? cleanStr(options.watermarkText, 60) || 'Behind Our Behaviour'
      : prod.render.watermark.text;
  const watermarkPosition: WatermarkPosition =
    options?.watermarkPosition && VALID_WATERMARK_POSITIONS.has(options.watermarkPosition)
      ? options.watermarkPosition
      : prod.render.watermark.position;
  const watermarkOpacity =
    options?.watermarkOpacity !== undefined
      ? Math.max(0.1, Math.min(1, Number(options.watermarkOpacity)))
      : prod.render.watermark.opacity;
  const watermarkEnabled =
    typeof options?.watermarkEnabled === 'boolean'
      ? options.watermarkEnabled
      : prod.render.watermark.enabled;

  const subs = buildSubtitles(prod.script.scenes);
  const bgmPreset = prod.audio?.bgm_preset ?? getPresetForGenre(prod.story_genre);
  const bgmVolume = prod.audio?.bgm_volume ?? 0.35;
  const toolchain = detectMediaToolchain();
  const dims = getDimensionsForAspectRatio(aspectRatio, true);

  let videoGenerated = false;
  let mp4Bytes = 0;
  let mp4Duration = 0;
  let visualAssemblyMode: VisualAssemblyMode = 'none';
  let sceneFramesAssembled = 0;
  let subtitlesBurnedIn = false;
  let errorMessage: string | null = null;
  let status: RenderArtifact['status'] = 'package_only';
  let encodingMode: RenderArtifact['encoding_mode'] = 'local_package_only';

  if (toolchain.ffmpegAvailable) {
    const result = await renderMp4Video({
      productionId: prod.id,
      storyTitle: prod.story_title,
      genre: prod.story_genre,
      disclosureLabel: prod.disclosure_label,
      srtContent: subs.srt,
      aspectRatio,
      durationSeconds: prod.script.estimated_duration_seconds,
      watermarkText: watermarkEnabled ? watermarkText : '',
      watermarkPosition,
      watermarkOpacity: watermarkEnabled ? watermarkOpacity : 0,
      bgmPreset,
      bgmVolume,
      scenes: prod.script.scenes.map((s) => ({
        sceneNumber: s.scene_number,
        title: s.title,
        durationSeconds: s.duration_seconds,
        location: s.location,
        cameraDirection: s.camera_direction,
        mood: s.mood,
        captionText: s.caption_text,
        visualPrompt: s.visual_prompt,
      })),
    });
    if (result.ok) {
      videoGenerated = true;
      mp4Bytes = result.bytes;
      mp4Duration = result.durationSeconds;
      visualAssemblyMode = result.visualAssemblyMode;
      sceneFramesAssembled = result.sceneFramesAssembled;
      subtitlesBurnedIn = result.subtitlesBurnedIn;
      status = 'rendered';
      encodingMode = 'ffmpeg_local_mp4';
    } else {
      status = 'failed';
      errorMessage = result.error;
    }
  }

  const now = new Date().toISOString();
  prod.aspect_ratio = aspectRatio;
  prod.render = {
    id: `rnd-${randomUUID()}`,
    revision: prod.render.revision + 1,
    status,
    encoding_mode: encodingMode,
    video_file_generated: videoGenerated,
    mp4_artifact_ready: videoGenerated,
    mp4_size_bytes: mp4Bytes,
    mp4_duration_seconds: mp4Duration,
    render_kind: videoGenerated ? 'storyboard_preview_mp4' : 'package_only',
    visual_assembly_mode: visualAssemblyMode,
    scene_frames_assembled: sceneFramesAssembled,
    subtitles_burned_in: subtitlesBurnedIn,
    is_ai_generated_video: false,
    resolution: `${dims.width}x${dims.height}`,
    fps: 15,
    codec: 'H.264 / AAC',
    voiceover_track_status: 'placeholder_ambient_only_no_tts',
    subtitles_generated: subs.cues.length > 0,
    subtitle_cue_count: subs.cues.length,
    max_subtitle_cps: subs.maxCharsPerSecond,
    srt_content: subs.srt,
    vtt_content: subs.vtt,
    background_audio_configured: true,
    watermark: {
      enabled: watermarkEnabled,
      text: watermarkText,
      position: watermarkPosition,
      opacity: Number(watermarkOpacity.toFixed(2)),
    },
    ffmpeg_recipe: buildFfmpegRecipe({
      aspectRatio,
      watermarkText,
      watermarkPosition,
      durationSeconds: prod.script.estimated_duration_seconds,
      sceneCount: prod.script.scenes.length,
    }),
    error_message: errorMessage,
    rendered_at: now,
  };

  invalidateProductionApproval(prod, `Render artifact updated (v${prod.render.revision}).`, now);
  prod.updated_at = now;

  logEvent({
    level: status === 'failed' ? 'error' : 'info',
    category: 'render',
    message: videoGenerated
      ? visualAssemblyMode === 'scene_svg_sequence'
        ? `Rendered scene-assembled storyboard preview MP4 (${sceneFramesAssembled} SVG scenes, ${mp4Bytes} bytes, ${mp4Duration}s, ${dims.width}x${dims.height}; ambient audio only, no TTS or AI footage).`
        : `Rendered placeholder-card storyboard preview MP4 (${mp4Bytes} bytes, ${mp4Duration}s, ${dims.width}x${dims.height}; librsvg unavailable for scene assembly, ambient audio only).`
      : `Render package created without MP4 (mode: ${encodingMode}${errorMessage ? `, error: ${errorMessage}` : ', FFmpeg unavailable'}).`,
    storyId: prod.story_id,
    productionId: prod.id,
    actor: options?.actor ?? null,
  });

  // Automatically execute QC after render
  await runProductionQC(prod.id, options?.actor ?? null);
  return structuredClone(productionsById.get(prod.id)!);
}

export async function runProductionQC(
  productionId: string,
  actor?: ProductionActor | null,
): Promise<ProductionPackage> {
  const prod = productionsById.get(productionId);
  if (!prod) throw new ProductionError('Production package not found.', 404);

  const checks: QcCheckItem[] = [];
  let story: StoryProject | null = null;
  try {
    story = await getStoryProject(prod.story_id);
  } catch {
    story = null;
  }

  // 1. Upstream story approval current
  if (!story) {
    checks.push({
      id: 'story_approval_current',
      label: 'Upstream story approval is current',
      status: 'fail',
      blocking: true,
      message: 'Referenced story no longer exists.',
    });
  } else if (
    story.workflow_status !== 'approved' ||
    story.approved_revision !== story.content_revision ||
    story.content_revision !== prod.story_content_revision
  ) {
    checks.push({
      id: 'story_approval_current',
      label: 'Upstream story approval is current',
      status: 'fail',
      blocking: true,
      message: `Story is at v${story.content_revision} (${story.workflow_status}); production was generated from v${prod.story_content_revision}. Re-approve and regenerate.`,
    });
  } else {
    checks.push({
      id: 'story_approval_current',
      label: 'Upstream story approval is current',
      status: 'pass',
      blocking: true,
      message: `Matches approved story revision v${story.content_revision}.`,
    });
  }

  // 2. Factual integrity
  if (!story || !story.script_production_eligible) {
    checks.push({
      id: 'factual_integrity_clean',
      label: 'Factual integrity & source gating',
      status: 'fail',
      blocking: true,
      message: 'Story fails factual integrity or eligibility rules (unsupported claims or missing required dossiers).',
    });
  } else {
    checks.push({
      id: 'factual_integrity_clean',
      label: 'Factual integrity & source gating',
      status: 'pass',
      blocking: true,
      message:
        story.classification === 'fictional'
          ? 'Fictional classification with zero flagged factual claims.'
          : 'Zero unsupported claims; linked sources remain marked for human verification.',
    });
  }

  // 3. Disclosure label
  checks.push({
    id: 'disclosure_label_present',
    label: 'Audience disclosure label present',
    status: prod.disclosure_label.trim() && prod.disclosure_text.trim() ? 'pass' : 'fail',
    blocking: true,
    message: prod.disclosure_label
      ? `Disclosure set: "${prod.disclosure_label}".`
      : 'Disclosure label is missing.',
  });

  // 4. Script hook pacing
  const hookWords = countWords(prod.script.hook);
  checks.push({
    id: 'script_hook_present',
    label: 'Opening hook strength & length',
    status: hookWords === 0 ? 'fail' : hookWords < 4 || hookWords > 38 ? 'warn' : 'pass',
    blocking: hookWords === 0,
    message:
      hookWords === 0
        ? 'Opening hook is empty.'
        : `Hook has ${hookWords} words (ideal short-form range: 5–30 words).`,
  });

  // 5. Scene duration alignment
  const totalDur = prod.script.estimated_duration_seconds;
  checks.push({
    id: 'scene_duration_alignment',
    label: 'Scene timing & duration',
    status: prod.script.scenes.length === 0 || totalDur < 5 ? 'fail' : totalDur > 120 ? 'warn' : 'pass',
    blocking: prod.script.scenes.length === 0,
    message: `${prod.script.scenes.length} scene(s) totaling ${totalDur}s.`,
  });

  // 6. Subtitle coverage & reading speed
  const subsReady = prod.render.subtitles_generated && prod.render.subtitle_cue_count > 0;
  checks.push({
    id: 'subtitle_coverage',
    label: 'Subtitles generated & readable CPS',
    status: !subsReady ? 'fail' : prod.render.max_subtitle_cps > 30 ? 'warn' : 'pass',
    blocking: !subsReady,
    message: subsReady
      ? `${prod.render.subtitle_cue_count} cue(s), peak reading speed ${prod.render.max_subtitle_cps} chars/sec.`
      : 'No subtitle cues generated.',
  });

  // 7. Audio mix ready
  const audioOk = Boolean(prod.audio && prod.audio.cue_sheet.length > 0);
  checks.push({
    id: 'audio_mix_ready',
    label: 'Audio cue sheet & ambient bed',
    status: !audioOk ? 'fail' : prod.audio?.is_simulated_voice ? 'warn' : 'pass',
    blocking: !audioOk,
    message: !audioOk
      ? 'Audio stage has not been generated yet.'
      : prod.audio?.ambient_wav_ready
        ? `Real ambient WAV (${prod.audio.ambient_wav_bytes} bytes) ready; voiceover is a mock cue sheet awaiting TTS.`
        : 'Audio cue sheet ready; ambient WAV not synthesized.',
  });

  // 8. Visual storyboards complete
  const allFrames = Boolean(
    prod.visuals && prod.visuals.frames.length === prod.script.scenes.length && prod.visuals.frames.every((f) => f.svg_ready),
  );
  checks.push({
    id: 'visual_storyboard_complete',
    label: 'Visual storyboards cover all scenes',
    status: !allFrames ? 'fail' : 'warn',
    blocking: !allFrames,
    message: allFrames
      ? `${prod.visuals!.frames.length}/${prod.script.scenes.length} SVG storyboard previews ready (not AI-generated video imagery).`
      : 'Generate visual storyboards for all scenes before approval.',
  });

  // 9. Brand watermark
  checks.push({
    id: 'watermark_enabled',
    label: 'Brand watermark configured',
    status: prod.render.watermark.enabled && prod.render.watermark.text.trim() ? 'pass' : 'warn',
    blocking: false,
    message: prod.render.watermark.enabled
      ? `Watermark "${prod.render.watermark.text}" (${prod.render.watermark.position}, opacity ${prod.render.watermark.opacity}).`
      : 'Brand watermark is currently disabled.',
  });

  // 10. Story continuity
  const continuity = story ? buildContinuityReport(story) : { issues: ['Story missing'] };
  checks.push({
    id: 'continuity_clean',
    label: 'Character & episode continuity',
    status: continuity.issues.length > 0 ? 'fail' : 'pass',
    blocking: continuity.issues.length > 0,
    message:
      continuity.issues.length > 0
        ? `Continuity issues: ${continuity.issues.join(' ')}`
        : 'No character or episode continuity issues detected.',
  });

  const blockingFailures = checks.filter((c) => c.status === 'fail' && c.blocking).map((c) => c.message);
  const warnings = checks.filter((c) => c.status === 'warn').map((c) => c.message);
  const score = Math.round(
    (checks.reduce((acc, c) => acc + (c.status === 'pass' ? 1 : c.status === 'warn' ? 0.75 : 0), 0) /
      checks.length) *
      100,
  );
  const overallStatus: QcOverallStatus =
    blockingFailures.length > 0 ? 'fail' : warnings.length > 0 ? 'pass_with_warnings' : 'pass';

  const now = new Date().toISOString();
  prod.qc = {
    overall_status: overallStatus,
    score,
    checks,
    blocking_failures: blockingFailures,
    warnings,
    checked_at: now,
  };
  prod.updated_at = now;

  logEvent({
    level: blockingFailures.length > 0 ? 'warn' : 'info',
    category: 'qc',
    message: `QC ${overallStatus.toUpperCase()} (${score}/100): ${blockingFailures.length} blocking failure(s), ${warnings.length} warning(s).`,
    storyId: prod.story_id,
    productionId: prod.id,
    actor: actor ?? null,
  });
  return structuredClone(prod);
}

export async function reviewProductionApproval(
  productionId: string,
  input: {
    status: unknown;
    notes?: unknown;
    actor: ProductionActor;
    canApprove: boolean;
  },
): Promise<ProductionPackage> {
  if (!input.canApprove) {
    throw new ProductionError(
      'Forbidden: approving or rejecting production packages requires ADMIN permission (production:approve).',
      403,
    );
  }
  const prod = productionsById.get(productionId);
  if (!prod) throw new ProductionError('Production package not found.', 404);

  const nextStatus = typeof input.status === 'string' ? input.status.trim().toLowerCase() : '';
  if (nextStatus !== 'approved' && nextStatus !== 'rejected' && nextStatus !== 'pending') {
    throw new ProductionError('Invalid approval status. Expected "approved", "rejected", or "pending".', 400);
  }

  if (nextStatus === 'approved') {
    // Re-run QC live so upstream story edits cannot slip past a stale report
    await runProductionQC(prod.id, input.actor);
    const refreshed = productionsById.get(productionId)!;
    if (!refreshed.qc || refreshed.qc.blocking_failures.length > 0) {
      throw new ProductionError(
        `Cannot approve production package while QC has blocking failure(s): ${refreshed.qc?.blocking_failures.join(' | ') || 'QC not completed.'}`,
        400,
      );
    }
    const now = new Date().toISOString();
    const fromStatus = refreshed.approval.status;
    const notes = cleanStr(input.notes, 1000) || null;
    refreshed.approval = {
      ...refreshed.approval,
      status: 'approved',
      approved_script_revision: refreshed.script.revision,
      approved_render_id: refreshed.render.id,
      approved_by: { userId: input.actor.userId, role: input.actor.role },
      approved_at: now,
      notes,
      invalidated_at: null,
      invalidation_reason: null,
      history: [
        ...refreshed.approval.history,
        {
          id: `aprev-${randomUUID()}`,
          from_status: fromStatus,
          to_status: 'approved',
          notes,
          actor: { userId: input.actor.userId, role: input.actor.role },
          script_revision: refreshed.script.revision,
          render_id: refreshed.render.id,
          timestamp: now,
        },
      ],
    };
    refreshed.updated_at = now;
    logEvent({
      category: 'approval',
      message: `Production approved for publishing (script v${refreshed.script.revision}, render ${refreshed.render.id.slice(0, 10)}).`,
      storyId: refreshed.story_id,
      productionId: refreshed.id,
      actor: input.actor,
    });
    return structuredClone(refreshed);
  }

  const now = new Date().toISOString();
  const fromStatus = prod.approval.status;
  const notes = cleanStr(input.notes, 1000) || null;
  prod.approval = {
    ...prod.approval,
    status: nextStatus as ApprovalStatus,
    approved_script_revision: null,
    approved_render_id: null,
    approved_by: null,
    approved_at: null,
    notes,
    history: [
      ...prod.approval.history,
      {
        id: `aprev-${randomUUID()}`,
        from_status: fromStatus,
        to_status: nextStatus as ApprovalStatus,
        notes,
        actor: { userId: input.actor.userId, role: input.actor.role },
        script_revision: prod.script.revision,
        render_id: prod.render.id,
        timestamp: now,
      },
    ],
  };
  prod.updated_at = now;

  logEvent({
    level: nextStatus === 'rejected' ? 'warn' : 'info',
    category: 'approval',
    message: `Production approval set to "${nextStatus}".`,
    storyId: prod.story_id,
    productionId: prod.id,
    actor: input.actor,
  });
  return structuredClone(prod);
}

/**
 * Connected end-to-end production pipeline runner (Stages 4 -> 5 -> 6 -> 7 -> 8).
 * Always stops cleanly at Stage 9 (Human Approval Gate) before publishing.
 */
export async function runEndToEndProductionPipeline(
  storyId: string,
  options?: {
    episodeId?: string | null;
    aspectRatio?: AspectRatio;
    bgmPreset?: BgmPreset;
    watermarkText?: string;
    watermarkPosition?: WatermarkPosition;
    actor?: ProductionActor | null;
    onProgress?: (stage: string, percent: number, message: string) => void;
  },
): Promise<ProductionPackage> {
  options?.onProgress?.('script', 15, 'Generating script and scene breakdown from approved story...');
  const created = await createProductionFromStory(storyId, {
    episodeId: options?.episodeId,
    aspectRatio: options?.aspectRatio,
    watermarkText: options?.watermarkText,
    watermarkPosition: options?.watermarkPosition,
    actor: options?.actor,
  });

  options?.onProgress?.('audio', 35, 'Building voice cue sheet and synthesizing ambient WAV bed...');
  await generateAudioProduction(created.id, {
    bgmPreset: options?.bgmPreset,
    actor: options?.actor,
  });

  options?.onProgress?.('visuals', 55, 'Generating genre-styled SVG storyboard frames...');
  await generateVisualStoryboards(created.id, {
    aspectRatio: options?.aspectRatio,
    actor: options?.actor,
  });

  options?.onProgress?.('render', 80, 'Rendering storyboard preview MP4 (or fallback package if FFmpeg is unavailable)...');
  await renderProductionVideo(created.id, {
    aspectRatio: options?.aspectRatio,
    watermarkText: options?.watermarkText,
    watermarkPosition: options?.watermarkPosition,
    actor: options?.actor,
  });

  options?.onProgress?.('qc_complete', 100, 'Automated QC complete — ready for human approval.');
  return getProduction(created.id);
}

export async function resetProductionsForTests(): Promise<void> {
  productionsById.clear();
  await removeAllMediaForTests();
}
