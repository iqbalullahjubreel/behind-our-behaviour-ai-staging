import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../server.js';
import { MockTestAuthProvider } from '../src/server/auth.js';
import { loadServerConfig } from '../src/server/config.js';
import {
  CreativeControls,
  GEMINI_DEFAULT_MODEL,
  GEMINI_OPENAI_COMPAT_BASE_URL,
  GeminiOpenAiCompatibleLlmProvider,
  StoryUniverseContext,
  generateNarrativeScriptWithProvider,
  generateStoryConcepts,
  getStoryLlmProviderAvailability,
  redactSecretFromText,
  resolveStoryLlmProvider,
  setStoryLlmProviderForTests,
} from '../src/server/creativeEngine.js';
import { listLogs, logEvent } from '../src/server/logger.js';
import { getTtsProviderAvailability, resolveTtsProvider } from '../src/server/narration.js';
import { getProviderRegistryStatus } from '../src/server/providers.js';

const FAKE_GEMINI_KEY = 'AIzaSyFakeTestKey_0123456789ABCDEF';
const FAKE_OPENAI_KEY = 'sk-FakeOpenAiTestKey_0123456789ABCDEF';

const BASE_CONTROLS: CreativeControls = {
  genre: 'psychological-thriller',
  tone: 'tense',
  pacing: 'fast-hook',
  audience: 'Short-form thriller viewers',
  style: 'faceless-thriller',
  targetDurationSeconds: 45,
  aspectRatio: '9:16',
  includeDialogue: true,
  classification: 'fictional',
};

const BASE_UNIVERSE: StoryUniverseContext = {
  story_id: 'story-gemini-test',
  title: 'The Quiet Stairwell',
  description: 'A late-night tenant notices a light turning on in a sealed floor.',
  genre: 'psychological-thriller',
  classification: 'fictional',
  structure_type: 'standalone',
  setting: 'Narrow brick apartment stairwell at 2am',
  world_description: 'Rainy urban tenement with a locked fourth floor.',
  rules_and_constraints: ['Keep narration grounded and faceless'],
  themes: ['suspicion', 'memory'],
  characters: [],
  episode: null,
  previous_episode: null,
  brief: {
    premise: 'A sealed door opens by two inches every Friday.',
    opening_hook: 'Nobody lives on floor four. So why is the mat wet?',
    central_conflict: 'Curiosity vs self-preservation.',
    stakes: 'Discovering who has the spare key.',
    escalation: 'Footsteps mirror his own on the stairs.',
    major_revelations_or_twists: 'The wet footprints lead downward toward his own door.',
    ending_and_payoff: 'He checks his own shoes.',
    unresolved_questions_or_cliffhangers: 'Who put the spare key back in his coat?',
  },
  linked_source_refs: [],
  linked_claim_texts: [],
};

function mockChatJsonResponse(content: string, status = 200): Response {
  return new Response(
    JSON.stringify({
      choices: [{ message: { content } }],
    }),
    {
      status,
      headers: { 'Content-Type': 'application/json' },
    },
  );
}

