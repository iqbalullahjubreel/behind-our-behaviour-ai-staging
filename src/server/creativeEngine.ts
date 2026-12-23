import { randomUUID } from 'node:crypto';
import { validateExternalApiBaseUrl } from './providers.js';

export type StoryPacing = 'slow-burn' | 'balanced' | 'fast-hook';
export type StorytellingStyle =
  | 'faceless-thriller'
  | 'intimate-drama'
  | 'investigative-doc'
  | 'campfire-suspense'
  | 'twist-noir';

export interface CreativeControls {
  genre: string;
  tone: string;
  pacing: StoryPacing;
  audience: string;
  style: StorytellingStyle;
  targetDurationSeconds: number;
  aspectRatio: '9:16' | '16:9' | '1:1';
  includeDialogue: boolean;
  classification: 'fictional' | 'documented_real' | 'inspired_by_real_events';
}

export interface CreativeOptionCatalog {
  genres: Array<{ id: string; label: string; description: string }>;
  tones: string[];
  pacing: Array<{ id: StoryPacing; label: string; description: string }>;
  styles: Array<{ id: StorytellingStyle; label: string; description: string }>;
  durations: number[];
}

export const CREATIVE_OPTIONS: CreativeOptionCatalog = {
  genres: [
    { id: 'mystery', label: 'Mystery', description: 'Unexplained clues, hidden motives, slow-reveal secrets.' },
    { id: 'suspense', label: 'Suspense', description: 'Escalating dread, ticking clocks, uncertain outcomes.' },
    { id: 'psychological-thriller', label: 'Psychological Thriller', description: 'Mind games, perception twists, unreliable trust.' },
    { id: 'human-drama', label: 'Human Drama', description: 'Moral dilemmas, unspoken truths, emotional stakes.' },
    { id: 'betrayal', label: 'Betrayal', description: 'Broken loyalties, hidden agendas, quiet revenge.' },
    { id: 'ambition', label: 'Ambition', description: 'High-stakes sacrifice, obsession, the price of winning.' },
    { id: 'jealousy', label: 'Jealousy', description: 'Quiet envy, silent comparison, sudden fractures.' },
    { id: 'friendship', label: 'Friendship', description: 'Loyalty tested, secrets kept between close friends.' },
    { id: 'family-secrets', label: 'Family Secrets', description: 'Inherited silence, buried letters, fractured homes.' },
    { id: 'survival', label: 'Survival', description: 'Isolation, impossible choices, endurance under pressure.' },
    { id: 'emotional', label: 'Emotional', description: 'Deep empathy, quiet grief, bittersweet turning points.' },
    { id: 'documented-real-life', label: 'Documented Real Life', description: 'Source-linked true events requiring human verification.' },
    { id: 'inspired-by-real-events', label: 'Inspired by Real Events', description: 'Real foundation with clearly separated dramatization.' },
    { id: 'original-fiction', label: 'Original Fiction', description: 'Unbounded original narrative worlds and characters.' },
  ],
  tones: ['tense', 'cinematic', 'intimate', 'haunting', 'reflective', 'sharp', 'ominous', 'bittersweet'],
  pacing: [
    { id: 'fast-hook', label: 'Fast Hook (Shorts)', description: 'Punchy beats, rapid reveals, tight 2–5s visual rhythm.' },
    { id: 'balanced', label: 'Balanced', description: 'Measured tension curve with breathing room before twists.' },
    { id: 'slow-burn', label: 'Slow Burn', description: 'Atmospheric build, silence, lingering dread and payoff.' },
  ],
  styles: [
    { id: 'faceless-thriller', label: 'Faceless Thriller', description: 'Direct second-person curiosity hooks with sharp reveals.' },
    { id: 'intimate-drama', label: 'Intimate Drama', description: 'Close emotional beats, human vulnerability, understated prose.' },
    { id: 'investigative-doc', label: 'Investigative Documentary', description: 'Measured factual framing, clearly labeled evidence.' },
    { id: 'campfire-suspense', label: 'Campfire Suspense', description: 'Oral storytelling cadence meant to be heard in a quiet room.' },
    { id: 'twist-noir', label: 'Twist Noir', description: 'Sparse, moody, iron-sharp ending that reframes the start.' },
  ],
  durations: [20, 30, 45, 60, 90, 120],
};

export interface StoryConcept {
  id: string;
  title: string;
  hook: string;
  logline: string;
  genre: string;
  tone: string;
  emotional_core: string;
  central_conflict: string;
  twist_direction: string;
  ending_payoff: string;
  follow_up_opportunity: string;
  suggested_duration_seconds: number;
  classification: CreativeControls['classification'];
  provider_id: string;
  provider_name: string;
  is_ai_generated: boolean;
  generation_note: string;
}

export interface UniverseCharacterContext {
  id: string;
  name: string;
  description: string;
  visual_appearance: string;
  personality_traits: string[];
  motivations: string[];
  goals: string[];
  history: string;
  relationships: Array<{ target_name: string; relation_type: string; description: string }>;
  development_notes: string[];
  is_fictionalized: boolean;
}

export interface StoryUniverseContext {
  story_id: string;
  title: string;
  description: string;
  genre: string;
  classification: CreativeControls['classification'];
  structure_type: 'standalone' | 'series';
  setting: string;
  world_description: string;
  rules_and_constraints: string[];
  themes: string[];
  characters: UniverseCharacterContext[];
  episode: {
    id: string;
    episode_number: number;
    title: string;
    summary: string;
    unresolved_plot_points: string[];
  } | null;
  previous_episode: {
    id: string;
    episode_number: number;
    title: string;
    summary: string;
    unresolved_plot_points: string[];
  } | null;
  brief: {
    premise: string;
    opening_hook: string;
    central_conflict: string;
    stakes: string;
    escalation: string;
    major_revelations_or_twists: string;
    ending_and_payoff: string;
    unresolved_questions_or_cliffhangers: string;
  };
  linked_source_refs: string[];
  linked_claim_texts: string[];
}

