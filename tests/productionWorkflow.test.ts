import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../server.js';
import { MockTestAuthProvider } from '../src/server/auth.js';
import { loadServerConfig } from '../src/server/config.js';
import { resetMockStoreForTests } from '../src/server/store.js';
import { clearLogsForTests, logEvent } from '../src/server/logger.js';
import { resetProductionsForTests } from '../src/server/production.js';
import { resetPublishingForTests } from '../src/server/publishing.js';
import { resetAnalyticsForTests } from '../src/server/analytics.js';
import { resetSchedulerForTests } from '../src/server/scheduler.js';
import {
  detectMediaToolchain,
  getProviderRegistryStatus,
  setMediaToolchainOverrideForTests,
} from '../src/server/providers.js';

describe('Stages 4–12 — Complete Storytelling Production Workflow', () => {
  const testConfig = loadServerConfig({ APP_ENV: 'staging', NODE_ENV: 'test' });
  const authProvider = new MockTestAuthProvider();
  const app = createApp({ config: testConfig, registerFallbacks: true, authProvider });

  let adminToken = '';
  let researcherToken = '';
  let viewerToken = '';

  async function createApprovedStory(overrides?: Record<string, unknown>) {
    const created = await request(app)
      .post('/api/stories')
      .set('Authorization', `Bearer ${researcherToken}`)
      .send({
        title: 'The Midnight Broadcast',
        description: 'A mystery thriller about an impossible late-night signal.',
        genre: 'mystery',
        classification: 'fictional',
        structureType: 'series',
        targetDurationSeconds: 18,
        brief: {
          premise: 'A lone archivist discovers a cassette recording of tomorrow.',
          opening_hook: 'Why did the tape know her name before she pressed play?',
          central_conflict: 'She must decode the warning before midnight.',
          stakes: 'If she ignores it, the studio goes dark forever.',
          major_revelations_or_twists: 'The voice on the tape is coming from the next room.',
          ending_and_payoff: 'The door clicks open just as the reel ends.',
          unresolved_questions_or_cliffhangers: 'Who started the recorder?',
        },
        ...overrides,
      });
    expect(created.status).toBe(201);
    const storyId = created.body.id as string;

    const charRes = await request(app)
      .post(`/api/stories/${storyId}/characters`)
      .set('Authorization', `Bearer ${researcherToken}`)
      .send({ name: 'Elena Ward', role: 'protagonist', description: 'Night-shift archivist.' });
    expect(charRes.status).toBe(201);

    const submitRes = await request(app)
      .patch(`/api/stories/${storyId}/review`)
      .set('Authorization', `Bearer ${researcherToken}`)
      .send({ status: 'under_review', notes: 'Submitting for editorial review.' });
    expect(submitRes.status).toBe(200);

    const approveRes = await request(app)
      .patch(`/api/stories/${storyId}/review`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'approved', notes: 'Approved for full production run.' });
    expect(approveRes.status).toBe(200);
    expect(approveRes.body.script_production_eligible).toBe(true);
    return storyId;
  }

  beforeEach(async () => {
    resetMockStoreForTests();
    authProvider.reset();
    clearLogsForTests();
    resetPublishingForTests();
    resetAnalyticsForTests();
    setMediaToolchainOverrideForTests(null);
    resetSchedulerForTests();
    await resetProductionsForTests();

    const [adminLogin, researcherLogin, viewerLogin] = await Promise.all([
      request(app).post('/api/auth/login').send({ identityId: 'test-admin' }),
      request(app).post('/api/auth/login').send({ identityId: 'test-researcher' }),
      request(app).post('/api/auth/login').send({ identityId: 'test-viewer' }),
    ]);

    adminToken = adminLogin.body.token;
    researcherToken = researcherLogin.body.token;
    viewerToken = viewerLogin.body.token;
  });

  afterAll(async () => {
    setMediaToolchainOverrideForTests(null);
    resetSchedulerForTests();
    await resetProductionsForTests();
  });

  it('runs the full connected pipeline, outputs real MP4/WAV/SRT/SVG, gates approval & publishing, and analyzes real feedback', async () => {
    const storyId = await createApprovedStory({
      title: 'Signal <script>alert(1)</script> Echo',
    });

    // Run full pipeline (4 -> 5 -> 6 -> 7 -> 8) stopping at Human Approval Gate (9)
    const pipeRes = await request(app)
      .post('/api/productions/pipeline')
      .set('Authorization', `Bearer ${researcherToken}`)
      .send({
        storyId,
        aspectRatio: '9:16',
        bgmPreset: 'mystery-pulse',
        watermarkText: 'Behind Our Behaviour',
        watermarkPosition: 'bottom-right',
      });

    const toolchain = detectMediaToolchain(true);
    expect(pipeRes.status).toBe(201);
    const prod = pipeRes.body;
    expect(prod.script.scenes.length).toBeGreaterThanOrEqual(4);
    expect(prod.audio.voiceover_status).toBe('mock_cue_sheet_awaiting_tts');
    expect(prod.visuals.frames.length).toBe(prod.script.scenes.length);
    expect(prod.visuals.is_ai_generated).toBe(false);
    expect(prod.render.subtitles_generated).toBe(true);
    expect(prod.render.subtitle_cue_count).toBeGreaterThan(0);
    expect(prod.render.is_ai_generated_video).toBe(false);
    expect(prod.qc.blocking_failures).toEqual([]);
    expect(prod.approval.status).toBe('pending');

    if (toolchain.ffmpegAvailable) {
      expect(prod.audio.ambient_wav_ready).toBe(true);
      expect(prod.render.mp4_artifact_ready).toBe(true);
      expect(prod.render.mp4_size_bytes).toBeGreaterThan(1000);
      expect(prod.render.render_kind).toBe('storyboard_preview_mp4');
      if (toolchain.librsvgAvailable) {
        expect(prod.render.visual_assembly_mode).toBe('scene_svg_sequence');
        expect(prod.render.scene_frames_assembled).toBe(prod.script.scenes.length);
      } else {
        expect(prod.render.visual_assembly_mode).toBe('placeholder_card');
      }

      // Verify real MP4 file magic bytes (ftyp) + Range request support
      const mp4Res = await request(app)
        .get(`/api/productions/${prod.id}/media/video.mp4`)
        .set('Authorization', `Bearer ${viewerToken}`)
        .buffer(true)
        .parse((res, cb) => {
          const chunks: Buffer[] = [];
          res.on('data', (c) => chunks.push(Buffer.from(c)));
          res.on('end', () => cb(null, Buffer.concat(chunks)));
        });
      expect(mp4Res.status).toBe(200);
      expect(mp4Res.headers['content-type']).toContain('video/mp4');
      expect(mp4Res.headers['x-content-type-options']).toBe('nosniff');
      const mp4Buf = mp4Res.body as Buffer;
      expect(mp4Buf.subarray(4, 8).toString('ascii')).toBe('ftyp');

      const rangeRes = await request(app)
        .get(`/api/productions/${prod.id}/media/video.mp4`)
        .set('Authorization', `Bearer ${viewerToken}`)
        .set('Range', 'bytes=0-15')
        .buffer(true)
        .parse((res, cb) => {
          const chunks: Buffer[] = [];
          res.on('data', (c) => chunks.push(Buffer.from(c)));
          res.on('end', () => cb(null, Buffer.concat(chunks)));
        });
      expect(rangeRes.status).toBe(206);
      expect((rangeRes.body as Buffer).length).toBe(16);

      // Verify real WAV magic bytes (RIFF)
      const wavRes = await request(app)
        .get(`/api/productions/${prod.id}/media/ambient.wav`)
        .set('Authorization', `Bearer ${viewerToken}`)
        .buffer(true)
        .parse((res, cb) => {
          const chunks: Buffer[] = [];
          res.on('data', (c) => chunks.push(Buffer.from(c)));
          res.on('end', () => cb(null, Buffer.concat(chunks)));
        });
      expect(wavRes.status).toBe(200);
      expect((wavRes.body as Buffer).subarray(0, 4).toString('ascii')).toBe('RIFF');
    } else {
      expect(prod.audio.ambient_wav_ready).toBe(false);
      expect(prod.render.mp4_artifact_ready).toBe(false);
      expect(prod.render.render_kind).toBe('package_only');
      expect(prod.render.visual_assembly_mode).toBe('none');
      expect(
        (await request(app).get(`/api/productions/${prod.id}/media/video.mp4`).set('Authorization', `Bearer ${viewerToken}`)).status,
      ).toBe(404);
      expect(
        (await request(app).get(`/api/productions/${prod.id}/media/ambient.wav`).set('Authorization', `Bearer ${viewerToken}`)).status,
      ).toBe(404);
    }

    // Verify SVG storyboard escapes XSS payloads and sends CSP sandbox + attachment header
    const svgRes = await request(app)
      .get(`/api/productions/${prod.id}/media/scene/1.svg`)
      .set('Authorization', `Bearer ${viewerToken}`)
      .buffer(true)
      .parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (c) => chunks.push(Buffer.from(c)));
        res.on('end', () => cb(null, Buffer.concat(chunks).toString('utf8')));
      });
    expect(svgRes.status).toBe(200);
    expect(svgRes.headers['content-disposition']).toContain('attachment');
    expect(svgRes.headers['content-security-policy']).toContain('sandbox');
    const svgText = String(svgRes.body);
    expect(svgText).not.toContain('<script>');
    expect(svgText).toContain('&lt;script&gt;');

    // Verify SRT & VTT downloads
    const srtRes = await request(app)
      .get(`/api/productions/${prod.id}/media/subtitles.srt`)
      .set('Authorization', `Bearer ${viewerToken}`);
    expect(srtRes.status).toBe(200);
    expect(srtRes.text).toContain('-->');

    const vttRes = await request(app)
      .get(`/api/productions/${prod.id}/media/subtitles.vtt`)
      .set('Authorization', `Bearer ${viewerToken}`);
    expect(vttRes.status).toBe(200);
    expect(vttRes.text.startsWith('WEBVTT')).toBe(true);

    // Publishing before ADMIN human approval must be blocked
    const blockedPub = await request(app)
      .post('/api/publishing')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ productionId: prod.id, platform: 'youtube', mode: 'manual_upload' });
    expect(blockedPub.status).toBe(400);

    // RESEARCHER cannot approve production
    const resApproveAttempt = await request(app)
      .patch(`/api/productions/${prod.id}/approval`)
      .set('Authorization', `Bearer ${researcherToken}`)
      .send({ status: 'approved' });
    expect(resApproveAttempt.status).toBe(403);

    // ADMIN approves production
    const approveRes = await request(app)
      .patch(`/api/productions/${prod.id}/approval`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'approved', notes: 'Ready for staged release.' });
    expect(approveRes.status).toBe(200);
    expect(approveRes.body.approval.status).toBe('approved');

    // Stage all 5 platform manual upload kits and honest auto_api fallback
    for (const platform of ['youtube', 'tiktok', 'instagram', 'facebook', 'x']) {
      const pubRes = await request(app)
        .post('/api/publishing')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ productionId: prod.id, platform, mode: 'manual_upload' });
      expect(pubRes.status).toBe(201);
      expect(pubRes.body.status).toBe('ready_for_manual_upload');
      expect(pubRes.body.is_live_published).toBe(false);
    }

    // auto_api without credentials honestly returns manual_required (never fakes live success!)
    const autoAttempt = await request(app)
      .post('/api/publishing')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ productionId: prod.id, platform: 'youtube', mode: 'auto_api' });
    expect(autoAttempt.status).toBe(201);
    expect(autoAttempt.body.status).toBe('manual_required');
    expect(autoAttempt.body.is_live_published).toBe(false);

    // Reject javascript: URL on manual confirm
    const badUrl = await request(app)
      .patch(`/api/publishing/${autoAttempt.body.id}/confirm`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ publishedUrl: 'javascript:alert(1)' });
    expect(badUrl.status).toBe(400);

    // Valid HTTPS URL confirms manual publication
    const confirmRes = await request(app)
      .patch(`/api/publishing/${autoAttempt.body.id}/confirm`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ publishedUrl: 'https://youtube.com/shorts/demo123' });
    expect(confirmRes.status).toBe(200);
    expect(confirmRes.body.status).toBe('manually_published');
    expect(confirmRes.body.is_live_published).toBe(true);

    // Analytics & audience feedback ingestion
    const snapRes = await request(app)
      .post('/api/analytics/snapshots')
      .set('Authorization', `Bearer ${researcherToken}`)
      .send({
        publishId: autoAttempt.body.id,
        platform: 'youtube',
        views: 2500,
        likes: 210,
        commentsCount: 32,
        shares: 45,
        completionRate: 41,
        retentionPoints: [
          { second: 0, percent_remaining: 100 },
          { second: 3, percent_remaining: 54 },
        ],
      });
    expect(snapRes.status).toBe(201);
    expect(snapRes.body.story_genre).toBe('mystery');

    const cmtRes = await request(app)
      .post('/api/analytics/comments')
      .set('Authorization', `Bearer ${researcherToken}`)
      .send({
        platform: 'youtube',
        authorLabel: 'NightListener',
        text: 'Love this twist! Please make part 2 — is this based on a real study?',
      });
    expect(cmtRes.status).toBe(201);
    expect(cmtRes.body.themes).toContain('sequel_request');
    expect(cmtRes.body.themes).toContain('factual_question');

    const analyticsSummary = await request(app)
      .get('/api/analytics')
      .set('Authorization', `Bearer ${viewerToken}`);
    expect(analyticsSummary.status).toBe(200);
    expect(analyticsSummary.body.summary.total_views).toBe(2500);
    expect(analyticsSummary.body.summary.recommendations.length).toBeGreaterThanOrEqual(3);
  }, 90_000);

  it('invalidates production approval on script edit and fails QC on upstream story changes', async () => {
    const storyId = await createApprovedStory();
    const pipeRes = await request(app)
      .post('/api/productions/pipeline')
      .set('Authorization', `Bearer ${researcherToken}`)
      .send({ storyId, aspectRatio: '16:9' });
    expect(pipeRes.status).toBe(201);
    const prodId = pipeRes.body.id as string;

    const approved = await request(app)
      .patch(`/api/productions/${prodId}/approval`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'approved' });
    expect(approved.status).toBe(200);

    // Editing script invalidates production approval immediately
    const edited = await request(app)
      .patch(`/api/productions/${prodId}/script`)
      .set('Authorization', `Bearer ${researcherToken}`)
      .send({ hook: 'Revised stronger opening hook for retention testing.' });
    expect(edited.status).toBe(200);
    expect(edited.body.approval.status).toBe('invalidated');
    expect(edited.body.script.revision).toBe(2);

    // Upstream story edit moves story revision forward -> QC flags story_approval_current blocking failure
    await request(app)
      .patch(`/api/stories/${storyId}`)
      .set('Authorization', `Bearer ${researcherToken}`)
      .send({ title: 'The Midnight Broadcast — Revised' });

    const qcRes = await request(app)
      .post(`/api/productions/${prodId}/qc`)
      .set('Authorization', `Bearer ${researcherToken}`);
    expect(qcRes.status).toBe(200);
    expect(qcRes.body.qc.overall_status).toBe('fail');
    expect(
      qcRes.body.qc.checks.find((c: { id: string }) => c.id === 'story_approval_current').status,
    ).toBe('fail');

    // ADMIN cannot approve while QC has blocking failure
    const blockedApprove = await request(app)
      .patch(`/api/productions/${prodId}/approval`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'approved' });
    expect(blockedApprove.status).toBe(400);
  }, 90_000);

  it('enforces RBAC, rejects traversal, redacts secrets in logs, and runs scheduled/async workflows', async () => {
    // Unauthenticated rejected
    expect((await request(app).get('/api/productions')).status).toBe(401);
    expect((await request(app).get('/api/providers')).status).toBe(401);

    // VIEWER cannot mutate productions, publishing, analytics, or schedules
    expect(
      (await request(app).post('/api/productions').set('Authorization', `Bearer ${viewerToken}`).send({ storyId: 'x' })).status,
    ).toBe(403);
    expect(
      (await request(app).post('/api/publishing').set('Authorization', `Bearer ${viewerToken}`).send({ productionId: 'x', platform: 'youtube' })).status,
    ).toBe(403);
    expect(
      (await request(app).post('/api/analytics/snapshots').set('Authorization', `Bearer ${viewerToken}`).send({ platform: 'youtube', views: 10 })).status,
    ).toBe(403);
    expect(
      (await request(app).post('/api/schedules').set('Authorization', `Bearer ${researcherToken}`).send({ name: 'Daily', action: 'analytics_digest' })).status,
    ).toBe(403);

    // RESEARCHER cannot publish
    expect(
      (await request(app).post('/api/publishing').set('Authorization', `Bearer ${researcherToken}`).send({ productionId: 'x', platform: 'youtube' })).status,
    ).toBe(403);

    // Secret redaction in structured logs
    logEvent({
      category: 'system',
      message: 'Provider test call',
      metadata: {
        api_key: 'sk-super-secret',
        nested: { accessToken: 'tok-123', okLabel: 'safe' },
      },
    });
    const logsRes = await request(app).get('/api/logs').set('Authorization', `Bearer ${viewerToken}`);
    expect(logsRes.status).toBe(200);
    const entry = logsRes.body.logs.find((l: { message: string }) => l.message === 'Provider test call');
    expect(entry.metadata.api_key).toBe('[REDACTED]');
    expect(entry.metadata.nested.accessToken).toBe('[REDACTED]');
    expect(entry.metadata.nested.okLabel).toBe('safe');

    // Path traversal blocked on media scene endpoint
    const badScene = await request(app)
      .get('/api/productions/prod-missing/media/scene/..%2Fsecret.svg')
      .set('Authorization', `Bearer ${viewerToken}`);
    expect([400, 404]).toContain(badScene.status);

    // Provider registry exposes truthful 5-state modes
    const provRes = await request(app).get('/api/providers').set('Authorization', `Bearer ${viewerToken}`);
    expect(provRes.status).toBe(200);
    const ttsProv = provRes.body.providers.find((p: { id: string }) => p.id === 'tts-elevenlabs');
    expect(ttsProv.mode).toBe('awaiting_credentials');
    expect(ttsProv.clientImplemented).toBe(true);
    const localStoryProv = provRes.body.providers.find((p: { id: string }) => p.id === 'story-llm-local');
    expect(localStoryProv.mode).toBe('operational_local');
    const ytProv = provRes.body.providers.find((p: { id: string }) => p.id === 'publisher-youtube');
    expect(ytProv.mode).toBe('awaiting_credentials');
    expect(ytProv.clientImplemented).toBe(false);

    // Schedules CRUD & trigger
    const schedRes = await request(app)
      .post('/api/schedules')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'Hourly Digest', action: 'analytics_digest', targetId: 'global', intervalMinutes: 60 });
    expect(schedRes.status).toBe(201);
    const triggerRes = await request(app)
      .post(`/api/schedules/${schedRes.body.id}/trigger`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(triggerRes.status).toBe(202);

    // Wait briefly for async workflow run completion
    let status = 'queued';
    for (let i = 0; i < 20; i += 1) {
      await new Promise((r) => setTimeout(r, 50));
      const poll = await request(app)
        .get(`/api/workflows/runs/${triggerRes.body.id}`)
        .set('Authorization', `Bearer ${viewerToken}`);
      status = poll.body.status;
      if (status === 'completed' || status === 'failed') break;
    }
    expect(status).toBe('completed');

    const delRes = await request(app)
      .delete(`/api/schedules/${schedRes.body.id}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(delRes.status).toBe(200);
  });

  it('falls back honestly without faking WAV or MP4 when FFmpeg is unavailable', async () => {
    const storyId = await createApprovedStory({ title: 'No FFmpeg Fallback Story' });
    setMediaToolchainOverrideForTests({
      ffmpegAvailable: false,
      ffmpegPath: null,
      ffprobePath: null,
      fontPath: null,
      librsvgAvailable: false,
      subtitlesFilterAvailable: false,
      ttsBinaryAvailable: false,
      notes: ['FFmpeg disabled for deterministic fallback test.'],
    });

    try {
      const pipeRes = await request(app)
        .post('/api/productions/pipeline')
        .set('Authorization', `Bearer ${researcherToken}`)
        .send({ storyId, aspectRatio: '9:16' });
      expect(pipeRes.status).toBe(201);
      const prod = pipeRes.body;

      expect(prod.audio.ambient_wav_ready).toBe(false);
      expect(prod.audio.ambient_wav_bytes).toBe(0);
      expect(prod.render.status).toBe('package_only');
      expect(prod.render.encoding_mode).toBe('local_package_only');
      expect(prod.render.video_file_generated).toBe(false);
      expect(prod.render.mp4_artifact_ready).toBe(false);
      expect(prod.render.render_kind).toBe('package_only');
      expect(prod.render.visual_assembly_mode).toBe('none');
      expect(prod.render.scene_frames_assembled).toBe(0);
      expect(prod.render.subtitles_burned_in).toBe(false);
      expect(prod.render.ffmpeg_recipe).toContain('concat.txt');

      // Media endpoints must honestly return 404 (no fake WAV/MP4 files created)
      expect(
        (await request(app).get(`/api/productions/${prod.id}/media/video.mp4`).set('Authorization', `Bearer ${viewerToken}`)).status,
      ).toBe(404);
      expect(
        (await request(app).get(`/api/productions/${prod.id}/media/ambient.wav`).set('Authorization', `Bearer ${viewerToken}`)).status,
      ).toBe(404);

      // Downloadable recipe assets still work
      expect(
        (await request(app).get(`/api/productions/${prod.id}/media/subtitles.srt`).set('Authorization', `Bearer ${viewerToken}`)).status,
      ).toBe(200);
      expect(
        (await request(app).get(`/api/productions/${prod.id}/media/subtitles.vtt`).set('Authorization', `Bearer ${viewerToken}`)).status,
      ).toBe(200);
      expect(
        (await request(app).get(`/api/productions/${prod.id}/media/scene/1.svg`).set('Authorization', `Bearer ${viewerToken}`)).status,
      ).toBe(200);

      // Provider registry also reports FFmpeg unavailable honestly
      const provRes = await request(app).get('/api/providers').set('Authorization', `Bearer ${viewerToken}`);
      expect(provRes.status).toBe(200);
      const videoProv = provRes.body.providers.find((p: { id: string }) => p.id === 'video-render-ffmpeg');
      expect(videoProv.mode).toBe('mock_adapter');
      expect(videoProv.clientImplemented).toBe(false);
    } finally {
      setMediaToolchainOverrideForTests(null);
    }
  });

  it('keeps provider reporting truthful even when external API credentials are present', () => {
    const fakeCredsEnv: NodeJS.ProcessEnv = {
      YOUTUBE_CLIENT_ID: 'fake-id',
      YOUTUBE_REFRESH_TOKEN: 'fake-refresh',
      TIKTOK_ACCESS_TOKEN: 'fake-tiktok',
      INSTAGRAM_ACCESS_TOKEN: 'fake-ig',
      FACEBOOK_PAGE_ACCESS_TOKEN: 'fake-fb',
      X_API_KEY: 'fake-x',
      ELEVENLABS_API_KEY: 'fake-eleven',
      OPENAI_API_KEY: 'fake-openai',
      IMAGE_GEN_API_KEY: 'fake-image',
    };

    const withCreds = getProviderRegistryStatus(fakeCredsEnv).providers;
    const withoutCreds = getProviderRegistryStatus({}).providers;

    // Credentials alone MUST NEVER make unimplemented publishing adapters appear operational
    const unwiredIds = [
      'publisher-youtube',
      'publisher-tiktok',
      'publisher-instagram',
      'publisher-facebook',
      'publisher-x',
    ];

    for (const id of unwiredIds) {
      const p = withCreds.find((item) => item.id === id);
      expect(p, `Expected provider ${id}`).toBeDefined();
      expect(p!.clientImplemented).toBe(false);
      expect(p!.liveVerified).toBe(false);
      expect(p!.mode).not.toBe('operational_local');
      expect(p!.mode).toBe('unimplemented');

      const without = withoutCreds.find((item) => item.id === id);
      expect(without, `Expected provider ${id} without creds`).toBeDefined();
      expect(without!.mode).toBe('awaiting_credentials');
      expect(without!.clientImplemented).toBe(false);
    }

    // Implemented external API clients transition from awaiting_credentials -> configured_unverified (never liveVerified)
    const implementedApiIds = [
      'story-llm-openai-compat',
      'tts-elevenlabs',
      'tts-openai',
      'visual-image-gen-api',
    ];

    for (const id of implementedApiIds) {
      const p = withCreds.find((item) => item.id === id);
      expect(p, `Expected provider ${id}`).toBeDefined();
      expect(p!.clientImplemented).toBe(true);
      expect(p!.liveVerified).toBe(false);
      expect(p!.mode).toBe('configured_unverified');

      const without = withoutCreds.find((item) => item.id === id);
      expect(without, `Expected provider ${id} without creds`).toBeDefined();
      expect(without!.mode).toBe('awaiting_credentials');
    }
  });
});
