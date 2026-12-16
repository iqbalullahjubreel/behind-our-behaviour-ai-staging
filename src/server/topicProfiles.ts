export interface TopicEvaluationProfile {
  id: string;
  displayName: string;
  primarySearchTerms: string[];
  relatedPsychologicalConcepts: Record<string, string[]>;
  searchPhrases: string[];
  minimumAbstractLength: number;
  excludedTerms?: string[];
}

export class TopicProfileError extends Error {
  statusCode: number;

  constructor(message: string, statusCode = 400) {
    super(message);
    this.name = 'TopicProfileError';
    this.statusCode = statusCode;
  }
}

export const DEFAULT_TOPIC_PROFILE_ID = 'procrastination';

export const PROCRASTINATION_RELATED_CONCEPTS: Record<string, string[]> = {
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

const BUILTIN_PROFILES: TopicEvaluationProfile[] = [
  {
    id: 'procrastination',
    displayName: 'Procrastination',
    primarySearchTerms: ['procrastinat'],
    relatedPsychologicalConcepts: PROCRASTINATION_RELATED_CONCEPTS,
    searchPhrases: [
      'procrastination and self-regulation',
      'procrastination and emotion regulation',
      'procrastination and temporal motivation theory',
      'procrastination and task aversiveness',
      'procrastination and decision making',
    ],
    minimumAbstractLength: 80,
  },
  {
    id: 'social-anxiety',
    displayName: 'Social Anxiety',
    primarySearchTerms: [
      'social anxiety',
      'social phobia',
      'fear of negative evaluation',
      'social avoidance',
    ],
    relatedPsychologicalConcepts: {
      fear_of_evaluation: ['fear of negative evaluation', 'evaluation apprehension'],
      safety_behaviours: ['safety behavior', 'safety behaviour', 'avoidance behavior', 'avoidance behaviour'],
      attentional_bias: ['attentional bias', 'threat bias', 'hypervigilance'],
      self_focused_attention: ['self-focused attention', 'self focused attention'],
      rejection_sensitivity: ['rejection sensitivity', 'fear of rejection'],
      emotion_regulation: ['emotion regulation', 'emotional regulation'],
      cognitive_distortion: ['cognitive distortion', 'negative self-belief', 'post-event processing'],
      interpersonal_distress: ['interpersonal distress', 'social interaction', 'social performance'],
      physiological_arousal: ['physiological arousal', 'autonomic arousal', 'blushing'],
      exposure_therapy: ['exposure therapy', 'cognitive behavioral therapy', 'cognitive behavioural therapy'],
    },
    searchPhrases: [
      'social anxiety and fear of negative evaluation',
      'social anxiety and safety behaviours',
      'social anxiety and emotion regulation',
      'social anxiety and attentional bias',
      'social anxiety and avoidance',
    ],
    minimumAbstractLength: 80,
    excludedTerms: ['rodent', 'mouse model', 'zebrafish', 'postoperative'],
  },
  {
    id: 'habit-formation',
    displayName: 'Habit Formation',
    primarySearchTerms: [
      'habit formation',
      'habitual behaviour',
      'habitual behavior',
      'habit loop',
      'behavioral automaticity',
      'behavioural automaticity',
    ],
    relatedPsychologicalConcepts: {
      cue_context: ['context cue', 'contextual cue', 'cue-response', 'stimulus-response'],
      automaticity: ['automaticity', 'automatic behavior', 'automatic behaviour'],
      reward_learning: ['reward learning', 'reinforcement learning', 'positive reinforcement'],
      implementation_intentions: ['implementation intention', 'if-then plan'],
      self_regulation: ['self-regulation', 'self regulation', 'self-control'],
      goal_directed_control: ['goal-directed', 'goal directed', 'habitual control'],
      behaviour_change: ['behaviour change', 'behavior change', 'behavioural intervention'],
      habit_disruption: ['habit disruption', 'habit discontinuity', 'habit breaking'],
      cue_reactivity: ['cue reactivity', 'craving'],
      repetition: ['behavioral repetition', 'behavioural repetition', 'daily repetition'],
    },
    searchPhrases: [
      'habit formation and automaticity',
      'habit formation and contextual cues',
      'habit formation and behaviour change',
      'habit formation and implementation intentions',
      'habit formation and reward learning',
    ],
    minimumAbstractLength: 80,
    excludedTerms: ['crystal habit', 'mineral habit', 'growth habit', 'plant habit'],
  },
  {
    id: 'self-sabotage',
    displayName: 'Self-Sabotage',
    primarySearchTerms: [
      'self-sabotage',
      'self sabotage',
      'self-handicapping',
      'self handicapping',
      'self-defeating behaviour',
      'self-defeating behavior',
    ],
    relatedPsychologicalConcepts: {
      self_handicapping: ['self-handicapping', 'self handicapping', 'behavioral self-handicapping'],
      fear_of_failure: ['fear of failure', 'failure avoidance'],
      impostor_phenomenon: ['impostor phenomenon', 'imposter syndrome', 'impostor syndrome'],
      self_esteem_protection: ['self-esteem', 'self worth', 'ego protection'],
      perfectionism: ['maladaptive perfectionism', 'perfectionism'],
      emotion_regulation: ['emotion regulation', 'emotional regulation', 'affect regulation'],
      avoidance_motivation: ['avoidance motivation', 'approach-avoidance'],
      cognitive_dissonance: ['cognitive dissonance', 'self-verification'],
      learned_helplessness: ['learned helplessness', 'helplessness'],
      locus_of_control: ['locus of control', 'attributional style'],
    },
    searchPhrases: [
      'self-sabotage and psychology',
      'self-handicapping and self-esteem',
      'self-defeating behaviour and emotion regulation',
      'self-handicapping and fear of failure',
      'self-sabotage and perfectionism',
    ],
    minimumAbstractLength: 80,
    excludedTerms: ['cybersecurity', 'malware', 'industrial sabotage', 'terrorism'],
  },
  {
    id: 'decision-making',
    displayName: 'Decision-Making',
    primarySearchTerms: [
      'decision making',
      'decision-making',
      'judgment and decision',
      'judgement and decision',
      'choice architecture',
    ],
    relatedPsychologicalConcepts: {
      cognitive_bias: ['cognitive bias', 'confirmation bias', 'anchoring', 'framing effect'],
      heuristics: ['heuristic', 'availability heuristic', 'representativeness'],
      dual_process: ['dual-process', 'dual process', 'system 1', 'intuitive reasoning'],
      loss_aversion: ['loss aversion', 'prospect theory', 'risk aversion'],
      delay_discounting: ['delay discounting', 'temporal discounting', 'intertemporal choice'],
      bounded_rationality: ['bounded rationality', 'satisficing'],
      affect_heuristic: ['affect heuristic', 'emotional decision', 'somatic marker'],
      risk_perception: ['risk perception', 'uncertainty', 'ambiguity aversion'],
      regret_anticipation: ['anticipated regret', 'regret aversion'],
      executive_function: ['executive function', 'working memory', 'cognitive load'],
    },
    searchPhrases: [
      'decision making and cognitive bias',
      'decision making and heuristics',
      'decision making and prospect theory',
      'decision making and delay discounting',
      'decision making and emotion',
    ],
    minimumAbstractLength: 80,
    excludedTerms: ['supply chain optimization', 'power grid dispatch', 'autonomous vehicle routing'],
  },
];

function validateStringList(value: unknown, fieldName: string, allowEmpty = false): string[] {
  if (!Array.isArray(value)) {
    throw new TopicProfileError(`Invalid topic profile: "${fieldName}" must be an array.`);
  }
  const normalized = value.map((item) => (typeof item === 'string' ? item.trim() : ''));
  if (normalized.some((item) => !item)) {
    throw new TopicProfileError(
      `Invalid topic profile: "${fieldName}" cannot contain empty or non-string entries.`,
    );
  }
  if (!allowEmpty && normalized.length === 0) {
    throw new TopicProfileError(
      `Invalid topic profile: "${fieldName}" must contain at least one entry.`,
    );
  }
  return normalized;
}

export function validateTopicProfile(input: unknown): TopicEvaluationProfile {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new TopicProfileError('Invalid topic profile: expected a configuration object.');
  }

  const raw = input as Record<string, unknown>;
  const id = typeof raw.id === 'string' ? raw.id.trim().toLowerCase() : '';
  if (!id || !/^[a-z0-9][a-z0-9-_]*$/.test(id)) {
    throw new TopicProfileError(
      'Invalid topic profile: "id" must be a non-empty alphanumeric slug.',
    );
  }

  const displayName = typeof raw.displayName === 'string' ? raw.displayName.trim() : '';
  if (!displayName) {
    throw new TopicProfileError('Invalid topic profile: "displayName" is required.');
  }

  const primarySearchTerms = validateStringList(raw.primarySearchTerms, 'primarySearchTerms');
  const searchPhrases = validateStringList(raw.searchPhrases, 'searchPhrases');

  if (
    typeof raw.minimumAbstractLength !== 'number' ||
    !Number.isFinite(raw.minimumAbstractLength) ||
    !Number.isInteger(raw.minimumAbstractLength) ||
    raw.minimumAbstractLength < 0
  ) {
    throw new TopicProfileError(
      'Invalid topic profile: "minimumAbstractLength" must be a non-negative integer.',
    );
  }

  if (
    !raw.relatedPsychologicalConcepts ||
    typeof raw.relatedPsychologicalConcepts !== 'object' ||
    Array.isArray(raw.relatedPsychologicalConcepts)
  ) {
    throw new TopicProfileError(
      'Invalid topic profile: "relatedPsychologicalConcepts" must be a concept map.',
    );
  }

  const rawConcepts = raw.relatedPsychologicalConcepts as Record<string, unknown>;
  const relatedPsychologicalConcepts: Record<string, string[]> = {};
  for (const [conceptKey, phrases] of Object.entries(rawConcepts)) {
    const cleanKey = conceptKey.trim();
    if (!cleanKey) {
      throw new TopicProfileError(
        'Invalid topic profile: "relatedPsychologicalConcepts" cannot contain empty concept names.',
      );
    }
    relatedPsychologicalConcepts[cleanKey] = validateStringList(
      phrases,
      `relatedPsychologicalConcepts.${cleanKey}`,
    );
  }

  let excludedTerms: string[] | undefined;
  if (raw.excludedTerms !== undefined) {
    excludedTerms = validateStringList(raw.excludedTerms, 'excludedTerms', true);
  }

  return {
    id,
    displayName,
    primarySearchTerms,
    relatedPsychologicalConcepts,
    searchPhrases,
    minimumAbstractLength: raw.minimumAbstractLength,
    ...(excludedTerms !== undefined ? { excludedTerms } : {}),
  };
}