export interface GeneratedSceneDraft {
  scene_number: number;
  title: string;
  duration_seconds: number;
  location: string;
  camera_direction: string;
  mood: string;
  emotional_beat: string;
  curiosity_loop: string;
  narration_direction: string;
  narration: string;
  dialogue: Array<{
    speaker: string;
    character_id: string | null;
    line: string;
    emotion: string;
  }>;
  caption_text: string;
  visual_prompt: string;
  sfx_cue: string;
  character_ids: string[];
  source_reference_ids: string[];
}

export interface GeneratedScriptResult {
  title: string;
  hook: string;
  opening_beat: string;
  twist_or_revelation: string;
  ending_payoff: string;
  cliffhanger_or_cta: string;
  follow_up_opportunity: string;
  emotional_progression: string[];
  scenes: GeneratedSceneDraft[];
  provider_id: string;
  provider_name: string;
  provider_mode: 'operational_local' | 'configured_unverified';
  is_ai_generated: boolean;
  fallback_used: boolean;
  provider_error: string | null;
  generation_note: string;
}

export interface StoryLlmProvider {
  readonly id: string;
  readonly name: string;
  readonly isAiProvider: boolean;
  isAvailable(env?: NodeJS.ProcessEnv): boolean;
  generateConcepts(input: {
    topic: string;
    researchSummary?: string;
    controls: CreativeControls;
    env?: NodeJS.ProcessEnv;
  }): Promise<StoryConcept[]>;
  generateScript(input: {
    universe: StoryUniverseContext;
    controls: CreativeControls;
    env?: NodeJS.ProcessEnv;
  }): Promise<Omit<GeneratedScriptResult, 'provider_id' | 'provider_name' | 'provider_mode' | 'is_ai_generated' | 'fallback_used' | 'provider_error' | 'generation_note'>>;
}

function cleanStr(v: unknown, maxLen = 600): string {
  return typeof v === 'string' ? v.trim().slice(0, maxLen) : '';
}

function splitSceneDurations(total: number, pacing: StoryPacing): number[] {
  const safe = Math.max(15, Math.min(180, Math.round(total || 45)));
  const weights =
    pacing === 'fast-hook'
      ? [0.14, 0.2, 0.24, 0.22, 0.2]
      : pacing === 'slow-burn'
        ? [0.18, 0.24, 0.24, 0.2, 0.14]
        : [0.16, 0.22, 0.24, 0.22, 0.16];
  const raw = weights.map((w) => Math.max(3, Math.round(safe * w)));
  const diff = safe - raw.reduce((a, b) => a + b, 0);
  raw[raw.length - 1] = Math.max(3, raw[raw.length - 1] + diff);
  return raw;
}

function genreMoodDescriptor(genre: string): { core: string; visualTone: string; ambientCue: string } {
  const g = genre.toLowerCase();
  if (g.includes('betrayal')) return { core: 'broken trust', visualTone: 'cold doorway shadows, warm betrayal lamp', ambientCue: 'low piano note hanging in silence' };
  if (g.includes('jealousy')) return { core: 'quiet envy', visualTone: 'mirrored glass, split warm-and-cold lighting', ambientCue: 'subtle clock tick echoing softly' };
  if (g.includes('ambition')) return { core: 'cost of winning', visualTone: 'late-night desk glow above dark city skyline', ambientCue: 'steady heartbeat pulse under silence' };
  if (g.includes('family')) return { core: 'inherited silence', visualTone: 'dim hallway, closed door, framed photograph', ambientCue: 'muffled floorboard creak' };
  if (g.includes('friend')) return { core: 'loyalty under strain', visualTone: 'two silhouettes separated across rain-streaked glass', ambientCue: 'distant rain tapping glass' };
  if (g.includes('survival')) return { core: 'endurance under dread', visualTone: 'bleak horizon, faint beam cutting through fog', ambientCue: 'low wind rushing through empty space' };
  if (g.includes('psych') || g.includes('thriller')) return { core: 'fractured certainty', visualTone: 'angled overhead light, sharp silhouette shadows', ambientCue: 'thin metallic resonance fading out' };
  if (g.includes('mystery') || g.includes('suspense')) return { core: 'unanswered question', visualTone: 'rainy night window, single key light on clue', ambientCue: 'distant hum cutting abruptly' };
  if (g.includes('doc')) return { core: 'documented turning point', visualTone: 'stark archival lighting, restrained composition', ambientCue: 'quiet room tone and soft paper rustle' };
  if (g.includes('emotion') || g.includes('drama')) return { core: 'unspoken grief and hope', visualTone: 'soft twilight rim light, quiet interior space', ambientCue: 'warm muted chord trailing gently' };
  return { core: 'hidden human motive', visualTone: 'atmospheric high-contrast silhouette framing', ambientCue: 'subtle room tone' };
}

/**
 * Built-in deterministic local story builder.
 * Always explicitly identifies itself as non-AI / locally generated.
 */
export class LocalDeterministicStoryProvider implements StoryLlmProvider {
  readonly id = 'local-deterministic-story-engine';
  readonly name = 'Local Deterministic Story Builder';
  readonly isAiProvider = false;

  isAvailable(): boolean {
    return true;
  }

