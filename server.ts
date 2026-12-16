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

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export function createApp(options?: { config?: ServerConfig; registerFallbacks?: boolean }) {
  const config = options?.config ?? assertSafeEnvironmentConfig();
  const app = express();
  app.use(express.json());

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      appEnv: config.appEnv,
      supabaseConfigured: isSupabaseConfigured(),
    });
  });

  app.get('/api/state', async (req, res) => {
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

  app.post('/api/queue', async (req, res) => {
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

  app.post('/api/pipeline/collect', async (req, res) => {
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
  });

  app.post('/api/pipeline/enrich', async (req, res) => {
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
  });

  app.post('/api/pipeline/recover', async (req, res) => {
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
  });

  app.post('/api/pipeline/evaluate', async (req, res) => {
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

  app.post('/api/jobs', (req, res) => {
    try {
      const job = enqueueBackgroundJob(req.body);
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

  app.get('/api/jobs', (req, res) => {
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

  app.get('/api/jobs/:jobId', (req, res) => {
    const job = getBackgroundJob(req.params.jobId);
    if (!job) {
      return res.status(404).json({ error: 'Job not found.' });
    }
    return res.json(job);
  });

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
