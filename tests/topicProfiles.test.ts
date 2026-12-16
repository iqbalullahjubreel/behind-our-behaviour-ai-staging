import { describe, expect, it } from 'vitest';
import {
  DEFAULT_TOPIC_PROFILE_ID,
  TOPIC_PROFILES,
  TopicProfileError,
  listTopicProfiles,
  resolveTopicProfile,
  validateTopicProfile,
} from '../src/server/topicProfiles.js';

describe('topicProfiles', () => {
  it('registers all 5 validated psychology topic profiles', () => {
    const profiles = listTopicProfiles();
    const ids = profiles.map((p) => p.id);
    expect(ids).toEqual([
      'procrastination',
      'social-anxiety',
      'habit-formation',
      'self-sabotage',
      'decision-making',
    ]);

    for (const profile of profiles) {
      expect(profile.displayName.length).toBeGreaterThan(0);
      expect(profile.primarySearchTerms.length).toBeGreaterThan(0);
      expect(profile.searchPhrases.length).toBeGreaterThan(0);
      expect(Object.keys(profile.relatedPsychologicalConcepts).length).toBeGreaterThanOrEqual(5);
      expect(profile.minimumAbstractLength).toBeGreaterThanOrEqual(80);
    }
  });

  it('defaults safely to procrastination when profileId is omitted or null', () => {
    expect(resolveTopicProfile().id).toBe(DEFAULT_TOPIC_PROFILE_ID);
    expect(resolveTopicProfile(undefined).id).toBe('procrastination');
    expect(resolveTopicProfile(null).id).toBe('procrastination');
    expect(resolveTopicProfile('  SOCIAL-ANXIETY ').id).toBe('social-anxiety');
    expect(TOPIC_PROFILES['decision-making'].displayName).toBe('Decision-Making');
  });

  it('rejects empty, non-string, and unknown profile identifiers', () => {
    expect(() => resolveTopicProfile('')).toThrow(TopicProfileError);
    expect(() => resolveTopicProfile('   ')).toThrow(TopicProfileError);
    expect(() => resolveTopicProfile(123)).toThrow(TopicProfileError);
    expect(() => resolveTopicProfile('unknown-topic')).toThrow(TopicProfileError);
  });

  it('validates custom topic profiles and rejects malformed configurations', () => {
    const valid = validateTopicProfile({
      id: 'burnout-recovery',
      displayName: 'Burnout Recovery',
      primarySearchTerms: ['burnout'],
      relatedPsychologicalConcepts: {
        emotional_exhaustion: ['emotional exhaustion'],
      },
      searchPhrases: ['burnout and emotional exhaustion'],
      minimumAbstractLength: 80,
      excludedTerms: ['engine burnout'],
    });
    expect(valid.id).toBe('burnout-recovery');

    expect(() => validateTopicProfile(null)).toThrow(TopicProfileError);
    expect(() => validateTopicProfile({ ...valid, id: 'bad id!' })).toThrow(TopicProfileError);
    expect(() => validateTopicProfile({ ...valid, displayName: ' ' })).toThrow(TopicProfileError);
    expect(() => validateTopicProfile({ ...valid, primarySearchTerms: [] })).toThrow(
      TopicProfileError,
    );
    expect(() => validateTopicProfile({ ...valid, searchPhrases: [''] })).toThrow(
      TopicProfileError,
    );
    expect(() => validateTopicProfile({ ...valid, minimumAbstractLength: -1 })).toThrow(
      TopicProfileError,
    );
    expect(() => validateTopicProfile({ ...valid, excludedTerms: [123] })).toThrow(
      TopicProfileError,
    );
  });
});
