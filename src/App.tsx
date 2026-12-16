import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  BookOpen,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  ExternalLink,
  FileSearch,
  FlaskConical,
  HelpCircle,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  XCircle,
} from 'lucide-react';

type ScreeningStatus = 'pending' | 'relevant' | 'uncertain' | 'irrelevant';

interface ContentQueueItem {
  id: string;
  topic: string;
  topic_profile_id?: string;
  status: 'queued' | 'researching' | 'completed' | 'failed';
  research_notes: string | null;
  error_message: string | null;
  created_at: string;
}

interface TopicProfileSummary {
  id: string;
  displayName: string;
  primarySearchTerms: string[];
  relatedPsychologicalConcepts: Record<string, string[]>;
  searchPhrases: string[];
  minimumAbstractLength: number;
  excludedTerms?: string[];
}

interface ResearchEvaluation {
  paper_id: string;
  screening_status: ScreeningStatus;
  relevance_score: number | null;
  screening_reason: string | null;
  evaluator_version: string | null;
  evaluated_at: string | null;
}

interface ResearchPaper {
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
  evaluation: ResearchEvaluation;
}

interface AppState {
  activeContentId: string;
  defaultContentId: string;
  supabaseConfigured: boolean;
  defaultSearchPhrases: string[];
  defaultTopicProfileId?: string;
  topicProfiles?: TopicProfileSummary[];
  relatedConcepts: string[];
  queue: ContentQueueItem[];
  papers: ResearchPaper[];
}

type PipelineStage = 'collect' | 'enrich' | 'recover' | 'evaluate';
type JobStatus = 'queued' | 'running' | 'completed' | 'failed';

interface JobProgress {
  stage: string;
  percent: number;
  message: string;
  updatedAt: string;
}

interface BackgroundJob {
  id: string;
  contentId: string;
  operation: PipelineStage;
  profileId: string;
  evaluatorVersion: string | null;
  status: JobStatus;
  progress: JobProgress;
  retryCount: number;
  maxRetries: number;
  nextRetryAt: string | null;
  lastError: string | null;
  lockStatus: 'held' | 'released';
  recoveredAt: string | null;
  resultSummary: Record<string, unknown> | null;
  error: string | null;
  createdAt: string;
  startedAt: string | null;
  completedAt: string | null;
}

