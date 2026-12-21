import { randomUUID } from 'node:crypto';
import type { StoryUniverseContext } from './creativeEngine.js';
import type { ResearchDossier } from './dossier.js';
import { store } from './store.js';

export type StoryClassification =
  | 'fictional'
  | 'documented_real'
  | 'inspired_by_real_events';

export type StoryStructureType = 'standalone' | 'series';

export type StoryWorkflowStatus =
  | 'draft'
  | 'under_review'
  | 'approved'
  | 'archived';

export type StoryClaimCategory =
  | 'documented_fact'
  | 'interpretation'
  | 'hypothesis'
  | 'creative_addition';

export type StoryClaimVerificationStatus =
  | 'source_linked_requires_human_review'
  | 'flagged_unsupported'
  | 'not_applicable_creative';

export type StoryIntegrityStatus =
  | 'not_required_fictional'
  | 'needs_sources'
  | 'has_unsupported_claims'
  | 'source_linked_requires_human_review';

export const VALID_STORY_CLASSIFICATIONS: ReadonlySet<StoryClassification> = new Set([
  'fictional',
  'documented_real',
  'inspired_by_real_events',
]);

export const VALID_STRUCTURE_TYPES: ReadonlySet<StoryStructureType> = new Set([
  'standalone',
  'series',
]);

export const VALID_WORKFLOW_STATUSES: ReadonlySet<StoryWorkflowStatus> = new Set([
  'draft',
  'under_review',
  'approved',
  'archived',
]);

export const VALID_CLAIM_CATEGORIES: ReadonlySet<StoryClaimCategory> = new Set([
  'documented_fact',
  'interpretation',
  'hypothesis',
  'creative_addition',
]);

/**
 * Default suggested genres. Genre is intentionally an extensible string field
 * so new genres can be added without redesigning the schema or API.
 */
export const SUGGESTED_STORY_GENRES: readonly string[] = [
  'mystery',
  'suspense',
  'human-drama',
  'psychological-thriller',
  'betrayal',
  'ambition',
  'jealousy',
  'friendship',
  'family-secrets',
  'survival',
  'emotional',
  'documented-real-life',
  'inspired-by-real-events',
  'original-fiction',
  'behavioural-psychology',
  'historical-drama',
  'science-fiction',
];

export const ALLOWED_WORKFLOW_TRANSITIONS: Record<
  StoryWorkflowStatus,
  readonly StoryWorkflowStatus[]
> = {
  draft: ['under_review', 'archived'],
  under_review: ['draft', 'approved', 'archived'],
  approved: ['under_review', 'archived'],
  archived: ['draft'],
};

export interface StoryActor {
  userId: string;
  role: string;
}

export interface StoryTimelineEvent {
  id: string;
  date_or_period: string;
  event: string;
  impact: string | null;
}

export interface StoryWorldEvent {
  id: string;
  title: string;
  description: string;
  canonical: boolean;
}

export interface StoryBible {
  world_description: string;
  setting: string;
  rules_and_constraints: string[];
  themes: string[];
  timeline: StoryTimelineEvent[];
  important_events: StoryWorldEvent[];
  continuity_notes: string[];
}

export interface CharacterRelationship {
  target_character_id: string;
  relation_type: string;
  description: string;
}

export interface CharacterEvent {
  id: string;
  episode_id: string | null;
  summary: string;
  state_change: string | null;
  created_at: string;
}

export interface CharacterDevelopmentNote {
  id: string;
  episode_id: string | null;
  note: string;
  created_at: string;
}

export interface StoryCharacter {
  id: string;
  name: string;
  description: string;
  visual_appearance?: string;
  personality_traits: string[];
  motivations: string[];
  goals: string[];
  relationships: CharacterRelationship[];
  history: string;
  important_events: CharacterEvent[];
  development_over_time: CharacterDevelopmentNote[];
  continuity_constraints: string[];
  is_fictionalized: boolean;
  created_at: string;
  updated_at: string;
}

export interface StoryArc {
  id: string;
  title: string;
  summary: string;
  episode_ids: string[];
}

export interface SeriesMetadata {
  series_title: string;
  arc_summary: string;
  story_arcs: StoryArc[];
}

export interface ContinuityReference {
  id: string;
  target_type: 'episode' | 'character' | 'world_event';
  target_id: string;
  note: string;
}

export interface StoryEpisode {
  id: string;
  episode_number: number;
  title: string;
  arc_id: string | null;
  summary: string;
  previous_episode_id: string | null;
  next_episode_id: string | null;
  unresolved_plot_points: string[];
  character_ids: string[];
  continuity_references: ContinuityReference[];
  created_at: string;
  updated_at: string;
}

export interface StoryBrief {
  premise: string;
  audience_promise: string;
  opening_hook: string;
  main_character_ids: string[];
  central_conflict: string;
  stakes: string;
  escalation: string;
  major_revelations_or_twists: string;
  ending_and_payoff: string;
  unresolved_questions_or_cliffhangers: string;
  intended_duration_seconds: number;
  classification: StoryClassification;
  research_reference_ids: string[];
}

export interface LinkedDossierSummary {
  dossier_id: string;
  content_id: string;
  topic: string;
  topic_profile_id: string;
  review_status: ResearchDossier['review_status'];
  evidence_quality_rating: ResearchDossier['evidence_quality_rating'];
  available_reference_ids: string[];
  linked_at: string;
}

export interface StoryFactualClaim {
  id: string;
  claim_text: string;
  claim_category: StoryClaimCategory;
  dossier_id: string | null;
  reference_ids: string[];
  verification_status: StoryClaimVerificationStatus;
  reason: string;
}

export interface StoryFactualIntegritySummary {
  requires_research_citations: boolean;
  linked_dossiers_count: number;
  documented_claims_count: number;
  interpretations_or_hypotheses_count: number;
  creative_additions_count: number;
  unsupported_factual_claims_count: number;
  all_documented_claims_have_valid_sources: boolean;
  source_links_prove_truth: false;
  requires_human_verification: boolean;
  integrity_status: StoryIntegrityStatus;
}

export interface StoryResearchIntegration {
  linked_dossier_ids: string[];
  linked_dossiers: LinkedDossierSummary[];
  factual_claims: StoryFactualClaim[];
  documented_inspiration: string;
  fictionalized_elements: string[];
  factual_integrity_summary: StoryFactualIntegritySummary;
}

export interface StoryReviewEntry {
  id: string;
  from_status: StoryWorkflowStatus;
  to_status: StoryWorkflowStatus;
  notes: string | null;
  actor: StoryActor;
  timestamp: string;
  content_revision: number;
}

