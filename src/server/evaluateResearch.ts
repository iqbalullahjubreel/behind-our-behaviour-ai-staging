import {
  DEFAULT_CONTENT_ID,
  ResearchEvaluation,
  ResearchPaper,
  store,
} from './store.js';
import { escapeRegExp } from './textUtils.js';
import {
  DEFAULT_TOPIC_PROFILE_ID,
  PROCRASTINATION_RELATED_CONCEPTS,
  TopicEvaluationProfile,
  TopicProfileError,
  resolveTopicProfile,
  validateTopicProfile,
} from './topicProfiles.js';

export const EVALUATOR_VERSION = 'rule-based-v1';
export const EVALUATOR_VERSION_V2 = 'topic-configurable-v2';

export type EvaluatorVersion = typeof EVALUATOR_VERSION | typeof EVALUATOR_VERSION_V2;

// Preserved immutable concept map for rule-based-v1
export const RELATED_CONCEPTS: Record<string, string[]> = PROCRASTINATION_RELATED_CONCEPTS;

export interface EvaluateResearchResult {
  contentId: string;
  evaluatorVersion: EvaluatorVersion;
  profileId: string;
  newEvaluations: number;
  relevant: number;
  uncertain: number;
  irrelevant: number;
  skipped: number;
  preservedHistorical: number;
  results: ResearchEvaluation[];
  logs: string[];
}

function normalizeText(value: unknown): string {
  if (!value) return '';
  return String(value).toLowerCase().replace(/\s+/g, ' ').trim();
}

function containsProcrastination(text: string): boolean {
  return /\bprocrastinat\w*\b/.test(text);
}

export function findRelatedConcepts(
  text: string,
  conceptMap: Record<string, string[]> = RELATED_CONCEPTS,
): string[] {
  const found: string[] = [];
  for (const [concept, phrases] of Object.entries(conceptMap)) {
    if (phrases.some((phrase) => text.includes(phrase.toLowerCase()))) {
      found.push(concept);
    }
  }
  return found;
}

/**
 * Immutable v1 procrastination evaluator (`rule-based-v1`).
 * Preserved unchanged for historical compatibility.
 */
export function evaluatePaper(paper: ResearchPaper): ResearchEvaluation {
  const title = normalizeText(paper.title);
  const abstract = normalizeText(paper.abstract);
  const combinedText = `${title} ${abstract}`;

  const titleMentionsTopic = containsProcrastination(title);
  const abstractMentionsTopic = containsProcrastination(abstract);
  const relatedConcepts = findRelatedConcepts(combinedText, RELATED_CONCEPTS);

  let score = 0;
  let status: 'relevant' | 'uncertain' | 'irrelevant' = 'uncertain';
  let reason = '';

  if (titleMentionsTopic) {
    score = 65;
    if (abstract) {
      score += 20;
      score += Math.min(relatedConcepts.length * 3, 15);
      status = 'relevant';
      reason =
        'The title directly mentions procrastination. An abstract is available for further research review.';
    } else {
      status = 'uncertain';
      reason =
        'The title directly mentions procrastination, but no abstract is available. Further evaluation is required.';
    }
  } else if (abstractMentionsTopic) {
    const matches = abstract.match(/\bprocrastinat\w*\b/g) ?? [];
    score = 45 + Math.min(matches.length * 5, 25);
    score += Math.min(relatedConcepts.length * 3, 15);
    score = Math.min(score, 85);

    status = score >= 65 ? 'relevant' : 'uncertain';
    reason =
      'Procrastination appears in the abstract but not the title. The paper needs closer examination.';
  } else if (relatedConcepts.length >= 2) {
    score = Math.min(35 + relatedConcepts.length * 7, 60);
    status = 'uncertain';
    reason =
      'The paper discusses related psychological concepts but does not explicitly mention procrastination. Its relevance needs manual verification.';
  } else if (relatedConcepts.length === 1) {
    score = 25;
    status = 'uncertain';
    reason =
      'The paper contains one related concept but no explicit mention of procrastination. Do not reject without further examination.';
  } else {
    score = 5;
    status = 'irrelevant';
    reason =
      'Neither procrastination nor the selected related concepts were identified in the available text. This is a preliminary screening decision.';
  }

  if (!abstract) {
    reason += ' Abstract unavailable.';
  }

  return {
    paper_id: paper.id,
    screening_status: status,
    relevance_score: Math.min(score, 100),
    screening_reason: reason,
    evaluator_version: EVALUATOR_VERSION,
    evaluated_at: new Date().toISOString(),
  };
}

function countTermMatches(text: string, terms: string[]): number {
  if (!text) return 0;
  let total = 0;
  for (const term of terms) {
    const clean = term.trim().toLowerCase();
    if (!clean) continue;
    const pattern = new RegExp(`\\b${escapeRegExp(clean)}\\w*\\b`, 'g');
    const matches = text.match(pattern);
    if (matches) total += matches.length;
  }
  return total;
}

