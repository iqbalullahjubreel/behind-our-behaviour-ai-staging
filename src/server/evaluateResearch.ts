import {
  DEFAULT_CONTENT_ID,
  ResearchEvaluation,
  ResearchPaper,
  store,
} from './store.js';

export const EVALUATOR_VERSION = 'rule-based-v1';

export const RELATED_CONCEPTS: Record<string, string[]> = {
  emotion_regulation: [
    'emotion regulation',
    'emotional regulation',
    'emotion regulation difficulties',
  ],
  self_regulation: ['self-regulation', 'self regulation', 'self-regulatory'],
  task_aversiveness: ['task aversiveness', 'aversive task'],
  motivation: ['temporal motivation', 'motivation theory', 'motivation'],
  self_control: ['self-control', 'self control'],
  decision_making: ['decision making', 'decision-making'],
  goal_pursuit: ['goal pursuit', 'goal setting', 'goal achievement'],
  delay_discounting: ['delay discounting', 'temporal discounting'],
  academic_behaviour: [
    'academic performance',
    'academic achievement',
    'academic behaviour',
    'academic behavior',
  ],
  adhd: ['adhd', 'attention deficit'],
};

export interface EvaluateResearchResult {
  contentId: string;
  newEvaluations: number;
  relevant: number;
  uncertain: number;
  irrelevant: number;
  skipped: number;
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

export function findRelatedConcepts(text: string): string[] {
  const found: string[] = [];
  for (const [concept, phrases] of Object.entries(RELATED_CONCEPTS)) {
    if (phrases.some((phrase) => text.includes(phrase))) {
      found.push(concept);
    }
  }
  return found;
}

export function evaluatePaper(paper: ResearchPaper): ResearchEvaluation {
  const title = normalizeText(paper.title);
  const abstract = normalizeText(paper.abstract);
  const combinedText = `${title} ${abstract}`;

  const titleMentionsTopic = containsProcrastination(title);
  const abstractMentionsTopic = containsProcrastination(abstract);
  const relatedConcepts = findRelatedConcepts(combinedText);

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

export async function runEvaluateResearch(options?: {
  contentId?: string;
  reevaluateAll?: boolean;
}): Promise<EvaluateResearchResult> {
  const contentId = options?.contentId || DEFAULT_CONTENT_ID;
  const reevaluateAll = options?.reevaluateAll ?? false;
  const logs: string[] = [];

  logs.push('Loading research papers...');
  const papers = await store.listPapers(contentId);
  logs.push(`Research papers loaded: ${papers.length}`);

  if (papers.length === 0) {
    return {
      contentId,
      newEvaluations: 0,
      relevant: 0,
      uncertain: 0,
      irrelevant: 0,
      skipped: 0,
      results: [],
      logs,
    };
  }

  logs.push('Loading existing evaluation records...');
  const existingList = await store.listEvaluations();
  const existingMap = new Map(existingList.map((e) => [e.paper_id, e.screening_status]));

  const results: ResearchEvaluation[] = [];
  let skipped = 0;

  for (const paper of papers) {
    const currentStatus = existingMap.get(paper.id) ?? 'pending';
    if (!reevaluateAll && currentStatus !== 'pending') {
      skipped += 1;
      continue;
    }

    const result = evaluatePaper(paper);
    results.push(result);
    logs.push(
      `[${result.screening_status.toUpperCase()}] ${paper.title || 'Untitled'} (${result.relevance_score}/100)`,
    );
  }

  if (results.length > 0) {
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
    newEvaluations: results.length,
    relevant: counts.relevant,
    uncertain: counts.uncertain,
    irrelevant: counts.irrelevant,
    skipped,
    results,
    logs,
  };
}