/**
 * Extensible, database-ready StoryProject model.
 * Future Postgres/Supabase storage maps cleanly to `story_projects`
 * (with normalized child tables or JSONB columns for bible/characters/episodes/brief).
 */
export interface StoryProject {
  id: string;
  title: string;
  description: string;
  genre: string;
  tags: string[];
  classification: StoryClassification;
  structure_type: StoryStructureType;
  intended_audience: string;
  intended_platform: string;
  video_format: string;
  target_duration_seconds: number;
  workflow_status: StoryWorkflowStatus;
  content_revision: number;
  approved_revision: number | null;
  approval_invalidated_at: string | null;
  approval_invalidation_reason: string | null;
  script_production_eligible: boolean;
  story_bible: StoryBible;
  characters: StoryCharacter[];
  series_info: SeriesMetadata | null;
  episodes: StoryEpisode[];
  brief: StoryBrief;
  research_integration: StoryResearchIntegration;
  review_history: StoryReviewEntry[];
  created_by: StoryActor | null;
  approved_by: StoryActor | null;
  approved_at: string | null;
  created_at: string;
  updated_at: string;
}

export class StoryError extends Error {
  statusCode: number;

  constructor(message: string, statusCode = 400) {
    super(message);
    this.name = 'StoryError';
    this.statusCode = statusCode;
  }
}

function cleanString(value: unknown, maxLen = 2000): string {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, maxLen);
}

function cleanStringArray(value: unknown, maxItems = 50, maxLen = 300): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string') continue;
    const cleaned = item.trim().slice(0, maxLen);
    if (!cleaned || seen.has(cleaned.toLowerCase())) continue;
    seen.add(cleaned.toLowerCase());
    out.push(cleaned);
    if (out.length >= maxItems) break;
  }
  return out;
}

function normalizeDuration(value: unknown, fallback = 60): number {
  const num = Number(value);
  if (!Number.isFinite(num) || num <= 0) return fallback;
  return Math.max(5, Math.min(3600, Math.round(num)));
}

function createEmptyBible(): StoryBible {
  return {
    world_description: '',
    setting: '',
    rules_and_constraints: [],
    themes: [],
    timeline: [],
    important_events: [],
    continuity_notes: [],
  };
}

function createEmptyBrief(
  classification: StoryClassification,
  durationSeconds: number,
): StoryBrief {
  return {
    premise: '',
    audience_promise: '',
    opening_hook: '',
    main_character_ids: [],
    central_conflict: '',
    stakes: '',
    escalation: '',
    major_revelations_or_twists: '',
    ending_and_payoff: '',
    unresolved_questions_or_cliffhangers: '',
    intended_duration_seconds: durationSeconds,
    classification,
    research_reference_ids: [],
  };
}

function computeFactualIntegrity(
  classification: StoryClassification,
  linkedDossiers: LinkedDossierSummary[],
  claims: StoryFactualClaim[],
): StoryFactualIntegritySummary {
  const documentedClaims = claims.filter((c) => c.claim_category === 'documented_fact');
  const interpretations = claims.filter(
    (c) => c.claim_category === 'interpretation' || c.claim_category === 'hypothesis',
  );
  const creativeAdditions = claims.filter((c) => c.claim_category === 'creative_addition');
  const unsupported = claims.filter((c) => c.verification_status === 'flagged_unsupported');

  const requiresCitations = classification === 'documented_real';
  const allDocumentedHaveSources = documentedClaims.every(
    (c) => c.verification_status === 'source_linked_requires_human_review',
  );

  let integrityStatus: StoryIntegrityStatus;
  if (classification === 'fictional' && unsupported.length === 0) {
    integrityStatus = 'not_required_fictional';
  } else if (unsupported.length > 0) {
    integrityStatus = 'has_unsupported_claims';
  } else if (
    classification === 'documented_real' &&
    linkedDossiers.length === 0
  ) {
    integrityStatus = 'needs_sources';
  } else {
    integrityStatus = 'source_linked_requires_human_review';
  }

  return {
    requires_research_citations: requiresCitations,
    linked_dossiers_count: linkedDossiers.length,
    documented_claims_count: documentedClaims.length,
    interpretations_or_hypotheses_count: interpretations.length,
    creative_additions_count: creativeAdditions.length,
    unsupported_factual_claims_count: unsupported.length,
    all_documented_claims_have_valid_sources: allDocumentedHaveSources,
    source_links_prove_truth: false,
    requires_human_verification:
      classification !== 'fictional' || documentedClaims.length > 0 || interpretations.length > 0,
    integrity_status: integrityStatus,
  };
}

function computeScriptProductionEligible(story: {
  workflow_status: StoryWorkflowStatus;
  content_revision: number;
  approved_revision: number | null;
  classification: StoryClassification;
  research_integration: StoryResearchIntegration;
}): boolean {
  if (story.workflow_status !== 'approved') return false;
  if (story.approved_revision === null || story.approved_revision !== story.content_revision) {
    return false;
  }

  const summary = story.research_integration.factual_integrity_summary;
  // Any unresolved unsupported factual claim blocks production eligibility across all classifications.
  if (summary.unsupported_factual_claims_count > 0) {
    return false;
  }

  // Documented real-life stories must have linked research dossiers and valid sources for documented claims.
  if (story.classification === 'documented_real') {
    if (summary.linked_dossiers_count === 0) return false;
    if (!summary.all_documented_claims_have_valid_sources) return false;
  }

  // Inspired-by-real-events stories allow creative additions, but any declared documented claims must have valid sources.
  if (story.classification === 'inspired_by_real_events') {
    if (!summary.all_documented_claims_have_valid_sources) return false;
  }

  return true;
}

function recordContentRevisionAndInvalidateApproval(
  story: StoryProject,
  reason: string,
  now: string,
): void {
  const prevApprovedRevision = story.approved_revision;
  story.content_revision += 1;

  if (story.workflow_status === 'approved') {
    story.workflow_status = 'under_review';
    story.approved_by = null;
    story.approved_at = null;
    story.approved_revision = null;
    story.approval_invalidated_at = now;
    story.approval_invalidation_reason = reason;
    story.review_history.push({
      id: `rev-${randomUUID()}`,
      from_status: 'approved',
      to_status: 'under_review',
      notes: `Approval for revision v${prevApprovedRevision ?? story.content_revision - 1} invalidated: ${reason}`,
      actor: { userId: 'system', role: 'SYSTEM' },
      timestamp: now,
      content_revision: story.content_revision,
    });
  }
}

function recomputeEpisodeLinks(episodes: StoryEpisode[]): StoryEpisode[] {
  const sorted = [...episodes].sort((a, b) => a.episode_number - b.episode_number);
  return sorted.map((ep, idx) => ({
    ...ep,
    previous_episode_id: idx > 0 ? sorted[idx - 1].id : null,
    next_episode_id: idx < sorted.length - 1 ? sorted[idx + 1].id : null,
  }));
}

