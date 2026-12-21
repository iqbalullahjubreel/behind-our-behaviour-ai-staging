import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { createServer as createViteServer } from 'vite';
import {
  DEFAULT_SEARCH_PHRASES,
  runCollectResearch,
} from './src/server/collectResearch.js';
import { assertSafeEnvironmentConfig, ServerConfig } from './src/server/config.js';
import { runEnrichResearch } from './src/server/enrichResearch.js';
import {
  RELATED_CONCEPTS,
  runEvaluateResearch,
} from './src/server/evaluateResearch.js';
import { runRecoverAbstracts } from './src/server/recoverAbstracts.js';
import {
  DEFAULT_CONTENT_ID,
  isSupabaseConfigured,
  store,
} from './src/server/store.js';
import {
  DEFAULT_TOPIC_PROFILE_ID,
  TopicProfileError,
  listTopicProfiles,
  resolveTopicProfile,
} from './src/server/topicProfiles.js';
import {
  JobConflictError,
  JobValidationError,
  enqueueBackgroundJob,
  getBackgroundJob,
  listBackgroundJobs,
  parseJobStatusFilter,
} from './src/server/jobs.js';

import {
  DossierError,
  generateResearchDossier,
  reviewResearchDossier,
} from './src/server/dossier.js';
import {
  AuthInputError,
  AuthProvider,
  MockTestAuthProvider,
  ROLE_PERMISSIONS,
  UserRole,
  VALID_ROLES,
  createAuthMiddleware,
  extractBearerToken,
  getPermissionsForRole,
  roleHasPermission,
} from './src/server/auth.js';
import {
  SUGGESTED_STORY_GENRES,
  StoryError,
  addOrUpdateCharacter,
  addOrUpdateEpisode,
  addStoryFactualClaim,
  buildContinuityReport,
  createStoryProject,
  getStoryProject,
  linkResearchDossierToStory,
  listStoryProjects,
  transitionStoryWorkflow,
  updateStoryBible,
  updateStoryProject,
} from './src/server/stories.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export function createApp(options?: {
  config?: ServerConfig;
  registerFallbacks?: boolean;
  authProvider?: AuthProvider;
}) {
  const config = options?.config ?? assertSafeEnvironmentConfig();
  const authProvider = options?.authProvider ?? new MockTestAuthProvider();
  const { authenticate, requireAuth, requirePermission } = createAuthMiddleware(authProvider);

  const app = express();
  app.use(express.json());

  app.get('/api/auth/session', async (req, res) => {
    const availableTestIdentities =
      authProvider.isDevelopmentMock && authProvider.listPublicTestIdentities
        ? authProvider.listPublicTestIdentities()
        : undefined;

    const rawToken = extractBearerToken(req);
    if (!rawToken) {
      return res.json({
        authenticated: false,
        provider: authProvider.name,
        isDevelopmentMock: authProvider.isDevelopmentMock,
        user: null,
        permissions: [],
        availableTestIdentities,
      });
    }

    const result = await authenticate(req);
    if (!result.authenticated || !result.user) {
      return res.status(401).json({
        error: result.errorMessage || 'Invalid or expired authentication token.',
        code: result.errorCode || 'INVALID_TOKEN',
      });
    }

    return res.json({
      authenticated: true,
      provider: authProvider.name,
      isDevelopmentMock: authProvider.isDevelopmentMock,
      user: result.user,
      permissions: getPermissionsForRole(result.user.role),
      expiresAt: result.expiresAt ?? null,
      availableTestIdentities,
    });
  });

  app.post('/api/auth/login', async (req, res) => {
    try {
      if (!authProvider.isDevelopmentMock || !authProvider.issueTestToken) {
        return res.status(404).json({
          error: 'Development test login is unavailable for this authentication provider.',
        });
      }

      // Never allow role escalation or user-supplied role overrides
      if (req.body && typeof req.body === 'object' && 'role' in req.body) {
        return res.status(400).json({
          error: 'Role overrides are not permitted; roles are assigned server-side.',
        });
      }

      const identityId =
        typeof req.body?.identityId === 'string' ? req.body.identityId.trim() : '';
      if (!identityId) {
        return res.status(400).json({ error: 'identityId is required.' });
      }

      const issued = await authProvider.issueTestToken(identityId);
      return res.json({
        authenticated: true,
        provider: authProvider.name,
        isDevelopmentMock: authProvider.isDevelopmentMock,
        token: issued.token,
        user: issued.user,
        permissions: getPermissionsForRole(issued.user.role),
        expiresAt: issued.expiresAt,
      });
    } catch (error) {
      if (error instanceof AuthInputError) {
        return res.status(error.statusCode).json({ error: error.message });
      }
      const msg = error instanceof Error ? error.message : 'Login failed';
      return res.status(500).json({ error: msg });
    }
  });

  app.post('/api/auth/logout', async (req, res) => {
    const token = extractBearerToken(req);
    if (token && authProvider.revokeToken) {
      await authProvider.revokeToken(token);
    }
    return res.json({ ok: true, authenticated: false });
  });

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      appEnv: config.appEnv,
      supabaseConfigured: isSupabaseConfigured(),
    });
  });

  app.get('/api/state', requireAuth, requirePermission('research:read'), async (req, res) => {
    try {
      const queue = await store.listQueue();
      const requestedId =
        typeof req.query.contentId === 'string' && req.query.contentId.trim()
          ? req.query.contentId.trim()
          : queue[0]?.id || DEFAULT_CONTENT_ID;

      const [papers, sources, evaluations] = await Promise.all([
        store.listPapers(requestedId),
        store.listSources(requestedId),
        store.listEvaluations(),
      ]);

      const evalByPaperId = new Map(evaluations.map((e) => [e.paper_id, e]));
      const papersWithEvaluations = papers.map((paper) => ({
        ...paper,
        evaluation: evalByPaperId.get(paper.id) ?? {
          paper_id: paper.id,
          screening_status: 'pending' as const,
          relevance_score: null,
          screening_reason: null,
          evaluator_version: null,
          evaluated_at: null,
        },
      }));

      res.json({
        activeContentId: requestedId,
        defaultContentId: DEFAULT_CONTENT_ID,
        supabaseConfigured: isSupabaseConfigured(),
        defaultSearchPhrases: DEFAULT_SEARCH_PHRASES,
        defaultTopicProfileId: DEFAULT_TOPIC_PROFILE_ID,
        topicProfiles: listTopicProfiles(),
        relatedConcepts: Object.keys(RELATED_CONCEPTS),
        queue,
        sources,
        papers: papersWithEvaluations,
      });
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Failed to load state';
      res.status(500).json({ error: msg });
    }
  });

  app.post('/api/queue', requireAuth, requirePermission('research:write'), async (req, res) => {
    try {
      const topic = typeof req.body?.topic === 'string' ? req.body.topic.trim() : '';
      if (!topic) {
        return res.status(400).json({ error: 'Topic is required.' });
      }
      const rawProfileId =
        req.body?.profileId ?? req.body?.topicId ?? req.body?.topicProfileId;
      const profileId =
        rawProfileId !== undefined
          ? resolveTopicProfile(rawProfileId).id
          : DEFAULT_TOPIC_PROFILE_ID;

      const created = await store.createQueueTopic(topic, profileId);
      return res.status(201).json(created);
    } catch (error) {
      if (error instanceof TopicProfileError) {
        return res.status(error.statusCode).json({ error: error.message });
      }
      const msg = error instanceof Error ? error.message : 'Failed to create topic';
      return res.status(500).json({ error: msg });
    }
  });

  app.post(
    '/api/pipeline/collect',
    requireAuth,
    requirePermission('research:run'),
    async (req, res) => {
      try {
        const contentId =
          typeof req.body?.contentId === 'string' && req.body.contentId.trim()
            ? req.body.contentId.trim()
            : undefined;
        const profileId =
          req.body?.profileId !== undefined
            ? req.body.profileId
            : req.body?.topicId;
        const customProfile = req.body?.customProfile;
        const searchPhrases = Array.isArray(req.body?.searchPhrases)
          ? req.body.searchPhrases
              .map((s: unknown) => String(s).trim())
              .filter(Boolean)
          : undefined;
        const resultsPerSearch =
          typeof req.body?.resultsPerSearch === 'number' &&
          req.body.resultsPerSearch >= 1 &&
          req.body.resultsPerSearch <= 25
            ? Math.floor(req.body.resultsPerSearch)
            : undefined;

        const result = await runCollectResearch({
          contentId,
          profileId,
          customProfile,
          searchPhrases,
          resultsPerSearch,
        });

        if (!result) {
          return res.status(404).json({ error: 'No matching queued topic found.' });
        }

        return res.json(result);
      } catch (error) {
        if (error instanceof TopicProfileError) {
          return res.status(error.statusCode).json({ error: error.message });
        }
        const msg = error instanceof Error ? error.message : 'Research collection failed';
        return res.status(500).json({ error: msg });
      }
    },
  );

  app.post(
    '/api/pipeline/enrich',
    requireAuth,
    requirePermission('research:run'),
    async (req, res) => {
      try {
        const contentId =
          typeof req.body?.contentId === 'string' && req.body.contentId.trim()
            ? req.body.contentId.trim()
            : DEFAULT_CONTENT_ID;
        const result = await runEnrichResearch(contentId);
        return res.json(result);
      } catch (error) {
        const msg = error instanceof Error ? error.message : 'Research enrichment failed';
        return res.status(500).json({ error: msg });
      }
    },
  );

  app.post(
    '/api/pipeline/recover',
    requireAuth,
    requirePermission('research:run'),
    async (req, res) => {
      try {
        const contentId =
          typeof req.body?.contentId === 'string' && req.body.contentId.trim()
            ? req.body.contentId.trim()
            : DEFAULT_CONTENT_ID;
        const result = await runRecoverAbstracts(contentId);
        return res.json(result);
      } catch (error) {
        const msg = error instanceof Error ? error.message : 'Abstract recovery failed';
        return res.status(500).json({ error: msg });
      }
    },
  );

  app.post(
    '/api/pipeline/evaluate',
    requireAuth,
    requirePermission('research:run'),
    async (req, res) => {
    try {
      const contentId =
        typeof req.body?.contentId === 'string' && req.body.contentId.trim()
          ? req.body.contentId.trim()
          : DEFAULT_CONTENT_ID;
      const reevaluateAll = Boolean(req.body?.reevaluateAll);
      const profileId =
        req.body?.profileId !== undefined
          ? req.body.profileId
          : req.body?.topicId;
      const customProfile = req.body?.customProfile;
      const evaluatorVersion = req.body?.evaluatorVersion;

      const result = await runEvaluateResearch({
        contentId,
        reevaluateAll,
        profileId,
        customProfile,
        evaluatorVersion,
      });
      return res.json(result);
    } catch (error) {
      if (error instanceof TopicProfileError) {
        return res.status(error.statusCode).json({ error: error.message });
      }
      const msg = error instanceof Error ? error.message : 'Research evaluation failed';
      return res.status(500).json({ error: msg });
    }
  });

  app.post('/api/jobs', requireAuth, requirePermission('jobs:create'), (req, res) => {
    try {
      const actor = req.auth
        ? { userId: req.auth.user.id, role: req.auth.user.role }
        : null;
      const job = enqueueBackgroundJob(req.body, actor);
      return res.status(202).json(job);
    } catch (error) {
      if (error instanceof JobConflictError) {
        return res.status(error.statusCode).json({
          error: error.message,
          conflictingJobId: error.conflictingJobId,
          conflictType: error.conflictType,
          lockKey: error.lockKey,
        });
      }
      if (error instanceof JobValidationError || error instanceof TopicProfileError) {
        return res.status(error.statusCode).json({ error: error.message });
      }
      const msg = error instanceof Error ? error.message : 'Failed to enqueue job';
      return res.status(500).json({ error: msg });
    }
  });

  app.get('/api/jobs', requireAuth, requirePermission('jobs:read'), (req, res) => {
    try {
      let limit = 20;
      if (req.query.limit !== undefined) {
        const parsed = Number(req.query.limit);
        if (!Number.isInteger(parsed) || parsed < 1 || parsed > 100) {
          return res
            .status(400)
            .json({ error: 'Invalid limit parameter: expected an integer between 1 and 100.' });
        }
        limit = parsed;
      }

      let offset = 0;
      if (req.query.offset !== undefined) {
        const parsed = Number(req.query.offset);
        if (!Number.isInteger(parsed) || parsed < 0) {
          return res
            .status(400)
            .json({ error: 'Invalid offset parameter: expected a non-negative integer.' });
        }
        offset = parsed;
      }

      const status = parseJobStatusFilter(req.query.status);
      const contentId =
        typeof req.query.contentId === 'string' && req.query.contentId.trim()
          ? req.query.contentId.trim()
          : undefined;

      return res.json(listBackgroundJobs({ limit, offset, status, contentId }));
    } catch (error) {
      if (error instanceof JobValidationError) {
        return res.status(error.statusCode).json({ error: error.message });
      }
      const msg = error instanceof Error ? error.message : 'Failed to list jobs';
      return res.status(500).json({ error: msg });
    }
  });

  app.get('/api/jobs/:jobId', requireAuth, requirePermission('jobs:read'), (req, res) => {
    const job = getBackgroundJob(req.params.jobId);
    if (!job) {
      return res.status(404).json({ error: 'Job not found.' });
    }
    return res.json(job);
  });

  app.get('/api/dossiers', requireAuth, requirePermission('research:read'), async (req, res) => {
    try {
      const contentId =
        typeof req.query.contentId === 'string' && req.query.contentId.trim()
          ? req.query.contentId.trim()
          : undefined;
      const dossiers = await store.listDossiers(contentId);
      return res.json({
        dossiers,
        persistence: 'in-memory',
      });
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Failed to list dossiers';
      return res.status(500).json({ error: msg });
    }
  });

  app.get(
    '/api/dossiers/:dossierId',
    requireAuth,
    requirePermission('research:read'),
    async (req, res) => {
      try {
        const dossier = await store.getDossier(req.params.dossierId);
        if (!dossier) {
          return res.status(404).json({ error: 'Research dossier not found.' });
        }
        return res.json(dossier);
      } catch (error) {
        const msg = error instanceof Error ? error.message : 'Failed to load dossier';
        return res.status(500).json({ error: msg });
      }
    },
  );

  app.post('/api/dossiers', requireAuth, requirePermission('research:write'), async (req, res) => {
    try {
      const contentId =
        typeof req.body?.contentId === 'string' && req.body.contentId.trim()
          ? req.body.contentId.trim()
          : undefined;
      const profileId =
        req.body?.profileId !== undefined
          ? String(req.body.profileId)
          : req.body?.topicId !== undefined
            ? String(req.body.topicId)
            : undefined;
      const includePending =
        typeof req.body?.includePending === 'boolean' ? req.body.includePending : undefined;
      const claimsToValidate = Array.isArray(req.body?.claimsToValidate)
        ? req.body.claimsToValidate
        : undefined;
      const actor = req.auth ? { userId: req.auth.user.id, role: req.auth.user.role } : null;

      const dossier = await generateResearchDossier({
        contentId,
        profileId,
        customProfile: req.body?.customProfile,
        includePending,
        claimsToValidate,
        actor,
      });
      return res.status(201).json(dossier);
    } catch (error) {
      if (error instanceof DossierError || error instanceof TopicProfileError) {
        return res.status(error.statusCode).json({ error: error.message });
      }
      const msg = error instanceof Error ? error.message : 'Failed to generate dossier';
      return res.status(500).json({ error: msg });
    }
  });

  app.patch(
    '/api/dossiers/:dossierId/review',
    requireAuth,
    requirePermission('research:write'),
    async (req, res) => {
      try {
        if (!req.auth?.user) {
          return res.status(401).json({ error: 'Authentication required.', code: 'UNAUTHENTICATED' });
        }
        const updated = await reviewResearchDossier(req.params.dossierId, {
          status: req.body?.status,
          reviewNotes: req.body?.reviewNotes,
          actor: { userId: req.auth.user.id, role: req.auth.user.role },
        });
        return res.json(updated);
      } catch (error) {
        if (error instanceof DossierError) {
          return res.status(error.statusCode).json({ error: error.message });
        }
        const msg = error instanceof Error ? error.message : 'Failed to update dossier review';
        return res.status(500).json({ error: msg });
      }
    },
  );

  // --- Stage 1H: Story Intelligence API (in-memory staging persistence) ---
  app.get('/api/stories', requireAuth, requirePermission('stories:read'), async (req, res) => {
    try {
      const stories = await listStoryProjects({
        classification:
          typeof req.query.classification === 'string' ? req.query.classification : undefined,
        workflowStatus:
          typeof req.query.workflowStatus === 'string' ? req.query.workflowStatus : undefined,
        genre: typeof req.query.genre === 'string' ? req.query.genre : undefined,
        structureType:
          typeof req.query.structureType === 'string' ? req.query.structureType : undefined,
      });
      return res.json({
        stories,
        suggestedGenres: SUGGESTED_STORY_GENRES,
        persistence: 'in-memory',
      });
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Failed to list stories';
      return res.status(500).json({ error: msg });
    }
  });

  app.get(
    '/api/stories/:storyId',
    requireAuth,
    requirePermission('stories:read'),
    async (req, res) => {
      try {
        const story = await getStoryProject(req.params.storyId);
        return res.json({
          ...story,
          continuity_report: buildContinuityReport(story),
          persistence: 'in-memory',
        });
      } catch (error) {
        if (error instanceof StoryError) {
          return res.status(error.statusCode).json({ error: error.message });
        }
        const msg = error instanceof Error ? error.message : 'Failed to load story';
        return res.status(500).json({ error: msg });
      }
    },
  );

  app.post('/api/stories', requireAuth, requirePermission('stories:write'), async (req, res) => {
    try {
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const actor = req.auth ? { userId: req.auth.user.id, role: req.auth.user.role } : null;
      const created = await createStoryProject({
        title: body.title,
        description: body.description,
        genre: body.genre,
        tags: body.tags,
        classification: body.classification,
        structureType: body.structureType ?? body.structure_type,
        intendedAudience: body.intendedAudience ?? body.intended_audience,
        intendedPlatform: body.intendedPlatform ?? body.intended_platform,
        videoFormat: body.videoFormat ?? body.video_format,
        targetDurationSeconds: body.targetDurationSeconds ?? body.target_duration_seconds,
        seriesTitle: body.seriesTitle ?? body.series_title,
        arcSummary: body.arcSummary ?? body.arc_summary,
        brief: body.brief,
        documentedInspiration: body.documentedInspiration ?? body.documented_inspiration,
        fictionalizedElements: body.fictionalizedElements ?? body.fictionalized_elements,
        actor,
      });
      return res.status(201).json({
        ...created,
        continuity_report: buildContinuityReport(created),
        persistence: 'in-memory',
      });
    } catch (error) {
      if (error instanceof StoryError) {
        return res.status(error.statusCode).json({ error: error.message });
      }
      const msg = error instanceof Error ? error.message : 'Failed to create story';
      return res.status(500).json({ error: msg });
    }
  });

  app.patch(
    '/api/stories/:storyId',
    requireAuth,
    requirePermission('stories:write'),
    async (req, res) => {
      try {
        const body = req.body && typeof req.body === 'object' ? req.body : {};
        const updated = await updateStoryProject(req.params.storyId, {
          ...body,
          ...(body.structure_type !== undefined ? { structureType: body.structure_type } : {}),
          ...(body.intended_audience !== undefined
            ? { intendedAudience: body.intended_audience }
            : {}),
          ...(body.intended_platform !== undefined
            ? { intendedPlatform: body.intended_platform }
            : {}),
          ...(body.video_format !== undefined ? { videoFormat: body.video_format } : {}),
          ...(body.target_duration_seconds !== undefined
            ? { targetDurationSeconds: body.target_duration_seconds }
            : {}),
          ...(body.series_info !== undefined ? { seriesInfo: body.series_info } : {}),
          ...(body.documented_inspiration !== undefined
            ? { documentedInspiration: body.documented_inspiration }
            : {}),
          ...(body.fictionalized_elements !== undefined
            ? { fictionalizedElements: body.fictionalized_elements }
            : {}),
        });
        return res.json({
          ...updated,
          continuity_report: buildContinuityReport(updated),
          persistence: 'in-memory',
        });
      } catch (error) {
        if (error instanceof StoryError) {
          return res.status(error.statusCode).json({ error: error.message });
        }
        const msg = error instanceof Error ? error.message : 'Failed to update story';
        return res.status(500).json({ error: msg });
      }
    },
  );

  app.patch(
    '/api/stories/:storyId/review',
    requireAuth,
    requirePermission('stories:write'),
    async (req, res) => {
      try {
        if (!req.auth?.user) {
          return res.status(401).json({ error: 'Authentication required.', code: 'UNAUTHENTICATED' });
        }
        const canApprove = roleHasPermission(req.auth.user.role, 'stories:approve');
        const updated = await transitionStoryWorkflow(req.params.storyId, {
          status: req.body?.status,
          notes: req.body?.notes,
          actor: { userId: req.auth.user.id, role: req.auth.user.role },
          canApprove,
        });
        return res.json({
          ...updated,
          continuity_report: buildContinuityReport(updated),
          persistence: 'in-memory',
        });
      } catch (error) {
        if (error instanceof StoryError) {
          return res.status(error.statusCode).json({ error: error.message });
        }
        const msg = error instanceof Error ? error.message : 'Failed to update story workflow';
        return res.status(500).json({ error: msg });
      }
    },
  );

  app.put(
    '/api/stories/:storyId/bible',
    requireAuth,
    requirePermission('stories:write'),
    async (req, res) => {
      try {
        const body = req.body && typeof req.body === 'object' ? req.body : {};
        const updated = await updateStoryBible(req.params.storyId, body);
        return res.json({
          ...updated,
          continuity_report: buildContinuityReport(updated),
          persistence: 'in-memory',
        });
      } catch (error) {
        if (error instanceof StoryError) {
          return res.status(error.statusCode).json({ error: error.message });
        }
        const msg = error instanceof Error ? error.message : 'Failed to update story bible';
        return res.status(500).json({ error: msg });
      }
    },
  );

  app.post(
    '/api/stories/:storyId/characters',
    requireAuth,
    requirePermission('stories:write'),
    async (req, res) => {
      try {
        const body = req.body && typeof req.body === 'object' ? req.body : {};
        const { story, character } = await addOrUpdateCharacter(req.params.storyId, body);
        return res.status(201).json({
          character,
          story: { ...story, continuity_report: buildContinuityReport(story) },
          persistence: 'in-memory',
        });
      } catch (error) {
        if (error instanceof StoryError) {
          return res.status(error.statusCode).json({ error: error.message });
        }
        const msg = error instanceof Error ? error.message : 'Failed to create character';
        return res.status(500).json({ error: msg });
      }
    },
  );

  app.patch(
    '/api/stories/:storyId/characters/:characterId',
    requireAuth,
    requirePermission('stories:write'),
    async (req, res) => {
      try {
        const body = req.body && typeof req.body === 'object' ? req.body : {};
        const { story, character } = await addOrUpdateCharacter(
          req.params.storyId,
          body,
          req.params.characterId,
        );
        return res.json({
          character,
          story: { ...story, continuity_report: buildContinuityReport(story) },
          persistence: 'in-memory',
        });
      } catch (error) {
        if (error instanceof StoryError) {
          return res.status(error.statusCode).json({ error: error.message });
        }
        const msg = error instanceof Error ? error.message : 'Failed to update character';
        return res.status(500).json({ error: msg });
      }
    },
  );

  app.post(
    '/api/stories/:storyId/episodes',
    requireAuth,
    requirePermission('stories:write'),
    async (req, res) => {
      try {
        const body = req.body && typeof req.body === 'object' ? req.body : {};
        const { story, episode } = await addOrUpdateEpisode(req.params.storyId, body);
        return res.status(201).json({
          episode,
          story: { ...story, continuity_report: buildContinuityReport(story) },
          persistence: 'in-memory',
        });
      } catch (error) {
        if (error instanceof StoryError) {
          return res.status(error.statusCode).json({ error: error.message });
        }
        const msg = error instanceof Error ? error.message : 'Failed to create episode';
        return res.status(500).json({ error: msg });
      }
    },
  );

  app.patch(
    '/api/stories/:storyId/episodes/:episodeId',
    requireAuth,
    requirePermission('stories:write'),
    async (req, res) => {
      try {
        const body = req.body && typeof req.body === 'object' ? req.body : {};
        const { story, episode } = await addOrUpdateEpisode(
          req.params.storyId,
          body,
          req.params.episodeId,
        );
        return res.json({
          episode,
          story: { ...story, continuity_report: buildContinuityReport(story) },
          persistence: 'in-memory',
        });
      } catch (error) {
        if (error instanceof StoryError) {
          return res.status(error.statusCode).json({ error: error.message });
        }
        const msg = error instanceof Error ? error.message : 'Failed to update episode';
        return res.status(500).json({ error: msg });
      }
    },
  );

  app.post(
    '/api/stories/:storyId/dossiers',
    requireAuth,
    requirePermission('stories:write'),
    async (req, res) => {
      try {
        const dossierId = typeof req.body?.dossierId === 'string' ? req.body.dossierId : '';
        const updated = await linkResearchDossierToStory(req.params.storyId, dossierId);
        return res.json({
          ...updated,
          continuity_report: buildContinuityReport(updated),
          persistence: 'in-memory',
        });
      } catch (error) {
        if (error instanceof StoryError) {
          return res.status(error.statusCode).json({ error: error.message });
        }
        const msg = error instanceof Error ? error.message : 'Failed to link research dossier';
        return res.status(500).json({ error: msg });
      }
    },
  );

  app.post(
    '/api/stories/:storyId/claims',
    requireAuth,
    requirePermission('stories:write'),
    async (req, res) => {
      try {
        const body = req.body && typeof req.body === 'object' ? req.body : {};
        const { story, claim } = await addStoryFactualClaim(req.params.storyId, {
          claim_text: body.claim_text,
          claim_category: body.claim_category,
          dossier_id: body.dossier_id,
          reference_ids: body.reference_ids,
        });
        return res.status(201).json({
          claim,
          story: { ...story, continuity_report: buildContinuityReport(story) },
          persistence: 'in-memory',
        });
      } catch (error) {
        if (error instanceof StoryError) {
          return res.status(error.statusCode).json({ error: error.message });
        }
        const msg = error instanceof Error ? error.message : 'Failed to add story claim';
        return res.status(500).json({ error: msg });
      }
    },
  );

  app.get('/api/admin/users', requireAuth, requirePermission('admin:read'), async (_req, res) => {
    try {
      const users = authProvider.listUsers ? await authProvider.listUsers() : [];
      return res.json({
        provider: authProvider.name,
        isDevelopmentMock: authProvider.isDevelopmentMock,
        rolePermissions: ROLE_PERMISSIONS,
        users,
      });
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Failed to load users';
      return res.status(500).json({ error: msg });
    }
  });

  app.patch(
    '/api/admin/users/:userId/role',
    requireAuth,
    requirePermission('admin:users:manage'),
    async (req, res) => {
      try {
        if (!authProvider.updateUserRole) {
          return res.status(501).json({ error: 'Role updates are not supported by this provider.' });
        }

        const targetUserId = typeof req.params.userId === 'string' ? req.params.userId.trim() : '';
        const nextRole = typeof req.body?.role === 'string' ? req.body.role.trim().toUpperCase() : '';
        if (!VALID_ROLES.has(nextRole as UserRole)) {
          return res.status(400).json({
            error: 'Invalid role. Expected one of: ADMIN, RESEARCHER, VIEWER.',
          });
        }

        if (req.auth?.user.id === targetUserId && nextRole !== 'ADMIN') {
          return res.status(400).json({
            error: 'Administrators cannot demote their own active ADMIN role.',
          });
        }

        const updated = await authProvider.updateUserRole(targetUserId, nextRole as UserRole);
        if (!updated) {
          return res.status(404).json({ error: 'User not found.' });
        }

        return res.json({
          user: updated,
          permissions: getPermissionsForRole(updated.role),
        });
      } catch (error) {
        const msg = error instanceof Error ? error.message : 'Failed to update user role';
        return res.status(500).json({ error: msg });
      }
    },
  );

  if (options?.registerFallbacks !== false) {
    app.use('/api', (_req, res) => {
      res.status(404).json({ error: 'API route not found.' });
    });
  }

  return app;
}

export async function startServer() {
  const config = assertSafeEnvironmentConfig();
  const app = createApp({ config, registerFallbacks: true });
  const httpServer = http.createServer(app);

  if (config.nodeEnv !== 'production') {
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        ws: { server: httpServer },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('/{*splat}', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  httpServer.listen(config.port, config.host, () => {
    console.log(
      `Behind Our Behaviour (${config.appEnv}) server running at http://${config.host}:${config.port}`,
    );
  });

  return { app, httpServer, config };
}

const isMainEntry =
  Boolean(process.argv[1]) && path.resolve(process.argv[1]) === __filename && !process.env.VITEST;

if (isMainEntry) {
  startServer().catch((err) => {
    console.error('Failed to start server:', err);
    process.exit(1);
  });
}
