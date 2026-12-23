import { randomUUID } from 'node:crypto';
import { getServerConfig } from './config.js';
import {
  DossierReviewHistoryEntry,
  createHistoryId,
  getInMemoryStorageRepository,
  getStorageRepository,
} from './repository.js';
import { normalizeDoi, normalizeTitle } from './textUtils.js';
import type { DossierActor, DossierReviewStatus, ResearchDossier } from './dossier.js';
import type { StoryProject } from './stories.js';

export interface ContentQueueItem {
  id: string;
  topic: string;
  topic_profile_id?: string;
  status: 'queued' | 'researching' | 'completed' | 'failed';
  research_notes: string | null;
  error_message: string | null;
  created_at: string;
}

export interface ResearchSource {
  id: string;
  content_id: string;
  source_provider: 'openalex' | 'crossref';
  source_type: string;
  title: string;
  authors: string[];
  publication_year: number | null;
  publication_name: string | null;
  doi: string | null;
  source_url: string;
  evidence_note: string;
  source_metadata: Record<string, unknown>;
  created_at: string;
}

export interface ResearchPaper {
  id: string;
  content_id: string;
  title: string;
  doi: string | null;
  abstract: string | null;
  authors: string[];
  publication_year: number | null;
  publication_name: string | null;
  source_url: string | null;
  metadata: Record<string, unknown>;
}

export type ScreeningStatus = 'pending' | 'relevant' | 'uncertain' | 'irrelevant';

export interface ResearchEvaluation {
  paper_id: string;
  screening_status: ScreeningStatus;
  relevance_score: number | null;
  screening_reason: string | null;
  evaluator_version: string | null;
  evaluated_at: string | null;
}

export const DEFAULT_CONTENT_ID = getServerConfig().defaultContentId;

export function isSupabaseConfigured(): boolean {
  return getServerConfig().supabaseConfigured;
}

function supabaseHeaders(extra: Record<string, string> = {}): Record<string, string> {
  const { supabaseSecretKey } = getServerConfig();
  return {
    apikey: supabaseSecretKey,
    Authorization: `Bearer ${supabaseSecretKey}`,
    'Content-Type': 'application/json',
    Accept: 'application/json',
    ...extra,
  };
}