export const TOPIC_PROFILES: Record<string, TopicEvaluationProfile> = Object.fromEntries(
  BUILTIN_PROFILES.map((p) => {
    const validated = validateTopicProfile(p);
    return [validated.id, validated];
  }),
);

export function listTopicProfiles(): TopicEvaluationProfile[] {
  return Object.values(TOPIC_PROFILES);
}

export function resolveTopicProfile(
  profileId?: unknown,
  customProfile?: unknown,
): TopicEvaluationProfile {
  if (customProfile !== undefined && customProfile !== null) {
    return validateTopicProfile(customProfile);
  }

  if (profileId === undefined || profileId === null) {
    return TOPIC_PROFILES[DEFAULT_TOPIC_PROFILE_ID];
  }

  if (typeof profileId !== 'string') {
    throw new TopicProfileError('Invalid topic profile ID: expected a string identifier.');
  }

  const normalizedId = profileId.trim().toLowerCase();
  if (!normalizedId) {
    throw new TopicProfileError('Invalid topic profile ID: profile identifier cannot be empty.');
  }

  const profile = TOPIC_PROFILES[normalizedId];
  if (!profile) {
    throw new TopicProfileError(
      `Unknown topic profile "${profileId.trim()}". Available profiles: ${Object.keys(TOPIC_PROFILES).join(', ')}.`,
    );
  }

  return profile;
}