function evaluateStoryClaim(
  classification: StoryClassification,
  linkedDossiers: LinkedDossierSummary[],
  input: {
    id?: string;
    claim_text: string;
    claim_category: StoryClaimCategory;
    dossier_id?: string | null;
    reference_ids?: string[];
  },
): StoryFactualClaim {
  const claimId = input.id?.trim() || `claim-${randomUUID()}`;
  const text = cleanString(input.claim_text, 1000);
  const category = input.claim_category;
  const dossierId = input.dossier_id?.trim() || null;
  const refIds = cleanStringArray(input.reference_ids ?? [], 20, 40);

  if (category === 'creative_addition') {
    if (classification === 'documented_real') {
      return {
        id: claimId,
        claim_text: text,
        claim_category: category,
        dossier_id: null,
        reference_ids: [],
        verification_status: 'flagged_unsupported',
        reason:
          'Creative/invented additions cannot be presented inside a strictly documented real-life story. Reclassify as "inspired_by_real_events" or remove.',
      };
    }
    return {
      id: claimId,
      claim_text: text,
      claim_category: category,
      dossier_id: null,
      reference_ids: [],
      verification_status: 'not_applicable_creative',
      reason:
        classification === 'fictional'
          ? 'Fictional creative element; research citations are not required.'
          : 'Explicitly separated fictionalized detail within an inspired-by-real-events story.',
    };
  }

  if (category === 'documented_fact') {
    if (!dossierId) {
      return {
        id: claimId,
        claim_text: text,
        claim_category: category,
        dossier_id: null,
        reference_ids: refIds,
        verification_status: 'flagged_unsupported',
        reason:
          'Documented factual claim has no linked research dossier. Unsupported factual claims cannot be treated as verified.',
      };
    }
    const dossier = linkedDossiers.find((d) => d.dossier_id === dossierId);
    if (!dossier) {
      return {
        id: claimId,
        claim_text: text,
        claim_category: category,
        dossier_id: dossierId,
        reference_ids: refIds,
        verification_status: 'flagged_unsupported',
        reason: `Referenced dossier "${dossierId}" is not linked to this story.`,
      };
    }
    if (refIds.length === 0) {
      return {
        id: claimId,
        claim_text: text,
        claim_category: category,
        dossier_id: dossierId,
        reference_ids: [],
        verification_status: 'flagged_unsupported',
        reason:
          'Documented factual claim must reference at least one source reference_id from the linked dossier.',
      };
    }
    const missingRefs = refIds.filter(
      (rid) => !dossier.available_reference_ids.includes(rid),
    );
    if (missingRefs.length > 0) {
      return {
        id: claimId,
        claim_text: text,
        claim_category: category,
        dossier_id: dossierId,
        reference_ids: refIds,
        verification_status: 'flagged_unsupported',
        reason: `Referenced source ID(s) do not exist in dossier "${dossierId}": ${missingRefs.join(', ')}.`,
      };
    }
    return {
      id: claimId,
      claim_text: text,
      claim_category: category,
      dossier_id: dossierId,
      reference_ids: refIds,
      verification_status: 'source_linked_requires_human_review',
      reason:
        'Linked to existing research dossier source reference(s). Source link is traceable, but factual accuracy still requires human verification.',
    };
  }

  // interpretation or hypothesis
  if (dossierId) {
    const dossier = linkedDossiers.find((d) => d.dossier_id === dossierId);
    if (!dossier) {
      return {
        id: claimId,
        claim_text: text,
        claim_category: category,
        dossier_id: dossierId,
        reference_ids: refIds,
        verification_status: 'flagged_unsupported',
        reason: `Referenced dossier "${dossierId}" is not linked to this story.`,
      };
    }
    const missingRefs = refIds.filter(
      (rid) => !dossier.available_reference_ids.includes(rid),
    );
    if (missingRefs.length > 0) {
      return {
        id: claimId,
        claim_text: text,
        claim_category: category,
        dossier_id: dossierId,
        reference_ids: refIds,
        verification_status: 'flagged_unsupported',
        reason: `Referenced source ID(s) do not exist in dossier "${dossierId}": ${missingRefs.join(', ')}.`,
      };
    }
  }

  return {
    id: claimId,
    claim_text: text,
    claim_category: category,
    dossier_id: dossierId,
    reference_ids: refIds,
    verification_status: 'source_linked_requires_human_review',
    reason:
      'Explicitly marked as an interpretation or hypothesis — NOT a documented fact. Requires human review.',
  };
}

function refreshStoryDerivedFields(story: StoryProject): StoryProject {
  story.brief.classification = story.classification;
  story.episodes = recomputeEpisodeLinks(story.episodes);
  story.research_integration.factual_claims = story.research_integration.factual_claims.map(
    (claim) =>
      evaluateStoryClaim(story.classification, story.research_integration.linked_dossiers, claim),
  );
  story.research_integration.factual_integrity_summary = computeFactualIntegrity(
    story.classification,
    story.research_integration.linked_dossiers,
    story.research_integration.factual_claims,
  );
  story.script_production_eligible = computeScriptProductionEligible(story);
  return story;
}

export function buildContinuityReport(story: StoryProject): {
  issues: string[];
  warnings: string[];
  character_episode_map: Record<string, string[]>;
} {
  const issues: string[] = [];
  const warnings: string[] = [];
  const characterIds = new Set(story.characters.map((c) => c.id));
  const episodeIds = new Set(story.episodes.map((e) => e.id));
  const worldEventIds = new Set(story.story_bible.important_events.map((w) => w.id));
  const characterEpisodeMap: Record<string, string[]> = {};

  for (const ch of story.characters) {
    characterEpisodeMap[ch.id] = [];
    for (const rel of ch.relationships) {
      if (!characterIds.has(rel.target_character_id)) {
        issues.push(
          `Character "${ch.name}" (${ch.id}) references unknown related character "${rel.target_character_id}".`,
        );
      }
    }
  }

  for (const ep of story.episodes) {
    for (const cid of ep.character_ids) {
      if (!characterIds.has(cid)) {
        issues.push(`Episode ${ep.episode_number} ("${ep.title}") references unknown character "${cid}".`);
      } else {
        characterEpisodeMap[cid] = [...(characterEpisodeMap[cid] ?? []), ep.id];
      }
    }
    for (const ref of ep.continuity_references) {
      if (ref.target_type === 'episode' && !episodeIds.has(ref.target_id)) {
        issues.push(
          `Episode ${ep.episode_number} has continuity reference to missing episode "${ref.target_id}".`,
        );
      } else if (ref.target_type === 'character' && !characterIds.has(ref.target_id)) {
        issues.push(
          `Episode ${ep.episode_number} has continuity reference to missing character "${ref.target_id}".`,
        );
      } else if (ref.target_type === 'world_event' && !worldEventIds.has(ref.target_id)) {
        issues.push(
          `Episode ${ep.episode_number} has continuity reference to missing world event "${ref.target_id}".`,
        );
      }
    }
  }

  for (const ch of story.characters) {
    const appearedCount = (characterEpisodeMap[ch.id] ?? []).length;
    if (appearedCount >= 2 && !ch.visual_appearance?.trim()) {
      warnings.push(
        `Recurring character "${ch.name}" appears in ${appearedCount} episodes without a visual_appearance note for consistent scene styling.`,
      );
    }
  }

  return { issues, warnings, character_episode_map: characterEpisodeMap };
}

