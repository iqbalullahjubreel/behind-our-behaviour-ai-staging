import { randomUUID } from 'node:crypto';
import { findRelatedConcepts } from './evaluateResearch.js';
import {
  DEFAULT_CONTENT_ID,
  ResearchEvaluation,
  ResearchPaper,
  ScreeningStatus,
  store,
} from './store.js';
import {
  DEFAULT_TOPIC_PROFILE_ID,
  TopicEvaluationProfile,
  TopicProfileError,
  resolveTopicProfile,
} from './topicProfiles.js';

export const DOSSIER_EXTRACTOR_VERSION = 'deterministic-abstract-extractor-v1';

export type DossierReviewStatus = 'draft' | 'reviewed';
export type EvidenceQualityRating =
  | 'insufficient'
  | 'preliminary_abstract_only'
  | 'limited_mixed';
export type ClaimType =
  | 'reported_finding'
  | 'unclassified_abstract_excerpt'
  | 'title_only_evidence'
  | 'interpretation'
  | 'story_hypothesis';
export type VerificationStatus =
  | 'verified_source_excerpt'
  | 'human_review_required'
  | 'title_only'
  | 'flagged_unsupported';
export type EvidenceScope = 'abstract_excerpt' | 'title_only';
export type ExcerptCategory =
  | 'result_candidate'
  | 'background_or_context'
  | 'objective_or_aim'
  | 'methodology'
  | 'unclassified'
  | 'title_only';

export interface DossierActor {
  userId: string;
  role: string;
}

export interface DossierReference {
  reference_id: string;
  paper_id: string;
  title: string;
  authors: string[];
  publication_year: number | null;
  publication_name: string | null;
  doi: string | null;
  source_url: string | null;
  screening_status: ScreeningStatus;
  relevance_score: number | null;
  evaluator_version: string | null;
  has_abstract: boolean;
  abstract_length: number;
  evidence_level: 'abstract_available' | 'short_abstract' | 'missing_abstract';
  provider: string | null;
  citation_label: string;
}

export interface DossierFinding {
  id: string;
  claim_type: 'reported_finding' | 'unclassified_abstract_excerpt' | 'title_only_evidence';
  excerpt_category: ExcerptCategory;
  classification_reason: string;
  verification_status: VerificationStatus;
  source_scope: EvidenceScope;
  statement: string;
  excerpt: string;
  matched_concepts: string[];
  supporting_paper_ids: string[];
  reference_ids: string[];
  note: string;
}

export interface DossierInterpretation {
  id: string;
  claim_type: 'interpretation';
  verification_status: 'human_review_required';
  concept_key: string;
  statement: string;
  supporting_paper_ids: string[];
  reference_ids: string[];
  caveat: string;
}

export interface DossierMethodEntry {
  id: string;
  paper_id: string;
  reference_id: string;
  source_scope: EvidenceScope;
  method_labels: string[];
  documented_excerpt: string;
  caveat: string;
}

export interface DossierLimitationEntry {
  id: string;
  paper_id: string;
  reference_id: string;
  source_scope: EvidenceScope;
  limitation_signals: string[];
  documented_excerpt: string;
  note: string;
}

export interface DossierAgreementGroup {
  id: string;
  concept_key: string;
  summary: string;
  supporting_paper_ids: string[];
  reference_ids: string[];
  caveat: string;
}

export interface DossierDisagreementEntry {
  id: string;
  kind: 'explicit_tension_in_abstract' | 'cross_study_contrast' | 'evidence_asymmetry';
  summary: string;
  concept_keys: string[];
  supporting_paper_ids: string[];
  reference_ids: string[];
  excerpts: Array<{ paper_id: string; reference_id: string; text: string }>;
  requires_full_text_check: true;
}

export interface DossierStoryAngle {
  id: string;
  claim_type: 'story_hypothesis';
  title: string;
  hook_question: string;
  rationale: string;
  evidence_strength: 'moderate_abstract' | 'limited_abstract' | 'insufficient';
  established_fact: false;
  requires_investigation: true;
  supporting_paper_ids: string[];
  reference_ids: string[];
  caveat: string;
}

export interface DossierEvidenceGap {
  id: string;
  gap_type:
    | 'missing_abstract'
    | 'short_abstract'
    | 'pending_screening'
    | 'excluded_irrelevant'
    | 'methodology_undocumented'
    | 'limitations_undocumented'
    | 'unsupported_claim_flagged'
    | 'insufficient_evidence';
  severity: 'info' | 'warning' | 'high';
  message: string;
  affected_paper_ids: string[];
  reference_ids: string[];
}

export interface UnsupportedClaimFlag {
  id: string;
  claim_text: string;
  cited_paper_ids: string[];
  status: 'flagged_unsupported';
  check_method: 'preliminary_lexical_screening';
  scientifically_verified: false;
  requires_human_verification: true;
  reason: string;
}

export interface ClaimValidationResult {
  id: string;
  claim_text: string;
  cited_paper_ids: string[];
  status: 'flagged_unsupported' | 'preliminary_lexical_match_requires_human_review';
  check_method: 'preliminary_lexical_screening';
  scientifically_verified: false;
  requires_human_verification: true;
  matched_terms: string[];
  reason: string;
}

export interface DossierTraceabilitySummary {
  total_claims_checked: number;
  verified_claims: number;
  human_review_required_claims: number;
  title_only_claims: number;
  preliminary_lexical_matches: number;
  flagged_unsupported_claims: number;
  validation_method: 'preliminary_lexical_screening_not_semantic_verification';
  all_supported_claims_have_references: boolean;
}

export interface DossierCounts {
  papers_considered: number;
  screened_relevant: number;
  screened_uncertain: number;
  screened_irrelevant: number;
  screened_pending: number;
  papers_with_abstract: number;
  papers_missing_abstract: number;
  papers_short_abstract: number;
  findings_count: number;
  unclassified_excerpts_count: number;
  title_only_records_count: number;
  methods_documented_count: number;
  limitations_documented_count: number;
  agreements_count: number;
  disagreements_count: number;
  story_angles_count: number;
  evidence_gaps_count: number;
}

/**
 * Structured, Supabase-ready research dossier model.
 * Future Postgres persistence maps directly to `research_dossiers`
 * (with JSONB or normalized child tables for findings/references/angles).
 */