function findExcludedMatches(text: string, excludedTerms: string[] = []): string[] {
  if (!text || excludedTerms.length === 0) return [];
  const matched: string[] = [];
  for (const term of excludedTerms) {
    const clean = term.trim().toLowerCase();
    if (clean && text.includes(clean)) {
      matched.push(term.trim());
    }
  }
  return matched;
}

/**
 * Topic-configurable v2 evaluator (`topic-configurable-v2`).
 * Transparent, deterministic keyword/concept screening (not scientific validation).
 */
export function evaluatePaperWithProfile(
  paper: ResearchPaper,
  profileInput: TopicEvaluationProfile,
): ResearchEvaluation {
  const profile = validateTopicProfile(profileInput);
  const title = normalizeText(paper.title);
  const abstract = normalizeText(paper.abstract);
  const combinedText = `${title} ${abstract}`;

  const hasAbstract = abstract.length > 0;
  const isShortAbstract = hasAbstract && abstract.length < profile.minimumAbstractLength;
  const hasAdequateAbstract = hasAbstract && abstract.length >= profile.minimumAbstractLength;

  const excludedMatches = findExcludedMatches(combinedText, profile.excludedTerms);
  if (excludedMatches.length > 0) {
    return {
      paper_id: paper.id,
      screening_status: 'irrelevant',
      relevance_score: 5,
      screening_reason:
        `[${profile.displayName}] Excluded term(s) matched (${excludedMatches.join(', ')}). ` +
        'Screened out by topic profile rules; keyword screening is not scientific validation.',
      evaluator_version: EVALUATOR_VERSION_V2,
      evaluated_at: new Date().toISOString(),
    };
  }

  const titlePrimaryMatches = countTermMatches(title, profile.primarySearchTerms);
  const abstractPrimaryMatches = countTermMatches(abstract, profile.primarySearchTerms);
  const relatedConcepts = findRelatedConcepts(
    combinedText,
    profile.relatedPsychologicalConcepts,
  );

  let score = 0;
  let status: 'relevant' | 'uncertain' | 'irrelevant' = 'uncertain';
  let reason = '';

  if (titlePrimaryMatches > 0) {
    score = 65;
    if (hasAdequateAbstract) {
      score += 20;
      score += Math.min(relatedConcepts.length * 3, 15);
      status = 'relevant';
      reason =
        `[${profile.displayName}] Title matches primary topic terms and an abstract meeting the ${profile.minimumAbstractLength}-character minimum is available ` +
        `(${relatedConcepts.length} related concept(s) matched). Preliminary keyword screening only; not scientific validation.`;
    } else if (isShortAbstract) {
      score += 5 + Math.min(relatedConcepts.length * 2, 10);
      status = 'uncertain';
      reason =
        `[${profile.displayName}] Title matches primary topic terms, but the abstract is below the ${profile.minimumAbstractLength}-character minimum and requires manual review.`;
    } else {
      status = 'uncertain';
      reason =
        `[${profile.displayName}] Title matches primary topic terms, but no abstract is available. Further evaluation is required.`;
    }
  } else if (abstractPrimaryMatches > 0) {
    score = 45 + Math.min(abstractPrimaryMatches * 5, 25) + Math.min(relatedConcepts.length * 3, 15);
    if (isShortAbstract) {
      score = Math.min(score, 60);
      status = 'uncertain';
      reason =
        `[${profile.displayName}] Primary topic term appears in a short abstract (< ${profile.minimumAbstractLength} chars). Needs fuller context before acceptance.`;
    } else {
      score = Math.min(score, 85);
      status = score >= 65 ? 'relevant' : 'uncertain';
      reason =
        `[${profile.displayName}] Primary topic term appears in the abstract (${abstractPrimaryMatches} match(es)) with ${relatedConcepts.length} related concept(s). Preliminary screening only; requires closer review.`;
    }
  } else if (relatedConcepts.length >= 2) {
    score = Math.min(35 + relatedConcepts.length * 7, hasAdequateAbstract ? 60 : 50);
    status = 'uncertain';
    reason =
      `[${profile.displayName}] Paper discusses ${relatedConcepts.length} related psychological concepts (${relatedConcepts.join(', ')}) without explicit primary topic terms. Manual verification needed.`;
  } else if (relatedConcepts.length === 1) {
    score = 25;
    status = 'uncertain';
    reason =
      `[${profile.displayName}] Paper contains one related concept (${relatedConcepts[0]}) without explicit primary topic terms. Do not reject without further review.`;
  } else {
    score = 5;
    status = 'irrelevant';
    reason =
      `[${profile.displayName}] Neither primary topic terms nor configured related concepts were detected. Preliminary keyword screening decision.`;
  }

  if (!hasAbstract) {
    reason += ' Abstract unavailable.';
  } else if (isShortAbstract) {
    reason += ` Abstract shorter than minimum length (${profile.minimumAbstractLength} chars).`;
  }

  return {
    paper_id: paper.id,
    screening_status: status,
    relevance_score: Math.min(score, 100),
    screening_reason: reason,
    evaluator_version: EVALUATOR_VERSION_V2,
    evaluated_at: new Date().toISOString(),
  };
}