export function buildStoryUniverseContext(
  story: StoryProject,
  episodeId: string | null = null,
): StoryUniverseContext {
  const episode = episodeId
    ? story.episodes.find((e) => e.id === episodeId) ?? null
    : story.episodes[0] ?? null;
  const previousEpisode = episode?.previous_episode_id
    ? story.episodes.find((e) => e.id === episode.previous_episode_id) ?? null
    : episode
      ? story.episodes
          .filter((e) => e.episode_number < episode.episode_number)
          .sort((a, b) => b.episode_number - a.episode_number)[0] ?? null
      : null;

  const charNameById = new Map(story.characters.map((c) => [c.id, c.name]));
  const docRefs = story.research_integration.factual_claims
    .filter((c) => c.verification_status === 'source_linked_requires_human_review')
    .flatMap((c) => c.reference_ids)
    .filter((v, i, a) => a.indexOf(v) === i);

  return {
    story_id: story.id,
    title: story.title,
    description: story.description,
    genre: story.genre,
    classification: story.classification,
    structure_type: story.structure_type,
    setting: story.story_bible.setting,
    world_description: story.story_bible.world_description,
    rules_and_constraints: story.story_bible.rules_and_constraints,
    themes: story.story_bible.themes,
    characters: story.characters.map((c) => ({
      id: c.id,
      name: c.name,
      description: c.description,
      visual_appearance: c.visual_appearance ?? '',
      personality_traits: c.personality_traits,
      motivations: c.motivations,
      goals: c.goals,
      history: c.history,
      relationships: c.relationships.map((r) => ({
        target_name: charNameById.get(r.target_character_id) ?? r.target_character_id,
        relation_type: r.relation_type,
        description: r.description,
      })),
      development_notes: c.development_over_time.map((d) => d.note),
      is_fictionalized: c.is_fictionalized,
    })),
    episode: episode
      ? {
          id: episode.id,
          episode_number: episode.episode_number,
          title: episode.title,
          summary: episode.summary,
          unresolved_plot_points: episode.unresolved_plot_points,
        }
      : null,
    previous_episode: previousEpisode
      ? {
          id: previousEpisode.id,
          episode_number: previousEpisode.episode_number,
          title: previousEpisode.title,
          summary: previousEpisode.summary,
          unresolved_plot_points: previousEpisode.unresolved_plot_points,
        }
      : null,
    brief: {
      premise: story.brief.premise,
      opening_hook: story.brief.opening_hook,
      central_conflict: story.brief.central_conflict,
      stakes: story.brief.stakes,
      escalation: story.brief.escalation,
      major_revelations_or_twists: story.brief.major_revelations_or_twists,
      ending_and_payoff: story.brief.ending_and_payoff,
      unresolved_questions_or_cliffhangers: story.brief.unresolved_questions_or_cliffhangers,
    },
    linked_source_refs: docRefs,
    linked_claim_texts: story.research_integration.factual_claims
      .filter((c) => c.claim_category === 'documented_fact' && c.verification_status === 'source_linked_requires_human_review')
      .map((c) => c.claim_text),
  };
}

export async function listStoryProjects(filters?: {
  classification?: string;
  workflowStatus?: string;
  genre?: string;
  structureType?: string;
}): Promise<StoryProject[]> {
  let stories = await store.listStories();

  if (filters?.classification && VALID_STORY_CLASSIFICATIONS.has(filters.classification as StoryClassification)) {
    stories = stories.filter((s) => s.classification === filters.classification);
  }
  if (filters?.workflowStatus && VALID_WORKFLOW_STATUSES.has(filters.workflowStatus as StoryWorkflowStatus)) {
    stories = stories.filter((s) => s.workflow_status === filters.workflowStatus);
  }
  if (filters?.structureType && VALID_STRUCTURE_TYPES.has(filters.structureType as StoryStructureType)) {
    stories = stories.filter((s) => s.structure_type === filters.structureType);
  }
  if (filters?.genre && filters.genre.trim()) {
    const g = filters.genre.trim().toLowerCase();
    stories = stories.filter((s) => s.genre.toLowerCase() === g);
  }

  return stories;
}

export async function getStoryProject(storyId: string): Promise<StoryProject> {
  const found = await store.getStory(storyId);
  if (!found) {
    throw new StoryError('Story project not found.', 404);
  }
  return found;
}

export interface CreateStoryInput {
  title: unknown;
  description?: unknown;
  genre?: unknown;
  tags?: unknown;
  classification?: unknown;
  structureType?: unknown;
  intendedAudience?: unknown;
  intendedPlatform?: unknown;
  videoFormat?: unknown;
  targetDurationSeconds?: unknown;
  seriesTitle?: unknown;
  arcSummary?: unknown;
  brief?: Partial<Record<keyof StoryBrief, unknown>>;
  documentedInspiration?: unknown;
  fictionalizedElements?: unknown;
  actor?: StoryActor | null;
}