  async generateConcepts(input: {
    topic: string;
    researchSummary?: string;
    controls: CreativeControls;
  }): Promise<StoryConcept[]> {
    const topic = cleanStr(input.topic, 140) || 'the secret everyone keeps';
    const gMeta = genreMoodDescriptor(input.controls.genre);
    const dur = Math.max(15, Math.min(180, input.controls.targetDurationSeconds || 45));
    const hasResearch = Boolean(input.researchSummary?.trim());
    const note = hasResearch
      ? 'Generated locally by deterministic templates from your topic & research summary (no AI LLM connected). Review factual alignment before approval.'
      : 'Generated locally by deterministic storytelling templates (no AI LLM connected).';

    return [
      {
        id: `concept-${randomUUID().slice(0, 8)}`,
        title: `The Second Key — ${topic.slice(0, 40)}`,
        hook: `She kept smiling at the dinner table—even after she found out who unlocked the door around "${topic}".`,
        logline: `When a tiny contradiction exposes ${gMeta.core}, someone has to decide whether silence protects the people they love or traps them both.`,
        genre: input.controls.genre,
        tone: input.controls.tone,
        emotional_core: `Tension between loyalty and self-preservation (${gMeta.core})`,
        central_conflict: `One small piece of proof refuses to match the story everyone agreed to repeat.`,
        twist_direction: `The person offering reassurance is the one quietly rewriting what happened.`,
        ending_payoff: `A single whispered sentence reframes the opening moment before the lights cut out.`,
        follow_up_opportunity: `Episode 2 follows what happens the morning after the confrontation when the missing item reappears.`,
        suggested_duration_seconds: dur,
        classification: input.controls.classification,
        provider_id: this.id,
        provider_name: this.name,
        is_ai_generated: false,
        generation_note: note,
      },
      {
        id: `concept-${randomUUID().slice(0, 8)}`,
        title: `What Nobody Told Him`,
        hook: `For three years, he believed he was the one keeping the secret about ${topic}. Then he checked the date.`,
        logline: `Built around ${input.controls.style.replace(/-/g, ' ')}, this story slowly peels back a carefully polite facade until the quiet truth surfaces.`,
        genre: input.controls.genre,
        tone: input.controls.tone,
        emotional_core: 'Disbelief turning into sharp clarity',
        central_conflict: `The past leaves one detail behind that cannot be explained away.`,
        twist_direction: `The mistake was never an accident—it was a test he failed without knowing he was taking it.`,
        ending_payoff: `The final beat closes on the exact question viewers will argue about in the comments.`,
        follow_up_opportunity: `Sequel explores the rival perspective from the night everything actually began.`,
        suggested_duration_seconds: Math.max(30, dur),
        classification: input.controls.classification,
        provider_id: this.id,
        provider_name: this.name,
        is_ai_generated: false,
        generation_note: note,
      },
      {
        id: `concept-${randomUUID().slice(0, 8)}`,
        title: `Before the Call Ended`,
        hook: `Never ignore the pause right before someone says, "We need to talk about ${topic}."`,
        logline: `An intimate, voice-driven short shaped for ${input.controls.audience} that starts mid-moment and earns every second of suspense.`,
        genre: input.controls.genre,
        tone: input.controls.tone,
        emotional_core: 'Vulnerability meeting sudden resolve',
        central_conflict: `Saying the truth ends one relationship; hiding it ruins them all.`,
        twist_direction: `The silence on the other end of the line wasn't fear—it was confirmation.`,
        ending_payoff: `An ending that lands quietly, hits hard, and lingers after the scroll.`,
        follow_up_opportunity: `Can expand into a three-part series tracking the aftermath across two characters.`,
        suggested_duration_seconds: Math.min(90, Math.max(25, dur)),
        classification: input.controls.classification,
        provider_id: this.id,
        provider_name: this.name,
        is_ai_generated: false,
        generation_note: note,
      },
    ];
  }