export async function runEvaluateResearch(options?: {
  contentId?: string;
  reevaluateAll?: boolean;
  profileId?: string;
  customProfile?: TopicEvaluationProfile;
  evaluatorVersion?: EvaluatorVersion;
  onProgress?: (update: { stage: string; percent: number; message: string }) => void;
}): Promise<EvaluateResearchResult> {
  const contentId = options?.contentId || DEFAULT_CONTENT_ID;
  const reevaluateAll = options?.reevaluateAll ?? false;

  if (
    options?.evaluatorVersion !== undefined &&
    options.evaluatorVersion !== EVALUATOR_VERSION &&
    options.evaluatorVersion !== EVALUATOR_VERSION_V2
  ) {
    throw new TopicProfileError(
      `Invalid evaluatorVersion "${String(options.evaluatorVersion)}". Expected "${EVALUATOR_VERSION}" or "${EVALUATOR_VERSION_V2}".`,
    );
  }

  const hasExplicitProfile =
    options?.profileId !== undefined || options?.customProfile !== undefined;

  const profile = resolveTopicProfile(options?.profileId, options?.customProfile);

  const evaluatorVersion: EvaluatorVersion =
    options?.evaluatorVersion ??
    (hasExplicitProfile ? EVALUATOR_VERSION_V2 : EVALUATOR_VERSION);

  const logs: string[] = [];
  logs.push(`Evaluator: ${evaluatorVersion} (profile: ${profile.id})`);
  logs.push('Loading research papers...');
  options?.onProgress?.({
    stage: 'loading_papers',
    percent: 20,
    message: `Loading papers for ${profile.displayName} (${evaluatorVersion})...`,
  });
  const papers = await store.listPapers(contentId);
  logs.push(`Research papers loaded: ${papers.length}`);

  if (papers.length === 0) {
    return {
      contentId,
      evaluatorVersion,
      profileId: profile.id,
      newEvaluations: 0,
      relevant: 0,
      uncertain: 0,
      irrelevant: 0,
      skipped: 0,
      preservedHistorical: 0,
      results: [],
      logs,
    };
  }

  logs.push('Loading existing evaluation records...');
  const existingList = await store.listEvaluations();
  const existingMap = new Map(existingList.map((e) => [e.paper_id, e]));

  const results: ResearchEvaluation[] = [];
  let skipped = 0;
  let preservedHistorical = 0;

  options?.onProgress?.({
    stage: 'scoring',
    percent: 60,
    message: `Scoring ${papers.length} paper(s) with ${evaluatorVersion}...`,
  });

  for (const paper of papers) {
    const existing = existingMap.get(paper.id);
    const currentStatus = existing?.screening_status ?? 'pending';

    // Preserve historical rule-based-v1 records when running topic-configurable-v2
    if (
      evaluatorVersion === EVALUATOR_VERSION_V2 &&
      existing?.evaluator_version === EVALUATOR_VERSION &&
      currentStatus !== 'pending'
    ) {
      skipped += 1;
      preservedHistorical += 1;
      logs.push(`Preserved historical ${EVALUATOR_VERSION} evaluation for "${paper.title}"`);
      continue;
    }

    if (!reevaluateAll && currentStatus !== 'pending') {
      skipped += 1;
      continue;
    }

    const result =
      evaluatorVersion === EVALUATOR_VERSION_V2
        ? evaluatePaperWithProfile(paper, profile)
        : evaluatePaper(paper);

    results.push(result);
    logs.push(
      `[${result.screening_status.toUpperCase()}] ${paper.title || 'Untitled'} (${result.relevance_score}/100)`,
    );
  }

  if (results.length > 0) {
    options?.onProgress?.({
      stage: 'saving_evaluations',
      percent: 90,
      message: `Saving ${results.length} evaluation(s)...`,
    });
    logs.push(`Saving ${results.length} evaluations...`);
    await store.saveEvaluations(results);
    logs.push('Evaluations saved successfully.');
  } else {
    logs.push('No new evaluations to save.');
  }

  const counts = { relevant: 0, uncertain: 0, irrelevant: 0 };
  for (const r of results) {
    if (r.screening_status === 'relevant') counts.relevant += 1;
    else if (r.screening_status === 'uncertain') counts.uncertain += 1;
    else if (r.screening_status === 'irrelevant') counts.irrelevant += 1;
  }

  logs.push(
    `Summary — New: ${results.length}, Relevant: ${counts.relevant}, Uncertain: ${counts.uncertain}, Irrelevant: ${counts.irrelevant}, Skipped: ${skipped}`,
  );

  return {
    contentId,
    evaluatorVersion,
    profileId: profile.id || DEFAULT_TOPIC_PROFILE_ID,
    newEvaluations: results.length,
    relevant: counts.relevant,
    uncertain: counts.uncertain,
    irrelevant: counts.irrelevant,
    skipped,
    preservedHistorical,
    results,
    logs,
  };
}