export async function createStoryProject(input: CreateStoryInput): Promise<StoryProject> {
  const title = cleanString(input.title, 200);
  if (!title) {
    throw new StoryError('Story title is required.', 400);
  }

  const genre = cleanString(input.genre, 80).toLowerCase() || 'original-fiction';
  const rawClassification =
    typeof input.classification === 'string' ? input.classification.trim() : 'fictional';
  if (!VALID_STORY_CLASSIFICATIONS.has(rawClassification as StoryClassification)) {
    throw new StoryError(
      'Invalid story classification. Expected "fictional", "documented_real", or "inspired_by_real_events".',
      400,
    );
  }
  const classification = rawClassification as StoryClassification;

  const rawStructure =
    typeof input.structureType === 'string' ? input.structureType.trim() : 'standalone';
  if (!VALID_STRUCTURE_TYPES.has(rawStructure as StoryStructureType)) {
    throw new StoryError('Invalid structureType. Expected "standalone" or "series".', 400);
  }
  const structureType = rawStructure as StoryStructureType;

  const targetDurationSeconds = normalizeDuration(input.targetDurationSeconds, 60);
  const now = new Date().toISOString();

  const briefInput = input.brief ?? {};
  const brief: StoryBrief = {
    ...createEmptyBrief(classification, targetDurationSeconds),
    premise: cleanString(briefInput.premise, 1500),
    audience_promise: cleanString(briefInput.audience_promise, 800),
    opening_hook: cleanString(briefInput.opening_hook, 600),
    main_character_ids: cleanStringArray(briefInput.main_character_ids, 20, 100),
    central_conflict: cleanString(briefInput.central_conflict, 1000),
    stakes: cleanString(briefInput.stakes, 1000),
    escalation: cleanString(briefInput.escalation, 1200),
    major_revelations_or_twists: cleanString(briefInput.major_revelations_or_twists, 1200),
    ending_and_payoff: cleanString(briefInput.ending_and_payoff, 1000),
    unresolved_questions_or_cliffhangers: cleanString(
      briefInput.unresolved_questions_or_cliffhangers,
      1000,
    ),
    intended_duration_seconds: normalizeDuration(
      briefInput.intended_duration_seconds,
      targetDurationSeconds,
    ),
    classification,
    research_reference_ids: cleanStringArray(briefInput.research_reference_ids, 30, 80),
  };

  const story: StoryProject = {
    id: `story-${randomUUID()}`,
    title,
    description: cleanString(input.description, 2000),
    genre,
    tags: cleanStringArray(input.tags, 20, 50),
    classification,
    structure_type: structureType,
    intended_audience: cleanString(input.intendedAudience, 200) || 'General audience',
    intended_platform: cleanString(input.intendedPlatform, 100) || 'YouTube Shorts',
    video_format: cleanString(input.videoFormat, 100) || 'vertical-9:16',
    target_duration_seconds: targetDurationSeconds,
    workflow_status: 'draft',
    content_revision: 1,
    approved_revision: null,
    approval_invalidated_at: null,
    approval_invalidation_reason: null,
    script_production_eligible: false,
    story_bible: createEmptyBible(),
    characters: [],
    series_info:
      structureType === 'series'
        ? {
            series_title: cleanString(input.seriesTitle, 200) || title,
            arc_summary: cleanString(input.arcSummary, 1500),
            story_arcs: [],
          }
        : null,
    episodes: [],
    brief,
    research_integration: {
      linked_dossier_ids: [],
      linked_dossiers: [],
      factual_claims: [],
      documented_inspiration: cleanString(input.documentedInspiration, 1500),
      fictionalized_elements: cleanStringArray(input.fictionalizedElements, 30, 300),
      factual_integrity_summary: computeFactualIntegrity(classification, [], []),
    },
    review_history: [],
    created_by: input.actor ? { userId: input.actor.userId, role: input.actor.role } : null,
    approved_by: null,
    approved_at: null,
    created_at: now,
    updated_at: now,
  };

  refreshStoryDerivedFields(story);
  return store.saveStory(story);
}

export async function updateStoryProject(
  storyId: string,
  updates: Record<string, unknown>,
): Promise<StoryProject> {
  const story = await getStoryProject(storyId);

  if (updates.title !== undefined) {
    const nextTitle = cleanString(updates.title, 200);
    if (!nextTitle) throw new StoryError('Story title cannot be empty.', 400);
    story.title = nextTitle;
  }
  if (updates.description !== undefined) {
    story.description = cleanString(updates.description, 2000);
  }
  if (updates.genre !== undefined) {
    const nextGenre = cleanString(updates.genre, 80).toLowerCase();
    if (!nextGenre) throw new StoryError('Genre cannot be empty.', 400);
    story.genre = nextGenre;
  }
  if (updates.tags !== undefined) {
    story.tags = cleanStringArray(updates.tags, 20, 50);
  }
  if (updates.classification !== undefined) {
    const nextClass = String(updates.classification).trim();
    if (!VALID_STORY_CLASSIFICATIONS.has(nextClass as StoryClassification)) {
      throw new StoryError(
        'Invalid story classification. Expected "fictional", "documented_real", or "inspired_by_real_events".',
        400,
      );
    }
    story.classification = nextClass as StoryClassification;
  }
  if (updates.structureType !== undefined) {
    const nextStruct = String(updates.structureType).trim();
    if (!VALID_STRUCTURE_TYPES.has(nextStruct as StoryStructureType)) {
      throw new StoryError('Invalid structureType. Expected "standalone" or "series".', 400);
    }
    story.structure_type = nextStruct as StoryStructureType;
    if (story.structure_type === 'series' && !story.series_info) {
      story.series_info = {
        series_title: story.title,
        arc_summary: '',
        story_arcs: [],
      };
    } else if (story.structure_type === 'standalone') {
      story.series_info = null;
    }
  }
  if (updates.intendedAudience !== undefined) {
    story.intended_audience = cleanString(updates.intendedAudience, 200);
  }
  if (updates.intendedPlatform !== undefined) {
    story.intended_platform = cleanString(updates.intendedPlatform, 100);
  }
  if (updates.videoFormat !== undefined) {
    story.video_format = cleanString(updates.videoFormat, 100);
  }
  if (updates.targetDurationSeconds !== undefined) {
    story.target_duration_seconds = normalizeDuration(
      updates.targetDurationSeconds,
      story.target_duration_seconds,
    );
  }
  if (updates.seriesInfo && typeof updates.seriesInfo === 'object' && story.structure_type === 'series') {
    const si = updates.seriesInfo as Record<string, unknown>;
    const arcs: StoryArc[] = Array.isArray(si.story_arcs)
      ? si.story_arcs
          .filter((a): a is Record<string, unknown> => Boolean(a && typeof a === 'object'))
          .map((a) => ({
            id: cleanString(a.id, 80) || `arc-${randomUUID()}`,
            title: cleanString(a.title, 200) || 'Untitled Arc',
            summary: cleanString(a.summary, 1000),
            episode_ids: cleanStringArray(a.episode_ids, 50, 80),
          }))
      : (story.series_info?.story_arcs ?? []);
    story.series_info = {
      series_title: cleanString(si.series_title, 200) || story.series_info?.series_title || story.title,
      arc_summary:
        si.arc_summary !== undefined
          ? cleanString(si.arc_summary, 1500)
          : (story.series_info?.arc_summary ?? ''),
      story_arcs: arcs,
    };
  }
  if (updates.brief && typeof updates.brief === 'object') {
    const b = updates.brief as Record<string, unknown>;
    story.brief = {
      ...story.brief,
      ...(b.premise !== undefined ? { premise: cleanString(b.premise, 1500) } : {}),
      ...(b.audience_promise !== undefined
        ? { audience_promise: cleanString(b.audience_promise, 800) }
        : {}),
      ...(b.opening_hook !== undefined
        ? { opening_hook: cleanString(b.opening_hook, 600) }
        : {}),
      ...(b.main_character_ids !== undefined
        ? { main_character_ids: cleanStringArray(b.main_character_ids, 20, 100) }
        : {}),
      ...(b.central_conflict !== undefined
        ? { central_conflict: cleanString(b.central_conflict, 1000) }
        : {}),
      ...(b.stakes !== undefined ? { stakes: cleanString(b.stakes, 1000) } : {}),
      ...(b.escalation !== undefined ? { escalation: cleanString(b.escalation, 1200) } : {}),
      ...(b.major_revelations_or_twists !== undefined
        ? { major_revelations_or_twists: cleanString(b.major_revelations_or_twists, 1200) }
        : {}),
      ...(b.ending_and_payoff !== undefined
        ? { ending_and_payoff: cleanString(b.ending_and_payoff, 1000) }
        : {}),
      ...(b.unresolved_questions_or_cliffhangers !== undefined
        ? {
            unresolved_questions_or_cliffhangers: cleanString(
              b.unresolved_questions_or_cliffhangers,
              1000,
            ),
          }
        : {}),
      ...(b.intended_duration_seconds !== undefined
        ? {
            intended_duration_seconds: normalizeDuration(
              b.intended_duration_seconds,
              story.brief.intended_duration_seconds,
            ),
          }
        : {}),
      ...(b.research_reference_ids !== undefined
        ? { research_reference_ids: cleanStringArray(b.research_reference_ids, 30, 80) }
        : {}),
      classification: story.classification,
    };
  }
  if (updates.documentedInspiration !== undefined) {
    story.research_integration.documented_inspiration = cleanString(
      updates.documentedInspiration,
      1500,
    );
  }
  if (updates.fictionalizedElements !== undefined) {
    story.research_integration.fictionalized_elements = cleanStringArray(
      updates.fictionalizedElements,
      30,
      300,
    );
  }

  const now = new Date().toISOString();
  recordContentRevisionAndInvalidateApproval(
    story,
    'Story details, brief, classification, or structure updated.',
    now,
  );
  story.updated_at = now;
  refreshStoryDerivedFields(story);
  return store.saveStory(story);
}

