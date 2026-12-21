import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../server.js';
import { MockTestAuthProvider } from '../src/server/auth.js';
import { loadServerConfig } from '../src/server/config.js';
import { DEFAULT_CONTENT_ID, resetMockStoreForTests } from '../src/server/store.js';

describe('Stage 1H — Story Intelligence Foundation', () => {
  const testConfig = loadServerConfig({ APP_ENV: 'staging', NODE_ENV: 'test' });
  const authProvider = new MockTestAuthProvider();
  const app = createApp({ config: testConfig, registerFallbacks: true, authProvider });

  let adminToken = '';
  let researcherToken = '';
  let viewerToken = '';

  beforeEach(async () => {
    resetMockStoreForTests();
    authProvider.reset();

    const [adminLogin, researcherLogin, viewerLogin] = await Promise.all([
      request(app).post('/api/auth/login').send({ identityId: 'test-admin' }),
      request(app).post('/api/auth/login').send({ identityId: 'test-researcher' }),
      request(app).post('/api/auth/login').send({ identityId: 'test-viewer' }),
    ]);

    adminToken = adminLogin.body.token;
    researcherToken = researcherLogin.body.token;
    viewerToken = viewerLogin.body.token;
  });

  it('creates, validates, filters, retrieves, and edits story projects with extensible genres', async () => {
    // Validation errors
    expect(
      (
        await request(app)
          .post('/api/stories')
          .set('Authorization', `Bearer ${researcherToken}`)
          .send({ title: '   ' })
      ).status,
    ).toBe(400);
    expect(
      (
        await request(app)
          .post('/api/stories')
          .set('Authorization', `Bearer ${researcherToken}`)
          .send({ title: 'Bad Class', classification: 'rumour' })
      ).status,
    ).toBe(400);
    expect(
      (
        await request(app)
          .post('/api/stories')
          .set('Authorization', `Bearer ${researcherToken}`)
          .send({ title: 'Bad Structure', structureType: 'trilogy' })
      ).status,
    ).toBe(400);

    // Custom genre works without redesigning schema
    const createRes = await request(app)
      .post('/api/stories')
      .set('Authorization', `Bearer ${researcherToken}`)
      .send({
        title: 'The Quiet Signal',
        description: 'A late-night radio operator hears a broadcast from her own apartment.',
        genre: 'neo-noir-survival',
        tags: ['mystery', 'twist', 'cliffhanger'],
        classification: 'fictional',
        structureType: 'series',
        targetDurationSeconds: 75,
        intendedPlatform: 'YouTube Shorts',
        intendedAudience: 'Thriller fans',
        brief: {
          premise: 'An isolated operator intercepts a voice giving instructions 10 minutes ahead.',
          opening_hook: 'She recorded her own voice warning her not to answer the door.',
          central_conflict: 'Follow the warning or break the loop.',
          stakes: 'If she stays silent, someone upstairs vanishes.',
        },
      });

    expect(createRes.status).toBe(201);
    expect(createRes.body.genre).toBe('neo-noir-survival');
    expect(createRes.body.workflow_status).toBe('draft');
    expect(createRes.body.script_production_eligible).toBe(false);
    expect(createRes.body.persistence).toBe('in-memory');
    expect(createRes.body.created_by).toEqual({
      userId: 'test-researcher',
      role: 'RESEARCHER',
    });
    expect(createRes.body.brief.classification).toBe('fictional');

    const storyId = createRes.body.id as string;

    // List and filter
    const listRes = await request(app)
      .get('/api/stories?genre=neo-noir-survival&classification=fictional&structureType=series')
      .set('Authorization', `Bearer ${viewerToken}`);
    expect(listRes.status).toBe(200);
    expect(listRes.body.stories).toHaveLength(1);
    expect(listRes.body.persistence).toBe('in-memory');
    expect(Array.isArray(listRes.body.suggestedGenres)).toBe(true);

    // Edit brief and metadata
    const patchRes = await request(app)
      .patch(`/api/stories/${storyId}`)
      .set('Authorization', `Bearer ${researcherToken}`)
      .send({
        targetDurationSeconds: 90,
        brief: {
          ending_and_payoff: 'The broadcast came from the apartment basement tape deck.',
        },
      });
    expect(patchRes.status).toBe(200);
    expect(patchRes.body.target_duration_seconds).toBe(90);
    expect(patchRes.body.brief.ending_and_payoff).toContain('basement tape deck');
    expect(patchRes.body.brief.opening_hook).toContain('recorded her own voice');

    // Detail retrieval
    const getRes = await request(app)
      .get(`/api/stories/${storyId}`)
      .set('Authorization', `Bearer ${viewerToken}`);
    expect(getRes.status).toBe(200);
    expect(getRes.body.id).toBe(storyId);
    expect(getRes.body.continuity_report).toBeDefined();

    // Missing story 404
    expect(
      (
        await request(app)
          .get('/api/stories/does-not-exist')
          .set('Authorization', `Bearer ${viewerToken}`)
      ).status,
    ).toBe(404);
  });

  it('distinguishes fictional, documented_real, and inspired_by_real_events integrity rules', async () => {
    // 1. Fictional story: no citations required, creative addition allowed
    const ficRes = await request(app)
      .post('/api/stories')
      .set('Authorization', `Bearer ${researcherToken}`)
      .send({ title: 'The Clockwork Staircase', classification: 'fictional', genre: 'mystery' });
    expect(ficRes.status).toBe(201);
    expect(ficRes.body.research_integration.factual_integrity_summary.integrity_status).toBe(
      'not_required_fictional',
    );
    expect(ficRes.body.research_integration.factual_integrity_summary.requires_research_citations).toBe(
      false,
    );

    const ficClaim = await request(app)
      .post(`/api/stories/${ficRes.body.id}/claims`)
      .set('Authorization', `Bearer ${researcherToken}`)
      .send({
        claim_text: 'A secret hallway moves three floors every midnight.',
        claim_category: 'creative_addition',
      });
    expect(ficClaim.status).toBe(201);
    expect(ficClaim.body.claim.verification_status).toBe('not_applicable_creative');

    // 2. Documented real story: requires sources, flags creative additions, blocks fictionalized chars
    const docRes = await request(app)
      .post('/api/stories')
      .set('Authorization', `Bearer ${researcherToken}`)
      .send({
        title: 'Why We Delay Stressful Tasks',
        classification: 'documented_real',
        genre: 'documented-real-life',
      });
    expect(docRes.status).toBe(201);
    expect(docRes.body.research_integration.factual_integrity_summary.integrity_status).toBe(
      'needs_sources',
    );

    const docCreativeAttempt = await request(app)
      .post(`/api/stories/${docRes.body.id}/claims`)
      .set('Authorization', `Bearer ${researcherToken}`)
      .send({
        claim_text: 'Invented dialogue in a dormitory hallway.',
        claim_category: 'creative_addition',
      });
    expect(docCreativeAttempt.status).toBe(201);
    expect(docCreativeAttempt.body.claim.verification_status).toBe('flagged_unsupported');

    const badChar = await request(app)
      .post(`/api/stories/${docRes.body.id}/characters`)
      .set('Authorization', `Bearer ${researcherToken}`)
      .send({ name: 'Composite Student', is_fictionalized: true });
    expect(badChar.status).toBe(400);

    // 3. Inspired by real events: separates documented inspiration from fictionalized elements
    const inspRes = await request(app)
      .post('/api/stories')
      .set('Authorization', `Bearer ${researcherToken}`)
      .send({
        title: 'Two Weeks Before Finals',
        classification: 'inspired_by_real_events',
        genre: 'human-drama',
        documentedInspiration: 'Inspired by longitudinal student procrastination research.',
        fictionalizedElements: ['Composite protagonist Maya', 'Dramatized hallway confrontation'],
      });
    expect(inspRes.status).toBe(201);
    expect(inspRes.body.research_integration.documented_inspiration).toContain('longitudinal');
    expect(inspRes.body.research_integration.fictionalized_elements).toHaveLength(2);

    const inspCreative = await request(app)
      .post(`/api/stories/${inspRes.body.id}/claims`)
      .set('Authorization', `Bearer ${researcherToken}`)
      .send({
        claim_text: 'Maya throws her laptop bag into the locker.',
        claim_category: 'creative_addition',
      });
    expect(inspCreative.status).toBe(201);
    expect(inspCreative.body.claim.verification_status).toBe('not_applicable_creative');
  });

  it('manages story bibles, persistent characters with stable IDs, series episodes, and continuity references', async () => {
    const createRes = await request(app)
      .post('/api/stories')
      .set('Authorization', `Bearer ${researcherToken}`)
      .send({
        title: 'Harbor Watch',
        genre: 'psychological-thriller',
        classification: 'fictional',
        structureType: 'series',
        seriesTitle: 'Harbor Watch Season 1',
      });
    const storyId = createRes.body.id as string;

    // Update Story Bible
    const bibleRes = await request(app)
      .put(`/api/stories/${storyId}/bible`)
      .set('Authorization', `Bearer ${researcherToken}`)
      .send({
        world_description: 'A fog-bound coastal station cut off every November.',
        setting: 'North Lighthouse',
        rules_and_constraints: ['Radio fails during red tide', 'No boat can dock after 22:00'],
        themes: ['isolation', 'trust', 'memory'],
        timeline: [{ date_or_period: 'Day 1', event: 'Supply boat misses check-in', impact: 'Panic begins' }],
        important_events: [{ title: 'Storm Cuts Cable', description: 'Landline goes silent.', canonical: true }],
        continuity_notes: ['The brass key stays in the lantern room until Episode 3.'],
      });
    expect(bibleRes.status).toBe(200);
    expect(bibleRes.body.story_bible.important_events).toHaveLength(1);
    const worldEventId = bibleRes.body.story_bible.important_events[0].id as string;

    // Characters with stable IDs & relationships
    const char1Res = await request(app)
      .post(`/api/stories/${storyId}/characters`)
      .set('Authorization', `Bearer ${researcherToken}`)
      .send({
        name: 'Elena Ward',
        description: 'Veteran lighthouse keeper',
        personality_traits: ['observant', 'guarded'],
        motivations: ['Keep the station running'],
        goals: ['Find the missing logbook'],
        continuity_constraints: ['Afraid of deep water'],
      });
    expect(char1Res.status).toBe(201);
    const elenaId = char1Res.body.character.id as string;

    const char2Res = await request(app)
      .post(`/api/stories/${storyId}/characters`)
      .set('Authorization', `Bearer ${researcherToken}`)
      .send({
        name: 'Tomas Reed',
        description: 'New relief engineer',
        relationships: [{ target_character_id: elenaId, relation_type: 'colleague', description: 'Arrived unannounced' }],
      });
    expect(char2Res.status).toBe(201);
    const tomasId = char2Res.body.character.id as string;

    // Reject self-relationship and unknown relationship target
    expect(
      (
        await request(app)
          .patch(`/api/stories/${storyId}/characters/${elenaId}`)
          .set('Authorization', `Bearer ${researcherToken}`)
          .send({ relationships: [{ target_character_id: elenaId, relation_type: 'self', description: '' }] })
      ).status,
    ).toBe(400);

    // Update character preserves stable ID
    const updateElena = await request(app)
      .patch(`/api/stories/${storyId}/characters/${elenaId}`)
      .set('Authorization', `Bearer ${researcherToken}`)
      .send({
        development_over_time: [{ note: 'Begins trusting Tomas after the cable snaps.' }],
      });
    expect(updateElena.status).toBe(200);
    expect(updateElena.body.character.id).toBe(elenaId);
    expect(updateElena.body.character.development_over_time).toHaveLength(1);

    // Add Episodes out of order (EP 2 then EP 1) — prev/next auto-linked in order!
    const ep2Res = await request(app)
      .post(`/api/stories/${storyId}/episodes`)
      .set('Authorization', `Bearer ${researcherToken}`)
      .send({
        episode_number: 2,
        title: 'The Second Logbook',
        summary: 'Elena finds entries written in Tomas’s handwriting.',
        character_ids: [elenaId, tomasId],
        unresolved_plot_points: ['Who tore out page 14?'],
      });
    expect(ep2Res.status).toBe(201);
    const ep2Id = ep2Res.body.episode.id as string;

    const ep1Res = await request(app)
      .post(`/api/stories/${storyId}/episodes`)
      .set('Authorization', `Bearer ${researcherToken}`)
      .send({
        episode_number: 1,
        title: 'Red Tide Silence',
        summary: 'The storm cuts the cable and Tomas arrives.',
        character_ids: [elenaId, tomasId],
        continuity_references: [
          { target_type: 'world_event', target_id: worldEventId, note: 'Cable snaps at end of EP 1' },
          { target_type: 'character', target_id: elenaId, note: 'Elena guards lantern room' },
        ],
      });
    expect(ep1Res.status).toBe(201);
    const ep1Id = ep1Res.body.episode.id as string;

    // Duplicate episode number rejected with 409
    expect(
      (
        await request(app)
          .post(`/api/stories/${storyId}/episodes`)
          .set('Authorization', `Bearer ${researcherToken}`)
          .send({ episode_number: 1, title: 'Duplicate EP 1' })
      ).status,
    ).toBe(409);

    // Invalid continuity reference rejected with 400
    expect(
      (
        await request(app)
          .post(`/api/stories/${storyId}/episodes`)
          .set('Authorization', `Bearer ${researcherToken}`)
          .send({
            episode_number: 3,
            title: 'Bad Ref Episode',
            continuity_references: [{ target_type: 'episode', target_id: 'ep-missing', note: '' }],
          })
      ).status,
    ).toBe(400);

    // Verify sorted ordering and previous/next episode links
    const detail = await request(app)
      .get(`/api/stories/${storyId}`)
      .set('Authorization', `Bearer ${viewerToken}`);
    expect(detail.status).toBe(200);
    expect(detail.body.episodes.map((e: { episode_number: number }) => e.episode_number)).toEqual([1, 2]);
    expect(detail.body.episodes[0].previous_episode_id).toBeNull();
    expect(detail.body.episodes[0].next_episode_id).toBe(ep2Id);
    expect(detail.body.episodes[1].previous_episode_id).toBe(ep1Id);
    expect(detail.body.episodes[1].next_episode_id).toBeNull();
    expect(detail.body.continuity_report.issues).toEqual([]);
    expect(detail.body.continuity_report.character_episode_map[elenaId]).toHaveLength(2);

    // Standalone story rejects second episode
    const standalone = await request(app)
      .post('/api/stories')
      .set('Authorization', `Bearer ${researcherToken}`)
      .send({ title: 'One-Shot Story', structureType: 'standalone' });
    expect(
      (
        await request(app)
          .post(`/api/stories/${standalone.body.id}/episodes`)
          .set('Authorization', `Bearer ${researcherToken}`)
          .send({ episode_number: 1, title: 'Only Episode' })
      ).status,
    ).toBe(201);
    expect(
      (
        await request(app)
          .post(`/api/stories/${standalone.body.id}/episodes`)
          .set('Authorization', `Bearer ${researcherToken}`)
          .send({ episode_number: 2, title: 'Disallowed Second Episode' })
      ).status,
    ).toBe(400);
  });

  it('links existing research dossiers, validates factual claims, and blocks ungrounded approvals', async () => {
    // Generate a real dossier first using existing Stage 1G endpoint
    const dossierRes = await request(app)
      .post('/api/dossiers')
      .set('Authorization', `Bearer ${researcherToken}`)
      .send({ contentId: DEFAULT_CONTENT_ID });
    expect(dossierRes.status).toBe(201);
    const dossierId = dossierRes.body.id as string;
    const validRefId = dossierRes.body.references[0].reference_id as string;

    const storyRes = await request(app)
      .post('/api/stories')
      .set('Authorization', `Bearer ${researcherToken}`)
      .send({
        title: 'The Semester Stress Paradox',
        classification: 'documented_real',
        genre: 'documented-real-life',
      });
    const storyId = storyRes.body.id as string;

    // Missing dossier returns 404
    expect(
      (
        await request(app)
          .post(`/api/stories/${storyId}/dossiers`)
          .set('Authorization', `Bearer ${researcherToken}`)
          .send({ dossierId: 'non-existent-dossier' })
      ).status,
    ).toBe(404);

    // Link real dossier
    const linkRes = await request(app)
      .post(`/api/stories/${storyId}/dossiers`)
      .set('Authorization', `Bearer ${researcherToken}`)
      .send({ dossierId });
    expect(linkRes.status).toBe(200);
    expect(linkRes.body.research_integration.linked_dossier_ids).toContain(dossierId);

    // Valid source-linked factual claim
    const validClaim = await request(app)
      .post(`/api/stories/${storyId}/claims`)
      .set('Authorization', `Bearer ${researcherToken}`)
      .send({
        claim_text: 'Procrastinating students reported different stress levels across the semester.',
        claim_category: 'documented_fact',
        dossier_id: dossierId,
        reference_ids: [validRefId],
      });
    expect(validClaim.status).toBe(201);
    expect(validClaim.body.claim.verification_status).toBe('source_linked_requires_human_review');

    // Unsupported claim with fabricated reference ID is flagged!
    const badClaim = await request(app)
      .post(`/api/stories/${storyId}/claims`)
      .set('Authorization', `Bearer ${researcherToken}`)
      .send({
        claim_text: 'Fabricated citation claim.',
        claim_category: 'documented_fact',
        dossier_id: dossierId,
        reference_ids: ['R999'],
      });
    expect(badClaim.status).toBe(201);
    expect(badClaim.body.claim.verification_status).toBe('flagged_unsupported');
    expect(
      badClaim.body.story.research_integration.factual_integrity_summary.integrity_status,
    ).toBe('has_unsupported_claims');

    // Even if ADMIN approves, script_production_eligible stays false while unsupported factual claims exist
    await request(app)
      .patch(`/api/stories/${storyId}/review`)
      .set('Authorization', `Bearer ${researcherToken}`)
      .send({ status: 'under_review' });
    const approvedRes = await request(app)
      .patch(`/api/stories/${storyId}/review`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'approved' });
    expect(approvedRes.status).toBe(200);
    expect(approvedRes.body.workflow_status).toBe('approved');
    expect(approvedRes.body.script_production_eligible).toBe(false);
  });

  it('enforces workflow transitions and RBAC authorization on the backend', async () => {
    // Unauthenticated requests return 401
    expect((await request(app).get('/api/stories')).status).toBe(401);
    expect((await request(app).post('/api/stories').send({ title: 'No Auth' })).status).toBe(401);

    // VIEWER can read, cannot create
    expect(
      (
        await request(app)
          .get('/api/stories')
          .set('Authorization', `Bearer ${viewerToken}`)
      ).status,
    ).toBe(200);
    expect(
      (
        await request(app)
          .post('/api/stories')
          .set('Authorization', `Bearer ${viewerToken}`)
          .send({ title: 'Viewer Blocked' })
      ).status,
    ).toBe(403);

    // RESEARCHER creates story (spoofed approved status / actor ignored)
    const createRes = await request(app)
      .post('/api/stories')
      .set('Authorization', `Bearer ${researcherToken}`)
      .send({
        title: 'The Last Train North',
        classification: 'fictional',
        workflow_status: 'approved',
        approved_by: { userId: 'test-admin', role: 'ADMIN' },
      });
    expect(createRes.status).toBe(201);
    expect(createRes.body.workflow_status).toBe('draft');
    expect(createRes.body.approved_by).toBeNull();
    const storyId = createRes.body.id as string;

    // Cannot skip directly from draft -> approved
    expect(
      (
        await request(app)
          .patch(`/api/stories/${storyId}/review`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ status: 'approved' })
      ).status,
    ).toBe(400);

    // RESEARCHER submits for review
    const reviewRes = await request(app)
      .patch(`/api/stories/${storyId}/review`)
      .set('Authorization', `Bearer ${researcherToken}`)
      .send({ status: 'under_review', notes: 'Ready for editorial sign-off.' });
    expect(reviewRes.status).toBe(200);
    expect(reviewRes.body.workflow_status).toBe('under_review');
    expect(reviewRes.body.script_production_eligible).toBe(false);

    // RESEARCHER cannot approve or archive (403)
    expect(
      (
        await request(app)
          .patch(`/api/stories/${storyId}/review`)
          .set('Authorization', `Bearer ${researcherToken}`)
          .send({ status: 'approved' })
      ).status,
    ).toBe(403);
    expect(
      (
        await request(app)
          .patch(`/api/stories/${storyId}/review`)
          .set('Authorization', `Bearer ${researcherToken}`)
          .send({ status: 'archived' })
      ).status,
    ).toBe(403);

    // ADMIN approves fictional story -> becomes script_production_eligible
    const approveRes = await request(app)
      .patch(`/api/stories/${storyId}/review`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'approved', notes: 'Hook and stakes approved.' });
    expect(approveRes.status).toBe(200);
    expect(approveRes.body.workflow_status).toBe('approved');
    expect(approveRes.body.approved_by).toEqual({ userId: 'test-admin', role: 'ADMIN' });
    expect(approveRes.body.script_production_eligible).toBe(true);
    expect(approveRes.body.review_history).toHaveLength(2);

    // ADMIN archives story -> no longer script_production_eligible
    const archiveRes = await request(app)
      .patch(`/api/stories/${storyId}/review`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'archived' });
    expect(archiveRes.status).toBe(200);
    expect(archiveRes.body.script_production_eligible).toBe(false);
  });
});