  async generateScript(input: {
    universe: StoryUniverseContext;
    controls: CreativeControls;
  }): Promise<Omit<GeneratedScriptResult, 'provider_id' | 'provider_name' | 'provider_mode' | 'is_ai_generated' | 'fallback_used' | 'provider_error' | 'generation_note'>> {
    const { universe, controls } = input;
    const gMeta = genreMoodDescriptor(controls.genre || universe.genre);
    const durations = splitSceneDurations(controls.targetDurationSeconds, controls.pacing);
    const lead = universe.characters[0] ?? null;
    const foil = universe.characters[1] ?? null;
    const setting = universe.setting || 'a dimly lit room where nothing feels accidental';
    const prevSummary = universe.previous_episode
      ? `Earlier in Episode ${universe.previous_episode.episode_number} (${universe.previous_episode.title}): ${universe.previous_episode.summary}`
      : '';
    const unresolvedCarryover = universe.previous_episode?.unresolved_plot_points[0] ?? '';

    const hook =
      universe.brief.opening_hook ||
      (unresolvedCarryover
        ? `Last time, one question stayed unanswered: ${unresolvedCarryover}. Tonight, it knocks.`
        : `Everyone thinks they know how "${universe.title}" began. Nobody asks why the room went quiet first.`);

    const openingBeat =
      universe.brief.premise ||
      universe.episode?.summary ||
      prevSummary ||
      universe.description ||
      `Inside ${setting}, ${lead ? lead.name : 'someone'} notices one tiny detail that refuses to belong.`;

    const conflict =
      universe.brief.central_conflict ||
      `What begins as hesitation hardens into ${gMeta.core}. ${lead ? `${lead.name} has to decide what they are willing to lose.` : ''}`.trim();

    const twist =
      universe.brief.major_revelations_or_twists ||
      (universe.linked_claim_texts[0]
        ? `And here is what the record actually points to: ${universe.linked_claim_texts[0]}`
        : `Then the detail snaps into focus—the threat was never coming from outside.`);

    const payoff =
      universe.brief.ending_and_payoff ||
      `By the last second, the opening moment hits twice as hard. Because now you know what it cost.`;

    const cliffhanger =
      universe.brief.unresolved_questions_or_cliffhangers ||
      (universe.structure_type === 'series'
        ? `Part two picks up right where the door opens. Would you have walked through it?`
        : `Tell me honestly—what would you have done in that exact silence?`);

    const followUp = universe.structure_type === 'series'
      ? `Continue the arc in Episode ${(universe.episode?.episode_number ?? 1) + 1}, paying off: "${cliffhanger.slice(0, 110)}"`
      : `Possible spin-off: retell the same night from ${foil ? foil.name : 'the witness'}'s point of view.`;

    const leadAppearance = lead?.visual_appearance ? ` (${lead.visual_appearance})` : '';
    const foilAppearance = foil?.visual_appearance ? ` (${foil.visual_appearance})` : '';

    const spokenOpening = prevSummary
      ? `${openingBeat} Remember what happened last time—${universe.previous_episode!.title} changed the rules.`
      : openingBeat;

    const spokenEscalation = `${conflict}${universe.brief.stakes ? ` Because if this breaks open, ${universe.brief.stakes}` : ''}${universe.brief.escalation ? ` ${universe.brief.escalation}` : ''}`.trim();

    const scenes: GeneratedSceneDraft[] = [
      {
        scene_number: 1,
        title: 'Cold Open Hook',
        duration_seconds: durations[0],
        location: setting,
        camera_direction: 'Slow push-in close-up, stark shadow framing',
        mood: controls.tone || 'tense',
        emotional_beat: 'Immediate intrigue & unease',
        curiosity_loop: 'Plants the unanswered contradiction in the first 3 seconds.',
        narration_direction: 'Calm, low, unhurried male voice. Slight pause right before the final phrase.',
        narration: hook,
        dialogue: [],
        caption_text: hook.slice(0, 130),
        visual_prompt: `Faceless ${controls.genre} opening scene in ${setting}. ${gMeta.visualTone}.${lead ? ` Silhouette of ${lead.name}${leadAppearance}.` : ''}`,
        sfx_cue: gMeta.ambientCue,
        character_ids: lead ? [lead.id] : [],
        source_reference_ids: [],
      },
      {
        scene_number: 2,
        title: 'World & Human Stakes',
        duration_seconds: durations[1],
        location: setting,
        camera_direction: 'Wide establishing frame easing toward medium silhouette',
        mood: 'intriguing',
        emotional_beat: 'Quiet tension & grounding',
        curiosity_loop: 'Shows what normal looked like seconds before it cracked.',
        narration_direction: 'Measured, intimate storytelling cadence—sound like a confidant, not a lecturer.',
        narration: spokenOpening,
        dialogue:
          controls.includeDialogue && lead && universe.classification !== 'documented_real'
            ? [
                {
                  speaker: lead.name,
                  character_id: lead.id,
                  line: 'Just tell me the truth. Don’t make me hear it from someone else.',
                  emotion: 'guarded',
                },
              ]
            : [],
        caption_text: openingBeat.slice(0, 130),
        visual_prompt: `Wide atmospheric frame of ${setting}, ${gMeta.visualTone}.${lead ? ` ${lead.name}${leadAppearance} standing near window light.` : ''}`,
        sfx_cue: 'Soft room tone settling',
        character_ids: lead ? [lead.id] : [],
        source_reference_ids: universe.classification === 'documented_real' ? universe.linked_source_refs.slice(0, 2) : [],
      },
      {
        scene_number: 3,
        title: 'Escalation & Fracture',
        duration_seconds: durations[2],
        location: setting,
        camera_direction: 'Tight over-the-shoulder angle, slight breathing drift',
        mood: 'escalating',
        emotional_beat: 'Rising pressure & suspicion',
        curiosity_loop: 'Forces the viewer to ask which character is hiding more.',
        narration_direction: 'Drop slightly softer and tighter in tempo—let the stakes breathe.',
        narration: spokenEscalation,
        dialogue:
          controls.includeDialogue && foil && universe.classification !== 'documented_real'
            ? [
                {
                  speaker: foil.name,
                  character_id: foil.id,
                  line: 'You weren’t supposed to look back there.',
                  emotion: 'controlled',
                },
              ]
            : [],
        caption_text: conflict.slice(0, 130),
        visual_prompt: `Two silhouettes in tense standoff inside ${setting}, sharp rim light.${lead ? ` ${lead.name}${leadAppearance}.` : ''}${foil ? ` ${foil.name}${foilAppearance}.` : ''}`,
        sfx_cue: 'Subtle distant pulse',
        character_ids: [lead?.id, foil?.id].filter((x): x is string => Boolean(x)),
        source_reference_ids: universe.classification !== 'fictional' ? universe.linked_source_refs.slice(0, 3) : [],
      },
      {
        scene_number: 4,
        title: 'The Turn',
        duration_seconds: durations[3],
        location: setting,
        camera_direction: 'Static hold, single spotlight beam isolating the clue',
        mood: 'revelation',
        emotional_beat: 'Shock & realization',
        curiosity_loop: 'Resolves the surface mystery while exposing a deeper wound.',
        narration_direction: 'Hold half a beat of silence before delivering the turn cleanly.',
        narration: twist,
        dialogue: [],
        caption_text: twist.slice(0, 130),
        visual_prompt: `Dramatic spotlight reveal in ${setting}, stark contrast focusing on the decisive clue object.${lead ? ` ${lead.name}${leadAppearance} turning away in silhouette.` : ''}`,
        sfx_cue: 'Brief drop to dead quiet',
        character_ids: lead ? [lead.id] : [],
        source_reference_ids: universe.classification !== 'fictional' ? universe.linked_source_refs : [],
      },
      {
        scene_number: 5,
        title: 'Payoff & Lingering Question',
        duration_seconds: durations[4],
        location: setting,
        camera_direction: 'Slow pull-back fading into quiet horizon',
        mood: 'reflective',
        emotional_beat: 'Aftermath & lingering curiosity',
        curiosity_loop: 'Leaves a haunting final line that invites replay or next episode.',
        narration_direction: 'Slow, resonant close—calm certainty.',
        narration: `${payoff} ${cliffhanger}`.trim(),
        dialogue: [],
        caption_text: cliffhanger.slice(0, 130),
        visual_prompt: `Closing wide silhouette frame fading to soft twilight, minimalist brand end-card mood in ${setting}.`,
        sfx_cue: 'Soft ambient fade out',
        character_ids: [lead?.id, foil?.id].filter((x): x is string => Boolean(x)),
        source_reference_ids: [],
      },
    ];

    return {
      title: universe.episode
        ? `${universe.title} — EP ${universe.episode.episode_number}: ${universe.episode.title}`
        : universe.title,
      hook,
      opening_beat: openingBeat,
      twist_or_revelation: twist,
      ending_payoff: payoff,
      cliffhanger_or_cta: cliffhanger,
      follow_up_opportunity: followUp,
      emotional_progression: scenes.map((s) => `${s.scene_number}. ${s.emotional_beat}`),
      scenes,
    };
  }
}