export interface ResearchDossier {
  id: string;
  content_id: string;
  topic: string;
  topic_profile_id: string;
  topic_profile_display_name: string;
  extractor_version: string;
  is_ai_generated: false;
  extraction_disclaimer: string;
  evidence_scope: 'title_and_abstract_only';
  evidence_quality_rating: EvidenceQualityRating;
  review_status: DossierReviewStatus;
  review_notes: string | null;
  created_by: DossierActor | null;
  reviewed_by: DossierActor | null;
  created_at: string;
  updated_at: string;
  reviewed_at: string | null;
  counts: DossierCounts;
  references: DossierReference[];
  findings: DossierFinding[];
  interpretations: DossierInterpretation[];
  methods: DossierMethodEntry[];
  limitations: DossierLimitationEntry[];
  agreements: DossierAgreementGroup[];
  disagreements: DossierDisagreementEntry[];
  story_angles: DossierStoryAngle[];
  evidence_gaps: DossierEvidenceGap[];
  unsupported_claims: UnsupportedClaimFlag[];
  claim_validation_results: ClaimValidationResult[];
  traceability: DossierTraceabilitySummary;
  review_history?: Array<{
    id: string;
    dossier_id: string;
    from_status: DossierReviewStatus | null;
    to_status: DossierReviewStatus;
    review_notes: string | null;
    actor: DossierActor;
    created_at: string;
  }>;
}

export class DossierError extends Error {
  statusCode: number;

  constructor(message: string, statusCode = 400) {
    super(message);
    this.name = 'DossierError';
    this.statusCode = statusCode;
  }
}

export interface ClaimToValidateInput {
  text: string;
  supportingPaperIds?: string[];
}

export interface GenerateDossierOptions {
  contentId?: string;
  profileId?: string;
  customProfile?: TopicEvaluationProfile;
  includePending?: boolean;
  claimsToValidate?: ClaimToValidateInput[];
  actor?: DossierActor | null;
}

const METHOD_PATTERNS: Array<{ label: string; pattern: RegExp }> = [
  { label: 'meta-analysis', pattern: /\bmeta[-\s]?analy(?:sis|tic)\b/i },
  { label: 'systematic review', pattern: /\bsystematic review\b/i },
  { label: 'longitudinal study', pattern: /\blongitudinal\b/i },
  { label: 'randomized controlled trial', pattern: /\b(?:randomi[sz]ed controlled trial|rct)\b/i },
  { label: 'cross-sectional study', pattern: /\bcross[-\s]?sectional\b/i },
  { label: 'experimental design', pattern: /\bexperimental(?:ly)?\b|\blaboratory experiment\b/i },
  { label: 'intervention study', pattern: /\bintervention\b/i },
  { label: 'survey / questionnaire', pattern: /\b(?:survey|questionnaire|self-report scale)\b/i },
  { label: 'qualitative study', pattern: /\bqualitative\b|\binterviews?\b/i },
  { label: 'cohort study', pattern: /\bcohort\b/i },
  { label: 'diary / experience sampling', pattern: /\b(?:diary study|experience sampling|ecological momentary)\b/i },
  { label: 'case study', pattern: /\bcase study\b/i },
  { label: 'theoretical review', pattern: /\btheoretical review\b/i },
];

const LIMITATION_PATTERNS: Array<{ label: string; pattern: RegExp }> = [
  { label: 'explicit limitation', pattern: /\blimitation(?:s)?\b|\blimited by\b/i },
  { label: 'small sample', pattern: /\bsmall sample\b/i },
  { label: 'non-causal / correlational', pattern: /\b(?:correlational|cannot establish causality|non-causal|does not prove causality)\b/i },
  { label: 'self-report bias', pattern: /\bself-report(?:ed)?\b/i },
  { label: 'preliminary evidence', pattern: /\bpreliminary\b|\bfurther (?:research|study|investigation)\b/i },
  { label: 'generalizability caution', pattern: /\bgeneralizab(?:le|ility)\b|\bcollege students\b|\bundergraduate\b/i },
  { label: 'mixed or inconsistent results', pattern: /\b(?:mixed findings|inconsistent|conflicting|contradict(?:ory|s)?|inconclusive)\b/i },
  { label: 'short-term / long-term trade-off', pattern: /\b(?:short[-\s]?term|long[-\s]?term)\b.*\b(?:but|however|overall|later|higher)\b/i },
  { label: 'cross-sectional constraint', pattern: /\bcross[-\s]?sectional\b/i },
];

const TENSION_PATTERN =
  /\b(?:however|whereas|although|despite|but|rather than|instead of|mixed|inconsistent|conflicting|contradict(?:ory|s)?|no significant|failed to find|unlike|conversely)\b/i;

const POSITIVE_DIRECTION_PATTERN =
  /\b(?:reduc(?:e|es|ed|ing)|improv(?:e|es|ed|ing)|enhanc(?:e|es|ed|ing)|decreas(?:e|es|ed|ing)|lower(?:s|ed)?|benefi(?:t|ts|cial)|effective)\b/i;

const NEGATIVE_DIRECTION_PATTERN =
  /\b(?:increas(?:e|es|ed|ing)|worsen(?:s|ed|ing)?|higher|greater|impair(?:s|ed|ment)?|harmful|no effect|no significant|failed to)\b/i;

const OBJECTIVE_OR_AIM_PATTERN =
  /^(?:this|the|our|present)\s+(?:study|paper|article|review|research|investigation|trial|meta[-\s]?analysis)\s+(?:aim(?:s|ed)?|seek(?:s|ed)?|sought|intend(?:s|ed)?|attempt(?:s|ed)?|examine(?:s|d)?|investigate(?:s|d)?|explore(?:s|d)?|test(?:s|ed)?|evaluate(?:s|d)?|assess(?:es|ed)?|review(?:s|ed)?|synthesi[sz]e(?:s|d)?|compar(?:e|es|ed))\b|\b(?:the\s+(?:aim|purpose|objective|goal)\s+of\s+(?:this|the|our)\b|\bwe\s+(?:aim(?:ed)?|seek|sought|examine(?:d)?|investigate(?:d)?|explore(?:d)?|propose(?:d)?)\s+to\b|\bdesigned\s+to\s+(?:test|evaluate|assess|examine|investigate|measure|compare)\b)/i;

const METHODOLOGY_SENTENCE_PATTERN =
  /\b(?:we\s+(?:recruited|collected|administered|conducted|sampled|measured|analyzed|analysed|used|randomly\s+assigned|surveyed|interviewed|enrolled)|participants?\s+(?:were|completed|consisted|ranged|filled\s+out)|data\s+were\s+(?:collected|analyzed|analysed|obtained|gathered)|using\s+(?:a|an|the)?\s*(?:survey|questionnaire|self-report|randomi[sz]ed|longitudinal|cross-sectional|experimental|interview|meta-analytic)|sample\s+(?:of|size|consisted|included)|was\s+conducted\s+(?:with|among|across|over)|were\s+(?:recruited|administered|randomly\s+assigned|assessed|evaluated\s+using))\b/i;