export async function updateStoryBible(
  storyId: string,
  input: Record<string, unknown>,
): Promise<StoryProject> {
  const story = await getStoryProject(storyId);

  const timeline: StoryTimelineEvent[] = Array.isArray(input.timeline)
    ? input.timeline
        .filter((t): t is Record<string, unknown> => Boolean(t && typeof t === 'object'))
        .map((t) => ({
          id: cleanString(t.id, 80) || `tl-${randomUUID()}`,
          date_or_period: cleanString(t.date_or_period, 120),
          event: cleanString(t.event, 600),
          impact: cleanString(t.impact, 400) || null,
        }))
        .filter((t) => Boolean(t.event))
    : story.story_bible.timeline;

  const importantEvents: StoryWorldEvent[] = Array.isArray(input.important_events)
    ? input.important_events
        .filter((e): e is Record<string, unknown> => Boolean(e && typeof e === 'object'))
        .map((e) => ({
          id: cleanString(e.id, 80) || `wev-${randomUUID()}`,
          title: cleanString(e.title, 200),
          description: cleanString(e.description, 1000),
          canonical: typeof e.canonical === 'boolean' ? e.canonical : true,
        }))
        .filter((e) => Boolean(e.title))
    : story.story_bible.important_events;

  story.story_bible = {
    world_description:
      input.world_description !== undefined
        ? cleanString(input.world_description, 3000)
        : story.story_bible.world_description,
    setting:
      input.setting !== undefined
        ? cleanString(input.setting, 1000)
        : story.story_bible.setting,
    rules_and_constraints:
      input.rules_and_constraints !== undefined
        ? cleanStringArray(input.rules_and_constraints, 40, 400)
        : story.story_bible.rules_and_constraints,
    themes:
      input.themes !== undefined
        ? cleanStringArray(input.themes, 30, 120)
        : story.story_bible.themes,
    timeline,
    important_events: importantEvents,
    continuity_notes:
      input.continuity_notes !== undefined
        ? cleanStringArray(input.continuity_notes, 50, 500)
        : story.story_bible.continuity_notes,
  };

  const now = new Date().toISOString();
  recordContentRevisionAndInvalidateApproval(story, 'Story bible updated.', now);
  story.updated_at = now;
  refreshStoryDerivedFields(story);
  return store.saveStory(story);
}