export type StoryLlmProviderPreference = 'auto' | 'local' | 'openai_compatible' | 'gemini';

export const GEMINI_OPENAI_COMPAT_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta/openai';
export const GEMINI_DEFAULT_MODEL = 'gemini-4-hydrogen';
export const OPENAI_DEFAULT_BASE_URL = 'https://api.openai.com/v1';
export const OPENAI_DEFAULT_MODEL = 'gpt-4o-mini';

export interface OpenAiCompatibleProviderConfig {
  id: string;
  name: string;
  apiKeyEnvVar: 'OPENAI_API_KEY' | 'GEMINI_API_KEY';
  baseUrlEnvVar: 'LLM_BASE_URL' | 'GEMINI_BASE_URL';
  modelEnvVar: 'LLM_MODEL' | 'GEMINI_MODEL';
  defaultBaseUrl: string;
  defaultModel: string;
}

export const OPENAI_STORY_LLM_CONFIG: OpenAiCompatibleProviderConfig = {
  id: 'openai-compatible-llm',
  name: 'OpenAI-Compatible LLM Provider',
  apiKeyEnvVar: 'OPENAI_API_KEY',
  baseUrlEnvVar: 'LLM_BASE_URL',
  modelEnvVar: 'LLM_MODEL',
  defaultBaseUrl: OPENAI_DEFAULT_BASE_URL,
  defaultModel: OPENAI_DEFAULT_MODEL,
};

export const GEMINI_STORY_LLM_CONFIG: OpenAiCompatibleProviderConfig = {
  id: 'story-llm-gemini',
  name: 'Google Gemini Story LLM Provider',
  apiKeyEnvVar: 'GEMINI_API_KEY',
  baseUrlEnvVar: 'GEMINI_BASE_URL',
  modelEnvVar: 'GEMINI_MODEL',
  defaultBaseUrl: GEMINI_OPENAI_COMPAT_BASE_URL,
  defaultModel: GEMINI_DEFAULT_MODEL,
};

/**
 * Strips credentials, bearer tokens, and common API key patterns from error text before logging or returning.
 */