describe('Google Gemini OpenAI-compatible story LLM integration', () => {
  beforeEach(() => {
    setStoryLlmProviderForTests(null);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    delete process.env.GEMINI_API_KEY;
    delete process.env.GEMINI_MODEL;
    delete process.env.GEMINI_BASE_URL;
    delete process.env.OPENAI_API_KEY;
    setStoryLlmProviderForTests(null);
  });

  it('defaults to the Gemini OpenAI-compatible endpoint and gemini-4-hydrogen model, supporting safe overrides', () => {
    const provider = new GeminiOpenAiCompatibleLlmProvider();

    expect(provider.getResolvedEndpoint({})).toEqual({
      baseUrl: GEMINI_OPENAI_COMPAT_BASE_URL,
      endpoint: 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions',
      model: 'gemini-4-hydrogen',
    });
    expect(GEMINI_DEFAULT_MODEL).toBe('gemini-4-hydrogen');

    expect(
      provider.getResolvedEndpoint({
        GEMINI_MODEL: 'gemini-4-hydrogen-preview',
        GEMINI_BASE_URL: 'https://generativelanguage.googleapis.com/v1beta/openai/',
      }),
    ).toEqual({
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
      endpoint: 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions',
      model: 'gemini-4-hydrogen-preview',
    });

    expect(() =>
      provider.getResolvedEndpoint({
        GEMINI_BASE_URL: 'http://generativelanguage.googleapis.com/v1beta/openai',
      }),
    ).toThrow(/HTTPS/i);

    expect(() =>
      provider.getResolvedEndpoint({
        GEMINI_BASE_URL: 'https://127.0.0.1/v1beta/openai',
      }),
    ).toThrow(/not allowed/i);

    expect(() =>
      provider.getResolvedEndpoint({
        GEMINI_BASE_URL: 'https://169.254.169.254/latest/meta-data',
      }),
    ).toThrow(/not allowed/i);
  });

  it('sends Authorization Bearer header, gemini-4-hydrogen model, and parses fenced JSON for concepts and scripts', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
      mockChatJsonResponse(
        '```json\n' +
          JSON.stringify({
            concepts: [
              {
                title: 'Floor Four Footprints',
                hook: 'Nobody has lived above him since winter. Tonight, the dust moved.',
                logline: 'A tenant traces wet footprints down a sealed stairwell.',
                emotional_core: 'Dread and disbelief',
                central_conflict: 'Verify the noise or lock the door.',
                twist_direction: 'The footprints match his own boots.',
                ending_payoff: 'He realizes the sleepwalking never stopped.',
                follow_up_opportunity: 'Episode 2 opens on the security tape.',
                suggested_duration_seconds: 45,
              },
            ],
          }) +
          '\n```',
      ),
    );

    const env = { GEMINI_API_KEY: FAKE_GEMINI_KEY };
    const conceptResult = await generateStoryConcepts({
      topic: 'wet footprints from an empty floor',
      controls: BASE_CONTROLS,
      providerPreference: 'gemini',
      allowFallbackOnError: false,
      env,
    });

    expect(conceptResult.provider_id).toBe('story-llm-gemini');
    expect(conceptResult.provider_mode).toBe('configured_unverified');
    expect(conceptResult.is_ai_generated).toBe(true);
    expect(conceptResult.fallback_used).toBe(false);
    expect(conceptResult.concepts).toHaveLength(1);
    expect(conceptResult.concepts[0].title).toBe('Floor Four Footprints');

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [url, init] = fetchSpy.mock.calls[0];
    expect(url).toBe('https://generativelanguage.googleapis.com/v1beta/openai/chat/completions');
    expect(init?.method).toBe('POST');
    expect((init?.headers as Record<string, string>).Authorization).toBe(`Bearer ${FAKE_GEMINI_KEY}`);
    const body = JSON.parse(String(init?.body));
    expect(body.model).toBe('gemini-4-hydrogen');
    expect(body.response_format).toEqual({ type: 'json_object' });

    fetchSpy.mockResolvedValueOnce(
      mockChatJsonResponse(
        JSON.stringify({
          title: 'The Quiet Stairwell',
          hook: 'Nobody lives on floor four. So why is the mat wet?',
          opening_beat: 'Rain hammered the stairwell glass at two in the morning.',
          twist_or_revelation: 'The footprints stopped right in front of his own door.',
          ending_payoff: 'Then he looked down at his boots.',
          cliffhanger_or_cta: 'Would you open the door?',
          follow_up_opportunity: 'Part two checks the hallway camera.',
          emotional_progression: ['Unease', 'Dread', 'Shock'],
          scenes: [
            {
              scene_number: 1,
              title: 'Wet Welcome Mat',
              duration_seconds: 8,
              location: 'Stairwell',
              camera_direction: 'Slow push-in',
              mood: 'tense',
              emotional_beat: 'Unease',
              curiosity_loop: 'Who came down from a locked floor?',
              narration_direction: 'Calm, low, unhurried male voice.',
              narration: 'Nobody lives on floor four. So why is the mat wet?',
              dialogue: [],
              caption_text: 'Nobody lives on floor four.',
              visual_prompt: 'Dim rainy stairwell landing with wet footprints in sharp rim light.',
              sfx_cue: 'Distant rain tapping glass',
              character_ids: [],
              source_reference_ids: [],
            },
          ],
        }),
      ),
    );

    const scriptResult = await generateNarrativeScriptWithProvider({
      universe: BASE_UNIVERSE,
      controls: BASE_CONTROLS,
      providerPreference: 'gemini',
      allowFallbackOnError: false,
      env,
    });

    expect(scriptResult.provider_id).toBe('story-llm-gemini');
    expect(scriptResult.provider_mode).toBe('configured_unverified');
    expect(scriptResult.is_ai_generated).toBe(true);
    expect(scriptResult.fallback_used).toBe(false);
    expect(scriptResult.scenes).toHaveLength(1);
    expect(scriptResult.scenes[0].title).toBe('Wet Welcome Mat');
  });

  it('keeps GEMINI_API_KEY strictly separated from OPENAI_API_KEY (both LLM and TTS)', () => {
    const geminiOnly = { GEMINI_API_KEY: FAKE_GEMINI_KEY };
    expect(resolveStoryLlmProvider('auto', geminiOnly).id).toBe('story-llm-gemini');
    expect(resolveStoryLlmProvider('openai_compatible', geminiOnly).isAvailable(geminiOnly)).toBe(false);
    expect(getTtsProviderAvailability(geminiOnly).configured).toBe(false);
    expect(resolveTtsProvider('openai', geminiOnly).isConfigured(geminiOnly)).toBe(false);

    const openaiOnly = { OPENAI_API_KEY: FAKE_OPENAI_KEY };
    expect(resolveStoryLlmProvider('auto', openaiOnly).id).toBe('openai-compatible-llm');
    expect(resolveStoryLlmProvider('gemini', openaiOnly).isAvailable(openaiOnly)).toBe(false);
    expect(getTtsProviderAvailability(openaiOnly).configured).toBe(true);
    expect(getTtsProviderAvailability(openaiOnly).defaultVoice).toBe('onyx');
    expect(resolveTtsProvider('openai', openaiOnly).isConfigured(openaiOnly)).toBe(true);

    const both = { GEMINI_API_KEY: FAKE_GEMINI_KEY, OPENAI_API_KEY: FAKE_OPENAI_KEY };
    expect(resolveStoryLlmProvider('auto', both).id).toBe('story-llm-gemini');
    expect(resolveStoryLlmProvider('openai_compatible', both).id).toBe('openai-compatible-llm');
    expect(resolveStoryLlmProvider('local', both).id).toBe('local-deterministic-story-engine');
    expect(getTtsProviderAvailability(both).providerId).toBe('tts-openai');
  });

  it('handles missing GEMINI_API_KEY cleanly and falls back honestly when allowed', async () => {
    const emptyEnv = {};

    await expect(
      generateStoryConcepts({
        topic: 'missing key test',
        controls: BASE_CONTROLS,
        providerPreference: 'gemini',
        allowFallbackOnError: false,
        env: emptyEnv,
      }),
    ).rejects.toThrow(/GEMINI_API_KEY/);

    const fallback = await generateStoryConcepts({
      topic: 'missing key fallback',
      controls: BASE_CONTROLS,
      providerPreference: 'gemini',
      allowFallbackOnError: true,
      env: emptyEnv,
    });

    expect(fallback.provider_id).toBe('local-deterministic-story-engine');
    expect(fallback.provider_mode).toBe('operational_local');
    expect(fallback.is_ai_generated).toBe(false);
    expect(fallback.fallback_used).toBe(true);
    expect(fallback.provider_error).toContain('GEMINI_API_KEY');
    expect(fallback.concepts.every((c) => !c.is_ai_generated)).toBe(true);
  });

  it('reports Gemini as configured_unverified (never liveVerified) and never exposes key values', () => {
    const unconfiguredRegistry = getProviderRegistryStatus({});
    const unconfiguredGemini = unconfiguredRegistry.providers.find((p) => p.id === 'story-llm-gemini');
    expect(unconfiguredGemini).toMatchObject({
      mode: 'awaiting_credentials',
      credentialsConfigured: false,
      clientImplemented: true,
      liveVerified: false,
      missingEnvVars: ['GEMINI_API_KEY'],
    });

    const configuredEnv = {
      GEMINI_API_KEY: FAKE_GEMINI_KEY,
      GEMINI_MODEL: 'gemini-4-hydrogen',
    };
    const configuredRegistry = getProviderRegistryStatus(configuredEnv);
    const configuredGemini = configuredRegistry.providers.find((p) => p.id === 'story-llm-gemini');
    expect(configuredGemini).toMatchObject({
      mode: 'configured_unverified',
      credentialsConfigured: true,
      clientImplemented: true,
      liveVerified: false,
      missingEnvVars: [],
    });
    expect(JSON.stringify(configuredRegistry)).not.toContain(FAKE_GEMINI_KEY);

    const availability = getStoryLlmProviderAvailability(configuredEnv);
    expect(availability.activeAutoProviderId).toBe('story-llm-gemini');
    expect(availability.gemini).toMatchObject({
      configured: true,
      mode: 'configured_unverified',
      liveVerified: false,
      model: 'gemini-4-hydrogen',
      baseUrl: GEMINI_OPENAI_COMPAT_BASE_URL,
      missingEnvVars: [],
    });
    expect(availability.openaiCompatible).toMatchObject({
      configured: false,
      mode: 'awaiting_credentials',
      liveVerified: false,
      missingEnvVars: ['OPENAI_API_KEY'],
    });
    expect(JSON.stringify(availability)).not.toContain(FAKE_GEMINI_KEY);
  });

  it('redacts credentials from HTTP errors, network failures, fallback payloads, and structured logs', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const env = { GEMINI_API_KEY: FAKE_GEMINI_KEY };

    // HTTP 401 echoing API key, Bearer token, and query parameter key
    fetchSpy.mockResolvedValueOnce(
      new Response(
        `Invalid API key ${FAKE_GEMINI_KEY} for Authorization: Bearer ${FAKE_GEMINI_KEY} (?key=${FAKE_GEMINI_KEY})`,
        { status: 401 },
      ),
    );

    let thrownMessage = '';
    try {
      await generateStoryConcepts({
        topic: 'redaction http check',
        controls: BASE_CONTROLS,
        providerPreference: 'gemini',
        allowFallbackOnError: false,
        env,
      });
    } catch (err) {
      thrownMessage = err instanceof Error ? err.message : String(err);
    }
    expect(thrownMessage).toContain('HTTP 401');
    expect(thrownMessage).not.toContain(FAKE_GEMINI_KEY);
    expect(thrownMessage).toContain('[REDACTED]');

    // Network rejection echoing credential
    fetchSpy.mockRejectedValueOnce(new Error(`Upstream error with ${FAKE_GEMINI_KEY} and Bearer ${FAKE_OPENAI_KEY}`));
    const fallbackResult = await generateNarrativeScriptWithProvider({
      universe: BASE_UNIVERSE,
      controls: BASE_CONTROLS,
      providerPreference: 'gemini',
      allowFallbackOnError: true,
      env,
    });
    expect(fallbackResult.fallback_used).toBe(true);
    expect(fallbackResult.provider_error).not.toContain(FAKE_GEMINI_KEY);
    expect(fallbackResult.provider_error).not.toContain(FAKE_OPENAI_KEY);
    expect(fallbackResult.generation_note).not.toContain(FAKE_GEMINI_KEY);

    // Helper and logger redaction
    expect(redactSecretFromText(`key=${FAKE_GEMINI_KEY} Bearer ${FAKE_OPENAI_KEY}`)).not.toContain(FAKE_GEMINI_KEY);
    expect(redactSecretFromText(`key=${FAKE_GEMINI_KEY} Bearer ${FAKE_OPENAI_KEY}`)).not.toContain(FAKE_OPENAI_KEY);

    const logged = logEvent({
      level: 'error',
      category: 'script',
      message: `Failed with Bearer ${FAKE_GEMINI_KEY} and ?key=${FAKE_GEMINI_KEY}`,
      metadata: {
        detail: `token leaked ${FAKE_OPENAI_KEY}`,
        apiKey: FAKE_GEMINI_KEY,
      },
    });
    const serialized = JSON.stringify(logged);
    expect(serialized).not.toContain(FAKE_GEMINI_KEY);
    expect(serialized).not.toContain(FAKE_OPENAI_KEY);
    expect(listLogs({ limit: 5 })[0].id).toBe(logged.id);
    expect(JSON.stringify(listLogs({ limit: 5 })[0])).not.toContain(FAKE_GEMINI_KEY);
  });

  it('exposes providerAvailability.storyLlm on authenticated API routes without leaking keys and enforces 401', async () => {
    process.env.GEMINI_API_KEY = FAKE_GEMINI_KEY;
    process.env.GEMINI_MODEL = 'gemini-4-hydrogen';

    const testConfig = loadServerConfig({ APP_ENV: 'staging', NODE_ENV: 'test' });
    const authProvider = new MockTestAuthProvider();
    const app = createApp({ config: testConfig, registerFallbacks: true, authProvider });

    const unauthProviders = await request(app).get('/api/providers');
    expect(unauthProviders.status).toBe(401);
    const unauthOptions = await request(app).get('/api/creative/options');
    expect(unauthOptions.status).toBe(401);

    const loginRes = await request(app)
      .post('/api/auth/login')
      .send({ identityId: 'test-researcher' });
    const token = loginRes.body.token as string;

    const providersRes = await request(app)
      .get('/api/providers')
      .set('Authorization', `Bearer ${token}`);
    expect(providersRes.status).toBe(200);
    expect(providersRes.body.providerAvailability.storyLlm.activeAutoProviderId).toBe('story-llm-gemini');
    expect(providersRes.body.providerAvailability.storyLlm.gemini).toMatchObject({
      configured: true,
      mode: 'configured_unverified',
      liveVerified: false,
      model: 'gemini-4-hydrogen',
    });
    expect(providersRes.body.providerAvailability.tts.configured).toBe(false);
    expect(JSON.stringify(providersRes.body)).not.toContain(FAKE_GEMINI_KEY);

    const optionsRes = await request(app)
      .get('/api/creative/options')
      .set('Authorization', `Bearer ${token}`);
    expect(optionsRes.status).toBe(200);
    expect(optionsRes.body.providerAvailability.storyLlm.gemini.mode).toBe('configured_unverified');
    expect(optionsRes.body.providerAvailability.storyLlm.gemini.liveVerified).toBe(false);
    expect(JSON.stringify(optionsRes.body)).not.toContain(FAKE_GEMINI_KEY);
  });
});