export async function addOrUpdateCharacter(
  storyId: string,
  input: Record<string, unknown>,
  existingCharacterId?: string,
): Promise<{ story: StoryProject; character: StoryCharacter }> {
  const story = await getStoryProject(storyId);
  const name = cleanString(input.name, 160);
  const existingIdx = existingCharacterId
    ? story.characters.findIndex((c) => c.id === existingCharacterId)
    : -1;

  if (existingCharacterId && existingIdx === -1) {
    throw new StoryError('Character not found in this story.', 404);
  }
  if (!existingCharacterId && !name) {
    throw new StoryError('Character name is required.', 400);
  }

  const now = new Date().toISOString();
  const base: StoryCharacter =
    existingIdx >= 0
      ? story.characters[existingIdx]
      : {
          id: `char-${randomUUID()}`,
          name,
          description: '',
          visual_appearance: '',
          personality_traits: [],
          motivations: [],
          goals: [],
          relationships: [],
          history: '',
          important_events: [],
          development_over_time: [],
          continuity_constraints: [],
          is_fictionalized: story.classification === 'fictional',
          created_at: now,
          updated_at: now,
        };

  if (name) base.name = name;
  if (input.description !== undefined) base.description = cleanString(input.description, 1500);
  if (input.visual_appearance !== undefined) {
    base.visual_appearance = cleanString(input.visual_appearance, 600);
  }
  if (input.personality_traits !== undefined) {
    base.personality_traits = cleanStringArray(input.personality_traits, 20, 80);
  }
  if (input.motivations !== undefined) {
    base.motivations = cleanStringArray(input.motivations, 20, 200);
  }
  if (input.goals !== undefined) {
    base.goals = cleanStringArray(input.goals, 20, 200);
  }
  if (input.history !== undefined) {
    base.history = cleanString(input.history, 2000);
  }
  if (input.continuity_constraints !== undefined) {
    base.continuity_constraints = cleanStringArray(input.continuity_constraints, 30, 300);
  }
  if (typeof input.is_fictionalized === 'boolean') {
    if (story.classification === 'documented_real' && input.is_fictionalized) {
      throw new StoryError(
        'Cannot mark a character as fictionalized inside a strictly documented_real story. Reclassify as "inspired_by_real_events" instead.',
        400,
      );
    }
    base.is_fictionalized = input.is_fictionalized;
  }
  if (Array.isArray(input.relationships)) {
    const rels: CharacterRelationship[] = [];
    for (const raw of input.relationships) {
      if (!raw || typeof raw !== 'object') continue;
      const r = raw as Record<string, unknown>;
      const targetId = cleanString(r.target_character_id, 100);
      if (!targetId) continue;
      if (targetId === base.id) {
        throw new StoryError('A character cannot have a relationship with themselves.', 400);
      }
      if (!story.characters.some((c) => c.id === targetId)) {
        throw new StoryError(`Related character "${targetId}" does not exist in this story.`, 400);
      }
      rels.push({
        target_character_id: targetId,
        relation_type: cleanString(r.relation_type, 80) || 'connected',
        description: cleanString(r.description, 400),
      });
    }
    base.relationships = rels;
  }
  if (Array.isArray(input.important_events)) {
    base.important_events = input.important_events
      .filter((e): e is Record<string, unknown> => Boolean(e && typeof e === 'object'))
      .map((e) => ({
        id: cleanString(e.id, 80) || `cev-${randomUUID()}`,
        episode_id: cleanString(e.episode_id, 80) || null,
        summary: cleanString(e.summary, 600),
        state_change: cleanString(e.state_change, 400) || null,
        created_at: cleanString(e.created_at, 60) || now,
      }))
      .filter((e) => Boolean(e.summary));
  }
  if (Array.isArray(input.development_over_time)) {
    base.development_over_time = input.development_over_time
      .filter((d): d is Record<string, unknown> => Boolean(d && typeof d === 'object'))
      .map((d) => ({
        id: cleanString(d.id, 80) || `cdev-${randomUUID()}`,
        episode_id: cleanString(d.episode_id, 80) || null,
        note: cleanString(d.note, 600),
        created_at: cleanString(d.created_at, 60) || now,
      }))
      .filter((d) => Boolean(d.note));
  }

  base.updated_at = now;
  if (existingIdx >= 0) {
    story.characters[existingIdx] = base;
  } else {
    story.characters.push(base);
  }
  recordContentRevisionAndInvalidateApproval(
    story,
    existingIdx >= 0
      ? `Character "${base.name}" updated.`
      : `Character "${base.name}" added.`,
    now,
  );
  story.updated_at = now;
  refreshStoryDerivedFields(story);

  const saved = await store.saveStory(story);
  const savedChar = saved.characters.find((c) => c.id === base.id)!;
  return { story: saved, character: savedChar };
}

export async function addOrUpdateEpisode(
  storyId: string,
  input: Record<string, unknown>,
  existingEpisodeId?: string,
): Promise<{ story: StoryProject; episode: StoryEpisode }> {
  const story = await getStoryProject(storyId);
  const existingIdx = existingEpisodeId
    ? story.episodes.findIndex((e) => e.id === existingEpisodeId)
    : -1;

  if (existingEpisodeId && existingIdx === -1) {
    throw new StoryError('Episode not found in this story.', 404);
  }

  if (story.structure_type === 'standalone' && !existingEpisodeId && story.episodes.length >= 1) {
    throw new StoryError(
      'Standalone stories support at most one episode. Switch structure_type to "series" to add multiple connected episodes.',
      400,
    );
  }

  const now = new Date().toISOString();
  const title = cleanString(input.title, 200);
  if (!existingEpisodeId && !title) {
    throw new StoryError('Episode title is required.', 400);
  }

  const episodeNumber =
    input.episode_number !== undefined
      ? Number(input.episode_number)
      : existingIdx >= 0
        ? story.episodes[existingIdx].episode_number
        : story.episodes.length + 1;

  if (!Number.isInteger(episodeNumber) || episodeNumber < 1) {
    throw new StoryError('episode_number must be a positive integer.', 400);
  }

  const duplicateNumber = story.episodes.some(
    (e) => e.episode_number === episodeNumber && e.id !== existingEpisodeId,
  );
  if (duplicateNumber) {
    throw new StoryError(`Episode number ${episodeNumber} already exists in this story.`, 409);
  }

  const ep: StoryEpisode =
    existingIdx >= 0
      ? story.episodes[existingIdx]
      : {
          id: `ep-${randomUUID()}`,
          episode_number: episodeNumber,
          title,
          arc_id: null,
          summary: '',
          previous_episode_id: null,
          next_episode_id: null,
          unresolved_plot_points: [],
          character_ids: [],
          continuity_references: [],
          created_at: now,
          updated_at: now,
        };

  ep.episode_number = episodeNumber;
  if (title) ep.title = title;
  if (input.arc_id !== undefined) ep.arc_id = cleanString(input.arc_id, 80) || null;
  if (input.summary !== undefined) ep.summary = cleanString(input.summary, 2000);
  if (input.unresolved_plot_points !== undefined) {
    ep.unresolved_plot_points = cleanStringArray(input.unresolved_plot_points, 30, 300);
  }
  if (input.character_ids !== undefined) {
    const ids = cleanStringArray(input.character_ids, 40, 100);
    const missing = ids.filter((cid) => !story.characters.some((c) => c.id === cid));
    if (missing.length > 0) {
      throw new StoryError(`Unknown character ID(s) in episode: ${missing.join(', ')}.`, 400);
    }
    ep.character_ids = ids;
  }
  if (Array.isArray(input.continuity_references)) {
    const refs: ContinuityReference[] = [];
    for (const raw of input.continuity_references) {
      if (!raw || typeof raw !== 'object') continue;
      const r = raw as Record<string, unknown>;
      const targetType = String(r.target_type ?? '').trim();
      const targetId = cleanString(r.target_id, 100);
      if (
        (targetType !== 'episode' && targetType !== 'character' && targetType !== 'world_event') ||
        !targetId
      ) {
        throw new StoryError(
          'Invalid continuity reference: expected target_type ("episode" | "character" | "world_event") and target_id.',
          400,
        );
      }
      if (
        targetType === 'episode' &&
        targetId !== ep.id &&
        !story.episodes.some((other) => other.id === targetId)
      ) {
        throw new StoryError(`Continuity target episode "${targetId}" not found.`, 400);
      }
      if (targetType === 'character' && !story.characters.some((c) => c.id === targetId)) {
        throw new StoryError(`Continuity target character "${targetId}" not found.`, 400);
      }
      if (
        targetType === 'world_event' &&
        !story.story_bible.important_events.some((w) => w.id === targetId)
      ) {
        throw new StoryError(`Continuity target world event "${targetId}" not found.`, 400);
      }
      refs.push({
        id: cleanString(r.id, 80) || `cref-${randomUUID()}`,
        target_type: targetType,
        target_id: targetId,
        note: cleanString(r.note, 400),
      });
    }
    ep.continuity_references = refs;
  }

  ep.updated_at = now;
  if (existingIdx >= 0) {
    story.episodes[existingIdx] = ep;
  } else {
    story.episodes.push(ep);
  }
  recordContentRevisionAndInvalidateApproval(
    story,
    existingIdx >= 0
      ? `Episode ${ep.episode_number} ("${ep.title}") updated.`
      : `Episode ${ep.episode_number} ("${ep.title}") added.`,
    now,
  );
  story.updated_at = now;

  refreshStoryDerivedFields(story);
  const saved = await store.saveStory(story);
  const savedEp = saved.episodes.find((e) => e.id === ep.id)!;
  return { story: saved, episode: savedEp };
}