export function redactSecretFromText(raw: string, apiKey?: string): string {
  let out = String(raw || '');
  const trimmedKey = apiKey?.trim();
  if (trimmedKey && trimmedKey.length >= 4) {
    out = out.split(trimmedKey).join('[REDACTED]');
  }
  out = out
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [REDACTED]')
    .replace(/AIza[0-9A-Za-z_-]{12,}/g, '[REDACTED]')
    .replace(/sk-[0-9A-Za-z_-]{12,}/g, '[REDACTED]')
    .replace(/([?&]key=)[^&\s"']+/gi, '$1[REDACTED]');
  return out;
}

function parseJsonCompletionContent(rawContent: string): unknown {
  const trimmed = rawContent.trim();
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(trimmed);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  return JSON.parse(candidate);
}

/**
 * Replaceable OpenAI-compatible REST LLM adapter.
 * Strictly server-side, HTTPS-only, blocks private/loopback hosts, never fakes responses or leaks keys on error.
 */
export class OpenAiCompatibleLlmProvider implements StoryLlmProvider {
  readonly id: string;
  readonly name: string;
  readonly isAiProvider = true;
  readonly config: OpenAiCompatibleProviderConfig;

  constructor(config: OpenAiCompatibleProviderConfig = OPENAI_STORY_LLM_CONFIG) {
    this.config = config;
    this.id = config.id;
    this.name = config.name;
  }

  getResolvedEndpoint(env: NodeJS.ProcessEnv = process.env): {
    baseUrl: string;
    endpoint: string;
    model: string;
  } {
    const baseUrl = validateExternalApiBaseUrl(
      env[this.config.baseUrlEnvVar],
      this.config.defaultBaseUrl,
    );
    const model = env[this.config.modelEnvVar]?.trim() || this.config.defaultModel;
    return {
      baseUrl,
      endpoint: `${baseUrl}/chat/completions`,
      model,
    };
  }

  isAvailable(env: NodeJS.ProcessEnv = process.env): boolean {
    return Boolean(env[this.config.apiKeyEnvVar]?.trim());
  }

  private async callChatJson(
    systemPrompt: string,
    userPrompt: string,
    env: NodeJS.ProcessEnv,
  ): Promise<unknown> {
    const apiKey = env[this.config.apiKeyEnvVar]?.trim();
    if (!apiKey) {
      throw new Error(`${this.config.apiKeyEnvVar} is not configured.`);
    }

    const { endpoint, model } = this.getResolvedEndpoint(env);

    let res: Response;
    try {
      res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model,
          response_format: { type: 'json_object' },
          temperature: 0.75,
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt },
          ],
        }),
        signal: AbortSignal.timeout(30_000),
      });
    } catch (err) {
      const rawMsg = err instanceof Error ? err.message : 'Network error calling LLM provider.';
      throw new Error(`${this.name} request failed: ${redactSecretFromText(rawMsg, apiKey).slice(0, 220)}`);
    }

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      const safeErr = redactSecretFromText(errText, apiKey).slice(0, 200);
      throw new Error(`${this.name} returned HTTP ${res.status}: ${safeErr}`);
    }

    const json = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const content = json.choices?.[0]?.message?.content;
    if (!content) {
      throw new Error(`${this.name} returned an empty completion.`);
    }
    try {
      return parseJsonCompletionContent(content);
    } catch {
      throw new Error(`${this.name} returned invalid JSON completion content.`);
    }
  }

  async generateConcepts(input: {
    topic: string;
    researchSummary?: string;
    controls: CreativeControls;
    env?: NodeJS.ProcessEnv;
  }): Promise<StoryConcept[]> {
    const env = input.env ?? process.env;
    const raw = (await this.callChatJson(
      'You are the head story developer for Behind Our Behaviour, a faceless short-form entertainment storytelling brand. Return JSON { "concepts": [ ...3 objects with title, hook, logline, emotional_core, central_conflict, twist_direction, ending_payoff, follow_up_opportunity, suggested_duration_seconds ] }. Write natural spoken hooks that provoke curiosity and emotional investment, never academic essays.',
      JSON.stringify({
        topic: input.topic,
        researchSummary: input.researchSummary || null,
        controls: input.controls,
      }),
      env,
    )) as { concepts?: Array<Record<string, unknown>> };

    if (!Array.isArray(raw.concepts) || raw.concepts.length === 0) {
      throw new Error('LLM response did not include any valid story concepts.');
    }
    return raw.concepts.slice(0, 4).map((c) => ({
      id: `concept-${randomUUID().slice(0, 8)}`,
      title: cleanStr(c.title, 120) || 'Untitled Concept',
      hook: cleanStr(c.hook, 320),
      logline: cleanStr(c.logline, 400),
      genre: input.controls.genre,
      tone: input.controls.tone,
      emotional_core: cleanStr(c.emotional_core, 220),
      central_conflict: cleanStr(c.central_conflict, 320),
      twist_direction: cleanStr(c.twist_direction, 320),
      ending_payoff: cleanStr(c.ending_payoff, 300),
      follow_up_opportunity: cleanStr(c.follow_up_opportunity, 300),
      suggested_duration_seconds: Math.max(15, Math.min(180, Number(c.suggested_duration_seconds) || input.controls.targetDurationSeconds)),
      classification: input.controls.classification,
      provider_id: this.id,
      provider_name: this.name,
      is_ai_generated: true,
      generation_note: `Generated via ${this.name}. Human editorial review required.`,
    }));
  }

  async generateScript(input: {
    universe: StoryUniverseContext;
    controls: CreativeControls;
    env?: NodeJS.ProcessEnv;
  }) {
    const env = input.env ?? process.env;
    const raw = (await this.callChatJson(
      'You write short-form spoken-word narration scripts for Behind Our Behaviour. Sound human, cinematic, curious, and emotionally sharp—never like an AI essay. Respect character continuity, visual appearances, and documented_real source constraints (do not invent facts for documented_real stories). Return JSON with keys: title, hook, opening_beat, twist_or_revelation, ending_payoff, cliffhanger_or_cta, follow_up_opportunity, emotional_progression (string[]), scenes (array of 4-7 objects with scene_number, title, duration_seconds, location, camera_direction, mood, emotional_beat, curiosity_loop, narration_direction, narration, dialogue, caption_text, visual_prompt, sfx_cue, character_ids, source_reference_ids).',
      JSON.stringify({ universe: input.universe, controls: input.controls }),
      env,
    )) as Record<string, unknown>;

    if (!Array.isArray(raw.scenes) || raw.scenes.length === 0) {
      throw new Error('LLM script response did not include any scenes.');
    }

    const scenes: GeneratedSceneDraft[] = raw.scenes
      .filter((s): s is Record<string, unknown> => Boolean(s && typeof s === 'object'))
      .slice(0, 12)
      .map((s, idx) => ({
        scene_number: idx + 1,
        title: cleanStr(s.title, 120) || `Scene ${idx + 1}`,
        duration_seconds: Math.max(2, Math.min(90, Math.round(Number(s.duration_seconds) || 8))),
        location: cleanStr(s.location, 160) || input.universe.setting || 'interior setting',
        camera_direction: cleanStr(s.camera_direction, 200) || 'Slow push-in',
        mood: cleanStr(s.mood, 60) || input.controls.tone,
        emotional_beat: cleanStr(s.emotional_beat, 120) || 'Rising tension',
        curiosity_loop: cleanStr(s.curiosity_loop, 200),
        narration_direction: cleanStr(s.narration_direction, 200) || 'Calm, deep male voice.',
        narration: cleanStr(s.narration, 1000),
        dialogue: Array.isArray(s.dialogue)
          ? s.dialogue
              .filter((d): d is Record<string, unknown> => Boolean(d && typeof d === 'object'))
              .map((d) => ({
                speaker: cleanStr(d.speaker, 80) || 'Character',
                character_id: typeof d.character_id === 'string' ? d.character_id : null,
                line: cleanStr(d.line, 400),
                emotion: cleanStr(d.emotion, 40) || 'tense',
              }))
              .filter((d) => Boolean(d.line))
          : [],
        caption_text: cleanStr(s.caption_text, 200) || cleanStr(s.narration, 130),
        visual_prompt: cleanStr(s.visual_prompt, 500),
        sfx_cue: cleanStr(s.sfx_cue, 160),
        character_ids: Array.isArray(s.character_ids)
          ? s.character_ids.filter((x): x is string => typeof x === 'string')
          : [],
        source_reference_ids: Array.isArray(s.source_reference_ids)
          ? s.source_reference_ids.filter((x): x is string => typeof x === 'string')
          : [],
      }));

    return {
      title: cleanStr(raw.title, 200) || input.universe.title,
      hook: cleanStr(raw.hook, 500) || scenes[0].narration,
      opening_beat: cleanStr(raw.opening_beat, 1000),
      twist_or_revelation: cleanStr(raw.twist_or_revelation, 1000),
      ending_payoff: cleanStr(raw.ending_payoff, 1000),
      cliffhanger_or_cta: cleanStr(raw.cliffhanger_or_cta, 500),
      follow_up_opportunity: cleanStr(raw.follow_up_opportunity, 400),
      emotional_progression: Array.isArray(raw.emotional_progression)
        ? raw.emotional_progression.map((x) => cleanStr(x, 160)).filter(Boolean)
        : scenes.map((s) => `${s.scene_number}. ${s.emotional_beat}`),
      scenes,
    };
  }
}