const EXPLICIT_RESULT_FINDING_PATTERN =
  /\b(?:(?:results?|findings?|analyses?|analysis|data|evidence|study|trial|review|meta[-\s]?analysis)\s+(?:show(?:s|ed)?|indicat(?:e|es|ed)|suggest(?:s|ed)?|demonstrat(?:e|es|ed)|reveal(?:s|ed)?|support(?:s|ed)?|confirm(?:s|ed)?|found)|found\s+that|showed\s+that|revealed\s+that|indicated\s+that|demonstrated\s+that|conclud(?:e|ed|es)\s+that|statistically\s+significant|significantly\s+(?:higher|lower|greater|less|reduced|increased|decreased|improved|worse|better|associated|correlated|predicted|outperformed)|no\s+significant\s+(?:effect|difference|association|relationship)|effect\s+size|odds\s+ratio|associated\s+with|correlated\s+with|predicted\s+(?:lower|higher|greater|reduced|increased|worse|better)|(?:experience|experienced|report|reported|exhibit|exhibited)\s+[^.;]{0,80}\b(?:lower|higher|greater|less|more|worse|better|reduced|increased|decreased|improved)|(?:training|intervention|therapy|program(?:me)?|treatment|emotion\s+regulation|avoidance|procrastination|stress|anxiety|habit)\s+[^.;]{0,50}\b(?:reduces?|reduced|decreases?|decreased|increases?|increased|improves?|improved|lowers?|lowered|enhances?|enhanced|impairs?|impaired|worsens?|worsened))\b/i;

const BACKGROUND_CONTEXT_PATTERN =
  /^(?:background\s*:|context\s*:|introduction\s*:)|\b(?:is\s+(?:a\s+)?(?:common|widespread|prevalent|ubiquitous|well-known|major|important|defined\s+as|understood\s+as)|has\s+(?:long\s+)?been\s+(?:recognized|studied|defined|viewed|widely)|previous\s+(?:research|studies|work|literature)|prior\s+(?:research|studies|work|literature)|little\s+is\s+known\s+about|remains?\s+(?:unclear|poorly\s+understood|understudied)|often\s+(?:considered|described\s+as|characterized\s+by)|plays?\s+an?\s+important\s+role\s+in)\b/i;

const EXPLICIT_RESULT_HEADING_PATTERN = /^(?:results?|findings?|conclusions?)\s*:/i;
const EXPLICIT_NON_RESULT_HEADING_PATTERN =
  /^(?:background|context|introduction|objective|objectives|aim|aims|purpose|methods?|methodology|materials?\s+and\s+methods?|design|participants?|setting|procedure)\s*:/i;

interface SentenceClassification {
  claimType: 'reported_finding' | 'unclassified_abstract_excerpt';
  category: Exclude<ExcerptCategory, 'title_only'>;
  verificationStatus: 'verified_source_excerpt' | 'human_review_required';
  reason: string;
}

function classifyAbstractSentence(sentence: string): SentenceClassification {
  const trimmed = sentence.trim();
  const hasExplicitResultHeading = EXPLICIT_RESULT_HEADING_PATTERN.test(trimmed);
  const hasNonResultHeading = EXPLICIT_NON_RESULT_HEADING_PATTERN.test(trimmed);
  const hasObjectiveSignal = OBJECTIVE_OR_AIM_PATTERN.test(trimmed);
  const hasMethodSignal = METHODOLOGY_SENTENCE_PATTERN.test(trimmed);
  const hasBackgroundSignal = BACKGROUND_CONTEXT_PATTERN.test(trimmed);
  const hasResultSignal = EXPLICIT_RESULT_FINDING_PATTERN.test(trimmed);

  // Explicit non-result section heading takes precedence
  if (hasNonResultHeading && !hasExplicitResultHeading) {
    if (/^(?:objective|objectives|aim|aims|purpose)\s*:/i.test(trimmed)) {
      return {
        claimType: 'unclassified_abstract_excerpt',
        category: 'objective_or_aim',
        verificationStatus: 'human_review_required',
        reason: 'Abstract sentence is labelled as an objective/aim rather than a reported result.',
      };
    }
    if (/^(?:methods?|methodology|materials?\s+and\s+methods?|design|participants?|setting|procedure)\s*:/i.test(trimmed)) {
      return {
        claimType: 'unclassified_abstract_excerpt',
        category: 'methodology',
        verificationStatus: 'human_review_required',
        reason: 'Abstract sentence is labelled as methodology rather than a reported result.',
      };
    }
    return {
      claimType: 'unclassified_abstract_excerpt',
      category: 'background_or_context',
      verificationStatus: 'human_review_required',
      reason: 'Abstract sentence is labelled as background/context rather than a reported result.',
    };
  }

  // Sentences stating study aims/objectives are NOT findings even if they mention target outcomes
  if (hasObjectiveSignal && !/\b(?:found\s+that|results?\s+(?:show|indicate|reveal|demonstrate)|findings?\s+(?:show|indicate|reveal|demonstrate)|showed\s+that|revealed\s+that)\b/i.test(trimmed)) {
    return {
      claimType: 'unclassified_abstract_excerpt',
      category: 'objective_or_aim',
      verificationStatus: 'human_review_required',
      reason: 'Sentence describes study aim or objective rather than an observed result or outcome.',
    };
  }

  // Explicit result phrasing (e.g. "Results:", "found that", "statistically significant", observed direction)
  // takes precedence over method phrasing when both appear in one combined sentence (e.g. "This RCT found that...")
  if (hasExplicitResultHeading || hasResultSignal) {
    return {
      claimType: 'reported_finding',
      category: 'result_candidate',
      verificationStatus: 'verified_source_excerpt',
      reason: hasExplicitResultHeading
        ? 'Verbatim excerpt explicitly headed as results/findings/conclusion in the abstract.'
        : 'Verbatim excerpt contains result- or outcome-oriented wording (still requires full-text verification).',
    };
  }

  if (hasMethodSignal) {
    return {
      claimType: 'unclassified_abstract_excerpt',
      category: 'methodology',
      verificationStatus: 'human_review_required',
      reason: 'Sentence describes sample, data collection, or research design rather than a reported result.',
    };
  }

  if (hasBackgroundSignal) {
    return {
      claimType: 'unclassified_abstract_excerpt',
      category: 'background_or_context',
      verificationStatus: 'human_review_required',
      reason: 'Sentence provides background or general context rather than a reported study result.',
    };
  }

  return {
    claimType: 'unclassified_abstract_excerpt',
    category: 'unclassified',
    verificationStatus: 'human_review_required',
    reason: 'Wording does not clearly indicate a study result or outcome; preserved for human review.',
  };
}