async function supabaseRequest<T>(
  method: 'GET' | 'POST' | 'PATCH',
  table: string,
  params?: Record<string, string>,
  body?: unknown,
  extraHeaders?: Record<string, string>,
): Promise<T> {
  const { supabaseUrl } = getServerConfig();
  const qs = params ? `?${new URLSearchParams(params).toString()}` : '';
  const url = `${supabaseUrl}/rest/v1/${table}${qs}`;
  const response = await fetch(url, {
    method,
    headers: supabaseHeaders(extraHeaders),
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

  const text = await response.text();
  if (!response.ok) {
    throw new Error(`Supabase request failed (${response.status}): ${text}`);
  }
  return (text ? JSON.parse(text) : null) as T;
}

function createInitialMockQueue(): ContentQueueItem[] {
  return [
    {
      id: DEFAULT_CONTENT_ID,
      topic: 'Procrastination, Emotion Regulation & Temporal Motivation',
      topic_profile_id: 'procrastination',
      status: 'queued',
      research_notes: null,
      error_message: null,
      created_at: new Date().toISOString(),
    },
  ];
}

function createInitialMockPapers(): ResearchPaper[] {
  return [
    {
      id: 'paper-steel-2007',
      content_id: DEFAULT_CONTENT_ID,
      title: 'The nature of procrastination: A meta-analytic and theoretical review of quintessential self-regulatory failure.',
      doi: '10.1037/0033-2909.133.1.65',
      abstract: null,
      authors: ['Piers Steel'],
      publication_year: 2007,
      publication_name: 'Psychological Bulletin',
      source_url: 'https://doi.org/10.1037/0033-2909.133.1.65',
      metadata: { seeded: true },
    },
    {
      id: 'paper-sirois-pychyl-2013',
      content_id: DEFAULT_CONTENT_ID,
      title: 'Procrastination and the Priority of Short-Term Mood Regulation: Consequences for Future Self',
      doi: '10.1111/spc3.12011',
      abstract: null,
      authors: ['Fuschia M. Sirois', 'Timothy A. Pychyl'],
      publication_year: 2013,
      publication_name: 'Social and Personality Psychology Compass',
      source_url: 'https://doi.org/10.1111/spc3.12011',
      metadata: { seeded: true },
    },
    {
      id: 'paper-tice-baumeister-1997',
      content_id: DEFAULT_CONTENT_ID,
      title: 'Longitudinal Study of Procrastination, Performance, Stress, and Health: The Costs and Benefits of Dawdling',
      doi: '10.1111/j.1467-9280.1997.tb00460.x',
      abstract:
        'College students who procrastinate experience lower stress and less illness early in the semester but higher stress, higher illness, and lower grades overall. Procrastination reflects self-regulation failure with short-term emotional relief.',
      authors: ['Dianne M. Tice', 'Roy F. Baumeister'],
      publication_year: 1997,
      publication_name: 'Psychological Science',
      source_url: 'https://doi.org/10.1111/j.1467-9280.1997.tb00460.x',
      metadata: { seeded: true },
    },
    {
      id: 'paper-eckert-2016',
      content_id: DEFAULT_CONTENT_ID,
      title: 'Overcoming procrastination: Enhancing emotion regulation skills reduces procrastination',
      doi: '10.1016/j.lindif.2016.10.001',
      abstract: null,
      authors: ['Marcus Eckert', 'David D. Ebert', 'Dirk Lehr', 'Bernhard Sieland', 'Matthias Berking'],
      publication_year: 2016,
      publication_name: 'Learning and Individual Differences',
      source_url: 'https://doi.org/10.1016/j.lindif.2016.10.001',
      metadata: { seeded: true },
    },
  ];
}

function createInitialMockEvaluations(papers: ResearchPaper[]): Map<string, ResearchEvaluation> {
  return new Map(
    papers.map((p) => [
      p.id,
      {
        paper_id: p.id,
        screening_status: 'pending',
        relevance_score: null,
        screening_reason: null,
        evaluator_version: null,
        evaluated_at: null,
      },
    ]),
  );
}

// In-memory research store used when Supabase env vars are not provided
const mockQueue: ContentQueueItem[] = createInitialMockQueue();
const mockSources: ResearchSource[] = [];
const mockPapers: ResearchPaper[] = createInitialMockPapers();
const mockEvaluations = createInitialMockEvaluations(mockPapers);

export function resetMockStoreForTests(): void {
  mockQueue.splice(0, mockQueue.length, ...createInitialMockQueue());
  mockSources.splice(0, mockSources.length);
  mockPapers.splice(0, mockPapers.length, ...createInitialMockPapers());
  mockEvaluations.clear();
  for (const [key, val] of createInitialMockEvaluations(mockPapers)) {
    mockEvaluations.set(key, val);
  }
  // Clear only dossiers and stories in the in-memory repository so domain-specific tests stay isolated
  const mem = getInMemoryStorageRepository();
  const snap = mem.exportSnapshot();
  mem.importSnapshot({
    ...snap,
    dossiers: [],
    dossierReviews: [],
    stories: [],
  });
}

export const store = {
  async listQueue(): Promise<ContentQueueItem[]> {
    if (isSupabaseConfigured()) {
      return supabaseRequest<ContentQueueItem[]>('GET', 'content_queue', {
        select: 'id,topic,status,research_notes,error_message,created_at',
        order: 'created_at.asc',
        limit: '50',
      });
    }
    return [...mockQueue];
  },

  async createQueueTopic(topic: string, topicProfileId?: string): Promise<ContentQueueItem> {
    const clean = topic.trim();
    if (isSupabaseConfigured()) {
      const created = await supabaseRequest<ContentQueueItem[]>(
        'POST',
        'content_queue',
        undefined,
        { topic: clean, status: 'queued' },
        { Prefer: 'return=representation' },
      );
      return created[0];
    }
    const item: ContentQueueItem = {
      id: randomUUID(),
      topic: clean,
      topic_profile_id: topicProfileId || 'procrastination',
      status: 'queued',
      research_notes: null,
      error_message: null,
      created_at: new Date().toISOString(),
    };
    mockQueue.push(item);
    return item;
  },

  async getNextTopic(contentId?: string): Promise<ContentQueueItem | null> {
    if (isSupabaseConfigured()) {
      const params: Record<string, string> = {
        select: 'id,topic,status,research_notes,error_message,created_at',
        limit: '1',
      };
      if (contentId) {
        params.id = `eq.${contentId}`;
      } else {
        params.status = 'eq.queued';
        params.topic = 'not.ilike.BUILD 01 GitHub Actions connection test*';
        params.order = 'created_at.asc';
      }
      const rows = await supabaseRequest<ContentQueueItem[]>('GET', 'content_queue', params);
      return rows[0] ?? null;
    }

    if (contentId) {
      return mockQueue.find((item) => item.id === contentId) ?? null;
    }
    return (
      mockQueue.find(
        (item) =>
          item.status === 'queued' &&
          !item.topic.toLowerCase().startsWith('build 01 github actions connection test'),
      ) ?? null
    );
  },

  async updateTopic(topicId: string, updates: Partial<ContentQueueItem>): Promise<void> {
    if (isSupabaseConfigured()) {
      await supabaseRequest('PATCH', 'content_queue', { id: `eq.${topicId}` }, updates);
      return;
    }
    const idx = mockQueue.findIndex((q) => q.id === topicId);
    if (idx !== -1) {
      mockQueue[idx] = { ...mockQueue[idx], ...updates };
    }
  },

  async saveSource(
    record: Omit<ResearchSource, 'id' | 'created_at'>,
  ): Promise<boolean> {
    if (isSupabaseConfigured()) {
      await supabaseRequest(
        'POST',
        'research_sources',
        { on_conflict: 'content_id,source_provider,source_url' },
        record,
        { Prefer: 'resolution=ignore-duplicates,return=minimal' },
      );
      return true;
    }

    const normalizedDoi = normalizeDoi(record.doi);
    const exists = mockSources.some(
      (s) =>
        s.content_id === record.content_id &&
        ((normalizedDoi && normalizeDoi(s.doi) === normalizedDoi) ||
          (s.source_provider === record.source_provider &&
            s.source_url === record.source_url)),
    );
    if (exists) {
      return false;
    }

    const source: ResearchSource = {
      ...record,
      id: randomUUID(),
      created_at: new Date().toISOString(),
    };
    mockSources.push(source);

    // Mirror into mockPapers so the full Collect -> Enrich -> Recover -> Evaluate workflow works in-memory
    const normalizedRecordTitle = normalizeTitle(record.title);
    const paperExists = mockPapers.some(
      (p) =>
        p.content_id === record.content_id &&
        ((normalizedDoi && normalizeDoi(p.doi) === normalizedDoi) ||
          (Boolean(normalizedRecordTitle) &&
            normalizeTitle(p.title) === normalizedRecordTitle)),
    );

    if (!paperExists) {
      const abstractText =
        typeof record.source_metadata?.abstract === 'string'
          ? record.source_metadata.abstract
          : null;
      const paperId = randomUUID();
      mockPapers.push({
        id: paperId,
        content_id: record.content_id,
        title: record.title,
        doi: record.doi,
        abstract: abstractText,
        authors: record.authors,
        publication_year: record.publication_year,
        publication_name: record.publication_name,
        source_url: record.source_url,
        metadata: {
          provider: record.source_provider,
          ...record.source_metadata,
        },
      });
      mockEvaluations.set(paperId, {
        paper_id: paperId,
        screening_status: 'pending',
        relevance_score: null,
        screening_reason: null,
        evaluator_version: null,
        evaluated_at: null,
      });
    }

    return true;
  },

  async listSources(contentId?: string): Promise<ResearchSource[]> {
    if (isSupabaseConfigured()) {
      const params: Record<string, string> = {
        select: '*',
        limit: '200',
      };
      if (contentId) params.content_id = `eq.${contentId}`;
      return supabaseRequest<ResearchSource[]>('GET', 'research_sources', params);
    }
    return contentId
      ? mockSources.filter((s) => s.content_id === contentId)
      : [...mockSources];
  },

  async listPapers(contentId: string): Promise<ResearchPaper[]> {
    if (isSupabaseConfigured()) {
      return supabaseRequest<ResearchPaper[]>('GET', 'research_papers', {
        select:
          'id,content_id,title,doi,abstract,authors,publication_year,publication_name,source_url,metadata',
        content_id: `eq.${contentId}`,
        order: 'title.asc',
        limit: '1000',
      });
    }
    return mockPapers
      .filter((p) => p.content_id === contentId)
      .sort((a, b) => a.title.localeCompare(b.title));
  },

  async updatePaper(paperId: string, updates: Partial<ResearchPaper>): Promise<void> {
    if (isSupabaseConfigured()) {
      await supabaseRequest(
        'PATCH',
        'research_papers',
        { id: `eq.${paperId}` },
        updates,
        { Prefer: 'return=minimal' },
      );
      return;
    }
    const idx = mockPapers.findIndex((p) => p.id === paperId);
    if (idx !== -1) {
      mockPapers[idx] = { ...mockPapers[idx], ...updates };
    }
  },

  async listEvaluations(): Promise<ResearchEvaluation[]> {
    if (isSupabaseConfigured()) {
      return supabaseRequest<ResearchEvaluation[]>('GET', 'research_evaluations', {
        select: 'paper_id,screening_status,relevance_score,screening_reason,evaluator_version,evaluated_at',
        limit: '1000',
      });
    }
    return Array.from(mockEvaluations.values());
  },

  async saveEvaluations(results: ResearchEvaluation[]): Promise<void> {
    if (results.length === 0) return;

    if (isSupabaseConfigured()) {
      await supabaseRequest(
        'POST',
        'research_evaluations',
        { on_conflict: 'paper_id' },
        results,
        { Prefer: 'resolution=merge-duplicates,return=minimal' },
      );
      return;
    }

    for (const item of results) {
      mockEvaluations.set(item.paper_id, item);
    }
  },

  async listDossiers(contentId?: string): Promise<ResearchDossier[]> {
    return getStorageRepository().listDossiers(contentId);
  },

  async getDossier(dossierId: string): Promise<ResearchDossier | null> {
    return getStorageRepository().getDossier(dossierId);
  },

  async saveDossier(dossier: ResearchDossier): Promise<ResearchDossier> {
    const repo = getStorageRepository();
    const saved = await repo.saveDossier(dossier);
    if (dossier.created_by) {
      await repo.appendDossierReview({
        id: createHistoryId('drev'),
        dossier_id: dossier.id,
        from_status: null,
        to_status: dossier.review_status,
        review_notes: dossier.review_notes,
        actor: dossier.created_by,
        created_at: dossier.created_at,
      });
    }
    return saved;
  },

  async updateDossierReview(
    dossierId: string,
    updates: {
      review_status: DossierReviewStatus;
      review_notes: string | null;
      reviewed_by: DossierActor | null;
      reviewed_at: string | null;
      updated_at: string;
    },
    actor?: DossierActor,
  ): Promise<ResearchDossier | null> {
    const repo = getStorageRepository();
    const existing = await repo.getDossier(dossierId);
    if (!existing) return null;
    const historyEntry: DossierReviewHistoryEntry = {
      id: createHistoryId('drev'),
      dossier_id: dossierId,
      from_status: existing.review_status,
      to_status: updates.review_status,
      review_notes: updates.review_notes,
      actor: actor ?? updates.reviewed_by ?? { userId: 'system', role: 'SYSTEM' },
      created_at: updates.updated_at,
    };
    await repo.appendDossierReview(historyEntry);
    const updatedHistory = await repo.listDossierReviewHistory(dossierId);
    const updated: ResearchDossier = {
      ...existing,
      ...updates,
      review_history: updatedHistory,
    };
    return repo.saveDossier(updated);
  },

  async listDossierReviewHistory(dossierId: string): Promise<DossierReviewHistoryEntry[]> {
    return getStorageRepository().listDossierReviewHistory(dossierId);
  },

  async listStories(): Promise<StoryProject[]> {
    return getStorageRepository().listStories();
  },

  async getStory(storyId: string): Promise<StoryProject | null> {
    return getStorageRepository().getStory(storyId);
  },

  async saveStory(story: StoryProject): Promise<StoryProject> {
    return getStorageRepository().saveStory(story);
  },

  async deleteStory(storyId: string): Promise<boolean> {
    return getStorageRepository().deleteStory(storyId);
  },
};