export class GeminiOpenAiCompatibleLlmProvider extends OpenAiCompatibleLlmProvider {
  constructor() {
    super(GEMINI_STORY_LLM_CONFIG);
  }
}

let customLlmProviderForTests: StoryLlmProvider | null = null;

export function setStoryLlmProviderForTests(provider: StoryLlmProvider | null): void {
  customLlmProviderForTests = provider;
}

export interface StoryLlmProviderAvailability {
  activeAutoProviderId: string;
  activeAutoProviderName: string;
  gemini: {
    configured: boolean;
    mode: 'configured_unverified' | 'awaiting_credentials';
    liveVerified: false;
    model: string;
    baseUrl: string;
    missingEnvVars: string[];
  };
  openaiCompatible: {
    configured: boolean;
    mode: 'configured_unverified' | 'awaiting_credentials';
    liveVerified: false;
    model: string;
    baseUrl: string;
    missingEnvVars: string[];
  };
  note: string;
}

export function getStoryLlmProviderAvailability(
  env: NodeJS.ProcessEnv = process.env,
): StoryLlmProviderAvailability {
  const gemini = new GeminiOpenAiCompatibleLlmProvider();
  const openai = new OpenAiCompatibleLlmProvider(OPENAI_STORY_LLM_CONFIG);
  const geminiConfigured = gemini.isAvailable(env);
  const openaiConfigured = openai.isAvailable(env);
  const autoProvider = resolveStoryLlmProvider('auto', env);

  const geminiModel = env.GEMINI_MODEL?.trim() || GEMINI_DEFAULT_MODEL;
  const openaiModel = env.LLM_MODEL?.trim() || OPENAI_DEFAULT_MODEL;

  let geminiBaseUrl = GEMINI_OPENAI_COMPAT_BASE_URL;
  try {
    geminiBaseUrl = gemini.getResolvedEndpoint(env).baseUrl;
  } catch {
    geminiBaseUrl = GEMINI_OPENAI_COMPAT_BASE_URL;
  }

  let openaiBaseUrl = OPENAI_DEFAULT_BASE_URL;
  try {
    openaiBaseUrl = openai.getResolvedEndpoint(env).baseUrl;
  } catch {
    openaiBaseUrl = OPENAI_DEFAULT_BASE_URL;
  }

  const note = geminiConfigured
    ? `Google Gemini (${geminiModel}) is configured via GEMINI_API_KEY (not yet live-verified). OPENAI_API_KEY remains separate for OpenAI LLM/TTS.`
    : openaiConfigured
      ? `OpenAI-compatible LLM (${openaiModel}) is configured via OPENAI_API_KEY (not yet live-verified). Set GEMINI_API_KEY to use Gemini.`
      : 'No external story LLM key configured (GEMINI_API_KEY or OPENAI_API_KEY). Using local deterministic story builder.';

  return {
    activeAutoProviderId: autoProvider.id,
    activeAutoProviderName: autoProvider.name,
    gemini: {
      configured: geminiConfigured,
      mode: geminiConfigured ? 'configured_unverified' : 'awaiting_credentials',
      liveVerified: false,
      model: geminiModel,
      baseUrl: geminiBaseUrl,
      missingEnvVars: geminiConfigured ? [] : ['GEMINI_API_KEY'],
    },
    openaiCompatible: {
      configured: openaiConfigured,
      mode: openaiConfigured ? 'configured_unverified' : 'awaiting_credentials',
      liveVerified: false,
      model: openaiModel,
      baseUrl: openaiBaseUrl,
      missingEnvVars: openaiConfigured ? [] : ['OPENAI_API_KEY'],
    },
    note,
  };
}

export function resolveStoryLlmProvider(
  preference?: StoryLlmProviderPreference,
  env: NodeJS.ProcessEnv = process.env,
): StoryLlmProvider {
  if (customLlmProviderForTests) return customLlmProviderForTests;
  const local = new LocalDeterministicStoryProvider();
  const gemini = new GeminiOpenAiCompatibleLlmProvider();
  const openai = new OpenAiCompatibleLlmProvider(OPENAI_STORY_LLM_CONFIG);
  if (preference === 'local') return local;
  if (preference === 'gemini') return gemini;
  if (preference === 'openai_compatible') return openai;
  // Safe automatic detection: prefer dedicated GEMINI_API_KEY, then OPENAI_API_KEY, then deterministic local
  if (gemini.isAvailable(env)) return gemini;
  if (openai.isAvailable(env)) return openai;
  return local;
}

function getMissingKeyLabel(provider: StoryLlmProvider): string {
  if (provider instanceof OpenAiCompatibleLlmProvider) {
    return provider.config.apiKeyEnvVar;
  }
  return 'GEMINI_API_KEY or OPENAI_API_KEY';
}