function splitSentences(text: string): string[] {
  const cleaned = text.replace(/\s+/g, ' ').trim();
  if (!cleaned) return [];
  const matches = cleaned.match(/[^.!?]+[.!?]+|[^.!?]+$/g);
  return (matches ?? []).map((s) => s.trim()).filter((s) => s.length >= 12);
}

function formatCitationLabel(paper: ResearchPaper): string {
  const firstAuthor = paper.authors?.[0]?.trim() || 'Unknown author';
  const lastToken = firstAuthor.split(/\s+/).slice(-1)[0] || firstAuthor;
  const authorPart =
    paper.authors && paper.authors.length > 2
      ? `${lastToken} et al.`
      : paper.authors && paper.authors.length === 2
        ? `${lastToken} & ${paper.authors[1].trim().split(/\s+/).slice(-1)[0]}`
        : lastToken;
  const yearPart = paper.publication_year ? String(paper.publication_year) : 'n.d.';
  return `${authorPart} (${yearPart})`;
}

function buildReference(
  paper: ResearchPaper,
  evaluation: ResearchEvaluation | undefined,
  profile: TopicEvaluationProfile,
  index: number,
): DossierReference {
  const absText = (paper.abstract ?? '').trim();
  const hasAbstract = absText.length > 0;
  const evidenceLevel: DossierReference['evidence_level'] = !hasAbstract
    ? 'missing_abstract'
    : absText.length < profile.minimumAbstractLength
      ? 'short_abstract'
      : 'abstract_available';

  const provider =
    typeof paper.metadata?.provider === 'string'
      ? paper.metadata.provider
      : typeof paper.metadata?.enrichment === 'object' &&
          paper.metadata.enrichment !== null &&
          'provider' in paper.metadata.enrichment
        ? String((paper.metadata.enrichment as { provider?: unknown }).provider ?? '')
        : null;

  return {
    reference_id: `R${index + 1}`,
    paper_id: paper.id,
    title: paper.title,
    authors: Array.isArray(paper.authors) ? [...paper.authors] : [],
    publication_year: paper.publication_year ?? null,
    publication_name: paper.publication_name ?? null,
    doi: paper.doi ?? null,
    source_url: paper.source_url ?? null,
    screening_status: evaluation?.screening_status ?? 'pending',
    relevance_score: evaluation?.relevance_score ?? null,
    evaluator_version: evaluation?.evaluator_version ?? null,
    has_abstract: hasAbstract,
    abstract_length: absText.length,
    evidence_level: evidenceLevel,
    provider: provider || null,
    citation_label: formatCitationLabel(paper),
  };
}

function extractMatchingMethods(text: string): string[] {
  const labels: string[] = [];
  for (const entry of METHOD_PATTERNS) {
    if (entry.pattern.test(text)) {
      labels.push(entry.label);
    }
  }
  return labels;
}

function extractMatchingLimitations(text: string): string[] {
  const labels: string[] = [];
  for (const entry of LIMITATION_PATTERNS) {
    if (entry.pattern.test(text)) {
      labels.push(entry.label);
    }
  }
  return labels;
}

function formatConceptLabel(conceptKey: string): string {
  return conceptKey.replace(/_/g, ' ');
}

function validateExternalClaim(
  claim: ClaimToValidateInput,
  refByPaperId: Map<string, DossierReference>,
  paperById: Map<string, ResearchPaper>,
): ClaimValidationResult {
  const cleanText = typeof claim.text === 'string' ? claim.text.trim() : '';
  const citedIds = Array.isArray(claim.supportingPaperIds)
    ? claim.supportingPaperIds.filter((id): id is string => typeof id === 'string' && Boolean(id.trim()))
    : [];

  if (!cleanText) {
    return {
      id: randomUUID(),
      claim_text: '(empty claim)',
      cited_paper_ids: citedIds,
      status: 'flagged_unsupported',
      check_method: 'preliminary_lexical_screening',
      scientifically_verified: false,
      requires_human_verification: true,
      matched_terms: [],
      reason: 'Claim text is empty and cannot be traced to a supporting source.',
    };
  }

  if (citedIds.length === 0) {
    return {
      id: randomUUID(),
      claim_text: cleanText,
      cited_paper_ids: [],
      status: 'flagged_unsupported',
      check_method: 'preliminary_lexical_screening',
      scientifically_verified: false,
      requires_human_verification: true,
      matched_terms: [],
      reason: 'No supporting paper IDs provided; every claim must link to at least one source.',
    };
  }

  const missingIds = citedIds.filter((id) => !refByPaperId.has(id));
  if (missingIds.length > 0) {
    return {
      id: randomUUID(),
      claim_text: cleanText,
      cited_paper_ids: citedIds,
      status: 'flagged_unsupported',
      check_method: 'preliminary_lexical_screening',
      scientifically_verified: false,
      requires_human_verification: true,
      matched_terms: [],
      reason: `Referenced paper ID(s) not found in dossier sources: ${missingIds.join(', ')}.`,
    };
  }

  const citedWithAbstract = citedIds.filter((id) => refByPaperId.get(id)?.has_abstract);
  if (citedWithAbstract.length === 0) {
    return {
      id: randomUUID(),
      claim_text: cleanText,
      cited_paper_ids: citedIds,
      status: 'flagged_unsupported',
      check_method: 'preliminary_lexical_screening',
      scientifically_verified: false,
      requires_human_verification: true,
      matched_terms: [],
      reason:
        'Cited paper(s) have no available abstract. Preliminary screening cannot assess claims from a title alone; human verification required.',
    };
  }

  // Preliminary lexical screening only — NOT semantic fact-checking or proof of scientific support.
  const stopWords = new Set([
    'the', 'and', 'for', 'with', 'that', 'this', 'from', 'into', 'have', 'were',
    'they', 'their', 'about', 'there', 'which', 'when', 'than', 'also', 'more',
    'some', 'such', 'only', 'over', 'after', 'before', 'could', 'would', 'should',
  ]);
  const claimTerms = Array.from(
    new Set(
      cleanText
        .toLowerCase()
        .replace(/[^a-z0-9\s-]/g, ' ')
        .split(/\s+/)
        .filter((w) => w.length >= 4 && !stopWords.has(w)),
    ),
  );

  if (claimTerms.length === 0) {
    return {
      id: randomUUID(),
      claim_text: cleanText,
      cited_paper_ids: citedIds,
      status: 'flagged_unsupported',
      check_method: 'preliminary_lexical_screening',
      scientifically_verified: false,
      requires_human_verification: true,
      matched_terms: [],
      reason:
        'Insufficient substantive terminology for preliminary lexical screening; human verification against the cited source is required.',
    };
  }

  let bestMatchedTerms: string[] = [];
  for (const id of citedWithAbstract) {
    const p = paperById.get(id);
    const sourceText = `${p?.title ?? ''} ${p?.abstract ?? ''}`.toLowerCase();
    const matched = claimTerms.filter((term) => sourceText.includes(term));
    if (matched.length > bestMatchedTerms.length) {
      bestMatchedTerms = matched;
    }
  }

  if (bestMatchedTerms.length < Math.min(2, claimTerms.length)) {
    return {
      id: randomUUID(),
      claim_text: cleanText,
      cited_paper_ids: citedIds,
      status: 'flagged_unsupported',
      check_method: 'preliminary_lexical_screening',
      scientifically_verified: false,
      requires_human_verification: true,
      matched_terms: bestMatchedTerms,
      reason:
        'Claim failed preliminary lexical screening: terminology does not overlap sufficiently with the available title/abstract of the cited paper(s).',
    };
  }

  return {
    id: randomUUID(),
    claim_text: cleanText,
    cited_paper_ids: citedIds,
    status: 'preliminary_lexical_match_requires_human_review',
    check_method: 'preliminary_lexical_screening',
    scientifically_verified: false,
    requires_human_verification: true,
    matched_terms: bestMatchedTerms,
    reason:
      'Passed preliminary keyword-overlap screening only. Keyword overlap does NOT prove scientific support or factual accuracy; human verification against the source abstract and full paper is required.',
  };
}

