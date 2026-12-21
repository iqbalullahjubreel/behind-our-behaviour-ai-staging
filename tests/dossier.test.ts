import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../server.js';
import { MockTestAuthProvider } from '../src/server/auth.js';
import { loadServerConfig } from '../src/server/config.js';
import { DOSSIER_EXTRACTOR_VERSION, ResearchDossier } from '../src/server/dossier.js';
import { DEFAULT_CONTENT_ID, resetMockStoreForTests, store } from '../src/server/store.js';

describe('Stage 1G — Research Dossier API & Engine', () => {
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

  it('creates a source-traceable draft dossier for the default procrastination topic', async () => {
    const res = await request(app)
      .post('/api/dossiers')
      .set('Authorization', `Bearer ${researcherToken}`)
      .send({ contentId: DEFAULT_CONTENT_ID });

    expect(res.status).toBe(201);
    const dossier = res.body as ResearchDossier;

    expect(dossier.content_id).toBe(DEFAULT_CONTENT_ID);
    expect(dossier.topic_profile_id).toBe('procrastination');
    expect(dossier.extractor_version).toBe(DOSSIER_EXTRACTOR_VERSION);
    expect(dossier.is_ai_generated).toBe(false);
    expect(dossier.evidence_scope).toBe('title_and_abstract_only');
    expect(dossier.review_status).toBe('draft');
    expect(dossier.created_by).toMatchObject({ userId: 'test-researcher', role: 'RESEARCHER' });
    expect(dossier.reviewed_by).toBeNull();
    expect(dossier.counts.papers_considered).toBe(4);
    expect(dossier.counts.papers_with_abstract).toBe(1);
    expect(dossier.counts.papers_missing_abstract).toBe(3);

    // Tice & Baumeister (1997) abstract extracted verbatim
    const verifiedFindings = dossier.findings.filter(
      (f) => f.verification_status === 'verified_source_excerpt',
    );
    expect(verifiedFindings.length).toBeGreaterThanOrEqual(1);
    expect(
      verifiedFindings.some((f) =>
        f.supporting_paper_ids.includes('paper-tice-baumeister-1997'),
      ),
    ).toBe(true);
    expect(
      verifiedFindings.some((f) =>
        f.excerpt.includes('lower stress and less illness early in the semester'),
      ),
    ).toBe(true);

    // Missing abstracts are explicitly flagged title_only
    const titleOnlyFindings = dossier.findings.filter(
      (f) => f.verification_status === 'title_only',
    );
    expect(titleOnlyFindings).toHaveLength(3);
    expect(
      dossier.evidence_gaps.some(
        (g) => g.gap_type === 'missing_abstract' && g.affected_paper_ids.length === 3,
      ),
    ).toBe(true);

    // Methods extracted where described in title (Steel meta-analysis/theoretical review, Tice longitudinal)
    const steelMethod = dossier.methods.find((m) => m.paper_id === 'paper-steel-2007');
    expect(steelMethod).toBeDefined();
    expect(steelMethod?.method_labels).toEqual(
      expect.arrayContaining(['meta-analysis', 'theoretical review']),
    );
    expect(steelMethod?.source_scope).toBe('title_only');

    const ticeMethod = dossier.methods.find((m) => m.paper_id === 'paper-tice-baumeister-1997');
    expect(ticeMethod).toBeDefined();
    expect(ticeMethod?.method_labels).toContain('longitudinal study');

    // Short-term vs long-term trade-off tension detected as limitation and disagreement
    expect(
      dossier.limitations.some((l) => l.paper_id === 'paper-tice-baumeister-1997'),
    ).toBe(true);
    expect(
      dossier.disagreements.some((d) => d.kind === 'explicit_tension_in_abstract'),
    ).toBe(true);

    // Story angles are explicitly marked hypotheses, never established facts
    expect(dossier.story_angles.length).toBeGreaterThanOrEqual(1);
    for (const angle of dossier.story_angles) {
      expect(angle.claim_type).toBe('story_hypothesis');
      expect(angle.established_fact).toBe(false);
      expect(angle.requires_investigation).toBe(true);
    }

    // Complete source-to-claim traceability
    const refIds = new Set(dossier.references.map((r) => r.reference_id));
    const paperIds = new Set(dossier.references.map((r) => r.paper_id));
    expect(dossier.traceability.all_supported_claims_have_references).toBe(true);

    for (const finding of dossier.findings) {
      expect(finding.reference_ids.length).toBeGreaterThan(0);
      expect(finding.supporting_paper_ids.length).toBeGreaterThan(0);
      for (const refId of finding.reference_ids) expect(refIds.has(refId)).toBe(true);
      for (const paperId of finding.supporting_paper_ids) expect(paperIds.has(paperId)).toBe(true);
    }
    for (const method of dossier.methods) {
      expect(refIds.has(method.reference_id)).toBe(true);
      expect(paperIds.has(method.paper_id)).toBe(true);
    }
    for (const limitation of dossier.limitations) {
      expect(refIds.has(limitation.reference_id)).toBe(true);
      expect(paperIds.has(limitation.paper_id)).toBe(true);
    }
    for (const angle of dossier.story_angles) {
      expect(angle.reference_ids.length).toBeGreaterThan(0);
      for (const refId of angle.reference_ids) expect(refIds.has(refId)).toBe(true);
    }
  });

  it('reports insufficient evidence and avoids inventing findings or story angles when abstracts are absent', async () => {
    const emptyTopic = await store.createQueueTopic('Empty Topic Test', 'habit-formation');
    const emptyRes = await request(app)
      .post('/api/dossiers')
      .set('Authorization', `Bearer ${researcherToken}`)
      .send({ contentId: emptyTopic.id, profileId: 'habit-formation' });

    expect(emptyRes.status).toBe(201);
    const emptyDossier = emptyRes.body as ResearchDossier;
    expect(emptyDossier.evidence_quality_rating).toBe('insufficient');
    expect(emptyDossier.findings).toHaveLength(0);
    expect(emptyDossier.story_angles).toHaveLength(0);
    expect(
      emptyDossier.evidence_gaps.some((g) => g.gap_type === 'insufficient_evidence'),
    ).toBe(true);

    const titleOnlyTopic = await store.createQueueTopic('Title Only Topic', 'social-anxiety');
    await store.saveSource({
      content_id: titleOnlyTopic.id,
      source_provider: 'openalex',
      source_type: 'journal-article',
      title: 'Social anxiety and avoidance behaviours in university students',
      authors: ['A. Researcher'],
      publication_year: 2022,
      publication_name: 'Journal of Anxiety',
      doi: '10.1000/social-title-only',
      source_url: 'https://doi.org/10.1000/social-title-only',
      evidence_note: 'seeded test',
      source_metadata: {},
    });

    const titleOnlyRes = await request(app)
      .post('/api/dossiers')
      .set('Authorization', `Bearer ${researcherToken}`)
      .send({ contentId: titleOnlyTopic.id, profileId: 'social-anxiety' });

    expect(titleOnlyRes.status).toBe(201);
    const titleOnlyDossier = titleOnlyRes.body as ResearchDossier;
    expect(titleOnlyDossier.evidence_quality_rating).toBe('insufficient');
    expect(titleOnlyDossier.counts.papers_with_abstract).toBe(0);
    expect(titleOnlyDossier.story_angles).toHaveLength(0);
    expect(
      titleOnlyDossier.findings.every((f) => f.verification_status === 'title_only'),
    ).toBe(true);
    expect(
      titleOnlyDossier.evidence_gaps.some((g) => g.gap_type === 'insufficient_evidence'),
    ).toBe(true);
  });

  it('flags unsupported claims and passes properly grounded claims', async () => {
    const res = await request(app)
      .post('/api/dossiers')
      .set('Authorization', `Bearer ${researcherToken}`)
      .send({
        contentId: DEFAULT_CONTENT_ID,
        claimsToValidate: [
          { text: '   ', supportingPaperIds: ['paper-tice-baumeister-1997'] },
          { text: 'Procrastination always doubles salary.', supportingPaperIds: [] },
          { text: 'Unknown paper claim.', supportingPaperIds: ['paper-does-not-exist'] },
          {
            text: 'Meta-analysis proves procrastination cures insomnia.',
            supportingPaperIds: ['paper-steel-2007'],
          },
          {
            text: 'Procrastination causes astronauts to forget orbital maneuvers.',
            supportingPaperIds: ['paper-tice-baumeister-1997'],
          },
          {
            text: 'College students who procrastinate experience lower stress early in the semester but higher stress and lower grades overall.',
            supportingPaperIds: ['paper-tice-baumeister-1997'],
          },
        ],
      });

    expect(res.status).toBe(201);
    const dossier = res.body as ResearchDossier;
    expect(dossier.unsupported_claims).toHaveLength(5);
    expect(
      dossier.unsupported_claims.every((flag) => flag.status === 'flagged_unsupported'),
    ).toBe(true);
    expect(dossier.traceability.flagged_unsupported_claims).toBe(5);
    expect(
      dossier.evidence_gaps.some((g) => g.gap_type === 'unsupported_claim_flagged'),
    ).toBe(true);
  });

  it('detects cross-study agreements and contrasts while excluding irrelevant papers', async () => {
    const topic = await store.createQueueTopic('Procrastination Contrasts', 'procrastination');

    await store.saveSource({
      content_id: topic.id,
      source_provider: 'openalex',
      source_type: 'journal-article',
      title: 'Emotion regulation training reduces procrastination',
      authors: ['Author One'],
      publication_year: 2020,
      publication_name: 'Behaviour Research',
      doi: '10.1000/contrast-1',
      source_url: 'https://doi.org/10.1000/contrast-1',
      evidence_note: 'test',
      source_metadata: {
        abstract:
          'This randomized controlled trial found that emotion regulation training reduces procrastination and decreases stress among adult learners, though self-report measures were a limitation.',
      },
    });

    await store.saveSource({
      content_id: topic.id,
      source_provider: 'crossref',
      source_type: 'journal-article',
      title: 'Avoidance and stress in academic procrastination',
      authors: ['Author Two'],
      publication_year: 2021,
      publication_name: 'Applied Psychology',
      doi: '10.1000/contrast-2',
      source_url: 'https://doi.org/10.1000/contrast-2',
      evidence_note: 'test',
      source_metadata: {
        abstract:
          'Cross-sectional survey data indicate that poor emotion regulation is associated with higher stress and increased task avoidance during academic procrastination.',
      },
    });

    await store.saveSource({
      content_id: topic.id,
      source_provider: 'crossref',
      source_type: 'journal-article',
      title: 'Unrelated astrophysics study of galaxy formation',
      authors: ['Author Three'],
      publication_year: 2022,
      publication_name: 'Astro Journal',
      doi: '10.1000/unrelated-irrelevant',
      source_url: 'https://doi.org/10.1000/unrelated-irrelevant',
      evidence_note: 'test',
      source_metadata: {
        abstract:
          'Observations of spiral galaxies reveal dark matter halo distributions across deep space epochs.',
      },
    });

    const papers = await store.listPapers(topic.id);
    const evals = papers.map((p) => ({
      paper_id: p.id,
      screening_status: (p.doi === '10.1000/unrelated-irrelevant' ? 'irrelevant' : 'relevant') as
        | 'irrelevant'
        | 'relevant',
      relevance_score: p.doi === '10.1000/unrelated-irrelevant' ? 5 : 85,
      screening_reason: p.doi === '10.1000/unrelated-irrelevant' ? 'Unrelated domain' : 'Matches topic',
      evaluator_version: 'rule-based-v1',
      evaluated_at: new Date().toISOString(),
    }));
    await store.saveEvaluations(evals);

    const res = await request(app)
      .post('/api/dossiers')
      .set('Authorization', `Bearer ${researcherToken}`)
      .send({ contentId: topic.id, profileId: 'procrastination' });

    expect(res.status).toBe(201);
    const dossier = res.body as ResearchDossier;

    expect(dossier.counts.screened_irrelevant).toBe(1);
    expect(dossier.counts.screened_relevant).toBe(2);
    expect(
      dossier.evidence_gaps.some((g) => g.gap_type === 'excluded_irrelevant'),
    ).toBe(true);

    // Irrelevant paper must not leak into findings or story angles
    const irrelevantPaper = papers.find((p) => p.doi === '10.1000/unrelated-irrelevant');
    expect(irrelevantPaper).toBeDefined();
    expect(
      dossier.findings.some((f) => f.supporting_paper_ids.includes(irrelevantPaper!.id)),
    ).toBe(false);
    expect(
      dossier.story_angles.some((a) => a.supporting_paper_ids.includes(irrelevantPaper!.id)),
    ).toBe(false);

    // Cross-study agreements and contrasts detected
    expect(dossier.agreements.length).toBeGreaterThanOrEqual(1);
    expect(
      dossier.disagreements.some((d) => d.kind === 'cross_study_contrast'),
    ).toBe(true);
    expect(dossier.limitations.length).toBeGreaterThanOrEqual(1);
  });

  it('supports draft <-> reviewed workflow and ignores spoofed reviewedBy identity', async () => {
    const createRes = await request(app)
      .post('/api/dossiers')
      .set('Authorization', `Bearer ${researcherToken}`)
      .send({ contentId: DEFAULT_CONTENT_ID });
    expect(createRes.status).toBe(201);
    const dossierId = createRes.body.id as string;

    // Invalid status returns 400
    const badStatusRes = await request(app)
      .patch(`/api/dossiers/${dossierId}/review`)
      .set('Authorization', `Bearer ${researcherToken}`)
      .send({ status: 'approved' });
    expect(badStatusRes.status).toBe(400);

    // Unknown dossier returns 404
    const notFoundRes = await request(app)
      .patch('/api/dossiers/non-existent-id/review')
      .set('Authorization', `Bearer ${researcherToken}`)
      .send({ status: 'reviewed' });
    expect(notFoundRes.status).toBe(404);

    // Spoofed reviewedBy in request body is ignored; server records verified user
    const reviewRes = await request(app)
      .patch(`/api/dossiers/${dossierId}/review`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        status: 'reviewed',
        reviewNotes: 'Verified Tice & Baumeister abstract; full text still needed.',
        reviewedBy: { userId: 'spoofed-user', role: 'VIEWER' },
      });

    expect(reviewRes.status).toBe(200);
    expect(reviewRes.body.review_status).toBe('reviewed');
    expect(reviewRes.body.review_notes).toBe(
      'Verified Tice & Baumeister abstract; full text still needed.',
    );
    expect(reviewRes.body.reviewed_by).toEqual({ userId: 'test-admin', role: 'ADMIN' });
    expect(reviewRes.body.reviewed_at).toBeTruthy();

    // Can return back to draft
    const draftRes = await request(app)
      .patch(`/api/dossiers/${dossierId}/review`)
      .set('Authorization', `Bearer ${researcherToken}`)
      .send({ status: 'draft' });
    expect(draftRes.status).toBe(200);
    expect(draftRes.body.review_status).toBe('draft');
  });

  it('enforces authentication and RBAC across all dossier endpoints', async () => {
    // Unauthenticated requests return 401
    expect((await request(app).get('/api/dossiers')).status).toBe(401);
    expect((await request(app).get('/api/dossiers/some-id')).status).toBe(401);
    expect((await request(app).post('/api/dossiers').send({})).status).toBe(401);
    expect(
      (await request(app).patch('/api/dossiers/some-id/review').send({ status: 'reviewed' }))
        .status,
    ).toBe(401);

    // RESEARCHER creates a dossier
    const createRes = await request(app)
      .post('/api/dossiers')
      .set('Authorization', `Bearer ${researcherToken}`)
      .send({ contentId: DEFAULT_CONTENT_ID });
    expect(createRes.status).toBe(201);
    const dossierId = createRes.body.id as string;

    // VIEWER can read, cannot create or review
    expect(
      (
        await request(app)
          .get('/api/dossiers')
          .set('Authorization', `Bearer ${viewerToken}`)
      ).status,
    ).toBe(200);
    expect(
      (
        await request(app)
          .get(`/api/dossiers/${dossierId}`)
          .set('Authorization', `Bearer ${viewerToken}`)
      ).status,
    ).toBe(200);
    expect(
      (
        await request(app)
          .post('/api/dossiers')
          .set('Authorization', `Bearer ${viewerToken}`)
          .send({ contentId: DEFAULT_CONTENT_ID })
      ).status,
    ).toBe(403);
    expect(
      (
        await request(app)
          .patch(`/api/dossiers/${dossierId}/review`)
          .set('Authorization', `Bearer ${viewerToken}`)
          .send({ status: 'reviewed' })
      ).status,
    ).toBe(403);

    // ADMIN can create and review
    const adminCreate = await request(app)
      .post('/api/dossiers')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ contentId: DEFAULT_CONTENT_ID });
    expect(adminCreate.status).toBe(201);
    expect(
      (
        await request(app)
          .patch(`/api/dossiers/${adminCreate.body.id}/review`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ status: 'reviewed' })
      ).status,
    ).toBe(200);
  });

  it('supports other registered topic profiles and rejects invalid profileId or contentId', async () => {
    const socialTopic = await store.createQueueTopic('Social Anxiety in Teams', 'social-anxiety');
    const okRes = await request(app)
      .post('/api/dossiers')
      .set('Authorization', `Bearer ${researcherToken}`)
      .send({ contentId: socialTopic.id, profileId: 'social-anxiety' });
    expect(okRes.status).toBe(201);
    expect(okRes.body.topic_profile_id).toBe('social-anxiety');

    const badProfile = await request(app)
      .post('/api/dossiers')
      .set('Authorization', `Bearer ${researcherToken}`)
      .send({ contentId: socialTopic.id, profileId: 'unknown-profile-xyz' });
    expect(badProfile.status).toBe(400);

    const badContent = await request(app)
      .post('/api/dossiers')
      .set('Authorization', `Bearer ${researcherToken}`)
      .send({ contentId: 'missing-content-id' });
    expect(badContent.status).toBe(404);
  });

  it('does not classify background, objective, or methodology sentences as reported findings, and classifies genuine result excerpts accurately', async () => {
    const topic = await store.createQueueTopic('Abstract Sentence Classification', 'procrastination');

    await store.saveSource({
      content_id: topic.id,
      source_provider: 'openalex',
      source_type: 'journal-article',
      title: 'Structured study of academic procrastination and stress',
      authors: ['C. Reviewer'],
      publication_year: 2024,
      publication_name: 'Journal of Behavioural Research',
      doi: '10.1000/classification-test-1',
      source_url: 'https://doi.org/10.1000/classification-test-1',
      evidence_note: 'regression test',
      source_metadata: {
        abstract:
          'Procrastination is a common behavioural challenge among university students. ' +
          'The aim of this study was to evaluate whether emotion regulation training reduces procrastination and stress. ' +
          'We recruited 180 undergraduates who completed a self-report questionnaire across two weeks. ' +
          'Results: Emotion regulation training significantly reduced procrastination and was associated with lower stress at follow-up. ' +
          'Further context on campus scheduling remained mixed across cohorts.',
      },
    });

    const res = await request(app)
      .post('/api/dossiers')
      .set('Authorization', `Bearer ${researcherToken}`)
      .send({ contentId: topic.id, profileId: 'procrastination' });

    expect(res.status).toBe(201);
    const dossier = res.body as ResearchDossier;

    // Background sentence must NOT be reported_finding
    const background = dossier.findings.find((f) =>
      f.excerpt.includes('common behavioural challenge'),
    );
    expect(background).toBeDefined();
    expect(background?.claim_type).toBe('unclassified_abstract_excerpt');
    expect(background?.excerpt_category).toBe('background_or_context');
    expect(background?.verification_status).toBe('human_review_required');

    // Objective sentence mentioning target outcome must NOT be reported_finding
    const objective = dossier.findings.find((f) =>
      f.excerpt.includes('The aim of this study was to evaluate'),
    );
    expect(objective).toBeDefined();
    expect(objective?.claim_type).toBe('unclassified_abstract_excerpt');
    expect(objective?.excerpt_category).toBe('objective_or_aim');
    expect(objective?.verification_status).toBe('human_review_required');

    // Methodology sentence must NOT be reported_finding
    const methodSentence = dossier.findings.find((f) =>
      f.excerpt.includes('We recruited 180 undergraduates'),
    );
    expect(methodSentence).toBeDefined();
    expect(methodSentence?.claim_type).toBe('unclassified_abstract_excerpt');
    expect(methodSentence?.excerpt_category).toBe('methodology');
    expect(methodSentence?.verification_status).toBe('human_review_required');

    // Genuine result excerpt (even as the 4th sentence!) MUST be classified as reported_finding
    const resultSentence = dossier.findings.find((f) =>
      f.excerpt.includes('Results: Emotion regulation training significantly reduced'),
    );
    expect(resultSentence).toBeDefined();
    expect(resultSentence?.claim_type).toBe('reported_finding');
    expect(resultSentence?.excerpt_category).toBe('result_candidate');
    expect(resultSentence?.verification_status).toBe('verified_source_excerpt');

    // Ambiguous trailing sentence preserved for human review, NOT reported_finding
    const ambiguous = dossier.findings.find((f) =>
      f.excerpt.includes('campus scheduling remained mixed'),
    );
    expect(ambiguous).toBeDefined();
    expect(ambiguous?.claim_type).toBe('unclassified_abstract_excerpt');
    expect(ambiguous?.verification_status).toBe('human_review_required');

    // Counts distinguish reported findings from unclassified excerpts
    expect(dossier.counts.findings_count).toBe(1);
    expect(dossier.counts.unclassified_excerpts_count).toBe(4);
    expect(dossier.traceability.all_supported_claims_have_references).toBe(true);
  });

  it('never labels interpretations as verified_source_excerpt and preserves title_only_evidence separation', async () => {
    const res = await request(app)
      .post('/api/dossiers')
      .set('Authorization', `Bearer ${researcherToken}`)
      .send({ contentId: DEFAULT_CONTENT_ID });

    expect(res.status).toBe(201);
    const dossier = res.body as ResearchDossier;

    // Every interpretation must require human review and never claim verified_source_excerpt
    expect(dossier.interpretations.length).toBeGreaterThan(0);
    for (const interp of dossier.interpretations) {
      expect(interp.verification_status).toBe('human_review_required');
      expect(interp.verification_status).not.toBe('verified_source_excerpt');
      expect(interp.reference_ids.length).toBeGreaterThan(0);
      expect(interp.supporting_paper_ids.length).toBeGreaterThan(0);
    }

    // Missing-abstract papers are title_only_evidence, NOT reported_finding
    const titleOnlyItems = dossier.findings.filter(
      (f) => f.verification_status === 'title_only',
    );
    expect(titleOnlyItems).toHaveLength(3);
    for (const item of titleOnlyItems) {
      expect(item.claim_type).toBe('title_only_evidence');
      expect(item.excerpt_category).toBe('title_only');
    }
    expect(dossier.counts.title_only_records_count).toBe(3);

    // Tice & Baumeister sentence 2 ("reflects self-regulation failure...") is NOT assumed to be an empirical finding
    const conceptualSentence = dossier.findings.find((f) =>
      f.excerpt.includes('reflects self-regulation failure'),
    );
    expect(conceptualSentence).toBeDefined();
    expect(conceptualSentence?.claim_type).toBe('unclassified_abstract_excerpt');
    expect(conceptualSentence?.verification_status).toBe('human_review_required');
  });

  it('reports keyword-overlap claim checks as preliminary screening only, never scientific verification', async () => {
    const res = await request(app)
      .post('/api/dossiers')
      .set('Authorization', `Bearer ${researcherToken}`)
      .send({
        contentId: DEFAULT_CONTENT_ID,
        claimsToValidate: [
          {
            // Deliberately inverted claim with high keyword overlap!
            text: 'College students who procrastinate always achieve higher grades and lower stress overall.',
            supportingPaperIds: ['paper-tice-baumeister-1997'],
          },
          {
            text: 'Unrelated astrophysics claim.',
            supportingPaperIds: ['paper-tice-baumeister-1997'],
          },
        ],
      });

    expect(res.status).toBe(201);
    const dossier = res.body as ResearchDossier;

    expect(dossier.claim_validation_results).toHaveLength(2);
    expect(dossier.traceability.validation_method).toBe(
      'preliminary_lexical_screening_not_semantic_verification',
    );

    const overlappingClaim = dossier.claim_validation_results.find((r) =>
      r.claim_text.includes('higher grades and lower stress overall'),
    );
    expect(overlappingClaim).toBeDefined();
    expect(overlappingClaim?.status).toBe('preliminary_lexical_match_requires_human_review');
    expect(overlappingClaim?.check_method).toBe('preliminary_lexical_screening');
    expect(overlappingClaim?.scientifically_verified).toBe(false);
    expect(overlappingClaim?.requires_human_verification).toBe(true);
    expect(overlappingClaim?.matched_terms.length).toBeGreaterThanOrEqual(2);
    expect(overlappingClaim?.reason).toMatch(/does NOT prove scientific support/i);

    const unsupported = dossier.claim_validation_results.find((r) =>
      r.claim_text.includes('Unrelated astrophysics'),
    );
    expect(unsupported?.status).toBe('flagged_unsupported');
    expect(unsupported?.scientifically_verified).toBe(false);
    expect(unsupported?.requires_human_verification).toBe(true);

    expect(dossier.traceability.preliminary_lexical_matches).toBe(1);
    expect(dossier.traceability.flagged_unsupported_claims).toBe(1);
    expect(dossier.unsupported_claims).toHaveLength(1);
    expect(
      dossier.evidence_gaps.some((g) => g.id === 'G-lexical-human-review'),
    ).toBe(true);
  });
});