export async function linkResearchDossierToStory(
  storyId: string,
  dossierId: string,
): Promise<StoryProject> {
  const story = await getStoryProject(storyId);
  const cleanDossierId = cleanString(dossierId, 120);
  if (!cleanDossierId) {
    throw new StoryError('dossierId is required.', 400);
  }

  const dossier = await store.getDossier(cleanDossierId);
  if (!dossier) {
    throw new StoryError(`Research dossier "${cleanDossierId}" not found.`, 404);
  }

  const summary: LinkedDossierSummary = {
    dossier_id: dossier.id,
    content_id: dossier.content_id,
    topic: dossier.topic,
    topic_profile_id: dossier.topic_profile_id,
    review_status: dossier.review_status,
    evidence_quality_rating: dossier.evidence_quality_rating,
    available_reference_ids: dossier.references.map((r) => r.reference_id),
    linked_at: new Date().toISOString(),
  };

  const existingIdx = story.research_integration.linked_dossiers.findIndex(
    (d) => d.dossier_id === dossier.id,
  );
  if (existingIdx >= 0) {
    story.research_integration.linked_dossiers[existingIdx] = summary;
  } else {
    story.research_integration.linked_dossiers.push(summary);
    story.research_integration.linked_dossier_ids.push(dossier.id);
  }

  const now = new Date().toISOString();
  recordContentRevisionAndInvalidateApproval(
    story,
    `Research dossier "${dossier.id}" linked or refreshed.`,
    now,
  );
  story.updated_at = now;
  refreshStoryDerivedFields(story);
  return store.saveStory(story);
}

export async function addStoryFactualClaim(
  storyId: string,
  input: {
    claim_text: unknown;
    claim_category?: unknown;
    dossier_id?: unknown;
    reference_ids?: unknown;
  },
): Promise<{ story: StoryProject; claim: StoryFactualClaim }> {
  const story = await getStoryProject(storyId);
  const text = cleanString(input.claim_text, 1000);
  if (!text) {
    throw new StoryError('claim_text is required.', 400);
  }
  const rawCategory =
    typeof input.claim_category === 'string' ? input.claim_category.trim() : 'documented_fact';
  if (!VALID_CLAIM_CATEGORIES.has(rawCategory as StoryClaimCategory)) {
    throw new StoryError(
      'Invalid claim_category. Expected "documented_fact", "interpretation", "hypothesis", or "creative_addition".',
      400,
    );
  }

  const claim = evaluateStoryClaim(story.classification, story.research_integration.linked_dossiers, {
    claim_text: text,
    claim_category: rawCategory as StoryClaimCategory,
    dossier_id: typeof input.dossier_id === 'string' ? input.dossier_id : null,
    reference_ids: Array.isArray(input.reference_ids)
      ? input.reference_ids.map((r) => String(r))
      : [],
  });

  story.research_integration.factual_claims.push(claim);
  const now = new Date().toISOString();
  recordContentRevisionAndInvalidateApproval(
    story,
    `Story claim (${claim.claim_category}) added.`,
    now,
  );
  story.updated_at = now;
  refreshStoryDerivedFields(story);
  const saved = await store.saveStory(story);
  return {
    story: saved,
    claim: saved.research_integration.factual_claims.find((c) => c.id === claim.id)!,
  };
}

export async function transitionStoryWorkflow(
  storyId: string,
  input: {
    status: unknown;
    notes?: unknown;
    actor: StoryActor;
    canApprove: boolean;
  },
): Promise<StoryProject> {
  const story = await getStoryProject(storyId);
  const nextStatusRaw =
    typeof input.status === 'string' ? input.status.trim().toLowerCase() : '';
  if (!VALID_WORKFLOW_STATUSES.has(nextStatusRaw as StoryWorkflowStatus)) {
    throw new StoryError(
      'Invalid workflow status. Expected "draft", "under_review", "approved", or "archived".',
      400,
    );
  }
  const nextStatus = nextStatusRaw as StoryWorkflowStatus;
  const fromStatus = story.workflow_status;

  if (nextStatus === fromStatus) {
    throw new StoryError(`Story is already in "${fromStatus}" status.`, 400);
  }

  const allowed = ALLOWED_WORKFLOW_TRANSITIONS[fromStatus];
  if (!allowed.includes(nextStatus)) {
    throw new StoryError(
      `Invalid workflow transition from "${fromStatus}" to "${nextStatus}". Allowed transitions: ${allowed.join(', ')}.`,
      400,
    );
  }

  // Enforcing approval authority strictly on the backend
  if (
    (nextStatus === 'approved' || nextStatus === 'archived' || fromStatus === 'approved' || fromStatus === 'archived') &&
    !input.canApprove
  ) {
    throw new StoryError(
      `Forbidden: transitioning a story between "${fromStatus}" and "${nextStatus}" requires approval permission (ADMIN).`,
      403,
    );
  }

  const now = new Date().toISOString();
  const notes = cleanString(input.notes, 1500) || null;
  story.workflow_status = nextStatus;

  if (nextStatus === 'approved') {
    story.approved_by = { userId: input.actor.userId, role: input.actor.role };
    story.approved_at = now;
    story.approved_revision = story.content_revision;
    story.approval_invalidated_at = null;
    story.approval_invalidation_reason = null;
  } else if (nextStatus === 'draft' || nextStatus === 'under_review') {
    story.approved_by = null;
    story.approved_at = null;
    story.approved_revision = null;
  }

  story.review_history.push({
    id: `rev-${randomUUID()}`,
    from_status: fromStatus,
    to_status: nextStatus,
    notes,
    actor: { userId: input.actor.userId, role: input.actor.role },
    timestamp: now,
    content_revision: story.content_revision,
  });

  story.updated_at = now;
  refreshStoryDerivedFields(story);
  return store.saveStory(story);
}