export async function generateResearchDossier(
  options: GenerateDossierOptions = {},
): Promise<ResearchDossier> {
  const contentId =
    typeof options.contentId === 'string' && options.contentId.trim()
      ? options.contentId.trim()
      : DEFAULT_CONTENT_ID;
  const includePending = options.includePending ?? true;

  const topicRecord = await store.getNextTopic(contentId);
  if (!topicRecord) {
    throw new DossierError(`No matching topic found for contentId "${contentId}".`, 404);
  }

  let profile: TopicEvaluationProfile;
  try {
    profile = resolveTopicProfile(
      options.profileId ?? topicRecord.topic_profile_id ?? DEFAULT_TOPIC_PROFILE_ID,
      options.customProfile,
    );
  } catch (err) {
    if (err instanceof TopicProfileError) {
      throw new DossierError(err.message, err.statusCode);
    }
    throw err;
  }

  const [papers, evaluations] = await Promise.all([
    store.listPapers(contentId),
    store.listEvaluations(),
  ]);
  const evalByPaperId = new Map(evaluations.map((e) => [e.paper_id, e]));

  const references: DossierReference[] = papers.map((paper, idx) =>
    buildReference(paper, evalByPaperId.get(paper.id), profile, idx),
  );
  const refByPaperId = new Map(references.map((r) => [r.paper_id, r]));
  const paperById = new Map(papers.map((p) => [p.id, p]));

  const findings: DossierFinding[] = [];
  const interpretations: DossierInterpretation[] = [];
  const methods: DossierMethodEntry[] = [];
  const limitations: DossierLimitationEntry[] = [];
  const agreements: DossierAgreementGroup[] = [];
  const disagreements: DossierDisagreementEntry[] = [];
  const storyAngles: DossierStoryAngle[] = [];
  const evidenceGaps: DossierEvidenceGap[] = [];
  const unsupportedClaims: UnsupportedClaimFlag[] = [];
  const claimValidationResults: ClaimValidationResult[] = [];

  let screenedRelevant = 0;
  let screenedUncertain = 0;
  let screenedIrrelevant = 0;
  let screenedPending = 0;
  let papersWithAbstract = 0;
  let papersMissingAbstract = 0;
  let papersShortAbstract = 0;

  const missingAbstractIds: string[] = [];
  const shortAbstractIds: string[] = [];
  const pendingIds: string[] = [];
  const excludedIrrelevantIds: string[] = [];
  const undocumentedMethodIds: string[] = [];
  const undocumentedLimitationIds: string[] = [];

  const papersByConcept = new Map<string, Array<{ paper: ResearchPaper; ref: DossierReference }>>();

  for (const paper of papers) {
    const ref = refByPaperId.get(paper.id)!;
    const evaluation = evalByPaperId.get(paper.id);
    const status: ScreeningStatus = evaluation?.screening_status ?? 'pending';

    if (status === 'relevant') screenedRelevant += 1;
    else if (status === 'uncertain') screenedUncertain += 1;
    else if (status === 'irrelevant') {
      screenedIrrelevant += 1;
      excludedIrrelevantIds.push(paper.id);
    } else {
      screenedPending += 1;
      pendingIds.push(paper.id);
    }

    if (ref.evidence_level === 'missing_abstract') {
      papersMissingAbstract += 1;
      missingAbstractIds.push(paper.id);
    } else if (ref.evidence_level === 'short_abstract') {
      papersWithAbstract += 1;
      papersShortAbstract += 1;
      shortAbstractIds.push(paper.id);
    } else {
      papersWithAbstract += 1;
    }

    // Do not include irrelevant papers in core findings/synthesis
    if (status === 'irrelevant') {
      continue;
    }
    if (status === 'pending' && !includePending) {
      continue;
    }

    const abstractText = (paper.abstract ?? '').trim();
    const combinedLower = `${paper.title} ${abstractText}`.toLowerCase();
    const matchedConcepts = findRelatedConcepts(
      combinedLower,
      profile.relatedPsychologicalConcepts,
    );

    if (abstractText) {
      for (const concept of matchedConcepts) {
        const list = papersByConcept.get(concept) ?? [];
        list.push({ paper, ref });
        papersByConcept.set(concept, list);
      }
    }

    // Extract verbatim abstract sentences and classify conservatively:
    // only label as "reported_finding" when wording defensibly indicates a result or outcome.
    if (abstractText) {
      const sentences = splitSentences(abstractText).slice(0, 12);
      for (let i = 0; i < sentences.length; i++) {
        const excerpt = sentences[i];
        const classification = classifyAbstractSentence(excerpt);
        const isResultFinding = classification.claimType === 'reported_finding';
        findings.push({
          id: `F-${ref.reference_id}-${i + 1}`,
          claim_type: classification.claimType,
          excerpt_category: classification.category,
          classification_reason: classification.reason,
          verification_status: classification.verificationStatus,
          source_scope: 'abstract_excerpt',
          statement: isResultFinding
            ? `Reported result excerpt from ${ref.citation_label}: "${excerpt}"`
            : `Unclassified abstract excerpt (${classification.category.replace(/_/g, ' ')}) from ${ref.citation_label}: "${excerpt}"`,
          excerpt,
          matched_concepts: findRelatedConcepts(
            excerpt.toLowerCase(),
            profile.relatedPsychologicalConcepts,
          ),
          supporting_paper_ids: [paper.id],
          reference_ids: [ref.reference_id],
          note: isResultFinding
            ? ref.evidence_level === 'short_abstract'
              ? 'Result-oriented verbatim excerpt from a short abstract below the minimum length threshold; full-text verification required.'
              : 'Verbatim abstract excerpt containing result/outcome wording; an abstract is not a substitute for the full paper.'
            : 'Preserved verbatim for context and human review — NOT classified as a reported finding because wording does not defensibly establish a study result or outcome.',
        });

        // Explicit tension/contrast inside an abstract
        if (TENSION_PATTERN.test(excerpt)) {
          disagreements.push({
            id: `D-${ref.reference_id}-${i + 1}`,
            kind: 'explicit_tension_in_abstract',
            summary: `Trade-off or tension language reported in ${ref.citation_label}.`,
            concept_keys: findRelatedConcepts(
              excerpt.toLowerCase(),
              profile.relatedPsychologicalConcepts,
            ),
            supporting_paper_ids: [paper.id],
            reference_ids: [ref.reference_id],
            excerpts: [{ paper_id: paper.id, reference_id: ref.reference_id, text: excerpt }],
            requires_full_text_check: true,
          });
        }
      }
    } else {
      // Explicitly flag title-only record as title_only_evidence (never a reported research finding)
      findings.push({
        id: `F-${ref.reference_id}-title`,
        claim_type: 'title_only_evidence',
        excerpt_category: 'title_only',
        classification_reason:
          'No abstract available; title-only records cannot be classified as reported research findings.',
        verification_status: 'title_only',
        source_scope: 'title_only',
        statement: `Title-only evidence (insufficient for findings): ${ref.citation_label} has no abstract available. Title: "${paper.title}".`,
        excerpt: paper.title,
        matched_concepts: matchedConcepts,
        supporting_paper_ids: [paper.id],
        reference_ids: [ref.reference_id],
        note: 'Title-only record — NOT an actual research finding. Enrich or recover the abstract, or inspect the full text.',
      });
    }

    // Methods: only when explicitly documented in abstract or title
    const abstractMethods = abstractText ? extractMatchingMethods(abstractText) : [];
    const titleMethods = extractMatchingMethods(paper.title);
    if (abstractMethods.length > 0) {
      const sentence =
        splitSentences(abstractText).find((s) => extractMatchingMethods(s).length > 0) ??
        abstractText;
      methods.push({
        id: `M-${ref.reference_id}`,
        paper_id: paper.id,
        reference_id: ref.reference_id,
        source_scope: 'abstract_excerpt',
        method_labels: abstractMethods,
        documented_excerpt: sentence,
        caveat: 'Method descriptor extracted from abstract only; sample and protocol details require full-text review.',
      });
    } else if (titleMethods.length > 0) {
      methods.push({
        id: `M-${ref.reference_id}`,
        paper_id: paper.id,
        reference_id: ref.reference_id,
        source_scope: 'title_only',
        method_labels: titleMethods,
        documented_excerpt: paper.title,
        caveat: 'Study design term appears in title only; abstract is unavailable to confirm methodology details.',
      });
    } else {
      undocumentedMethodIds.push(paper.id);
    }

    // Limitations: only where explicitly documented in abstract
    const abstractLimitations = abstractText ? extractMatchingLimitations(abstractText) : [];
    if (abstractLimitations.length > 0) {
      const sentence =
        splitSentences(abstractText).find((s) => extractMatchingLimitations(s).length > 0) ??
        abstractText;
      limitations.push({
        id: `L-${ref.reference_id}`,
        paper_id: paper.id,
        reference_id: ref.reference_id,
        source_scope: 'abstract_excerpt',
        limitation_signals: abstractLimitations,
        documented_excerpt: sentence,
        note: 'Caution/limitation phrasing identified in abstract text. Inspect full paper for complete limitations section.',
      });
    } else {
      undocumentedLimitationIds.push(paper.id);
    }
  }

  // Agreements (shared topic concepts across >=2 papers with abstracts)
  for (const [conceptKey, entries] of papersByConcept.entries()) {
    if (entries.length >= 2) {
      const paperIds = entries.map((e) => e.paper.id);
      const refIds = entries.map((e) => e.ref.reference_id);
      agreements.push({
        id: `A-${conceptKey}`,
        concept_key: conceptKey,
        summary: `${entries.length} screened studies with abstracts reference "${formatConceptLabel(conceptKey)}".`,
        supporting_paper_ids: paperIds,
        reference_ids: refIds,
        caveat:
          'Shared concept coverage indicates topic alignment across abstracts, not statistical replication or full-text consensus.',
      });

      // Cross-study directional contrast on shared concept
      const positives = entries.filter((e) =>
        POSITIVE_DIRECTION_PATTERN.test(e.paper.abstract ?? ''),
      );
      const negatives = entries.filter((e) =>
        NEGATIVE_DIRECTION_PATTERN.test(e.paper.abstract ?? ''),
      );
      const distinctContrast =
        positives.length > 0 &&
        negatives.length > 0 &&
        positives.some((p) => negatives.some((n) => n.paper.id !== p.paper.id));

      if (distinctContrast) {
        const pair = [
          positives[0],
          negatives.find((n) => n.paper.id !== positives[0].paper.id)!,
        ];
        disagreements.push({
          id: `D-contrast-${conceptKey}`,
          kind: 'cross_study_contrast',
          summary: `Potential differing outcomes or framing on "${formatConceptLabel(conceptKey)}" between ${pair[0].ref.citation_label} and ${pair[1].ref.citation_label}.`,
          concept_keys: [conceptKey],
          supporting_paper_ids: pair.map((p) => p.paper.id),
          reference_ids: pair.map((p) => p.ref.reference_id),
          excerpts: pair.map((p) => ({
            paper_id: p.paper.id,
            reference_id: p.ref.reference_id,
            text: splitSentences(p.paper.abstract ?? '')[0] ?? (p.paper.abstract ?? ''),
          })),
          requires_full_text_check: true,
        });
      }
    }

    // Interpretations (explicitly tentative and never labelled verified_source_excerpt)
    interpretations.push({
      id: `I-${conceptKey}`,
      claim_type: 'interpretation',
      verification_status: 'human_review_required',
      concept_key: conceptKey,
      statement: `Possible theme to review: "${formatConceptLabel(conceptKey)}" appears in ${entries.length} abstract(s) related to ${profile.displayName} (${entries.map((e) => e.ref.citation_label).join(', ')}).`,
      supporting_paper_ids: entries.map((e) => e.paper.id),
      reference_ids: entries.map((e) => e.ref.reference_id),
      caveat:
        'Tentative concept-level interpretation derived from keyword patterns — NOT a directly verified source excerpt. Requires human review and does not establish causality.',
    });
  }

  // Flag evidence asymmetry if some papers have abstracts and others are title-only
  if (papersWithAbstract > 0 && papersMissingAbstract > 0) {
    disagreements.push({
      id: 'D-evidence-asymmetry',
      kind: 'evidence_asymmetry',
      summary: `Evidence asymmetry: ${papersWithAbstract} paper(s) include abstracts while ${papersMissingAbstract} paper(s) are title-only and cannot be verified for findings or agreement.`,
      concept_keys: [],
      supporting_paper_ids: missingAbstractIds,
      reference_ids: missingAbstractIds
        .map((id) => refByPaperId.get(id)?.reference_id)
        .filter((id): id is string => Boolean(id)),
      excerpts: [],
      requires_full_text_check: true,
    });
  }

  // Story angles (strictly framed as hypotheses requiring investigation — never invented when no abstract evidence exists)
  if (papersWithAbstract > 0) {
    for (const [conceptKey, entries] of papersByConcept.entries()) {
      if (storyAngles.length >= 4) break;
      const conceptLabel = formatConceptLabel(conceptKey);
      storyAngles.push({
        id: `S-${conceptKey}`,
        claim_type: 'story_hypothesis',
        title: `${profile.displayName} & ${conceptLabel.charAt(0).toUpperCase() + conceptLabel.slice(1)}`,
        hook_question: `What role does ${conceptLabel} play in ${profile.displayName.toLowerCase()}, according to the full studies?`,
        rationale: `Derived from ${entries.length} screened abstract(s) mentioning "${conceptLabel}" (${entries.map((e) => e.ref.citation_label).join(', ')}).`,
        evidence_strength:
          entries.length >= 2 && papersShortAbstract === 0
            ? 'moderate_abstract'
            : 'limited_abstract',
        established_fact: false,
        requires_investigation: true,
        supporting_paper_ids: entries.map((e) => e.paper.id),
        reference_ids: entries.map((e) => e.ref.reference_id),
        caveat:
          'Storytelling hypothesis only — not an established psychological fact. Verify full-text findings before scripting.',
      });
    }

    const abstractTension = disagreements.find((d) => d.kind === 'explicit_tension_in_abstract');
    if (abstractTension) {
      storyAngles.push({
        id: 'S-tension-tradeoff',
        claim_type: 'story_hypothesis',
        title: `Short-Term vs. Long-Term Trade-Offs in ${profile.displayName}`,
        hook_question: `Why might ${profile.displayName.toLowerCase()} appear to help in the moment yet create larger costs later?`,
        rationale: `Grounded in tension/contrast wording extracted from ${abstractTension.reference_ids.join(', ')}.`,
        evidence_strength: 'limited_abstract',
        established_fact: false,
        requires_investigation: true,
        supporting_paper_ids: abstractTension.supporting_paper_ids,
        reference_ids: abstractTension.reference_ids,
        caveat:
          'Storytelling hypothesis derived from abstract tension wording only; verify full methodology and effect sizes before publishing claims.',
      });
    }
  }

  // Preliminary lexical screening of externally submitted claims (NOT semantic fact-checking)
  if (Array.isArray(options.claimsToValidate)) {
    for (const claim of options.claimsToValidate) {
      const result = validateExternalClaim(claim, refByPaperId, paperById);
      claimValidationResults.push(result);
      if (result.status === 'flagged_unsupported') {
        unsupportedClaims.push({
          id: result.id,
          claim_text: result.claim_text,
          cited_paper_ids: result.cited_paper_ids,
          status: 'flagged_unsupported',
          check_method: result.check_method,
          scientifically_verified: false,
          requires_human_verification: true,
          reason: result.reason,
        });
      }
    }
  }

  // Build explicit evidence gaps
  const refIdsFor = (ids: string[]) =>
    ids.map((id) => refByPaperId.get(id)?.reference_id).filter((r): r is string => Boolean(r));

  if (papers.length === 0 || papersWithAbstract === 0) {
    evidenceGaps.push({
      id: 'G-insufficient',
      gap_type: 'insufficient_evidence',
      severity: 'high',
      message:
        papers.length === 0
          ? 'No research papers are stored for this topic yet. Collect research before generating story angles.'
          : 'No abstracts are available for any paper in this topic. Findings and story angles cannot be reliably supported from titles alone.',
      affected_paper_ids: missingAbstractIds,
      reference_ids: refIdsFor(missingAbstractIds),
    });
  }

  if (missingAbstractIds.length > 0) {
    evidenceGaps.push({
      id: 'G-missing-abstracts',
      gap_type: 'missing_abstract',
      severity: 'high',
      message: `${missingAbstractIds.length} of ${papers.length} paper(s) are missing abstracts and are flagged as title-only evidence.`,
      affected_paper_ids: missingAbstractIds,
      reference_ids: refIdsFor(missingAbstractIds),
    });
  }

  if (shortAbstractIds.length > 0) {
    evidenceGaps.push({
      id: 'G-short-abstracts',
      gap_type: 'short_abstract',
      severity: 'warning',
      message: `${shortAbstractIds.length} paper(s) have abstracts shorter than the ${profile.minimumAbstractLength}-character minimum.`,
      affected_paper_ids: shortAbstractIds,
      reference_ids: refIdsFor(shortAbstractIds),
    });
  }

  if (pendingIds.length > 0) {
    evidenceGaps.push({
      id: 'G-pending',
      gap_type: 'pending_screening',
      severity: 'warning',
      message: `${pendingIds.length} paper(s) are still pending screening evaluation.`,
      affected_paper_ids: pendingIds,
      reference_ids: refIdsFor(pendingIds),
    });
  }

  if (excludedIrrelevantIds.length > 0) {
    evidenceGaps.push({
      id: 'G-irrelevant',
      gap_type: 'excluded_irrelevant',
      severity: 'info',
      message: `${excludedIrrelevantIds.length} paper(s) screened as irrelevant were excluded from findings and story angles.`,
      affected_paper_ids: excludedIrrelevantIds,
      reference_ids: refIdsFor(excludedIrrelevantIds),
    });
  }

  if (undocumentedMethodIds.length > 0) {
    evidenceGaps.push({
      id: 'G-methods',
      gap_type: 'methodology_undocumented',
      severity: 'info',
      message: `${undocumentedMethodIds.length} paper(s) do not state a study methodology in the available title/abstract text.`,
      affected_paper_ids: undocumentedMethodIds,
      reference_ids: refIdsFor(undocumentedMethodIds),
    });
  }

  if (undocumentedLimitationIds.length > 0) {
    evidenceGaps.push({
      id: 'G-limitations',
      gap_type: 'limitations_undocumented',
      severity: 'info',
      message: `${undocumentedLimitationIds.length} paper(s) do not document study limitations in the available abstract text.`,
      affected_paper_ids: undocumentedLimitationIds,
      reference_ids: refIdsFor(undocumentedLimitationIds),
    });
  }

  if (unsupportedClaims.length > 0) {
    evidenceGaps.push({
      id: 'G-unsupported',
      gap_type: 'unsupported_claim_flagged',
      severity: 'high',
      message: `${unsupportedClaims.length} submitted claim(s) failed source-traceability checks and were flagged as unsupported.`,
      affected_paper_ids: Array.from(
        new Set(unsupportedClaims.flatMap((c) => c.cited_paper_ids)),
      ),
      reference_ids: [],
    });
  }

  const preliminaryLexicalMatches = claimValidationResults.filter(
    (r) => r.status === 'preliminary_lexical_match_requires_human_review',
  );
  if (preliminaryLexicalMatches.length > 0) {
    evidenceGaps.push({
      id: 'G-lexical-human-review',
      gap_type: 'insufficient_evidence',
      severity: 'warning',
      message: `${preliminaryLexicalMatches.length} submitted claim(s) passed preliminary keyword-overlap screening only. Keyword overlap does not verify scientific accuracy — human review is required.`,
      affected_paper_ids: Array.from(
        new Set(preliminaryLexicalMatches.flatMap((c) => c.cited_paper_ids)),
      ),
      reference_ids: [],
    });
  }

  const evidenceQualityRating: EvidenceQualityRating =
    papers.length === 0 || papersWithAbstract === 0
      ? 'insufficient'
      : papersMissingAbstract > 0 || papersShortAbstract > 0 || papersWithAbstract < 2
        ? 'limited_mixed'
        : 'preliminary_abstract_only';

  const reportedFindingsCount = findings.filter(
    (f) => f.claim_type === 'reported_finding',
  ).length;
  const unclassifiedExcerptsCount = findings.filter(
    (f) => f.claim_type === 'unclassified_abstract_excerpt',
  ).length;
  const titleOnlyRecordsCount = findings.filter(
    (f) => f.claim_type === 'title_only_evidence',
  ).length;
  const verifiedClaims = findings.filter(
    (f) => f.verification_status === 'verified_source_excerpt',
  ).length;
  const humanReviewRequiredClaims =
    findings.filter((f) => f.verification_status === 'human_review_required').length +
    interpretations.filter((i) => i.verification_status === 'human_review_required').length +
    preliminaryLexicalMatches.length;
  const titleOnlyClaims = findings.filter(
    (f) => f.verification_status === 'title_only',
  ).length;
  const allSupportedHaveRefs = findings
    .filter((f) => f.verification_status === 'verified_source_excerpt')
    .every((f) => f.supporting_paper_ids.length > 0 && f.reference_ids.length > 0);

  const now = new Date().toISOString();
  const dossier: ResearchDossier = {
    id: randomUUID(),
    content_id: topicRecord.id,
    topic: topicRecord.topic,
    topic_profile_id: profile.id,
    topic_profile_display_name: profile.displayName,
    extractor_version: DOSSIER_EXTRACTOR_VERSION,
    is_ai_generated: false,
    extraction_disclaimer:
      'Generated via deterministic rule-based extraction from screened titles and available abstracts only. This is NOT an AI synthesis and NOT a full-text scientific review. Lexical claim checks are preliminary screening only. Human review is required before storytelling.',
    evidence_scope: 'title_and_abstract_only',
    evidence_quality_rating: evidenceQualityRating,
    review_status: 'draft',
    review_notes: null,
    created_by: options.actor ? { userId: options.actor.userId, role: options.actor.role } : null,
    reviewed_by: null,
    created_at: now,
    updated_at: now,
    reviewed_at: null,
    counts: {
      papers_considered: papers.length,
      screened_relevant: screenedRelevant,
      screened_uncertain: screenedUncertain,
      screened_irrelevant: screenedIrrelevant,
      screened_pending: screenedPending,
      papers_with_abstract: papersWithAbstract,
      papers_missing_abstract: papersMissingAbstract,
      papers_short_abstract: papersShortAbstract,
      findings_count: reportedFindingsCount,
      unclassified_excerpts_count: unclassifiedExcerptsCount,
      title_only_records_count: titleOnlyRecordsCount,
      methods_documented_count: methods.length,
      limitations_documented_count: limitations.length,
      agreements_count: agreements.length,
      disagreements_count: disagreements.length,
      story_angles_count: storyAngles.length,
      evidence_gaps_count: evidenceGaps.length,
    },
    references,
    findings,
    interpretations,
    methods,
    limitations,
    agreements,
    disagreements,
    story_angles: storyAngles,
    evidence_gaps: evidenceGaps,
    unsupported_claims: unsupportedClaims,
    claim_validation_results: claimValidationResults,
    traceability: {
      total_claims_checked: findings.length + claimValidationResults.length,
      verified_claims: verifiedClaims,
      human_review_required_claims: humanReviewRequiredClaims,
      title_only_claims: titleOnlyClaims,
      preliminary_lexical_matches: preliminaryLexicalMatches.length,
      flagged_unsupported_claims: unsupportedClaims.length,
      validation_method: 'preliminary_lexical_screening_not_semantic_verification',
      all_supported_claims_have_references: allSupportedHaveRefs,
    },
  };

  await store.saveDossier(dossier);
  return dossier;
}