export default function App() {
  const [state, setState] = useState<AppState | null>(null);
  const [selectedContentId, setSelectedContentId] = useState<string>('');
  const [loadingState, setLoadingState] = useState<boolean>(true);
  const [runningStage, setRunningStage] = useState<PipelineStage | null>(null);
  const [stageSummary, setStageSummary] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const [newTopic, setNewTopic] = useState('');
  const [selectedProfileId, setSelectedProfileId] = useState<string>('procrastination');
  const [addingTopic, setAddingTopic] = useState(false);

  const [searchPhrasesInput, setSearchPhrasesInput] = useState('');
  const [resultsPerSearch, setResultsPerSearch] = useState(5);
  const [reevaluateAll, setReevaluateAll] = useState(false);

  const [filterStatus, setFilterStatus] = useState<'all' | ScreeningStatus | 'missing_abstract'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [expandedPaperId, setExpandedPaperId] = useState<string | null>(null);

  const [jobs, setJobs] = useState<BackgroundJob[]>([]);
  const [loadingJobs, setLoadingJobs] = useState<boolean>(false);
  const [queuingStage, setQueuingStage] = useState<PipelineStage | null>(null);
  const activeJobIdsRef = useRef<Set<string>>(new Set());

  const loadState = useCallback(async (contentId?: string) => {
    setLoadingState(true);
    setErrorMessage(null);
    try {
      const qs = contentId ? `?contentId=${encodeURIComponent(contentId)}` : '';
      const response = await fetch(`/api/state${qs}`);
      const data: AppState & { error?: string } = await response.json();
      if (!response.ok) {
        throw new Error(data.error || 'Unable to load research state.');
      }
      setState(data);
      setSelectedContentId(data.activeContentId);
      const currentItem = data.queue.find((q) => q.id === data.activeContentId);
      const itemProfileId =
        currentItem?.topic_profile_id || data.defaultTopicProfileId || 'procrastination';
      setSelectedProfileId(itemProfileId);
      const matchingProfile = data.topicProfiles?.find((p) => p.id === itemProfileId);
      setSearchPhrasesInput((prev) =>
        prev
          ? prev
          : (matchingProfile?.searchPhrases ?? data.defaultSearchPhrases ?? []).join('\n'),
      );
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to load research state.');
    } finally {
      setLoadingState(false);
    }
  }, []);

  const loadJobs = useCallback(async (silent = false) => {
    if (!silent) setLoadingJobs(true);
    try {
      const response = await fetch('/api/jobs?limit=20');
      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.error || 'Unable to load background jobs.');
      }
      const nextJobs: BackgroundJob[] = Array.isArray(data.jobs) ? data.jobs : [];
      setJobs(nextJobs);

      const prevActive = activeJobIdsRef.current;
      const nextActive = new Set(
        nextJobs
          .filter((j) => j.status === 'queued' || j.status === 'running')
          .map((j) => j.id),
      );
      const finishedIds = Array.from(prevActive).filter((id) => !nextActive.has(id));
      activeJobIdsRef.current = nextActive;

      if (finishedIds.length > 0 && selectedContentId) {
        void loadState(selectedContentId);
      }
    } catch (err) {
      if (!silent) {
        setErrorMessage(err instanceof Error ? err.message : 'Unable to load background jobs.');
      }
    } finally {
      if (!silent) setLoadingJobs(false);
    }
  }, [loadState, selectedContentId]);

  useEffect(() => {
    void loadState();
    void loadJobs();
  }, [loadState, loadJobs]);

  const hasActiveJobs = useMemo(
    () => jobs.some((j) => j.status === 'queued' || j.status === 'running'),
    [jobs],
  );

  useEffect(() => {
    if (!hasActiveJobs) return;
    const timer = setInterval(() => {
      void loadJobs(true);
    }, 1000);
    return () => clearInterval(timer);
  }, [hasActiveJobs, loadJobs]);

  const activeTopic = useMemo(
    () => state?.queue.find((q) => q.id === selectedContentId) ?? state?.queue[0] ?? null,
    [state, selectedContentId],
  );

  const metrics = useMemo(() => {
    const papers = state?.papers ?? [];
    const missingAbstract = papers.filter((p) => !p.abstract?.trim()).length;
    const relevant = papers.filter((p) => p.evaluation.screening_status === 'relevant').length;
    const uncertain = papers.filter((p) => p.evaluation.screening_status === 'uncertain').length;
    const irrelevant = papers.filter((p) => p.evaluation.screening_status === 'irrelevant').length;
    const pending = papers.filter((p) => p.evaluation.screening_status === 'pending').length;
    return {
      total: papers.length,
      missingAbstract,
      relevant,
      uncertain,
      irrelevant,
      pending,
    };
  }, [state]);

  const filteredPapers = useMemo(() => {
    const papers = state?.papers ?? [];
    const query = searchQuery.trim().toLowerCase();

    return papers.filter((paper) => {
      if (filterStatus === 'missing_abstract') {
        if (paper.abstract?.trim()) return false;
      } else if (filterStatus !== 'all') {
        if (paper.evaluation.screening_status !== filterStatus) return false;
      }

      if (!query) return true;
      const haystack = [
        paper.title,
        paper.abstract ?? '',
        paper.publication_name ?? '',
        paper.doi ?? '',
        ...(paper.authors ?? []),
      ]
        .join(' ')
        .toLowerCase();
      return haystack.includes(query);
    });
  }, [state, filterStatus, searchQuery]);

  const activeProfile = useMemo(
    () =>
      state?.topicProfiles?.find((p) => p.id === selectedProfileId) ??
      state?.topicProfiles?.[0] ??
      null,
    [state, selectedProfileId],
  );

  function handleProfileChange(nextProfileId: string) {
    setSelectedProfileId(nextProfileId);
    const matched = state?.topicProfiles?.find((p) => p.id === nextProfileId);
    if (matched) {
      setSearchPhrasesInput(matched.searchPhrases.join('\n'));
    }
  }

  async function handleAddTopic(e: FormEvent) {
    e.preventDefault();
    const trimmed = newTopic.trim();
    if (!trimmed) return;
    setAddingTopic(true);
    setErrorMessage(null);
    try {
      const response = await fetch('/api/queue', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ topic: trimmed, profileId: selectedProfileId }),
      });
      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.error || 'Failed to add topic.');
      }
      setNewTopic('');
      setSelectedContentId(data.id);
      await loadState(data.id);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to add topic.');
    } finally {
      setAddingTopic(false);
    }
  }

  async function runStage(stage: PipelineStage) {
    if (!selectedContentId) return;
    setRunningStage(stage);
    setErrorMessage(null);
    setStageSummary(null);

    try {
      let endpoint = '';
      let payload: Record<string, unknown> = { contentId: selectedContentId };

      if (stage === 'collect') {
        endpoint = '/api/pipeline/collect';
        const phrases = searchPhrasesInput
          .split('\n')
          .map((line) => line.trim())
          .filter(Boolean);
        payload = {
          ...payload,
          profileId: selectedProfileId,
          searchPhrases: phrases,
          resultsPerSearch,
        };
      } else if (stage === 'enrich') {
        endpoint = '/api/pipeline/enrich';
      } else if (stage === 'recover') {
        endpoint = '/api/pipeline/recover';
      } else if (stage === 'evaluate') {
        endpoint = '/api/pipeline/evaluate';
        payload =
          selectedProfileId && selectedProfileId !== 'procrastination'
            ? { ...payload, reevaluateAll, profileId: selectedProfileId }
            : { ...payload, reevaluateAll };
      }

      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.error || 'Pipeline stage failed.');
      }

      if (stage === 'collect') {
        setStageSummary(
          `Collection complete (${data.profileDisplayName ?? selectedProfileId}): checked ${data.openalexChecked} OpenAlex and ${data.crossrefChecked} Crossref works; saved ${data.totalSaved} new records.`,
        );
      } else if (stage === 'enrich') {
        setStageSummary(
          `Enrichment complete: ${data.enriched} enriched, ${data.failed} unavailable, ${data.noDoi} without DOI.`,
        );
      } else if (stage === 'recover') {
        setStageSummary(
          `Abstract recovery complete: ${data.recovered} recovered out of ${data.missingFound} missing.`,
        );
      } else if (stage === 'evaluate') {
        setStageSummary(
          `Evaluation complete (${data.evaluatorVersion ?? 'rule-based-v1'} / ${data.profileId ?? selectedProfileId}): ${data.newEvaluations} scored (${data.relevant} relevant, ${data.uncertain} uncertain, ${data.irrelevant} irrelevant, ${data.skipped} skipped).`,
        );
      }

      await loadState(selectedContentId);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Pipeline execution error.');
    } finally {
      setRunningStage(null);
    }
  }

  async function queueBackgroundJob(stage: PipelineStage) {
    if (!selectedContentId) return;
    setQueuingStage(stage);
    setErrorMessage(null);
    setStageSummary(null);

    try {
      let payload: Record<string, unknown> = {
        operation: stage,
        contentId: selectedContentId,
      };

      if (stage === 'collect') {
        const phrases = searchPhrasesInput
          .split('\n')
          .map((line) => line.trim())
          .filter(Boolean);
        payload = {
          ...payload,
          profileId: selectedProfileId,
          ...(phrases.length > 0 ? { searchPhrases: phrases } : {}),
          resultsPerSearch,
        };
      } else if (stage === 'evaluate') {
        payload =
          selectedProfileId && selectedProfileId !== 'procrastination'
            ? { ...payload, reevaluateAll, profileId: selectedProfileId }
            : { ...payload, reevaluateAll };
      }

      const response = await fetch('/api/jobs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await response.json();
      if (!response.ok) {
        if (response.status === 409 && data.conflictingJobId) {
          void loadJobs(true);
          throw new Error(
            `${data.error} (Conflicting job: #${String(data.conflictingJobId).slice(0, 8)})`,
          );
        }
        throw new Error(data.error || 'Failed to queue background job.');
      }

      activeJobIdsRef.current.add(data.id);
      setStageSummary(
        `Queued background job ${String(data.id).slice(0, 8)} (${data.operation} / ${data.profileId}).`,
      );
      await loadJobs(true);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to queue background job.');
    } finally {
      setQueuingStage(null);
    }
  }

  return (
    <div className="min-h-screen bg-stone-50 text-stone-900">
      <header className="border-b border-stone-200 bg-white">
        <div className="mx-auto flex max-w-6xl flex-col gap-4 px-6 py-6 md:flex-row md:items-center md:justify-between">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight text-stone-900">
              Behind Our Behaviour
            </h1>
            <p className="mt-1 text-sm text-stone-600">
              Automated psychology and human behaviour academic research pipeline
            </p>
          </div>

          <form onSubmit={handleAddTopic} className="flex w-full max-w-md items-center gap-2">
            <input
              type="text"
              value={newTopic}
              onChange={(e) => setNewTopic(e.target.value)}
              placeholder="Queue new research topic..."
              className="w-full rounded-md border border-stone-300 bg-white px-3 py-2 text-sm text-stone-900 placeholder:text-stone-400 focus:border-stone-700 focus:outline-none"
            />
            <button
              type="submit"
              disabled={addingTopic || !newTopic.trim()}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-md bg-stone-900 px-3.5 py-2 text-sm font-medium text-white hover:bg-stone-800 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {addingTopic ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
              Queue Topic
            </button>
          </form>
        </div>
      </header>

      <main className="mx-auto max-w-6xl space-y-6 px-6 py-6">
        {errorMessage && (
          <div className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
            {errorMessage}
          </div>
        )}

        {stageSummary && (
          <div className="rounded-md border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900">
            {stageSummary}
          </div>
        )}

        {/* Topic Selector & Overview */}
        <section className="rounded-lg border border-stone-200 bg-white p-5">
          <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
            <div className="flex flex-1 flex-col gap-3 sm:flex-row sm:items-end">
              <div className="flex-1">
                <label
                  htmlFor="topic-select"
                  className="block text-xs font-semibold tracking-wide text-stone-500 uppercase"
                >
                  Active Content Queue Topic
                </label>
                <select
                  id="topic-select"
                  value={selectedContentId}
                  onChange={(e) => {
                    const id = e.target.value;
                    setSelectedContentId(id);
                    const nextItem = state?.queue.find((q) => q.id === id);
                    if (nextItem?.topic_profile_id) {
                      handleProfileChange(nextItem.topic_profile_id);
                    }
                    void loadState(id);
                  }}
                  className="mt-1.5 w-full rounded-md border border-stone-300 bg-white px-3 py-2 text-sm font-medium text-stone-900 focus:border-stone-700 focus:outline-none"
                >
                  {(state?.queue ?? []).map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.topic} ({item.status})
                    </option>
                  ))}
                </select>
              </div>

              {(state?.topicProfiles?.length ?? 0) > 0 && (
                <div className="w-full sm:w-56">
                  <label
                    htmlFor="profile-select"
                    className="block text-xs font-semibold tracking-wide text-stone-500 uppercase"
                  >
                    Topic Evaluation Profile
                  </label>
                  <select
                    id="profile-select"
                    value={selectedProfileId}
                    onChange={(e) => handleProfileChange(e.target.value)}
                    className="mt-1.5 w-full rounded-md border border-stone-300 bg-white px-3 py-2 text-sm font-medium text-stone-900 focus:border-stone-700 focus:outline-none"
                  >
                    {(state?.topicProfiles ?? []).map((profile) => (
                      <option key={profile.id} value={profile.id}>
                        {profile.displayName}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>

            <div className="grid grid-cols-3 gap-4 sm:grid-cols-6">
              <MetricBox label="Papers" value={metrics.total} />
              <MetricBox label="Missing Abs" value={metrics.missingAbstract} />
              <MetricBox label="Relevant" value={metrics.relevant} tone="emerald" />
              <MetricBox label="Uncertain" value={metrics.uncertain} tone="amber" />
              <MetricBox label="Irrelevant" value={metrics.irrelevant} tone="stone" />
              <MetricBox label="Pending" value={metrics.pending} tone="blue" />
            </div>
          </div>

          {activeTopic?.research_notes && (
            <pre className="mt-4 overflow-x-auto rounded-md border border-stone-200 bg-stone-50 p-3 text-xs whitespace-pre-wrap text-stone-700">
              {activeTopic.research_notes}
            </pre>
          )}
        </section>

        {/* 4-Stage Pipeline Controls */}
        <section className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
          <PipelineCard
            step="1"
            title="Collect Research"
            description={`Queries OpenAlex & Crossref for ${activeProfile?.displayName ?? 'Procrastination'} literature and screens titles/abstracts.`}
            icon={<BookOpen className="h-4 w-4" />}
            running={runningStage === 'collect'}
            queuing={queuingStage === 'collect'}
            disabled={runningStage !== null || loadingState}
            actionLabel="Run Collector"
            onRun={() => void runStage('collect')}
            onQueueJob={() => void queueBackgroundJob('collect')}
          >
            <div className="mt-3 space-y-2">
              <label className="block text-xs font-medium text-stone-600">
                Search phrases (one per line)
              </label>
              <textarea
                rows={3}
                value={searchPhrasesInput}
                onChange={(e) => setSearchPhrasesInput(e.target.value)}
                className="w-full rounded border border-stone-300 px-2 py-1.5 text-xs text-stone-800 focus:border-stone-600 focus:outline-none"
              />
              <div className="flex items-center justify-between text-xs text-stone-600">
                <span>Results / phrase:</span>
                <input
                  type="number"
                  min={1}
                  max={25}
                  value={resultsPerSearch}
                  onChange={(e) => setResultsPerSearch(Number(e.target.value) || 5)}
                  className="w-16 rounded border border-stone-300 px-2 py-1 text-right text-xs"
                />
              </div>
            </div>
          </PipelineCard>

          <PipelineCard
            step="2"
            title="Enrich Metadata"
            description="Looks up papers missing abstracts by DOI via Crossref and OpenAlex to backfill metadata."
            icon={<Sparkles className="h-4 w-4" />}
            running={runningStage === 'enrich'}
            queuing={queuingStage === 'enrich'}
            disabled={runningStage !== null || loadingState}
            actionLabel="Run Enricher"
            onRun={() => void runStage('enrich')}
            onQueueJob={() => void queueBackgroundJob('enrich')}
          />

          <PipelineCard
            step="3"
            title="Recover Abstracts"
            description="Strict title, DOI, and publication-year matching (min 80 chars) to recover missing abstracts."
            icon={<FileSearch className="h-4 w-4" />}
            running={runningStage === 'recover'}
            queuing={queuingStage === 'recover'}
            disabled={runningStage !== null || loadingState}
            actionLabel="Recover Abstracts"
            onRun={() => void runStage('recover')}
            onQueueJob={() => void queueBackgroundJob('recover')}
          />

          <PipelineCard
            step="4"
            title="Evaluate Papers"
            description={`Rule-based scoring (0–100) for ${activeProfile?.displayName ?? 'Procrastination'} signals and related concepts.`}
            icon={<ClipboardCheck className="h-4 w-4" />}
            running={runningStage === 'evaluate'}
            queuing={queuingStage === 'evaluate'}
            disabled={runningStage !== null || loadingState}
            actionLabel="Evaluate Papers"
            onRun={() => void runStage('evaluate')}
            onQueueJob={() => void queueBackgroundJob('evaluate')}
          >
            <label className="mt-3 flex items-center gap-2 text-xs text-stone-700">
              <input
                type="checkbox"
                checked={reevaluateAll}
                onChange={(e) => setReevaluateAll(e.target.checked)}
                className="rounded border-stone-300"
              />
              Re-evaluate already scored papers
            </label>
          </PipelineCard>
        </section>

        {/* Background Jobs Monitor */}
        <section className="rounded-lg border border-stone-200 bg-white">
          <div className="flex flex-col gap-2 border-b border-stone-200 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-2">
              <Activity className="h-4 w-4 text-stone-600" />
              <h2 className="text-sm font-semibold text-stone-900">Background Jobs</h2>
              <span className="text-xs text-stone-500">
                In-memory queue (cleared on server restart)
              </span>
            </div>

            <div className="flex items-center gap-2">
              {hasActiveJobs && (
                <span className="inline-flex items-center gap-1 text-xs font-medium text-blue-700">
                  <Loader2 className="h-3 w-3 animate-spin" />
                  Polling active jobs
                </span>
              )}
              <button
                type="button"
                onClick={() => void loadJobs(false)}
                disabled={loadingJobs}
                className="inline-flex items-center gap-1 rounded border border-stone-300 px-2.5 py-1 text-xs font-medium text-stone-700 hover:bg-stone-100 disabled:opacity-50"
              >
                <RefreshCw className={`h-3 w-3 ${loadingJobs ? 'animate-spin' : ''}`} />
                Refresh
              </button>
            </div>
          </div>

          {jobs.length === 0 ? (
            <div className="px-4 py-6 text-center text-xs text-stone-500">
              No background jobs queued yet. Use &ldquo;Queue Async Job&rdquo; on any pipeline stage above.
            </div>
          ) : (
            <ul className="divide-y divide-stone-200">
              {jobs.map((job) => (
                <li key={job.id} className="px-4 py-3">
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        title={job.id}
                        className="rounded bg-stone-100 px-1.5 py-0.5 font-mono text-[11px] font-medium text-stone-700"
                      >
                        #{job.id.slice(0, 8)}
                      </span>
                      <span className="text-xs font-semibold uppercase tracking-wide text-stone-900">
                        {job.operation}
                      </span>
                      <span className="rounded bg-stone-100 px-1.5 py-0.5 text-[11px] text-stone-700">
                        {job.profileId}
                      </span>
                      {job.evaluatorVersion && (
                        <span className="rounded bg-stone-100 px-1.5 py-0.5 font-mono text-[10px] text-stone-600">
                          {job.evaluatorVersion}
                        </span>
                      )}
                      <JobStatusBadge status={job.status} />
                      <span
                        className={`rounded px-1.5 py-0.5 font-mono text-[10px] ${
                          job.lockStatus === 'held'
                            ? 'bg-amber-50 text-amber-800 border border-amber-200'
                            : 'bg-stone-50 text-stone-500 border border-stone-200'
                        }`}
                      >
                        lock: {job.lockStatus}
                      </span>
                      {(job.retryCount > 0 || job.nextRetryAt) && (
                        <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[11px] font-medium text-amber-900">
                          Retries: {job.retryCount}/{job.maxRetries}
                        </span>
                      )}
                      {job.recoveredAt && (
                        <span className="rounded bg-red-100 px-1.5 py-0.5 text-[11px] font-medium text-red-800">
                          Recovered (stale)
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-3 text-[11px] text-stone-500">
                      <span>{job.progress.percent}%</span>
                      {job.nextRetryAt && (
                        <span className="text-amber-700">
                          Next retry {new Date(job.nextRetryAt).toLocaleTimeString()}
                        </span>
                      )}
                      <span>Created {new Date(job.createdAt).toLocaleTimeString()}</span>
                    </div>
                  </div>

                  <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-stone-100">
                    <div
                      className={`h-full transition-all duration-300 ${
                        job.status === 'failed'
                          ? 'bg-red-500'
                          : job.status === 'completed'
                            ? 'bg-emerald-600'
                            : 'bg-stone-800'
                      }`}
                      style={{ width: `${job.progress.percent}%` }}
                    />
                  </div>

                  <div className="mt-1.5 flex flex-col gap-1 text-xs text-stone-600 sm:flex-row sm:items-center sm:justify-between">
                    <span>
                      <span className="font-medium text-stone-700">{job.progress.stage}:</span>{' '}
                      {job.progress.message}
                    </span>
                    {job.resultSummary && (
                      <span className="font-mono text-[11px] text-stone-500">
                        {formatJobSummary(job.operation, job.resultSummary)}
                      </span>
                    )}
                  </div>

                  {(job.error || job.lastError) && (
                    <p
                      className={`mt-1.5 rounded border px-2.5 py-1.5 text-xs ${
                        job.status === 'failed'
                          ? 'border-red-200 bg-red-50 text-red-700'
                          : 'border-amber-200 bg-amber-50 text-amber-800'
                      }`}
                    >
                      {job.error
                        ? job.error
                        : `Last transient error (retrying): ${job.lastError}`}
                    </p>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>

        {/* Papers List */}
        <section className="rounded-lg border border-stone-200 bg-white">
          <div className="flex flex-col gap-3 border-b border-stone-200 p-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  ['all', 'All'],
                  ['relevant', 'Relevant'],
                  ['uncertain', 'Uncertain'],
                  ['irrelevant', 'Irrelevant'],
                  ['pending', 'Pending'],
                  ['missing_abstract', 'Missing Abstract'],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setFilterStatus(key)}
                  className={`rounded-md px-3 py-1.5 text-xs font-medium transition ${
                    filterStatus === key
                      ? 'bg-stone-900 text-white'
                      : 'bg-stone-100 text-stone-700 hover:bg-stone-200'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="relative w-full sm:w-64">
              <Search className="pointer-events-none absolute top-2.5 left-2.5 h-4 w-4 text-stone-400" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Filter by title, author, DOI..."
                className="w-full rounded-md border border-stone-300 py-1.5 pr-3 pl-8 text-sm text-stone-900 placeholder:text-stone-400 focus:border-stone-700 focus:outline-none"
              />
            </div>
          </div>

          {loadingState ? (
            <div className="flex items-center justify-center py-12 text-sm text-stone-500">
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              Loading research papers...
            </div>
          ) : filteredPapers.length === 0 ? (
            <div className="py-12 text-center text-sm text-stone-500">
              No papers match the current filter. Run Collect Research to gather academic works.
            </div>
          ) : (
            <ul className="divide-y divide-stone-200">
              {filteredPapers.map((paper) => {
                const isExpanded = expandedPaperId === paper.id;
                const evalInfo = paper.evaluation;
                return (
                  <li key={paper.id} className="p-4 transition hover:bg-stone-50/70">
                    <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <StatusBadge status={evalInfo.screening_status} />
                          {evalInfo.relevance_score !== null && (
                            <span className="text-xs font-semibold text-stone-700">
                              Score: {evalInfo.relevance_score}/100
                            </span>
                          )}
                          {evalInfo.evaluator_version && (
                            <span className="rounded bg-stone-100 px-1.5 py-0.5 font-mono text-[10px] text-stone-600">
                              {evalInfo.evaluator_version}
                            </span>
                          )}
                          {paper.publication_year && (
                            <span className="text-xs text-stone-500">{paper.publication_year}</span>
                          )}
                          {paper.publication_name && (
                            <span className="truncate text-xs text-stone-500">
                              • {paper.publication_name}
                            </span>
                          )}
                        </div>

                        <h3 className="mt-1.5 text-sm font-semibold text-stone-900">
                          {paper.title}
                        </h3>

                        {paper.authors?.length > 0 && (
                          <p className="mt-1 text-xs text-stone-600">
                            {paper.authors.slice(0, 6).join(', ')}
                            {paper.authors.length > 6 ? ` +${paper.authors.length - 6} more` : ''}
                          </p>
                        )}

                        {evalInfo.screening_reason && (
                          <p className="mt-2 text-xs text-stone-600">
                            <span className="font-medium text-stone-800">Screening note: </span>
                            {evalInfo.screening_reason}
                          </p>
                        )}
                      </div>

                      <div className="flex shrink-0 items-center gap-2">
                        {paper.source_url && (
                          <a
                            href={paper.source_url}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 rounded border border-stone-300 px-2.5 py-1 text-xs font-medium text-stone-700 hover:bg-stone-100"
                          >
                            Source
                            <ExternalLink className="h-3 w-3" />
                          </a>
                        )}
                        <button
                          type="button"
                          onClick={() => setExpandedPaperId(isExpanded ? null : paper.id)}
                          className="rounded border border-stone-300 px-2.5 py-1 text-xs font-medium text-stone-700 hover:bg-stone-100"
                        >
                          {isExpanded ? 'Hide Abstract' : paper.abstract ? 'Read Abstract' : 'No Abstract'}
                        </button>
                      </div>
                    </div>

                    {isExpanded && (
                      <div className="mt-3 rounded-md border border-stone-200 bg-stone-50 p-3 text-xs leading-relaxed text-stone-700">
                        {paper.abstract ? (
                          <p>{paper.abstract}</p>
                        ) : (
                          <p className="italic text-stone-500">
                            No abstract currently stored. Try running Enrich Metadata or Recover Abstracts.
                          </p>
                        )}
                        {paper.doi && (
                          <p className="mt-2 font-mono text-[11px] text-stone-500">
                            DOI: {paper.doi}
                          </p>
                        )}
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </main>
    </div>
  );
}

function MetricBox({
  label,
  value,
  tone = 'default',
}: {
  label: string;
  value: number;
  tone?: 'default' | 'emerald' | 'amber' | 'stone' | 'blue';
}) {
  const colors = {
    default: 'text-stone-900',
    emerald: 'text-emerald-700',
    amber: 'text-amber-700',
    stone: 'text-stone-500',
    blue: 'text-blue-700',
  };
  return (
    <div className="rounded-md border border-stone-200 bg-stone-50 px-3 py-2 text-center">
      <div className={`text-lg font-semibold ${colors[tone]}`}>{value}</div>
      <div className="text-[11px] font-medium text-stone-500">{label}</div>
    </div>
  );
}

function PipelineCard({
  step,
  title,
  description,
  icon,
  running,
  queuing,
  disabled,
  actionLabel,
  onRun,
  onQueueJob,
  children,
}: {
  step: string;
  title: string;
  description: string;
  icon: React.ReactNode;
  running: boolean;
  queuing: boolean;
  disabled: boolean;
  actionLabel: string;
  onRun: () => void;
  onQueueJob: () => void;
  children?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col justify-between rounded-lg border border-stone-200 bg-white p-4">
      <div>
        <div className="flex items-center gap-2 text-xs font-semibold text-stone-500 uppercase">
          <span className="inline-flex h-5 w-5 items-center justify-center rounded bg-stone-100 text-stone-800">
            {step}
          </span>
          {icon}
          <span>Stage {step}</span>
        </div>
        <h2 className="mt-2 text-sm font-semibold text-stone-900">{title}</h2>
        <p className="mt-1 text-xs leading-relaxed text-stone-600">{description}</p>
        {children}
      </div>

      <div className="mt-4 space-y-2">
        <button
          type="button"
          onClick={onRun}
          disabled={disabled}
          className="inline-flex w-full items-center justify-center gap-2 rounded-md bg-stone-900 px-3 py-2 text-xs font-medium text-white hover:bg-stone-800 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {running ? (
            <>
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              Running...
            </>
          ) : (
            <>
              <FlaskConical className="h-3.5 w-3.5" />
              {actionLabel}
            </>
          )}
        </button>

        <button
          type="button"
          onClick={onQueueJob}
          disabled={queuing}
          className="inline-flex w-full items-center justify-center gap-1.5 rounded-md border border-stone-300 bg-white px-3 py-1.5 text-xs font-medium text-stone-700 hover:bg-stone-50 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {queuing ? (
            <>
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              Queuing...
            </>
          ) : (
            <>
              <Clock className="h-3.5 w-3.5" />
              Queue Async Job
            </>
          )}
        </button>
      </div>
    </div>
  );
}

function formatJobSummary(operation: PipelineStage, summary: Record<string, unknown>): string {
  if (operation === 'collect') {
    return `Saved ${summary.totalSaved ?? 0} (OA ${summary.openalexSaved ?? 0}, CR ${summary.crossrefSaved ?? 0})`;
  }
  if (operation === 'enrich') {
    return `Enriched ${summary.enriched ?? 0}/${summary.totalMissing ?? 0} (${summary.noDoi ?? 0} no DOI)`;
  }
  if (operation === 'recover') {
    return `Recovered ${summary.recovered ?? 0}/${summary.missingFound ?? 0}`;
  }
  return `Scored ${summary.newEvaluations ?? 0} (R:${summary.relevant ?? 0} U:${summary.uncertain ?? 0} I:${summary.irrelevant ?? 0})`;
}

function JobStatusBadge({ status }: { status: JobStatus }) {
  if (status === 'completed') {
    return (
      <span className="inline-flex items-center gap-1 rounded bg-emerald-100 px-2 py-0.5 text-[11px] font-medium text-emerald-800">
        <CheckCircle2 className="h-3 w-3" />
        Completed
      </span>
    );
  }
  if (status === 'running') {
    return (
      <span className="inline-flex items-center gap-1 rounded bg-blue-100 px-2 py-0.5 text-[11px] font-medium text-blue-800">
        <Loader2 className="h-3 w-3 animate-spin" />
        Running
      </span>
    );
  }
  if (status === 'failed') {
    return (
      <span className="inline-flex items-center gap-1 rounded bg-red-100 px-2 py-0.5 text-[11px] font-medium text-red-800">
        <XCircle className="h-3 w-3" />
        Failed
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded bg-amber-100 px-2 py-0.5 text-[11px] font-medium text-amber-800">
      <Clock className="h-3 w-3" />
      Queued
    </span>
  );
}

function StatusBadge({ status }: { status: ScreeningStatus }) {
  if (status === 'relevant') {
    return (
      <span className="inline-flex items-center gap-1 rounded bg-emerald-100 px-2 py-0.5 text-[11px] font-medium text-emerald-800">
        <CheckCircle2 className="h-3 w-3" />
        Relevant
      </span>
    );
  }
  if (status === 'uncertain') {
    return (
      <span className="inline-flex items-center gap-1 rounded bg-amber-100 px-2 py-0.5 text-[11px] font-medium text-amber-800">
        <HelpCircle className="h-3 w-3" />
        Uncertain
      </span>
    );
  }
  if (status === 'irrelevant') {
    return (
      <span className="inline-flex items-center gap-1 rounded bg-stone-200 px-2 py-0.5 text-[11px] font-medium text-stone-700">
        <XCircle className="h-3 w-3" />
        Irrelevant
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded bg-blue-100 px-2 py-0.5 text-[11px] font-medium text-blue-800">
      Pending
    </span>
  );
}
