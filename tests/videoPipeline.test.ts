import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../server.js';
import { MockTestAuthProvider } from '../src/server/auth.js';
import { loadServerConfig } from '../src/server/config.js';
import { verifyMp4FileIntegrity, resolveSafeMediaPath } from '../src/server/media.js';
import {
  TtsNarrationProvider,
  getTtsProviderAvailability,
  setTtsProviderForTests,
} from '../src/server/narration.js';
import { resetProductionsForTests } from '../src/server/production.js';
import { detectMediaToolchain } from '../src/server/providers.js';
import { resetMockStoreForTests } from '../src/server/store.js';
import {
  ImageGenerationProvider,
  getImageProviderAvailability,
  saveVisualAssetToLibrary,
  setImageProviderForTests,
} from '../src/server/visualAssets.js';

// Minimal valid 1x1 dark slate PNG (magic bytes 89 50 4E 47) padded safely > 64 bytes
const VALID_PNG_BUFFER = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

function padPngBuffer(base: Buffer): Buffer {
  // Append a valid PNG tEXt-style trailing bytes before keeping header valid for test double
  if (base.length >= 96) return base;
  return Buffer.concat([base, Buffer.alloc(96 - base.length, 0)]);
}

function buildTestWavToneBuffer(durationSeconds: number, sampleRate = 16000, freqHz = 220): Buffer {
  const numSamples = Math.max(1, Math.floor(durationSeconds * sampleRate));
  const dataSize = numSamples * 2;
  const buf = Buffer.alloc(44 + dataSize);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + dataSize, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(dataSize, 40);
  for (let i = 0; i < numSamples; i += 1) {
    const sample = Math.sin((2 * Math.PI * freqHz * i) / sampleRate) * 0.2;
    buf.writeInt16LE(Math.round(sample * 32767), 44 + i * 2);
  }
  return buf;
}

