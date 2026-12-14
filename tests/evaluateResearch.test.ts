import { beforeEach, describe, expect, it } from 'vitest';
import {
  EVALUATOR_VERSION,
  evaluatePaper,
  findRelatedConcepts,
  runEvaluateResearch,
} from '../src/server/evaluateResearch.js';
import { DEFAULT_CONTENT_ID, ResearchPaper, resetMockStoreForTests, store } from '../src/server/store.js';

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
});
