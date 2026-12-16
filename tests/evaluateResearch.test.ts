import { beforeEach, describe, expect, it } from 'vitest';
import {
  EVALUATOR_VERSION,
  EVALUATOR_VERSION_V2,
  evaluatePaper,
  evaluatePaperWithProfile,
  findRelatedConcepts,
  runEvaluateResearch,
} from '../src/server/evaluateResearch.js';
import { DEFAULT_CONTENT_ID, ResearchPaper, resetMockStoreForTests, store } from '../src/server/store.js';
import { TOPIC_PROFILES } from '../src/server/topicProfiles.js';

function makePaper(overrides: Partial<ResearchPaper>): ResearchPaper {
  return {
    id: 'test-paper-1',
    content_id: DEFAULT_CONTENT_ID,
    title: 'Sample Study',
    doi: null,
    abstract: null,
    authors: ['A. Author'],
    publication_year: 2023,
    publication_name: 'Journal of Psychology',
    source_url: 'https://doi.org/10.1000/test',
    metadata: {},
    ...overrides,
  };
}

describe('evaluateResearch', () => {
  beforeEach(() => {
    resetMockStoreForTests();
  });

  it('identifies all matching related psychological concepts', () => {
    const concepts = findRelatedConcepts(
      'emotion regulation and self-regulation difficulties relate to task aversiveness, temporal motivation, self-control, decision-making, goal pursuit, delay discounting, academic performance, and adhd.',
    );
    expect(concepts).toEqual([
      'emotion_regulation',
      'self_regulation',
      'task_aversiveness',
      'motivation',
      'self_control',
      'decision_making',
      'goal_pursuit',
      'delay_discounting',
      'academic_behaviour',
      'adhd',
    ]);
  });

  it('scores Case 1: title mentions procrastination with abstract and related concepts', () => {
    const result = evaluatePaper(
      makePaper({
        title: 'Understanding Procrastination in Students',
        abstract:
          'We examine emotion regulation, self-regulation, task aversiveness, motivation, self-control, and delay discounting.',
      }),
    );

    expect(result.screening_status).toBe('relevant');
    expect(result.relevance_score).toBe(100);
    expect(result.evaluator_version).toBe(EVALUATOR_VERSION);
    expect(result.screening_reason).toContain('title directly mentions procrastination');
  });

  it('scores Case 1 without abstract as uncertain with Abstract unavailable suffix', () => {
    const result = evaluatePaper(
      makePaper({
        title: 'Why Procrastination Happens',
        abstract: null,
      }),
    );

    expect(result.screening_status).toBe('uncertain');
    expect(result.relevance_score).toBe(65);
    expect(result.screening_reason).toContain('Abstract unavailable.');
  });

  it('scores Case 2: procrastination in abstract only (relevant when >= 65, uncertain when < 65)', () => {
    const strongAbstract = evaluatePaper(
      makePaper({
        title: 'Mood Repair and Academic Outcomes',
        abstract:
          'Procrastination is linked to emotion regulation. Procrastination and procrastinating habits undermine self-control and goal pursuit. Procrastinators struggle with task aversiveness.',
      }),
    );
    expect(strongAbstract.screening_status).toBe('relevant');
    expect(strongAbstract.relevance_score).toBe(77);

    const weakAbstract = evaluatePaper(
      makePaper({
        title: 'Daily Habits',
        abstract: 'A brief mention of procrastination without other signals.',
      }),
    );
    expect(weakAbstract.screening_status).toBe('uncertain');
    expect(weakAbstract.relevance_score).toBe(50);
  });

  it('scores Case 3, Case 4, and Case 5 accurately', () => {
    const twoConcepts = evaluatePaper(
      makePaper({
        title: 'Emotion Regulation and Self-Control',
        abstract: 'Examining emotion regulation and self-control in adults.',
      }),
    );
    expect(twoConcepts.screening_status).toBe('uncertain');
    expect(twoConcepts.relevance_score).toBe(49);

    const oneConcept = evaluatePaper(
      makePaper({
        title: 'ADHD Screening in Adults',
        abstract: 'A clinical review of ADHD diagnosis.',
      }),
    );
    expect(oneConcept.screening_status).toBe('uncertain');
    expect(oneConcept.relevance_score).toBe(25);

    const irrelevant = evaluatePaper(
      makePaper({
        title: 'Botanical Taxonomy of Alpine Moss',
        abstract: null,
      }),
    );
    expect(irrelevant.screening_status).toBe('irrelevant');
    expect(irrelevant.relevance_score).toBe(5);
    expect(irrelevant.screening_reason).toContain('Abstract unavailable.');
  });

  it('evaluates only pending papers unless reevaluateAll is true', async () => {
    const firstRun = await runEvaluateResearch({ contentId: DEFAULT_CONTENT_ID });
    expect(firstRun.newEvaluations).toBe(4);
    expect(firstRun.relevant).toBe(1);
    expect(firstRun.uncertain).toBe(3);
    expect(firstRun.skipped).toBe(0);
    expect(firstRun.evaluatorVersion).toBe(EVALUATOR_VERSION);

    const secondRun = await runEvaluateResearch({ contentId: DEFAULT_CONTENT_ID });
    expect(secondRun.newEvaluations).toBe(0);
    expect(secondRun.skipped).toBe(4);

    // Enrich one paper's abstract and re-evaluate all
    await store.updatePaper('paper-steel-2007', {
      abstract: 'Procrastination is a quintessential self-regulatory failure involving temporal motivation.',
    });
    const thirdRun = await runEvaluateResearch({
      contentId: DEFAULT_CONTENT_ID,
      reevaluateAll: true,
    });
    expect(thirdRun.newEvaluations).toBe(4);
    expect(thirdRun.relevant).toBe(2);
    expect(thirdRun.uncertain).toBe(2);
  });

  it('evaluates papers deterministically across all 5 built-in topic profiles using topic-configurable-v2', () => {
    const samples: Array<{
      profileId: keyof typeof TOPIC_PROFILES;
      title: string;
      abstract: string;
    }> = [
      {
        profileId: 'procrastination',
        title: 'Procrastination and Task Aversiveness',
        abstract:
          'This longitudinal study evaluates procrastination, emotion regulation, self-regulation, and delay discounting in university cohorts.',
      },
      {
        profileId: 'social-anxiety',
        title: 'Social Anxiety and Fear of Negative Evaluation',
        abstract:
          'Participants with social anxiety showed heightened attentional bias, safety behavior usage, and rejection sensitivity during social interaction tasks.',
      },
      {
        profileId: 'habit-formation',
        title: 'Habit Formation and Behavioral Automaticity',
        abstract:
          'Repeated daily repetition in stable context cues strengthened behavioral automaticity, implementation intentions, and reward learning mechanisms.',
      },
      {
        profileId: 'self-sabotage',
        title: 'Self-Handicapping and Fear of Failure in Achievement Settings',
        abstract:
          'Students reporting high maladaptive perfectionism and impostor phenomenon engaged in behavioral self-handicapping to protect self-esteem.',
      },
      {
        profileId: 'decision-making',
        title: 'Decision Making Under Uncertainty and Loss Aversion',
        abstract:
          'Cognitive bias, heuristics, dual-process reasoning, and delay discounting shaped intertemporal choice and risk perception across experimental trials.',
      },
    ];

    for (const sample of samples) {
      const profile = TOPIC_PROFILES[sample.profileId];
      const evaluation = evaluatePaperWithProfile(
        makePaper({
          title: sample.title,
          abstract: sample.abstract,
        }),
        profile,
      );
      expect(evaluation.evaluator_version).toBe(EVALUATOR_VERSION_V2);
      expect(evaluation.screening_status).toBe('relevant');
      expect(evaluation.relevance_score).toBeGreaterThanOrEqual(85);
      expect(evaluation.screening_reason).toContain(profile.displayName);
    }
  });

  it('handles missing/short abstracts and excluded terms safely in topic-configurable-v2', () => {
    const socialProfile = TOPIC_PROFILES['social-anxiety'];
    const habitProfile = TOPIC_PROFILES['habit-formation'];

    const missingAbs = evaluatePaperWithProfile(
      makePaper({ title: 'Social Anxiety in Adults', abstract: null }),
      socialProfile,
    );
    expect(missingAbs.screening_status).toBe('uncertain');
    expect(missingAbs.screening_reason).toContain('Abstract unavailable.');

    const shortAbs = evaluatePaperWithProfile(
      makePaper({
        title: 'Social Anxiety in Adults',
        abstract: 'Too short to evaluate social anxiety safely.',
      }),
      socialProfile,
    );
    expect(shortAbs.screening_status).toBe('uncertain');
    expect(shortAbs.screening_reason).toContain('minimum');

    const excluded = evaluatePaperWithProfile(
      makePaper({
        title: 'Crystal Habit and Mineral Habit Formation',
        abstract:
          'This geology paper examines crystal habit variations and mineral habit geometry under high pressure.',
      }),
      habitProfile,
    );
    expect(excluded.screening_status).toBe('irrelevant');
    expect(excluded.relevance_score).toBe(5);
    expect(excluded.screening_reason).toContain('Excluded term(s) matched');
  });

  it('preserves historical rule-based-v1 evaluations without overwriting when running topic-configurable-v2', async () => {
    // 1. Score default procrastination papers under rule-based-v1
    const v1Run = await runEvaluateResearch({ contentId: DEFAULT_CONTENT_ID });
    expect(v1Run.evaluatorVersion).toBe(EVALUATOR_VERSION);
    expect(v1Run.newEvaluations).toBe(4);

    // 2. Add a new paper on the same contentId and run topic-configurable-v2 with reevaluateAll: true
    await store.saveSource({
      content_id: DEFAULT_CONTENT_ID,
      source_provider: 'openalex',
      source_type: 'academic',
      title: 'Social Anxiety and Attentional Bias in Adults',
      authors: ['S. Researcher'],
      publication_year: 2024,
      publication_name: 'Anxiety Research',
      doi: '10.1000/sa-1',
      source_url: 'https://doi.org/10.1000/sa-1',
      evidence_note: 'test',
      source_metadata: {
        abstract:
          'Individuals experiencing social anxiety demonstrate fear of negative evaluation, safety behavior reliance, and heightened attentional bias.',
      },
    });

    const v2Run = await runEvaluateResearch({
      contentId: DEFAULT_CONTENT_ID,
      profileId: 'social-anxiety',
      reevaluateAll: true,
    });

    expect(v2Run.evaluatorVersion).toBe(EVALUATOR_VERSION_V2);
    expect(v2Run.profileId).toBe('social-anxiety');
    expect(v2Run.preservedHistorical).toBe(4);
    expect(v2Run.newEvaluations).toBe(1);
    expect(v2Run.relevant).toBe(1);

    // Verify historical v1 records remain untouched
    const evals = await store.listEvaluations();
    const steelEval = evals.find((e) => e.paper_id === 'paper-steel-2007');
    expect(steelEval?.evaluator_version).toBe(EVALUATOR_VERSION);
  });
});