export async function generateStoryConcepts(input: {
  topic: string;
  researchSummary?: string;
  controls: Partial<CreativeControls>;
  providerPreference?: StoryLlmProviderPreference;
  allowFallbackOnError?: boolean;
  env?: NodeJS.ProcessEnv;
}): Promise<{
  concepts: StoryConcept[];
  provider_id: string;
  provider_name: string;
  provider_mode: 'operational_local' | 'configured_unverified';
  is_ai_generated: boolean;
  fallback_used: boolean;
  provider_error: string | null;
}> {
  const env = input.env ?? process.env;
  const controls: CreativeControls = {
    genre: cleanStr(input.controls.genre, 80).toLowerCase() || 'mystery',
    tone: cleanStr(input.controls.tone, 40).toLowerCase() || 'tense',
    pacing: input.controls.pacing && ['slow-burn', 'balanced', 'fast-hook'].includes(input.controls.pacing)
      ? input.controls.pacing
      : 'balanced',
    audience: cleanStr(input.controls.audience, 120) || 'Short-form drama & thriller viewers',
    style: input.controls.style && ['faceless-thriller', 'intimate-drama', 'investigative-doc', 'campfire-suspense', 'twist-noir'].includes(input.controls.style)
      ? input.controls.style
      : 'faceless-thriller',
    targetDurationSeconds: Math.max(15, Math.min(180, Math.round(Number(input.controls.targetDurationSeconds) || 45))),
    aspectRatio: input.controls.aspectRatio === '16:9' || input.controls.aspectRatio === '1:1' ? input.controls.aspectRatio : '9:16',
    includeDialogue: input.controls.includeDialogue !== false,
    classification: input.controls.classification === 'documented_real' || input.controls.classification === 'inspired_by_real_events'
      ? input.controls.classification
      : 'fictional',
  };

  const provider = resolveStoryLlmProvider(input.providerPreference, env);
  if (!provider.isAiProvider) {
    const concepts = await provider.generateConcepts({ topic: input.topic, researchSummary: input.researchSummary, controls, env });
    return {
      concepts,
      provider_id: provider.id,
      provider_name: provider.name,
      provider_mode: 'operational_local',
      is_ai_generated: false,
      fallback_used: false,
      provider_error: null,
    };
  }

  try {
    if (!provider.isAvailable(env)) {
      throw new Error(`${provider.name} is not configured (missing ${getMissingKeyLabel(provider)}).`);
    }
    const concepts = await provider.generateConcepts({ topic: input.topic, researchSummary: input.researchSummary, controls, env });
    return {
      concepts,
      provider_id: provider.id,
      provider_name: provider.name,
      provider_mode: 'configured_unverified',
      is_ai_generated: true,
      fallback_used: false,
      provider_error: null,
    };
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : 'LLM concept generation failed.';
    const msg = redactSecretFromText(rawMsg, provider instanceof OpenAiCompatibleLlmProvider ? env[provider.config.apiKeyEnvVar] : undefined);
    if (input.allowFallbackOnError) {
      const local = new LocalDeterministicStoryProvider();
      const concepts = await local.generateConcepts({ topic: input.topic, researchSummary: input.researchSummary, controls });
      return {
        concepts: concepts.map((c) => ({
          ...c,
          generation_note: `Fallback used after LLM error (${msg}). Generated locally, NOT AI-generated.`,
        })),
        provider_id: local.id,
        provider_name: local.name,
        provider_mode: 'operational_local',
        is_ai_generated: false,
        fallback_used: true,
        provider_error: msg,
      };
    }
    throw new Error(msg);
  }
}

export async function generateNarrativeScriptWithProvider(input: {
  universe: StoryUniverseContext;
  controls: CreativeControls;
  providerPreference?: StoryLlmProviderPreference;
  allowFallbackOnError?: boolean;
  env?: NodeJS.ProcessEnv;
}): Promise<GeneratedScriptResult> {
  const env = input.env ?? process.env;
  const provider = resolveStoryLlmProvider(input.providerPreference, env);

  if (!provider.isAiProvider) {
    const draft = await provider.generateScript({ universe: input.universe, controls: input.controls, env });
    return {
      ...draft,
      provider_id: provider.id,
      provider_name: provider.name,
      provider_mode: 'operational_local',
      is_ai_generated: false,
      fallback_used: false,
      provider_error: null,
      generation_note:
        'Generated locally by deterministic spoken-word templates using your story universe and continuity data (no external AI LLM configured).',
    };
  }

  try {
    if (!provider.isAvailable(env)) {
      throw new Error(`${provider.name} is not configured (missing ${getMissingKeyLabel(provider)}).`);
    }
    const draft = await provider.generateScript({ universe: input.universe, controls: input.controls, env });
    return {
      ...draft,
      provider_id: provider.id,
      provider_name: provider.name,
      provider_mode: 'configured_unverified',
      is_ai_generated: true,
      fallback_used: false,
      provider_error: null,
      generation_note: `Generated via ${provider.name}. Review carefully for factual integrity and pacing before approval.`,
    };
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : 'LLM script generation failed.';
    const msg = redactSecretFromText(rawMsg, provider instanceof OpenAiCompatibleLlmProvider ? env[provider.config.apiKeyEnvVar] : undefined);
    if (input.allowFallbackOnError) {
      const local = new LocalDeterministicStoryProvider();
      const draft = await local.generateScript({ universe: input.universe, controls: input.controls });
      return {
        ...draft,
        provider_id: local.id,
        provider_name: local.name,
        provider_mode: 'operational_local',
        is_ai_generated: false,
        fallback_used: true,
        provider_error: msg,
        generation_note: `Fallback used after LLM error (${msg}). Generated locally, NOT AI-generated.`,
      };
    }
    throw new Error(msg);
  }
}
