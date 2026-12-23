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
  enqueueBackgroundJobDurable,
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
import { LogCategory, LogLevel, listLogs, logEvent } from './src/server/logger.js';
import { getProviderRegistryStatus, getPublishingAdapterStatuses } from './src/server/providers.js';
import { getTtsProviderAvailability } from './src/server/narration.js';
import { getImageProviderAvailability } from './src/server/visualAssets.js';
import { readMediaBuffer } from './src/server/media.js';
import {
  ProductionError,
  assignLibraryAssetToScene,
  composeFullProductionVideo,
  createProductionFromStory,
  generateAudioProduction,
  generateVisualStoryboards,
  getProduction,
  listProductions,
  renderProductionVideo,
  reviewProductionApproval,
  runEndToEndProductionPipeline,
  runProductionQC,
  synthesizeProductionNarrationForPackage,
  updateProductionScript,
} from './src/server/production.js';
import {
  CREATIVE_OPTIONS,
  generateStoryConcepts,
  getStoryLlmProviderAvailability,
} from './src/server/creativeEngine.js';
import { DEFAULT_VOICE_SETTINGS } from './src/server/narration.js';
import {
  VisualAssetSource,
  listVisualAssets,
  readVisualAssetBuffer,
} from './src/server/visualAssets.js';
import {
  PublishingError,
  confirmManualUpload,
  createPublishAttempt,
  getPublishHistory,
  listPublishRecords,
  retryPublishRecord,
} from './src/server/publishing.js';
import { getPersistenceLabel, getStorageStatus } from './src/server/repository.js';
import { recoverAutomationOnStartup } from './src/server/recovery.js';
import {
  AnalyticsError,
  addAudienceComment,
  buildAnalyticsSummaryReport,
  listAnalyticsSnapshots,
  listAudienceComments,
  recordAnalyticsSnapshot,
} from './src/server/analytics.js';
import {
  SchedulerError,
  createWorkflowScheduleDurable,
  deleteWorkflowScheduleDurable,
  enqueueWorkflowRun,
  getWorkflowRun,
  listWorkflowRuns,
  listWorkflowSchedules,
  retryWorkflowRun,
  triggerScheduleNow,
  updateWorkflowScheduleDurable,
} from './src/server/scheduler.js';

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
  app.use(express.json({ limit: '2mb' }));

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
      logEvent({
        category: 'auth',
        message: `Signed in as ${issued.user.displayName} (${issued.user.role}).`,
        actor: { userId: issued.user.id, role: issued.user.role },
      });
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
      logEvent({
        category: 'auth',
        message: 'Revoked active session token on sign-out.',
      });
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

  app.get('/api/storage/status', requireAuth, (_req, res) => {
    return res.json(getStorageStatus());
  });

  app.post(
    '/api/storage/recover',
    requireAuth,
    requirePermission('schedules:manage'),
    async (_req, res) => {
      try {
        const summary = await recoverAutomationOnStartup({ autoExecute: true });
        return res.json({ ok: true, summary, status: getStorageStatus() });
      } catch (error) {
        const msg = error instanceof Error ? error.message : 'Recovery failed';
        return res.status(500).json({ error: msg });
      }
    },
  );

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

  app.post('/api/jobs', requireAuth, requirePermission('jobs:create'), async (req, res) => {
    try {
      const actor = req.auth
        ? { userId: req.auth.user.id, role: req.auth.user.role }
        : null;
      const job = await enqueueBackgroundJobDurable(req.body, actor);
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
        persistence: getPersistenceLabel(),
      });
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Failed to list dossiers';
      return res.status(500).json({ error: msg });
    }
  });

  app.get(
    '/api/dossiers/:dossierId/history',
    requireAuth,
    requirePermission('research:read'),
    async (req, res) => {
      try {
        const dossier = await store.getDossier(req.params.dossierId);
        if (!dossier) {
          return res.status(404).json({ error: 'Research dossier not found.' });
        }
        const history = await store.listDossierReviewHistory(req.params.dossierId);
        return res.json({ dossierId: req.params.dossierId, history, persistence: getPersistenceLabel() });
      } catch (error) {
        const msg = error instanceof Error ? error.message : 'Failed to load dossier history';
        return res.status(500).json({ error: msg });
      }
    },
  );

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
        persistence: getPersistenceLabel(),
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
          persistence: getPersistenceLabel(),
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
        persistence: getPersistenceLabel(),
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
          persistence: getPersistenceLabel(),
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
          persistence: getPersistenceLabel(),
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
          persistence: getPersistenceLabel(),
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
          persistence: getPersistenceLabel(),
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
          persistence: getPersistenceLabel(),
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
          persistence: getPersistenceLabel(),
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
          persistence: getPersistenceLabel(),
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
          persistence: getPersistenceLabel(),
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
          persistence: getPersistenceLabel(),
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

  // --- Integrated Production Studio API (Stages 4–12) ---
  app.get('/api/providers', requireAuth, requirePermission('production:read'), (_req, res) => {
    return res.json({
      ...getProviderRegistryStatus(),
      providerAvailability: {
        storyLlm: getStoryLlmProviderAvailability(),
        tts: getTtsProviderAvailability(),
        imageGen: getImageProviderAvailability(),
      },
    });
  });

  app.get('/api/creative/options', requireAuth, requirePermission('production:read'), (_req, res) => {
    return res.json({
      options: CREATIVE_OPTIONS,
      defaultVoice: DEFAULT_VOICE_SETTINGS,
      providers: getProviderRegistryStatus(),
      providerAvailability: {
        storyLlm: getStoryLlmProviderAvailability(),
        tts: getTtsProviderAvailability(),
        imageGen: getImageProviderAvailability(),
      },
    });
  });

  app.post('/api/creative/concepts', requireAuth, requirePermission('production:write'), async (req, res) => {
    try {
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const topic = typeof body.topic === 'string' ? body.topic.trim() : '';
      if (!topic) {
        return res.status(400).json({ error: 'topic is required to generate story concepts.' });
      }
      const result = await generateStoryConcepts({
        topic,
        researchSummary:
          typeof body.researchSummary === 'string' ? body.researchSummary.trim() : undefined,
        controls: {
          genre: typeof body.genre === 'string' ? body.genre.trim() : undefined,
          tone: typeof body.tone === 'string' ? body.tone.trim() : undefined,
          pacing: body.pacing,
          audience: typeof body.audience === 'string' ? body.audience.trim() : undefined,
          style: body.style,
          targetDurationSeconds:
            body.targetDurationSeconds !== undefined ? Number(body.targetDurationSeconds) : undefined,
          aspectRatio: body.aspectRatio,
          includeDialogue: body.includeDialogue,
          classification: body.classification,
        },
        providerPreference: body.providerPreference,
        allowFallbackOnError: body.allowFallbackOnError !== false,
      });
      return res.json(result);
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Failed to generate story concepts';
      return res.status(502).json({ error: msg });
    }
  });

  app.get('/api/assets', requireAuth, requirePermission('production:read'), (req, res) => {
    const allowedSources = new Set<VisualAssetSource>([
      'ai_generated',
      'local_illustration',
      'placeholder_card',
    ]);
    const rawSource = typeof req.query.assetSource === 'string' ? req.query.assetSource.trim() : '';
    const assets = listVisualAssets({
      storyId:
        typeof req.query.storyId === 'string' && req.query.storyId.trim()
          ? req.query.storyId.trim()
          : undefined,
      productionId:
        typeof req.query.productionId === 'string' && req.query.productionId.trim()
          ? req.query.productionId.trim()
          : undefined,
      assetSource: allowedSources.has(rawSource as VisualAssetSource)
        ? (rawSource as VisualAssetSource)
        : undefined,
    });
    return res.json({ assets, persistence: getPersistenceLabel() });
  });

  app.get(
    '/api/assets/:assetId/file',
    requireAuth,
    requirePermission('production:read'),
    async (req, res) => {
      try {
        const assetId = typeof req.params.assetId === 'string' ? req.params.assetId.trim() : '';
        if (!/^ast-[a-zA-Z0-9-]+$/.test(assetId)) {
          return res.status(400).json({ error: 'Invalid asset id.' });
        }
        const loaded = await readVisualAssetBuffer(assetId);
        if (!loaded) {
          return res.status(404).json({ error: 'Visual asset not found.' });
        }
        res.setHeader('X-Content-Type-Options', 'nosniff');
        if (loaded.asset.mime_type === 'image/svg+xml') {
          res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
        }
        res.setHeader('Content-Type', loaded.asset.mime_type);
        res.setHeader('Content-Length', String(loaded.buffer.length));
        return res.send(loaded.buffer);
      } catch {
        return res.status(500).json({ error: 'Failed to read visual asset.' });
      }
    },
  );

  app.get('/api/logs', requireAuth, requirePermission('jobs:read'), (req, res) => {
    const allowedLevels = new Set(['info', 'warn', 'error']);
    const allowedCategories = new Set([
      'research',
      'story',
      'script',
      'audio',
      'visual',
      'render',
      'qc',
      'approval',
      'publish',
      'analytics',
      'schedule',
      'job',
      'auth',
      'system',
    ]);
    const rawLevel = typeof req.query.level === 'string' ? req.query.level.trim().toLowerCase() : '';
    const rawCategory =
      typeof req.query.category === 'string' ? req.query.category.trim().toLowerCase() : '';
    const limitParsed = Number(req.query.limit);
    const limit =
      Number.isInteger(limitParsed) && limitParsed >= 1 && limitParsed <= 200
        ? limitParsed
        : 100;
    const logs = listLogs({
      level: allowedLevels.has(rawLevel) ? (rawLevel as LogLevel) : undefined,
      category: allowedCategories.has(rawCategory) ? (rawCategory as LogCategory) : undefined,
      productionId:
        typeof req.query.productionId === 'string' && req.query.productionId.trim()
          ? req.query.productionId.trim()
          : undefined,
      storyId:
        typeof req.query.storyId === 'string' && req.query.storyId.trim()
          ? req.query.storyId.trim()
          : undefined,
      jobId:
        typeof req.query.jobId === 'string' && req.query.jobId.trim()
          ? req.query.jobId.trim()
          : undefined,
      limit,
    });
    return res.json({ logs });
  });

  app.get('/api/productions', requireAuth, requirePermission('production:read'), async (req, res) => {
    try {
      const storyId =
        typeof req.query.storyId === 'string' && req.query.storyId.trim()
          ? req.query.storyId.trim()
          : undefined;
      const productions = await listProductions({ storyId });
      return res.json({
        productions,
        persistence: getPersistenceLabel(),
      });
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Failed to list productions';
      return res.status(500).json({ error: msg });
    }
  });

  app.get(
    '/api/productions/:productionId',
    requireAuth,
    requirePermission('production:read'),
    async (req, res) => {
      try {
        const prod = await getProduction(req.params.productionId);
        return res.json(prod);
      } catch (error) {
        if (error instanceof ProductionError) {
          return res.status(error.statusCode).json({ error: error.message });
        }
        const msg = error instanceof Error ? error.message : 'Failed to load production';
        return res.status(500).json({ error: msg });
      }
    },
  );

  app.post('/api/productions', requireAuth, requirePermission('production:write'), async (req, res) => {
    try {
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const storyId = typeof body.storyId === 'string' ? body.storyId.trim() : '';
      if (!storyId) {
        return res.status(400).json({ error: 'storyId is required.' });
      }
      const actor = req.auth ? { userId: req.auth.user.id, role: req.auth.user.role } : null;
      const created = await createProductionFromStory(storyId, {
        episodeId: typeof body.episodeId === 'string' ? body.episodeId : null,
        aspectRatio: body.aspectRatio,
        watermarkText: body.watermarkText,
        watermarkPosition: body.watermarkPosition,
        tone: typeof body.tone === 'string' ? body.tone : undefined,
        pacing: body.pacing,
        style: body.style,
        audience: typeof body.audience === 'string' ? body.audience : undefined,
        includeDialogue: typeof body.includeDialogue === 'boolean' ? body.includeDialogue : undefined,
        targetDurationSeconds:
          body.targetDurationSeconds !== undefined ? Number(body.targetDurationSeconds) : undefined,
        providerPreference: body.providerPreference,
        actor,
      });
      return res.status(201).json(created);
    } catch (error) {
      if (error instanceof ProductionError) {
        return res.status(error.statusCode).json({ error: error.message });
      }
      const msg = error instanceof Error ? error.message : 'Failed to create production package';
      return res.status(500).json({ error: msg });
    }
  });

  app.post(
    '/api/productions/pipeline',
    requireAuth,
    requirePermission('production:write'),
    async (req, res) => {
      try {
        const body = req.body && typeof req.body === 'object' ? req.body : {};
        const storyId = typeof body.storyId === 'string' ? body.storyId.trim() : '';
        if (!storyId) {
          return res.status(400).json({ error: 'storyId is required.' });
        }
        const actor = req.auth ? { userId: req.auth.user.id, role: req.auth.user.role } : null;
        const created = await runEndToEndProductionPipeline(storyId, {
          episodeId: typeof body.episodeId === 'string' ? body.episodeId : null,
          aspectRatio: body.aspectRatio,
          bgmPreset: body.bgmPreset,
          watermarkText: body.watermarkText,
          watermarkPosition: body.watermarkPosition,
          tone: typeof body.tone === 'string' ? body.tone : undefined,
          pacing: body.pacing,
          style: body.style,
          audience: typeof body.audience === 'string' ? body.audience : undefined,
          includeDialogue: typeof body.includeDialogue === 'boolean' ? body.includeDialogue : undefined,
          targetDurationSeconds:
            body.targetDurationSeconds !== undefined ? Number(body.targetDurationSeconds) : undefined,
          providerPreference: body.providerPreference,
          actor,
        });
        return res.status(201).json(created);
      } catch (error) {
        if (error instanceof ProductionError) {
          return res.status(error.statusCode).json({ error: error.message });
        }
        const msg = error instanceof Error ? error.message : 'Production pipeline failed';
        return res.status(500).json({ error: msg });
      }
    },
  );

  app.patch(
    '/api/productions/:productionId/script',
    requireAuth,
    requirePermission('production:write'),
    async (req, res) => {
      try {
        const body = req.body && typeof req.body === 'object' ? req.body : {};
        const actor = req.auth ? { userId: req.auth.user.id, role: req.auth.user.role } : null;
        const updated = await updateProductionScript(req.params.productionId, body, actor);
        return res.json(updated);
      } catch (error) {
        if (error instanceof ProductionError) {
          return res.status(error.statusCode).json({ error: error.message });
        }
        const msg = error instanceof Error ? error.message : 'Failed to update script';
        return res.status(500).json({ error: msg });
      }
    },
  );

  app.post(
    '/api/productions/:productionId/audio',
    requireAuth,
    requirePermission('production:write'),
    async (req, res) => {
      try {
        const body = req.body && typeof req.body === 'object' ? req.body : {};
        const actor = req.auth ? { userId: req.auth.user.id, role: req.auth.user.role } : null;
        const updated = await generateAudioProduction(req.params.productionId, {
          narratorVoice: body.narratorVoice,
          bgmPreset: body.bgmPreset,
          bgmVolume: body.bgmVolume,
          duckingLevel: body.duckingLevel,
          actor,
        });
        return res.json(updated);
      } catch (error) {
        if (error instanceof ProductionError) {
          return res.status(error.statusCode).json({ error: error.message });
        }
        const msg = error instanceof Error ? error.message : 'Failed to generate audio production';
        return res.status(500).json({ error: msg });
      }
    },
  );

  app.post(
    '/api/productions/:productionId/visuals',
    requireAuth,
    requirePermission('production:write'),
    async (req, res) => {
      try {
        const body = req.body && typeof req.body === 'object' ? req.body : {};
        const actor = req.auth ? { userId: req.auth.user.id, role: req.auth.user.role } : null;
        const updated = await generateVisualStoryboards(req.params.productionId, {
          aspectRatio: body.aspectRatio,
          stylePreset: body.stylePreset,
          providerPreference: body.providerPreference,
          allowFallbackOnError:
            typeof body.allowFallbackOnError === 'boolean' ? body.allowFallbackOnError : undefined,
          actor,
        });
        return res.json(updated);
      } catch (error) {
        if (error instanceof ProductionError) {
          return res.status(error.statusCode).json({ error: error.message });
        }
        const msg = error instanceof Error ? error.message : 'Failed to generate storyboards';
        return res.status(500).json({ error: msg });
      }
    },
  );

  app.post(
    '/api/productions/:productionId/visuals/assign',
    requireAuth,
    requirePermission('production:write'),
    async (req, res) => {
      try {
        const body = req.body && typeof req.body === 'object' ? req.body : {};
        const sceneNumber = Number(body.sceneNumber);
        const assetId = typeof body.assetId === 'string' ? body.assetId.trim() : '';
        if (!Number.isInteger(sceneNumber) || sceneNumber < 1 || !assetId) {
          return res.status(400).json({ error: 'Valid sceneNumber and assetId are required.' });
        }
        const actor = req.auth ? { userId: req.auth.user.id, role: req.auth.user.role } : null;
        const updated = await assignLibraryAssetToScene(
          req.params.productionId,
          sceneNumber,
          assetId,
          actor,
        );
        return res.json(updated);
      } catch (error) {
        if (error instanceof ProductionError) {
          return res.status(error.statusCode).json({ error: error.message });
        }
        const msg = error instanceof Error ? error.message : 'Failed to assign library asset';
        return res.status(500).json({ error: msg });
      }
    },
  );

  app.post(
    '/api/productions/:productionId/narration',
    requireAuth,
    requirePermission('production:write'),
    async (req, res) => {
      try {
        const body = req.body && typeof req.body === 'object' ? req.body : {};
        const actor = req.auth ? { userId: req.auth.user.id, role: req.auth.user.role } : null;
        const updated = await synthesizeProductionNarrationForPackage(req.params.productionId, {
          voiceSettings: body.voiceSettings && typeof body.voiceSettings === 'object' ? body.voiceSettings : undefined,
          providerPreference: body.providerPreference,
          actor,
        });
        return res.json(updated);
      } catch (error) {
        if (error instanceof ProductionError) {
          return res.status(error.statusCode).json({ error: error.message });
        }
        const msg = error instanceof Error ? error.message : 'Failed to synthesize narration';
        return res.status(500).json({ error: msg });
      }
    },
  );

  app.post(
    '/api/productions/:productionId/render',
    requireAuth,
    requirePermission('production:write'),
    async (req, res) => {
      try {
        const body = req.body && typeof req.body === 'object' ? req.body : {};
        const actor = req.auth ? { userId: req.auth.user.id, role: req.auth.user.role } : null;
        const updated = await renderProductionVideo(req.params.productionId, {
          aspectRatio: body.aspectRatio,
          renderProfile: body.renderProfile === 'preview' ? 'preview' : 'full_hd',
          transition: body.transition === 'cut' ? 'cut' : 'fade',
          enableMotion: typeof body.enableMotion === 'boolean' ? body.enableMotion : true,
          watermarkText: body.watermarkText,
          watermarkPosition: body.watermarkPosition,
          watermarkOpacity: body.watermarkOpacity,
          watermarkEnabled: body.watermarkEnabled,
          actor,
        });
        return res.json(updated);
      } catch (error) {
        if (error instanceof ProductionError) {
          return res.status(error.statusCode).json({ error: error.message });
        }
        const msg = error instanceof Error ? error.message : 'Failed to render video';
        return res.status(500).json({ error: msg });
      }
    },
  );

  app.post(
    '/api/productions/:productionId/compose',
    requireAuth,
    requirePermission('production:write'),
    async (req, res) => {
      try {
        const body = req.body && typeof req.body === 'object' ? req.body : {};
        const actor = req.auth ? { userId: req.auth.user.id, role: req.auth.user.role } : null;
        const updated = await composeFullProductionVideo(req.params.productionId, {
          aspectRatio: body.aspectRatio,
          renderProfile: body.renderProfile === 'preview' ? 'preview' : 'full_hd',
          transition: body.transition === 'cut' ? 'cut' : 'fade',
          enableMotion: typeof body.enableMotion === 'boolean' ? body.enableMotion : true,
          watermarkText: body.watermarkText,
          watermarkPosition: body.watermarkPosition,
          watermarkOpacity: body.watermarkOpacity,
          watermarkEnabled: body.watermarkEnabled,
          voiceSettings: body.voiceSettings && typeof body.voiceSettings === 'object' ? body.voiceSettings : undefined,
          visualProviderPreference: body.visualProviderPreference,
          ttsProviderPreference: body.ttsProviderPreference,
          actor,
        });
        return res.json(updated);
      } catch (error) {
        if (error instanceof ProductionError) {
          return res.status(error.statusCode).json({ error: error.message });
        }
        const msg = error instanceof Error ? error.message : 'Failed to compose production video';
        return res.status(500).json({ error: msg });
      }
    },
  );

  app.post(
    '/api/productions/:productionId/qc',
    requireAuth,
    requirePermission('production:write'),
    async (req, res) => {
      try {
        const actor = req.auth ? { userId: req.auth.user.id, role: req.auth.user.role } : null;
        const updated = await runProductionQC(req.params.productionId, actor);
        return res.json(updated);
      } catch (error) {
        if (error instanceof ProductionError) {
          return res.status(error.statusCode).json({ error: error.message });
        }
        const msg = error instanceof Error ? error.message : 'Failed to run QC';
        return res.status(500).json({ error: msg });
      }
    },
  );

  app.patch(
    '/api/productions/:productionId/approval',
    requireAuth,
    requirePermission('production:write'),
    async (req, res) => {
      try {
        if (!req.auth?.user) {
          return res.status(401).json({ error: 'Authentication required.', code: 'UNAUTHENTICATED' });
        }
        const canApprove = roleHasPermission(req.auth.user.role, 'production:approve');
        const updated = await reviewProductionApproval(req.params.productionId, {
          status: req.body?.status,
          scope: req.body?.scope,
          notes: req.body?.notes,
          actor: { userId: req.auth.user.id, role: req.auth.user.role },
          canApprove,
        });
        return res.json(updated);
      } catch (error) {
        if (error instanceof ProductionError) {
          return res.status(error.statusCode).json({ error: error.message });
        }
        const msg = error instanceof Error ? error.message : 'Failed to update production approval';
        return res.status(500).json({ error: msg });
      }
    },
  );

  // Authenticated confined media downloads & streaming (no tokens in query strings)
  function sendRangeMedia(
    req: express.Request,
    res: express.Response,
    buffer: Buffer,
    contentType: string,
    fileName: string,
  ) {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Type', contentType);
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Content-Disposition', `inline; filename="${fileName}"`);
    const range = req.headers.range;
    if (range) {
      const match = /^bytes=(\d*)-(\d*)$/.exec(range);
      if (!match) {
        return res.status(416).end();
      }
      const total = buffer.length;
      const start = match[1] ? Number(match[1]) : 0;
      const end = match[2] ? Math.min(total - 1, Number(match[2])) : total - 1;
      if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start >= total) {
        return res.status(416).end();
      }
      res.status(206);
      res.setHeader('Content-Range', `bytes ${start}-${end}/${total}`);
      res.setHeader('Content-Length', String(end - start + 1));
      return res.send(buffer.subarray(start, end + 1));
    }
    res.setHeader('Content-Length', String(buffer.length));
    return res.send(buffer);
  }

  app.get(
    '/api/productions/:productionId/media/video.mp4',
    requireAuth,
    requirePermission('production:read'),
    async (req, res) => {
      try {
        const prod = await getProduction(req.params.productionId);
        const buf = await readMediaBuffer(
          req.params.productionId,
          'render.mp4',
          prod.render.object_key,
        );
        if (!buf) {
          return res.status(404).json({ error: 'Rendered MP4 file not available yet.' });
        }
        return sendRangeMedia(
          req,
          res,
          buf,
          'video/mp4',
          `${req.params.productionId.replace(/[^a-zA-Z0-9_-]/g, '')}.mp4`,
        );
      } catch (error) {
        if (error instanceof ProductionError) {
          return res.status(error.statusCode).json({ error: error.message });
        }
        return res.status(500).json({ error: 'Failed to read rendered video.' });
      }
    },
  );

  app.get(
    '/api/productions/:productionId/media/ambient.wav',
    requireAuth,
    requirePermission('production:read'),
    async (req, res) => {
      try {
        const prod = await getProduction(req.params.productionId);
        const buf = await readMediaBuffer(
          req.params.productionId,
          'ambient.wav',
          prod.audio?.ambient_object_key,
        );
        if (!buf) {
          return res.status(404).json({ error: 'Ambient WAV audio file not available yet.' });
        }
        return sendRangeMedia(
          req,
          res,
          buf,
          'audio/wav',
          `${req.params.productionId.replace(/[^a-zA-Z0-9_-]/g, '')}-ambient.wav`,
        );
      } catch (error) {
        if (error instanceof ProductionError) {
          return res.status(error.statusCode).json({ error: error.message });
        }
        return res.status(500).json({ error: 'Failed to read ambient audio.' });
      }
    },
  );

  async function serveNarrationMedia(req: express.Request, res: express.Response) {
    try {
      const productionId = typeof req.params.productionId === 'string' ? req.params.productionId : '';
      const prod = await getProduction(productionId);
      if (!prod.audio?.narration_audio_ready || !prod.audio.narration_audio_file) {
        return res.status(404).json({ error: 'Real TTS narration audio is unavailable.' });
      }
      const buf = await readMediaBuffer(
        productionId,
        prod.audio.narration_audio_file,
        prod.audio.narration_object_key,
      );
      if (!buf) {
        return res.status(404).json({ error: 'Real TTS narration audio is unavailable.' });
      }
      const mime = prod.audio.narration_mime_type || 'audio/mpeg';
      const ext = mime === 'audio/wav' ? 'wav' : 'mp3';
      return sendRangeMedia(
        req,
        res,
        buf,
        mime,
        `${productionId.replace(/[^a-zA-Z0-9_-]/g, '')}-narration.${ext}`,
      );
    } catch (error) {
      if (error instanceof ProductionError) {
        return res.status(error.statusCode).json({ error: error.message });
      }
      return res.status(500).json({ error: 'Failed to read narration audio.' });
    }
  }

  app.get(
    '/api/productions/:productionId/media/narration.mp3',
    requireAuth,
    requirePermission('production:read'),
    serveNarrationMedia,
  );

  app.get(
    '/api/productions/:productionId/media/narration.wav',
    requireAuth,
    requirePermission('production:read'),
    serveNarrationMedia,
  );

  app.get(
    '/api/productions/:productionId/media/subtitles.srt',
    requireAuth,
    requirePermission('production:read'),
    async (req, res) => {
      try {
        const prod = await getProduction(req.params.productionId);
        const safeName = prod.id.replace(/[^a-zA-Z0-9_-]/g, '');
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('Content-Type', 'text/plain; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="${safeName}.srt"`);
        return res.send(prod.render.srt_content);
      } catch (error) {
        if (error instanceof ProductionError) {
          return res.status(error.statusCode).json({ error: error.message });
        }
        return res.status(500).json({ error: 'Failed to export SRT subtitles.' });
      }
    },
  );

  app.get(
    '/api/productions/:productionId/media/subtitles.vtt',
    requireAuth,
    requirePermission('production:read'),
    async (req, res) => {
      try {
        const prod = await getProduction(req.params.productionId);
        const safeName = prod.id.replace(/[^a-zA-Z0-9_-]/g, '');
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('Content-Type', 'text/vtt; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="${safeName}.vtt"`);
        return res.send(prod.render.vtt_content);
      } catch (error) {
        if (error instanceof ProductionError) {
          return res.status(error.statusCode).json({ error: error.message });
        }
        return res.status(500).json({ error: 'Failed to export VTT subtitles.' });
      }
    },
  );

  app.get(
    '/api/productions/:productionId/media/scene/:sceneNumber.svg',
    requireAuth,
    requirePermission('production:read'),
    async (req, res) => {
      try {
        const prod = await getProduction(req.params.productionId);
        const sceneNum = Number(req.params.sceneNumber);
        if (!Number.isInteger(sceneNum) || sceneNum < 1 || sceneNum > 100) {
          return res.status(400).json({ error: 'Invalid scene number.' });
        }
        const frame = prod.visuals?.frames.find((f) => f.scene_number === sceneNum);
        const buf = await readMediaBuffer(
          req.params.productionId,
          `scene-${sceneNum}.svg`,
          frame?.object_key,
        );
        if (!buf) {
          return res.status(404).json({ error: 'Storyboard SVG frame not found.' });
        }
        const safeName = req.params.productionId.replace(/[^a-zA-Z0-9_-]/g, '');
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
        res.setHeader('Content-Type', 'image/svg+xml; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="${safeName}-scene-${sceneNum}.svg"`);
        return res.send(buf);
      } catch (error) {
        if (error instanceof ProductionError) {
          return res.status(error.statusCode).json({ error: error.message });
        }
        return res.status(500).json({ error: 'Failed to read storyboard SVG.' });
      }
    },
  );

  app.get(
    '/api/productions/:productionId/media/bundle.json',
    requireAuth,
    requirePermission('production:read'),
    async (req, res) => {
      try {
        const prod = await getProduction(req.params.productionId);
        const safeName = prod.id.replace(/[^a-zA-Z0-9_-]/g, '');
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="${safeName}-bundle.json"`);
        return res.send(
          JSON.stringify(
            {
              exported_at: new Date().toISOString(),
              brand: 'Behind Our Behaviour',
              environment: config.appEnv,
              production: prod,
            },
            null,
            2,
          ),
        );
      } catch (error) {
        if (error instanceof ProductionError) {
          return res.status(error.statusCode).json({ error: error.message });
        }
        return res.status(500).json({ error: 'Failed to export production bundle.' });
      }
    },
  );

  // Stage 10: Multi-platform publishing adapters & manual-upload fallback
  app.get('/api/publishing', requireAuth, requirePermission('production:read'), (req, res) => {
    const productionId =
      typeof req.query.productionId === 'string' && req.query.productionId.trim()
        ? req.query.productionId.trim()
        : undefined;
    const platform =
      typeof req.query.platform === 'string' && req.query.platform.trim()
        ? req.query.platform.trim().toLowerCase()
        : undefined;
    return res.json({
      records: listPublishRecords({ productionId, platform }),
      adapters: getPublishingAdapterStatuses(),
      persistence: getPersistenceLabel(),
    });
  });

  app.get(
    '/api/publishing/:publishId/history',
    requireAuth,
    requirePermission('production:read'),
    async (req, res) => {
      try {
        const history = await getPublishHistory(req.params.publishId);
        return res.json({
          publishId: req.params.publishId,
          history,
          persistence: getPersistenceLabel(),
        });
      } catch (error) {
        const msg = error instanceof Error ? error.message : 'Failed to load publishing history';
        return res.status(500).json({ error: msg });
      }
    },
  );

  app.post('/api/publishing', requireAuth, requirePermission('publishing:publish'), async (req, res) => {
    try {
      if (!req.auth?.user) {
        return res.status(401).json({ error: 'Authentication required.', code: 'UNAUTHENTICATED' });
      }
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const productionId = typeof body.productionId === 'string' ? body.productionId.trim() : '';
      if (!productionId) {
        return res.status(400).json({ error: 'productionId is required.' });
      }
      const record = await createPublishAttempt({
        productionId,
        platform: body.platform,
        mode: body.mode,
        dryRun: body.dryRun,
        caption: body.caption,
        hashtags: body.hashtags,
        actor: { userId: req.auth.user.id, role: req.auth.user.role },
        canPublish: roleHasPermission(req.auth.user.role, 'publishing:publish'),
      });
      return res.status(201).json(record);
    } catch (error) {
      if (error instanceof PublishingError) {
        return res.status(error.statusCode).json({ error: error.message });
      }
      const msg = error instanceof Error ? error.message : 'Failed to create publish record';
      return res.status(500).json({ error: msg });
    }
  });

  app.patch(
    '/api/publishing/:publishId/confirm',
    requireAuth,
    requirePermission('publishing:publish'),
    async (req, res) => {
      try {
        if (!req.auth?.user) {
          return res.status(401).json({ error: 'Authentication required.', code: 'UNAUTHENTICATED' });
        }
        const record = await confirmManualUpload(req.params.publishId, {
          publishedUrl: req.body?.publishedUrl,
          actor: { userId: req.auth.user.id, role: req.auth.user.role },
          canPublish: roleHasPermission(req.auth.user.role, 'publishing:publish'),
        });
        return res.json(record);
      } catch (error) {
        if (error instanceof PublishingError) {
          return res.status(error.statusCode).json({ error: error.message });
        }
        const msg = error instanceof Error ? error.message : 'Failed to confirm manual upload';
        return res.status(500).json({ error: msg });
      }
    },
  );

  app.post(
    '/api/publishing/:publishId/retry',
    requireAuth,
    requirePermission('publishing:publish'),
    async (req, res) => {
      try {
        if (!req.auth?.user) {
          return res.status(401).json({ error: 'Authentication required.', code: 'UNAUTHENTICATED' });
        }
        const record = await retryPublishRecord(req.params.publishId, {
          actor: { userId: req.auth.user.id, role: req.auth.user.role },
          canPublish: roleHasPermission(req.auth.user.role, 'publishing:publish'),
        });
        return res.json(record);
      } catch (error) {
        if (error instanceof PublishingError) {
          return res.status(error.statusCode).json({ error: error.message });
        }
        const msg = error instanceof Error ? error.message : 'Failed to retry publish record';
        return res.status(500).json({ error: msg });
      }
    },
  );

  // Stage 11: Analytics collection & audience feedback analysis
  app.get('/api/analytics', requireAuth, requirePermission('analytics:read'), (_req, res) => {
    return res.json({
      summary: buildAnalyticsSummaryReport(),
      snapshots: listAnalyticsSnapshots(),
      comments: listAudienceComments(),
    });
  });

  app.post(
    '/api/analytics/snapshots',
    requireAuth,
    requirePermission('analytics:write'),
    (req, res) => {
      try {
        const body = req.body && typeof req.body === 'object' ? req.body : {};
        const snapshot = recordAnalyticsSnapshot({
          ...body,
          source: 'manual_entry',
        });
        return res.status(201).json(snapshot);
      } catch (error) {
        if (error instanceof AnalyticsError) {
          return res.status(error.statusCode).json({ error: error.message });
        }
        const msg = error instanceof Error ? error.message : 'Failed to record analytics snapshot';
        return res.status(500).json({ error: msg });
      }
    },
  );

  app.post(
    '/api/analytics/import',
    requireAuth,
    requirePermission('analytics:write'),
    (req, res) => {
      try {
        const items = Array.isArray(req.body?.snapshots)
          ? req.body.snapshots
          : Array.isArray(req.body)
            ? req.body
            : null;
        if (!items || items.length === 0) {
          return res.status(400).json({ error: 'Provide a non-empty array of analytics snapshots.' });
        }
        if (items.length > 100) {
          return res.status(400).json({ error: 'Maximum 100 snapshots per import batch.' });
        }
        const imported = items.map((entry: Record<string, unknown>) =>
          recordAnalyticsSnapshot({
            ...entry,
            platform: entry?.platform,
            views: entry?.views,
            source: 'json_import',
          }),
        );
        return res.status(201).json({
          importedCount: imported.length,
          snapshots: imported,
          summary: buildAnalyticsSummaryReport(),
        });
      } catch (error) {
        if (error instanceof AnalyticsError) {
          return res.status(error.statusCode).json({ error: error.message });
        }
        const msg = error instanceof Error ? error.message : 'Failed to import analytics batch';
        return res.status(500).json({ error: msg });
      }
    },
  );

  app.post(
    '/api/analytics/comments',
    requireAuth,
    requirePermission('analytics:write'),
    (req, res) => {
      try {
        const body = req.body && typeof req.body === 'object' ? req.body : {};
        const entry = addAudienceComment({
          snapshotId: body.snapshotId,
          storyId: body.storyId,
          platform: body.platform,
          authorLabel: body.authorLabel,
          text: body.text,
        });
        return res.status(201).json(entry);
      } catch (error) {
        if (error instanceof AnalyticsError) {
          return res.status(error.statusCode).json({ error: error.message });
        }
        const msg = error instanceof Error ? error.message : 'Failed to analyze audience comment';
        return res.status(500).json({ error: msg });
      }
    },
  );

  // Stage 12: Workflow runs, scheduling, retries & recovery
  app.get('/api/workflows/runs', requireAuth, requirePermission('jobs:read'), (req, res) => {
    const parsed = Number(req.query.limit);
    const limit = Number.isInteger(parsed) && parsed >= 1 && parsed <= 100 ? parsed : 30;
    return res.json({ runs: listWorkflowRuns(limit) });
  });

  app.get('/api/workflows/runs/:runId', requireAuth, requirePermission('jobs:read'), (req, res) => {
    const run = getWorkflowRun(req.params.runId);
    if (!run) {
      return res.status(404).json({ error: 'Workflow run not found.' });
    }
    return res.json(run);
  });

  app.post('/api/workflows/runs', requireAuth, requirePermission('jobs:create'), async (req, res) => {
    try {
      if (!req.auth?.user) {
        return res.status(401).json({ error: 'Authentication required.', code: 'UNAUTHENTICATED' });
      }
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const run = await enqueueWorkflowRun({
        action: body.action,
        targetId: body.targetId ?? body.storyId ?? body.contentId,
        maxRetries: body.maxRetries,
        options: body.options,
        actor: { userId: req.auth.user.id, role: req.auth.user.role },
      });
      return res.status(202).json(run);
    } catch (error) {
      if (error instanceof SchedulerError) {
        return res.status(error.statusCode).json({ error: error.message });
      }
      const msg = error instanceof Error ? error.message : 'Failed to enqueue workflow run';
      return res.status(500).json({ error: msg });
    }
  });

  app.post(
    '/api/workflows/runs/:runId/retry',
    requireAuth,
    requirePermission('jobs:create'),
    async (req, res) => {
      try {
        if (!req.auth?.user) {
          return res.status(401).json({ error: 'Authentication required.', code: 'UNAUTHENTICATED' });
        }
        const run = await retryWorkflowRun(req.params.runId, {
          userId: req.auth.user.id,
          role: req.auth.user.role,
        });
        return res.status(202).json(run);
      } catch (error) {
        if (error instanceof SchedulerError) {
          return res.status(error.statusCode).json({ error: error.message });
        }
        const msg = error instanceof Error ? error.message : 'Failed to retry workflow run';
        return res.status(500).json({ error: msg });
      }
    },
  );

  app.get('/api/schedules', requireAuth, requirePermission('jobs:read'), (_req, res) => {
    return res.json({ schedules: listWorkflowSchedules() });
  });

  app.post('/api/schedules', requireAuth, requirePermission('schedules:manage'), async (req, res) => {
    try {
      if (!req.auth?.user) {
        return res.status(401).json({ error: 'Authentication required.', code: 'UNAUTHENTICATED' });
      }
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const schedule = await createWorkflowScheduleDurable({
        name: body.name,
        action: body.action,
        targetId: body.targetId,
        intervalMinutes: body.intervalMinutes,
        scheduledFor: body.scheduledFor,
        maxRetries: body.maxRetries,
        options: body.options,
        actor: { userId: req.auth.user.id, role: req.auth.user.role },
      });
      return res.status(201).json(schedule);
    } catch (error) {
      if (error instanceof SchedulerError) {
        return res.status(error.statusCode).json({ error: error.message });
      }
      const msg = error instanceof Error ? error.message : 'Failed to create schedule';
      return res.status(500).json({ error: msg });
    }
  });

  app.patch(
    '/api/schedules/:scheduleId',
    requireAuth,
    requirePermission('schedules:manage'),
    async (req, res) => {
      try {
        if (!req.auth?.user) {
          return res.status(401).json({ error: 'Authentication required.', code: 'UNAUTHENTICATED' });
        }
        const schedule = await updateWorkflowScheduleDurable(
          req.params.scheduleId,
          req.body && typeof req.body === 'object' ? req.body : {},
          { userId: req.auth.user.id, role: req.auth.user.role },
        );
        return res.json(schedule);
      } catch (error) {
        if (error instanceof SchedulerError) {
          return res.status(error.statusCode).json({ error: error.message });
        }
        const msg = error instanceof Error ? error.message : 'Failed to update schedule';
        return res.status(500).json({ error: msg });
      }
    },
  );

  app.delete(
    '/api/schedules/:scheduleId',
    requireAuth,
    requirePermission('schedules:manage'),
    async (req, res) => {
      try {
        if (!req.auth?.user) {
          return res.status(401).json({ error: 'Authentication required.', code: 'UNAUTHENTICATED' });
        }
        const deleted = await deleteWorkflowScheduleDurable(req.params.scheduleId, {
          userId: req.auth.user.id,
          role: req.auth.user.role,
        });
        if (!deleted) {
          return res.status(404).json({ error: 'Schedule not found.' });
        }
        return res.json({ ok: true });
      } catch (error) {
        const msg = error instanceof Error ? error.message : 'Failed to delete schedule';
        return res.status(500).json({ error: msg });
      }
    },
  );

  app.post(
    '/api/schedules/:scheduleId/trigger',
    requireAuth,
    requirePermission('schedules:manage'),
    async (req, res) => {
      try {
        if (!req.auth?.user) {
          return res.status(401).json({ error: 'Authentication required.', code: 'UNAUTHENTICATED' });
        }
        const run = await triggerScheduleNow(req.params.scheduleId, {
          userId: req.auth.user.id,
          role: req.auth.user.role,
        });
        return res.status(202).json(run);
      } catch (error) {
        if (error instanceof SchedulerError) {
          return res.status(error.statusCode).json({ error: error.message });
        }
        const msg = error instanceof Error ? error.message : 'Failed to trigger schedule';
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
  await recoverAutomationOnStartup({ autoExecute: true });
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
