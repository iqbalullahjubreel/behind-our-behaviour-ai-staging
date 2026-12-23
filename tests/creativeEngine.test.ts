import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../server.js';
import { MockTestAuthProvider } from '../src/server/auth.js';
import { loadServerConfig } from '../src/server/config.js';
import {
  StoryLlmProvider,
  setStoryLlmProviderForTests,
} from '../src/server/creativeEngine.js';
import {
  TtsNarrationProvider,
  setTtsProviderForTests,
} from '../src/server/narration.js';
import { resetProductionsForTests } from '../src/server/production.js';
import {
  detectMediaToolchain,
  setMediaToolchainOverrideForTests,
  validateExternalApiBaseUrl,
} from '../src/server/providers.js';
import {
  buildContinuityReport,
  buildStoryUniverseContext,
  getStoryProject,
} from '../src/server/stories.js';
import { resetMockStoreForTests } from '../src/server/store.js';
import {
  generateIllustratedSceneSvg,
  setImageProviderForTests,
} from '../src/server/visualAssets.js';

/**
 * Generates a valid PCM 16-bit mono WAV buffer with a gentle sine tone for TTS adapter tests.
 * Used strictly inside an injected test double — never shipped as production narration.
 */
function buildTestWavToneBuffer(durationSeconds = 2.5, sampleRate = 16000, freqHz = 220): Buffer {
  const numSamples = Math.max(1, Math.floor(durationSeconds * sampleRate));
  const dataSize = numSamples * 2;
  const buf = Buffer.alloc(44 + dataSize);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + dataSize, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20); // PCM
  buf.writeUInt16LE(1, 22); // mono
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(dataSize, 40);
  for (let i = 0; i < numSamples; i += 1) {
    const sample = Math.sin((2 * Math.PI * freqHz * i) / sampleRate) * 0.25;
    buf.writeInt16LE(Math.round(sample * 32767), 44 + i * 2);
  }
  return buf;
}