export async function reviewResearchDossier(
  dossierId: string,
  input: {
    status: unknown;
    reviewNotes?: unknown;
    actor: DossierActor;
  },
): Promise<ResearchDossier> {
  const existing = await store.getDossier(dossierId);
  if (!existing) {
    throw new DossierError('Research dossier not found.', 404);
  }

  const rawStatus = typeof input.status === 'string' ? input.status.trim().toLowerCase() : '';
  if (rawStatus !== 'draft' && rawStatus !== 'reviewed') {
    throw new DossierError('Invalid review status. Expected "draft" or "reviewed".', 400);
  }
  const nextStatus = rawStatus as DossierReviewStatus;
  const reviewNotes =
    typeof input.reviewNotes === 'string' && input.reviewNotes.trim()
      ? input.reviewNotes.trim().slice(0, 2000)
      : existing.review_notes;

  const updated = await store.updateDossierReview(
    dossierId,
    {
      review_status: nextStatus,
      review_notes: reviewNotes,
      reviewed_by: nextStatus === 'reviewed' ? { userId: input.actor.userId, role: input.actor.role } : null,
      reviewed_at: nextStatus === 'reviewed' ? new Date().toISOString() : null,
      updated_at: new Date().toISOString(),
    },
    input.actor,
  );

  if (!updated) {
    throw new DossierError('Research dossier not found.', 404);
  }
  return updated;
}