describe('Real Story Video Pipeline (1080x1920, Ken Burns, Narration Sync & Gates)', () => {
  const testConfig = loadServerConfig({ APP_ENV: 'staging', NODE_ENV: 'test' });
  const authProvider = new MockTestAuthProvider();
  const app = createApp({ config: testConfig, registerFallbacks: true, authProvider });

  let adminToken = '';
  let researcherToken = '';
  let viewerToken = '';

  beforeEach(async () => {
    setTtsProviderForTests(null);
    setImageProviderForTests(null);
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
    setTtsProviderForTests(null);
    setImageProviderForTests(null);
  });

  async function createApprovedStory() {
    const createRes = await request(app)
      .post('/api/stories')
      .set('Authorization', `Bearer ${researcherToken}`)
      .send({
        title: 'The Eleventh Floor',
        description: 'Every Tuesday at midnight, the elevator pauses on a floor that is not on the map.',
        genre: 'psychological-thriller',
        classification: 'fictional',
        structureType: 'standalone',
        targetDurationSeconds: 20,
        brief: {
          premise: 'A night-shift guard notices the security log counting a passenger who never enters.',
          opening_hook: 'The elevator stopped on floor eleven. This building only has ten.',
          central_conflict: 'His badge opens the stairwell, yet the corridor beyond is warm and lit.',
          escalation: 'A familiar voice whispers his own shift code from the intercom.',
          major_revelations_or_twists: 'The missing floor is where his own previous contract was archived.',
          ending_and_payoff: 'He leaves his badge on the floor and takes the stairs down.',
          unresolved_questions_or_cliffhangers: 'Who reset the lobby clock before sunrise?',
        },
      });
    expect(createRes.status).toBe(201);
    const storyId = createRes.body.id as string;
    await request(app)
      .patch(`/api/stories/${storyId}/review`)
      .set('Authorization', `Bearer ${researcherToken}`)
      .send({ status: 'under_review' });
    await request(app)
      .patch(`/api/stories/${storyId}/review`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'approved' });
    return storyId;
  }

  it('reports TTS and Image Gen provider availability honestly with and without keys', async () => {
    const unconfTts = getTtsProviderAvailability({});
    expect(unconfTts.configured).toBe(false);
    expect(unconfTts.voiceGender).toBe('male');
    expect(unconfTts.missingEnvVars).toContain('ELEVENLABS_API_KEY');

    const openaiTts = getTtsProviderAvailability({ OPENAI_API_KEY: 'sk-test-placeholder' });
    expect(openaiTts.configured).toBe(true);
    expect(openaiTts.defaultVoice).toBe('onyx');

    const unconfImg = getImageProviderAvailability({});
    expect(unconfImg.configured).toBe(false);
    expect(unconfImg.isAiProvider).toBe(false);
    expect(unconfImg.missingEnvVars).toContain('IMAGE_GEN_API_KEY');

    const confImg = getImageProviderAvailability({ IMAGE_GEN_API_KEY: 'img-test-placeholder' });
    expect(confImg.configured).toBe(true);
    expect(confImg.isAiProvider).toBe(true);

    const optRes = await request(app)
      .get('/api/creative/options')
      .set('Authorization', `Bearer ${viewerToken}`);
    expect(optRes.status).toBe(200);
    expect(optRes.body.providerAvailability).toBeDefined();
    expect(optRes.body.providerAvailability.tts).toBeDefined();
    expect(optRes.body.providerAvailability.imageGen).toBeDefined();

    const provRes = await request(app)
      .get('/api/providers')
      .set('Authorization', `Bearer ${viewerToken}`);
    expect(provRes.status).toBe(200);
    expect(provRes.body.providerAvailability).toBeDefined();
  });

  it('tracks honest AI PNG visuals and remote provider fallback errors without masking failures', async () => {
    const storyId = await createApprovedStory();
    const createProd = await request(app)
      .post('/api/productions')
      .set('Authorization', `Bearer ${researcherToken}`)
      .send({ storyId, aspectRatio: '9:16' });
    const prodId = createProd.body.id as string;

    // 1. Failing external AI provider in auto mode records fallback_used + exact error
    const failingAi: ImageGenerationProvider = {
      id: 'test-img-failing',
      name: 'Failing Image AI',
      isAiProvider: true,
      isConfigured: () => true,
      async generate() {
        throw new Error('Upstream image quota exceeded (HTTP 429)');
      },
    };
    setImageProviderForTests(failingAi);

    const autoRes = await request(app)
      .post(`/api/productions/${prodId}/visuals`)
      .set('Authorization', `Bearer ${researcherToken}`)
      .send({ providerPreference: 'auto', allowFallbackOnError: true });
    expect(autoRes.status).toBe(200);
    expect(autoRes.body.visuals.fallback_used).toBe(true);
    expect(autoRes.body.visuals.visual_source_summary).toBe('local_illustration_fallback');
    expect(autoRes.body.visuals.ai_generated_count).toBe(0);
    expect(autoRes.body.visuals.fallback_count).toBe(autoRes.body.script.scenes.length);
    expect(autoRes.body.visuals.provider_error).toContain('HTTP 429');

    // 2. Strict API mode refuses to silently mask failure
    const strictRes = await request(app)
      .post(`/api/productions/${prodId}/visuals`)
      .set('Authorization', `Bearer ${researcherToken}`)
      .send({ providerPreference: 'api', allowFallbackOnError: false });
    expect(strictRes.status).toBe(502);
    expect(strictRes.body.error).toContain('HTTP 429');

    // 3. Working AI PNG provider produces real PNG frames with ai_generated summary
    const pngBytes = padPngBuffer(VALID_PNG_BUFFER);
    const workingAi: ImageGenerationProvider = {
      id: 'test-img-ok',
      name: 'Test AI PNG Provider',
      isAiProvider: true,
      isConfigured: () => true,
      async generate() {
        return {
          ok: true,
          buffer: pngBytes,
          mimeType: 'image/png',
          assetSource: 'ai_generated',
          isAiGenerated: true,
          providerId: 'test-img-ok',
        };
      },
    };
    setImageProviderForTests(workingAi);

    const aiRes = await request(app)
      .post(`/api/productions/${prodId}/visuals`)
      .set('Authorization', `Bearer ${researcherToken}`)
      .send({ providerPreference: 'api' });
    expect(aiRes.status).toBe(200);
    expect(aiRes.body.visuals.visual_source_summary).toBe('ai_generated');
    expect(aiRes.body.visuals.is_ai_generated).toBe(true);
    expect(aiRes.body.visuals.fallback_used).toBe(false);
    expect(aiRes.body.visuals.ai_generated_count).toBe(aiRes.body.script.scenes.length);
    expect(aiRes.body.visuals.frames.every((f: { mime_type: string }) => f.mime_type === 'image/png')).toBe(true);
  });

  it('synchronizes scenes, cue sheet, subtitles, and 1080x1920 Ken Burns MP4 to variable measured narration durations', async () => {
    const toolchain = detectMediaToolchain();
    if (!toolchain.ffmpegAvailable) {
      return;
    }

    // Distinct variable durations per scene (NOT equal arbitrary slots!)
    const sceneDurations = [1.2, 2.8, 1.5, 2.1, 1.4];
    let callIdx = 0;
    const variableTts: TtsNarrationProvider = {
      id: 'test-variable-tts',
      name: 'Test Variable-Timing TTS',
      isConfigured: () => true,
      async synthesize() {
        const dur = sceneDurations[callIdx % sceneDurations.length];
        callIdx += 1;
        return {
          ok: true,
          buffer: buildTestWavToneBuffer(dur),
          mimeType: 'audio/wav',
          extension: 'wav',
          durationSeconds: dur,
          providerId: 'test-variable-tts',
          providerName: 'Test Variable-Timing TTS',
          voiceUsed: 'onyx',
        };
      },
    };
    setTtsProviderForTests(variableTts);

    const pngBytes = padPngBuffer(VALID_PNG_BUFFER);
    setImageProviderForTests({
      id: 'test-img-ok',
      name: 'Test AI PNG Provider',
      isAiProvider: true,
      isConfigured: () => true,
      async generate() {
        return {
          ok: true,
          buffer: pngBytes,
          mimeType: 'image/png',
          assetSource: 'ai_generated',
          isAiGenerated: true,
          providerId: 'test-img-ok',
        };
      },
    });

    const storyId = await createApprovedStory();
    const createRes = await request(app)
      .post('/api/productions')
      .set('Authorization', `Bearer ${researcherToken}`)
      .send({ storyId, aspectRatio: '9:16' });
    const prodId = createRes.body.id as string;

    // 1. Compose Full HD 1080x1920 with fade transitions + Ken Burns motion
    const composeRes = await request(app)
      .post(`/api/productions/${prodId}/compose`)
      .set('Authorization', `Bearer ${researcherToken}`)
      .send({
        aspectRatio: '9:16',
        renderProfile: 'full_hd',
        transition: 'fade',
        enableMotion: true,
      });

    expect(composeRes.status).toBe(200);
    const prod = composeRes.body;

    // Verify variable scene durations match measured narration
    const actualDurs = prod.script.scenes.map((s: { duration_seconds: number }) => s.duration_seconds);
    expect(actualDurs.length).toBeGreaterThanOrEqual(4);
    expect(actualDurs[0]).toBeCloseTo(1.2, 1);
    expect(actualDurs[1]).toBeCloseTo(2.8, 1);
    expect(actualDurs[0]).not.toBe(actualDurs[1]);

    // Verify cue sheet timestamps rebuilt & marked real (is_simulated: false)
    expect(prod.audio.scene_timings.length).toBe(prod.script.scenes.length);
    expect(prod.audio.cue_sheet.every((c: { is_simulated: boolean }) => c.is_simulated === false)).toBe(true);
    expect(prod.audio.cue_sheet[0].start_seconds).toBe(0);
    expect(prod.audio.cue_sheet[0].end_seconds).toBeCloseTo(1.2, 1);

    // Verify SRT subtitles locked to narration
    expect(prod.render.srt_content).toContain('00:00:00,000 --> 00:00:01,200');

    // Verify Full HD 1080x1920 output via ffprobe & API metadata
    expect(prod.render.render_profile).toBe('full_hd');
    expect(prod.render.visual_assembly_mode).toBe('scene_image_sequence');
    expect(prod.render.verified_width).toBe(1080);
    expect(prod.render.verified_height).toBe(1920);
    expect(prod.render.resolution).toBe('1080x1920');
    expect(prod.render.has_audio_stream).toBe(true);
    expect(prod.render.narration_mixed_in).toBe(true);
    expect(prod.render.motion_applied).toBe(true);
    expect(prod.render.transitions_applied).toBe(true);
    expect(prod.render.render_kind).toBe('completed_narrated_mp4');
    expect(prod.production_stage_state).toBe('completed_narrated_video');
    expect(prod.production_readiness.is_production_ready).toBe(true);

    const probed = await verifyMp4FileIntegrity(resolveSafeMediaPath(prodId, 'render.mp4'));
    expect(probed.valid).toBe(true);
    expect(probed.width).toBe(1080);
    expect(probed.height).toBe(1920);
    expect(probed.hasVideoStream).toBe(true);
    expect(probed.hasAudioStream).toBe(true);

    // ADMIN can approve as completed_production
    const approveRes = await request(app)
      .patch(`/api/productions/${prodId}/approval`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'approved', scope: 'completed_production' });
    expect(approveRes.status).toBe(200);
    expect(approveRes.body.approval.approval_scope).toBe('completed_production');

    // 2. Re-rendering at low-res preview (360x640) MUST block completed_production approval
    const previewRes = await request(app)
      .post(`/api/productions/${prodId}/render`)
      .set('Authorization', `Bearer ${researcherToken}`)
      .send({ aspectRatio: '9:16', renderProfile: 'preview', transition: 'cut' });
    expect(previewRes.status).toBe(200);
    expect(previewRes.body.render.verified_width).toBe(360);
    expect(previewRes.body.render.verified_height).toBe(640);
    expect(previewRes.body.production_readiness.is_production_ready).toBe(false);
    expect(previewRes.body.production_stage_state).toBe('storyboard_preview');
    expect(
      previewRes.body.production_readiness.blockers.some((b: string) => b.includes('1080x1920')),
    ).toBe(true);

    const blockedPreviewApprove = await request(app)
      .patch(`/api/productions/${prodId}/approval`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'approved', scope: 'completed_production' });
    expect(blockedPreviewApprove.status).toBe(400);
  }, 120_000);

  it('blocks completed_production approval when a scene uses a placeholder_card visual', async () => {
    const storyId = await createApprovedStory();
    const createRes = await request(app)
      .post('/api/productions')
      .set('Authorization', `Bearer ${researcherToken}`)
      .send({ storyId, aspectRatio: '9:16' });
    const prodId = createRes.body.id as string;

    await request(app)
      .post(`/api/productions/${prodId}/visuals`)
      .set('Authorization', `Bearer ${researcherToken}`)
      .send({ providerPreference: 'local' });

    const placeholderAsset = await saveVisualAssetToLibrary({
      storyId,
      productionId: prodId,
      sceneNumber: 1,
      title: 'Placeholder Card',
      description: 'Blank placeholder',
      mood: 'none',
      location: 'none',
      aspectRatio: '9:16',
      characters: [],
      result: {
        ok: true,
        buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"></svg>'),
        mimeType: 'image/svg+xml',
        assetSource: 'placeholder_card',
        isAiGenerated: false,
        providerId: 'placeholder',
      },
    });

    const assignRes = await request(app)
      .post(`/api/productions/${prodId}/visuals/assign`)
      .set('Authorization', `Bearer ${researcherToken}`)
      .send({ sceneNumber: 1, assetId: placeholderAsset.id });
    expect(assignRes.status).toBe(200);
    expect(assignRes.body.production_readiness.is_production_ready).toBe(false);
    expect(
      assignRes.body.production_readiness.blockers.some((b: string) => b.toLowerCase().includes('placeholder')),
    ).toBe(true);
  });
});