describe('Intelligent Story-to-Video Creative Engine', () => {
  const testConfig = loadServerConfig({ APP_ENV: 'staging', NODE_ENV: 'test' });
  const authProvider = new MockTestAuthProvider();
  const app = createApp({ config: testConfig, registerFallbacks: true, authProvider });

  let adminToken = '';
  let researcherToken = '';
  let viewerToken = '';

  beforeEach(async () => {
    setStoryLlmProviderForTests(null);
    setTtsProviderForTests(null);
    setImageProviderForTests(null);
    setMediaToolchainOverrideForTests(null);
    resetMockStoreForTests();
    authProvider.reset();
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

  afterAll(() => {
    setStoryLlmProviderForTests(null);
    setTtsProviderForTests(null);
    setImageProviderForTests(null);
    setMediaToolchainOverrideForTests(null);
  });

  async function createApprovedStory(overrides?: Record<string, unknown>) {
    const createRes = await request(app)
      .post('/api/stories')
      .set('Authorization', `Bearer ${researcherToken}`)
      .send({
        title: 'The Locked Ledger',
        description: 'A trusted business partner quietly moves a key file before midnight.',
        genre: 'betrayal',
        classification: 'fictional',
        structureType: 'series',
        targetDurationSeconds: 30,
        brief: {
          premise: 'Two old friends uncover a missing signature inside their late mentor’s archive.',
          opening_hook: 'Nobody noticed the second key until the alarm failed to ring.',
          central_conflict: 'Loyalty collides with the undeniable date on the transfer receipt.',
          escalation: 'A voice memo reveals who unlocked the vault three nights earlier.',
          major_revelations_or_twists: 'The missing signature belonged to the mentor’s own sister.',
          ending_and_payoff: 'He leaves the ledger open on the desk and walks into the rain.',
          unresolved_questions_or_cliffhangers: 'Who paid to bury the original page?',
        },
        ...overrides,
      });
    expect(createRes.status).toBe(201);
    const storyId = createRes.body.id as string;

    const reviewRes = await request(app)
      .patch(`/api/stories/${storyId}/review`)
      .set('Authorization', `Bearer ${researcherToken}`)
      .send({ status: 'under_review' });
    expect(reviewRes.status).toBe(200);

    const approveRes = await request(app)
      .patch(`/api/stories/${storyId}/review`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'approved' });
    expect(approveRes.status).toBe(200);
    return storyId;
  }

  it('generates 3 local deterministic story concepts honestly and supports replaceable LLM providers with fallback', async () => {
    const localRes = await request(app)
      .post('/api/creative/concepts')
      .set('Authorization', `Bearer ${researcherToken}`)
      .send({
        topic: 'a quiet betrayal between childhood friends',
        genre: 'betrayal',
        tone: 'haunting',
        pacing: 'slow-burn',
        style: 'twist-noir',
        targetDurationSeconds: 45,
      });
    expect(localRes.status).toBe(200);
    expect(localRes.body.concepts).toHaveLength(3);
    expect(localRes.body.is_ai_generated).toBe(false);
    expect(localRes.body.fallback_used).toBe(false);
    expect(localRes.body.provider_mode).toBe('operational_local');

    // Family secrets genre supported cleanly
    const famRes = await request(app)
      .post('/api/creative/concepts')
      .set('Authorization', `Bearer ${researcherToken}`)
      .send({ topic: 'an unopened attic letter', genre: 'family-secrets' });
    expect(famRes.status).toBe(200);
    expect(famRes.body.concepts[0].genre).toBe('family-secrets');

    // Injected AI provider succeeds transparently
    const customAiProvider: StoryLlmProvider = {
      id: 'test-ai-llm',
      name: 'Test AI Story Provider',
      isAiProvider: true,
      isAvailable: () => true,
      async generateConcepts() {
        return [
          {
            id: 'c-test-1',
            title: 'Glass Alibi',
            hook: 'She swore she locked the window—until her reflection blinked first.',
            logline: 'A late-night confession unravels inside an empty apartment.',
            genre: 'psychological-thriller',
            tone: 'tense',
            emotional_core: 'distrust',
            central_conflict: 'Two memories of the same five minutes.',
            twist_direction: 'The voice on the call was pre-recorded.',
            ending_payoff: 'The apartment key was never missing.',
            follow_up_opportunity: 'Part 2 traces the second phone.',
            suggested_duration_seconds: 40,
            classification: 'fictional',
            provider_id: 'test-ai-llm',
            provider_name: 'Test AI Story Provider',
            is_ai_generated: true,
            generation_note: 'Test AI provider output.',
          },
        ];
      },
      async generateScript() {
        throw new Error('Not needed in this test');
      },
    };
    setStoryLlmProviderForTests(customAiProvider);
    const aiRes = await request(app)
      .post('/api/creative/concepts')
      .set('Authorization', `Bearer ${researcherToken}`)
      .send({ topic: 'reflection twist', genre: 'psychological-thriller' });
    expect(aiRes.status).toBe(200);
    expect(aiRes.body.is_ai_generated).toBe(true);
    expect(aiRes.body.provider_id).toBe('test-ai-llm');
    expect(aiRes.body.concepts[0].title).toBe('Glass Alibi');

    // Failing AI provider falls back honestly without masking the error
    setStoryLlmProviderForTests({
      ...customAiProvider,
      async generateConcepts() {
        throw new Error('Simulated upstream HTTP 503');
      },
    });
    const fallbackRes = await request(app)
      .post('/api/creative/concepts')
      .set('Authorization', `Bearer ${researcherToken}`)
      .send({ topic: 'silent debt', genre: 'suspense', allowFallbackOnError: true });
    expect(fallbackRes.status).toBe(200);
    expect(fallbackRes.body.is_ai_generated).toBe(false);
    expect(fallbackRes.body.fallback_used).toBe(true);
    expect(fallbackRes.body.provider_error).toContain('Simulated upstream HTTP 503');
  });

  it('tracks character visual_appearance, flags recurring continuity warnings, and carries episode context forward', async () => {
    const storyId = await createApprovedStory();

    // Add character WITH visual_appearance and one WITHOUT
    const c1Res = await request(app)
      .post(`/api/stories/${storyId}/characters`)
      .set('Authorization', `Bearer ${researcherToken}`)
      .send({
        name: 'Elena Cross',
        description: 'Lead archivist.',
        visual_appearance: 'Tall, dark trench coat, round glasses',
        personality_traits: ['observant', 'guarded'],
      });
    expect(c1Res.status).toBe(201);
    expect(c1Res.body.character.visual_appearance).toBe('Tall, dark trench coat, round glasses');

    const c2Res = await request(app)
      .post(`/api/stories/${storyId}/characters`)
      .set('Authorization', `Bearer ${researcherToken}`)
      .send({
        name: 'Marcus Vale',
        description: 'Former partner.',
      });
    expect(c2Res.status).toBe(201);

    const ep1Res = await request(app)
      .post(`/api/stories/${storyId}/episodes`)
      .set('Authorization', `Bearer ${researcherToken}`)
      .send({
        episode_number: 1,
        title: 'The Second Key',
        summary: 'Elena discovered the altered date on the vault ledger.',
        unresolved_plot_points: ['Who held the spare brass key?'],
        character_ids: [c1Res.body.character.id, c2Res.body.character.id],
      });
    expect(ep1Res.status).toBe(201);

    const ep2Res = await request(app)
      .post(`/api/stories/${storyId}/episodes`)
      .set('Authorization', `Bearer ${researcherToken}`)
      .send({
        episode_number: 2,
        title: 'After Midnight',
        summary: 'Elena confronts Marcus in the rain outside the archive.',
        previous_episode_id: ep1Res.body.episode.id,
        character_ids: [c1Res.body.character.id, c2Res.body.character.id],
      });
    expect(ep2Res.status).toBe(201);

    const story = await getStoryProject(storyId);
    const continuity = buildContinuityReport(story);
    expect(continuity.warnings.some((w) => w.includes('Marcus Vale'))).toBe(true);
    expect(continuity.warnings.some((w) => w.includes('Elena Cross'))).toBe(false);

    const ctx = buildStoryUniverseContext(story, ep2Res.body.episode.id);
    expect(ctx.previous_episode?.title).toBe('The Second Key');
    expect(ctx.previous_episode?.unresolved_plot_points).toContain('Who held the spare brass key?');

    // Re-approve story after edits and verify script incorporates previous episode context
    await request(app)
      .patch(`/api/stories/${storyId}/review`)
      .set('Authorization', `Bearer ${researcherToken}`)
      .send({ status: 'under_review' });
    await request(app)
      .patch(`/api/stories/${storyId}/review`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'approved' });

    const prodRes = await request(app)
      .post('/api/productions')
      .set('Authorization', `Bearer ${researcherToken}`)
      .send({ storyId, episodeId: ep2Res.body.episode.id, pacing: 'slow-burn', tone: 'haunting' });
    expect(prodRes.status).toBe(201);
    expect(prodRes.body.script.title).toContain('EP 2');
    expect(prodRes.body.script.scenes.length).toBeGreaterThanOrEqual(4);
  });

  it('builds layered faceless SVG illustrations, saves to asset library, supports safe reassignment, and invalidates approval', async () => {
    const svg = generateIllustratedSceneSvg({
      prompt: 'Rainy street standoff at night.',
      aspectRatio: '9:16',
      genre: 'betrayal',
      mood: 'tense',
      location: 'Rainy Alley',
      storyTitle: 'Test Noir',
      sceneNumber: 1,
      totalScenes: 5,
      captionText: 'She never opened the second envelope.',
      cameraDirection: 'Slow push-in',
      disclosureLabel: 'Fictional Story',
      watermarkText: 'Behind Our Behaviour',
      characters: [{ id: 'ch-1', name: 'Elena', visual_appearance: 'dark trench coat, round glasses' }],
    });
    expect(svg).toContain('NOT AI IMAGE');
    expect(svg).toContain('<svg');
    expect(svg).toContain('Behind Our Behaviour');

    const storyId = await createApprovedStory();
    const pipeRes = await request(app)
      .post('/api/productions/pipeline')
      .set('Authorization', `Bearer ${researcherToken}`)
      .send({ storyId, aspectRatio: '9:16' });
    expect(pipeRes.status).toBe(201);
    const prodId = pipeRes.body.id as string;

    const assetsRes = await request(app)
      .get('/api/assets')
      .set('Authorization', `Bearer ${viewerToken}`);
    expect(assetsRes.status).toBe(200);
    expect(assetsRes.body.assets.length).toBeGreaterThanOrEqual(3);
    const firstAssetId = assetsRes.body.assets[0].id as string;

    // File endpoint serves safe headers (nosniff + CSP sandbox)
    const fileRes = await request(app)
      .get(`/api/assets/${firstAssetId}/file`)
      .set('Authorization', `Bearer ${viewerToken}`);
    expect(fileRes.status).toBe(200);
    expect(fileRes.headers['x-content-type-options']).toBe('nosniff');
    expect(fileRes.headers['content-security-policy']).toContain('sandbox');

    // Invalid asset ID rejected
    const badIdRes = await request(app)
      .get('/api/assets/..%2F..%2Fetc%2Fpasswd/file')
      .set('Authorization', `Bearer ${viewerToken}`);
    expect([400, 404]).toContain(badIdRes.status);

    // Approve preview first, then verify reassigning an asset invalidates approval
    const previewApprove = await request(app)
      .patch(`/api/productions/${prodId}/approval`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'approved', scope: 'storyboard_preview' });
    expect(previewApprove.status).toBe(200);

    const assignRes = await request(app)
      .post(`/api/productions/${prodId}/visuals/assign`)
      .set('Authorization', `Bearer ${researcherToken}`)
      .send({ sceneNumber: 1, assetId: firstAssetId });
    expect(assignRes.status).toBe(200);
    expect(assignRes.body.visuals.frames[0].asset_id).toBe(firstAssetId);
    expect(assignRes.body.approval.status).toBe('invalidated');
  }, 90_000);

  it('honestly reports narration unavailable without API keys and blocks completed_production approval until real narration is mixed in', async () => {
    const storyId = await createApprovedStory();
    const pipeRes = await request(app)
      .post('/api/productions/pipeline')
      .set('Authorization', `Bearer ${researcherToken}`)
      .send({ storyId, aspectRatio: '9:16' });
    expect(pipeRes.status).toBe(201);
    const prodId = pipeRes.body.id as string;

    // Attempt narration with no provider key configured
    const narrRes = await request(app)
      .post(`/api/productions/${prodId}/narration`)
      .set('Authorization', `Bearer ${researcherToken}`)
      .send({ voiceSettings: { gender: 'male', voiceId: 'onyx', speed: 0.95 } });
    expect(narrRes.status).toBe(200);
    expect(narrRes.body.audio.narration_status).toBe('unavailable');
    expect(narrRes.body.audio.narration_audio_ready).toBe(false);
    expect(narrRes.body.production_readiness.is_production_ready).toBe(false);
    expect(narrRes.body.production_stage_state).toBe('storyboard_preview');

    // Narration media route MUST return 404 (never fake narration with silence or ambient WAV)
    const narrMedia = await request(app)
      .get(`/api/productions/${prodId}/media/narration.mp3`)
      .set('Authorization', `Bearer ${viewerToken}`);
    expect(narrMedia.status).toBe(404);

    // Completed production approval MUST be rejected (400) when real narration is missing
    const blockedCompleted = await request(app)
      .patch(`/api/productions/${prodId}/approval`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'approved', scope: 'completed_production' });
    expect(blockedCompleted.status).toBe(400);
    expect(blockedCompleted.body.error).toContain('completed production');

    // Storyboard preview approval IS allowed for staging review & manual kits
    const previewOk = await request(app)
      .patch(`/api/productions/${prodId}/approval`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'approved', scope: 'storyboard_preview' });
    expect(previewOk.status).toBe(200);
    expect(previewOk.body.approval.approval_scope).toBe('storyboard_preview');
  }, 90_000);

  it('composes a full 10-step narrated video when a real TTS provider returns audio and unlocks completed_production approval', async () => {
    const toolchain = detectMediaToolchain();
    const fakeTts: TtsNarrationProvider = {
      id: 'test-tts-provider',
      name: 'Test Real TTS Provider',
      isConfigured: () => true,
      async synthesize() {
        return {
          ok: true,
          buffer: buildTestWavToneBuffer(2.0),
          mimeType: 'audio/wav',
          extension: 'wav',
          durationSeconds: 2.0,
          providerId: 'test-tts-provider',
          providerName: 'Test Real TTS Provider',
          voiceUsed: 'onyx',
        };
      },
    };
    setTtsProviderForTests(fakeTts);

    const storyId = await createApprovedStory();
    const createRes = await request(app)
      .post('/api/productions')
      .set('Authorization', `Bearer ${researcherToken}`)
      .send({ storyId, aspectRatio: '9:16' });
    expect(createRes.status).toBe(201);
    const prodId = createRes.body.id as string;

    const composeRes = await request(app)
      .post(`/api/productions/${prodId}/compose`)
      .set('Authorization', `Bearer ${researcherToken}`)
      .send({ aspectRatio: '9:16', transition: 'fade', voiceSettings: { speed: 0.95 } });
    expect(composeRes.status).toBe(200);
    expect(composeRes.body.audio.narration_status).toBe('ready');
    expect(composeRes.body.audio.narration_audio_ready).toBe(true);
    expect(composeRes.body.audio.is_actual_narration).toBe(true);
    expect(composeRes.body.audio.narration_duration_seconds).toBeGreaterThanOrEqual(2);

    // Narration media streams back real WAV bytes
    const streamRes = await request(app)
      .get(`/api/productions/${prodId}/media/narration.wav`)
      .set('Authorization', `Bearer ${viewerToken}`);
    expect(streamRes.status).toBe(200);
    expect(streamRes.headers['content-type']).toContain('audio/wav');

    if (toolchain.ffmpegAvailable) {
      expect(composeRes.body.render.mp4_artifact_ready).toBe(true);
      expect(composeRes.body.render.narration_mixed_in).toBe(true);
      expect(composeRes.body.render.verified_mp4).toBe(true);
      expect(composeRes.body.render.verified_width).toBe(1080);
      expect(composeRes.body.render.verified_height).toBe(1920);
      expect(composeRes.body.render.has_audio_stream).toBe(true);
      expect(composeRes.body.render.motion_applied).toBe(true);
      expect(composeRes.body.render.transitions_applied).toBe(true);
      expect(composeRes.body.production_stage_state).toBe('completed_narrated_video');
      expect(composeRes.body.production_readiness.is_production_ready).toBe(true);

      const finalApprove = await request(app)
        .patch(`/api/productions/${prodId}/approval`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ status: 'approved', scope: 'completed_production' });
      expect(finalApprove.status).toBe(200);
      expect(finalApprove.body.approval.approval_scope).toBe('completed_production');
    }
  }, 90_000);

  it('enforces auth/RBAC on all new routes and blocks unsafe external provider base URLs', async () => {
    expect((await request(app).get('/api/creative/options')).status).toBe(401);
    expect((await request(app).get('/api/assets')).status).toBe(401);
    expect((await request(app).post('/api/creative/concepts').send({ topic: 'x' })).status).toBe(401);

    expect(
      (await request(app).post('/api/creative/concepts').set('Authorization', `Bearer ${viewerToken}`).send({ topic: 'x' })).status,
    ).toBe(403);
    expect(
      (await request(app).post('/api/productions/prod-x/narration').set('Authorization', `Bearer ${viewerToken}`).send({})).status,
    ).toBe(403);
    expect(
      (await request(app).post('/api/productions/prod-x/compose').set('Authorization', `Bearer ${viewerToken}`).send({})).status,
    ).toBe(403);
    expect(
      (await request(app).post('/api/productions/prod-x/visuals/assign').set('Authorization', `Bearer ${viewerToken}`).send({ sceneNumber: 1, assetId: 'ast-1' })).status,
    ).toBe(403);

    // Unsafe external API base URLs rejected
    expect(() => validateExternalApiBaseUrl('http://api.example.com/v1', 'https://api.openai.com/v1')).toThrow();
    expect(() => validateExternalApiBaseUrl('https://localhost:8080/v1', 'https://api.openai.com/v1')).toThrow();
    expect(() => validateExternalApiBaseUrl('https://127.0.0.1/v1', 'https://api.openai.com/v1')).toThrow();
    expect(() => validateExternalApiBaseUrl('https://169.254.169.254/latest', 'https://api.openai.com/v1')).toThrow();
    expect(() => validateExternalApiBaseUrl('https://10.0.0.1/v1', 'https://api.openai.com/v1')).toThrow();
    expect(validateExternalApiBaseUrl('https://api.openai.com/v1/', 'https://api.openai.com/v1')).toBe('https://api.openai.com/v1');
  });
});
