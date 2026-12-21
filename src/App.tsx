import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  BarChart3,
  BookOpen,
  CheckCircle2,
  Clapperboard,
  ClipboardCheck,
  Clock,
  ExternalLink,
  FileSearch,
  FlaskConical,
  HelpCircle,
  Loader2,
  Lock,
  LogIn,
  LogOut,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Sparkles,
  UserCheck,
  Users,
  XCircle,
} from 'lucide-react';
import { DossierPanel } from './components/DossierPanel';
import { StoryStudioPanel } from './components/StoryStudioPanel';
import { ProductionStudioPanel } from './components/ProductionStudioPanel';
import { OperationsAnalyticsPanel } from './components/OperationsAnalyticsPanel';

type ScreeningStatus = 'pending' | 'relevant' | 'uncertain' | 'irrelevant';
type UserRole = 'ADMIN' | 'RESEARCHER' | 'VIEWER';
type WorkspaceTab = 'research' | 'stories' | 'production' | 'ops';

type Permission =
  | 'research:read'
  | 'research:write'
  | 'research:run'
  | 'jobs:read'
  | 'jobs:create'
  | 'stories:read'
  | 'stories:write'
  | 'stories:approve'
  | 'production:read'
  | 'production:write'
  | 'production:approve'
  | 'publishing:publish'
  | 'analytics:read'
  | 'analytics:write'
  | 'schedules:manage'
  | 'admin:read'
  | 'admin:users:manage';

interface AuthenticatedUser {
  id: string;
  email: string;
  displayName: string;
  role: UserRole;
  provider: string;
}

interface TestIdentityDescriptor {
  id: string;
  email: string;
  displayName: string;
  role: UserRole;
  description: string;
}

interface AuthSessionState {
  authenticated: boolean;
  provider: string;
  isDevelopmentMock: boolean;
  user: AuthenticatedUser | null;
  permissions: Permission[];
  expiresAt?: string | null;
  availableTestIdentities?: TestIdentityDescriptor[];
}

interface AdminUsersResponse {
  provider: string;
  isDevelopmentMock: boolean;
  rolePermissions: Record<UserRole, Permission[]>;
  users: AuthenticatedUser[];
}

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

interface ResearchSourceSummary {
  id: string;
  content_id: string;
  source_provider: 'openalex' | 'crossref';
  doi: string | null;
  title: string;
  source_url: string;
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
  sources?: ResearchSourceSummary[];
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
  createdBy?: { userId: string; role: UserRole } | null;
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
  // Keep bearer token strictly in JS/React memory (never localStorage/sessionStorage)
  const [authToken, setAuthToken] = useState<string | null>(null);
  const authTokenRef = useRef<string | null>(null);
  const [session, setSession] = useState<AuthSessionState | null>(null);
  const [loadingSession, setLoadingSession] = useState<boolean>(true);
  const [loggingInId, setLoggingInId] = useState<string | null>(null);
  const [authNotice, setAuthNotice] = useState<string | null>(null);

  const [adminUsers, setAdminUsers] = useState<AuthenticatedUser[]>([]);
  const [rolePermissions, setRolePermissions] = useState<Record<UserRole, Permission[]> | null>(
    null,
  );
  const [loadingAdmin, setLoadingAdmin] = useState<boolean>(false);
  const [updatingRoleUserId, setUpdatingRoleUserId] = useState<string | null>(null);

  const [state, setState] = useState<AppState | null>(null);
  const [selectedContentId, setSelectedContentId] = useState<string>('');
  const [loadingState, setLoadingState] = useState<boolean>(false);
  const [runningStage, setRunningStage] = useState<PipelineStage | null>(null);
  const [stageSummary, setStageSummary] = useState<string | null>(null);
  const [stageSummaryTone, setStageSummaryTone] = useState<'success' | 'warning'>('success');
  const [stageWarnings, setStageWarnings] = useState<string[]>([]);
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
  const [workspaceTab, setWorkspaceTab] = useState<WorkspaceTab>('research');
  const [opsRefreshSignal, setOpsRefreshSignal] = useState<number>(0);

  const clearAuthenticatedSession = useCallback((notice?: string) => {
    authTokenRef.current = null;
    setAuthToken(null);
    setSession((prev) =>
      prev
        ? {
            ...prev,
            authenticated: false,
            user: null,
            permissions: [],
            expiresAt: null,
          }
        : null,
    );
    setState(null);
    setJobs([]);
    setAdminUsers([]);
    activeJobIdsRef.current.clear();
    setStageSummary(null);
    setStageSummaryTone('success');
    setStageWarnings([]);
    setErrorMessage(null);
    if (notice) {
      setAuthNotice(notice);
    }
  }, []);

  const apiFetch = useCallback(
    async (input: string, init?: RequestInit): Promise<Response> => {
      const headers = new Headers(init?.headers ?? {});
      const token = authTokenRef.current;
      if (token) {
        headers.set('Authorization', `Bearer ${token}`);
      }
      const response = await fetch(input, {
        ...init,
        headers,
      });
      if (response.status === 401 && token) {
        clearAuthenticatedSession(
          'Your staging session expired or is no longer valid. Please sign in again.',
        );
      }
      return response;
    },
    [clearAuthenticatedSession],
  );

  const loadSession = useCallback(async () => {
    setLoadingSession(true);
    try {
      const response = await apiFetch('/api/auth/session');
      const data: AuthSessionState & { error?: string } = await response.json();
      if (!response.ok) {
        clearAuthenticatedSession(data.error || 'Authentication session is invalid.');
        return;
      }
      setSession(data);
    } catch (err) {
      setAuthNotice(err instanceof Error ? err.message : 'Unable to check authentication session.');
    } finally {
      setLoadingSession(false);
    }
  }, [apiFetch, clearAuthenticatedSession]);

  useEffect(() => {
    void loadSession();
  }, [loadSession]);

  const hasPermission = useCallback(
    (permission: Permission): boolean =>
      Boolean(session?.authenticated && session.permissions.includes(permission)),
    [session],
  );

  const canWriteResearch = hasPermission('research:write');
  const canRunResearch = hasPermission('research:run');
  const canCreateJobs = hasPermission('jobs:create');
  const canWriteStories = hasPermission('stories:write');
  const canApproveStories = hasPermission('stories:approve');
  const canWriteProduction = hasPermission('production:write');
  const canApproveProduction = hasPermission('production:approve');
  const canPublish = hasPermission('publishing:publish');
  const canWriteAnalytics = hasPermission('analytics:write');
  const canManageSchedules = hasPermission('schedules:manage');
  const canManageAdmin = hasPermission('admin:users:manage');
  const isViewerOnly = Boolean(session?.authenticated && session.user?.role === 'VIEWER');

  const loadState = useCallback(
    async (contentId?: string) => {
      if (!authTokenRef.current) return;
      setLoadingState(true);
      setErrorMessage(null);
      try {
        const qs = contentId ? `?contentId=${encodeURIComponent(contentId)}` : '';
        const response = await apiFetch(`/api/state${qs}`);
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
    },
    [apiFetch],
  );

  const loadJobs = useCallback(
    async (silent = false) => {
      if (!authTokenRef.current) return;
      if (!silent) setLoadingJobs(true);
      try {
        const response = await apiFetch('/api/jobs?limit=20');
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
    },
    [apiFetch, loadState, selectedContentId],
  );

  const loadAdminUsers = useCallback(async () => {
    if (!authTokenRef.current) return;
    setLoadingAdmin(true);
    try {
      const response = await apiFetch('/api/admin/users');
      const data: AdminUsersResponse & { error?: string } = await response.json();
      if (!response.ok) {
        throw new Error(data.error || 'Unable to load administration users.');
      }
      setAdminUsers(Array.isArray(data.users) ? data.users : []);
      setRolePermissions(data.rolePermissions ?? null);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to load administration users.');
    } finally {
      setLoadingAdmin(false);
    }
  }, [apiFetch]);

  useEffect(() => {
    if (!session?.authenticated || !authToken) return;
    void loadState();
    void loadJobs();
    if (session.permissions.includes('admin:read')) {
      void loadAdminUsers();
    } else {
      setAdminUsers([]);
    }
  }, [session?.authenticated, session?.permissions, authToken, loadState, loadJobs, loadAdminUsers]);

  const hasActiveJobs = useMemo(
    () => Boolean(session?.authenticated) && jobs.some((j) => j.status === 'queued' || j.status === 'running'),
    [jobs, session?.authenticated],
  );

  useEffect(() => {
    if (!hasActiveJobs) return;
    const timer = setInterval(() => {
      void loadJobs(true);
    }, 1000);
    return () => clearInterval(timer);
  }, [hasActiveJobs, loadJobs]);

  async function handleDevLogin(identityId: string) {
    setLoggingInId(identityId);
    setAuthNotice(null);
    setErrorMessage(null);
    try {
      const response = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ identityId }),
      });
      const data = await response.json();
      if (!response.ok || !data.token) {
        throw new Error(data.error || 'Failed to sign in with development test identity.');
      }
      authTokenRef.current = data.token;
      setAuthToken(data.token);
      setSession((prev) => ({
        authenticated: true,
        provider: data.provider,
        isDevelopmentMock: Boolean(data.isDevelopmentMock),
        user: data.user,
        permissions: Array.isArray(data.permissions) ? data.permissions : [],
        expiresAt: data.expiresAt ?? null,
        availableTestIdentities: prev?.availableTestIdentities,
      }));
    } catch (err) {
      setAuthNotice(err instanceof Error ? err.message : 'Development sign-in failed.');
    } finally {
      setLoggingInId(null);
    }
  }

  async function handleLogout() {
    const token = authTokenRef.current;
    try {
      if (token) {
        await fetch('/api/auth/logout', {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
        });
      }
    } finally {
      clearAuthenticatedSession('Signed out of the staging session.');
      void loadSession();
    }
  }

  async function handleRoleChange(userId: string, nextRole: UserRole) {
    setUpdatingRoleUserId(userId);
    setErrorMessage(null);
    setStageSummary(null);
    try {
      const response = await apiFetch(`/api/admin/users/${encodeURIComponent(userId)}/role`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ role: nextRole }),
      });
      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.error || 'Failed to update user role.');
      }
      setAdminUsers((prev) => prev.map((u) => (u.id === userId ? data.user : u)));
      setStageSummary(`Updated ${data.user.displayName} role to ${data.user.role}.`);
      await loadSession();
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to update user role.');
    } finally {
      setUpdatingRoleUserId(null);
    }
  }

  const activeTopic = useMemo(
    () => state?.queue.find((q) => q.id === selectedContentId) ?? state?.queue[0] ?? null,
    [state, selectedContentId],
  );

  const metrics = useMemo(() => {
    const papers = state?.papers ?? [];
    const sources = state?.sources ?? [];
    const missingAbstract = papers.filter((p) => !p.abstract?.trim()).length;
    const relevant = papers.filter((p) => p.evaluation.screening_status === 'relevant').length;
    const uncertain = papers.filter((p) => p.evaluation.screening_status === 'uncertain').length;
    const irrelevant = papers.filter((p) => p.evaluation.screening_status === 'irrelevant').length;
    const pending = papers.filter((p) => p.evaluation.screening_status === 'pending').length;
    return {
      sources: sources.length,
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
    if (!canWriteResearch) {
      setErrorMessage('Forbidden: your current role does not allow queueing research topics.');
      return;
    }
    const trimmed = newTopic.trim();
    if (!trimmed) return;
    setAddingTopic(true);
    setErrorMessage(null);
    try {
      const response = await apiFetch('/api/queue', {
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
    if (!canRunResearch) {
      setErrorMessage('Forbidden: your current role does not allow executing research pipelines.');
      return;
    }
    setRunningStage(stage);
    setErrorMessage(null);
    setStageSummary(null);
    setStageSummaryTone('success');
    setStageWarnings([]);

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

      const response = await apiFetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.error || 'Pipeline stage failed.');
      }

      if (stage === 'collect') {
        const warnings: string[] = Array.isArray(data.providerErrors)
          ? data.providerErrors.map(String)
          : [];
        const skippedDupes = Number(data.skippedDuplicates ?? 0);
        setStageWarnings(warnings);
        setStageSummaryTone(warnings.length > 0 ? 'warning' : 'success');
        setStageSummary(
          `Collection ${warnings.length > 0 ? 'completed with provider warnings' : 'complete'} (${data.profileDisplayName ?? selectedProfileId}): checked ${data.openalexChecked} OpenAlex and ${data.crossrefChecked} Crossref works; saved ${data.totalSaved} new records${skippedDupes > 0 ? `, skipped ${skippedDupes} duplicate(s)` : ''}.`,
        );
      } else if (stage === 'enrich') {
        const failedCount = Number(data.failed ?? 0);
        setStageSummaryTone(failedCount > 0 ? 'warning' : 'success');
        setStageSummary(
          `Enrichment complete: ${data.enriched} enriched, ${failedCount} unavailable, ${data.noDoi} without DOI (out of ${data.totalMissing} missing).`,
        );
      } else if (stage === 'recover') {
        const failedCount = Number(data.failed ?? 0);
        setStageSummaryTone(failedCount > 0 ? 'warning' : 'success');
        setStageSummary(
          `Abstract recovery complete: ${data.recovered} recovered, ${failedCount} unrecovered out of ${data.missingFound} missing.`,
        );
      } else if (stage === 'evaluate') {
        const preserved = Number(data.preservedHistorical ?? 0);
        setStageSummaryTone('success');
        setStageSummary(
          `Evaluation complete (${data.evaluatorVersion ?? 'rule-based-v1'} / ${data.profileId ?? selectedProfileId}): ${data.newEvaluations} scored (${data.relevant} relevant, ${data.uncertain} uncertain, ${data.irrelevant} irrelevant, ${data.skipped} skipped${preserved > 0 ? `, ${preserved} historical v1 preserved` : ''}).`,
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
    if (!canCreateJobs) {
      setErrorMessage('Forbidden: your current role does not allow queueing background jobs.');
      return;
    }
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

      const response = await apiFetch('/api/jobs', {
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

  if (loadingSession && !session) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-stone-50 text-stone-700">
        <Loader2 className="mr-2 h-5 w-5 animate-spin" />
        <span className="text-sm font-medium">Checking staging authentication session...</span>
      </div>
    );
  }

  if (!session?.authenticated || !session.user) {
    const identities = session?.availableTestIdentities ?? [];
    return (
      <div className="min-h-screen bg-stone-50 px-6 py-12 text-stone-900">
        <div className="mx-auto max-w-2xl space-y-6">
          <div className="rounded-lg border border-stone-200 bg-white p-6 shadow-sm">
            <div className="flex items-start justify-between gap-4">
              <div>
                <h1 className="text-2xl font-semibold tracking-tight text-stone-900">
                  Behind Our Behaviour
                </h1>
                <p className="mt-1 text-sm text-stone-600">
                  Staging Research Workspace — Sign in required to access research data and pipelines.
                </p>
              </div>
              <span className="inline-flex shrink-0 items-center gap-1 rounded border border-amber-300 bg-amber-50 px-2.5 py-1 text-xs font-semibold text-amber-900">
                <AlertTriangle className="h-3.5 w-3.5" />
                Dev / Test Only
              </span>
            </div>

            <div className="mt-4 rounded-md border border-amber-200 bg-amber-50/70 px-4 py-3 text-xs leading-relaxed text-amber-950">
              <strong>Development-Only Test Authentication (Not for Production):</strong> This
              staging environment uses an isolated in-memory mock provider with ephemeral signed
              session tokens held only in browser memory. Select a test role below to verify RBAC
              behaviour.
            </div>

            {authNotice && (
              <div className="mt-4 rounded-md border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800">
                {authNotice}
              </div>
            )}

            <div className="mt-6 space-y-3">
              <h2 className="text-xs font-semibold tracking-wide text-stone-500 uppercase">
                Select Development Test Identity
              </h2>
              {identities.length === 0 ? (
                <div className="rounded-md border border-stone-200 bg-stone-50 p-4 text-xs text-stone-600">
                  No development test identities are exposed by this provider.
                </div>
              ) : (
                <div className="grid gap-3">
                  {identities.map((identity) => (
                    <div
                      key={identity.id}
                      className="flex flex-col justify-between gap-3 rounded-lg border border-stone-200 bg-stone-50/70 p-4 sm:flex-row sm:items-center"
                    >
                      <div className="space-y-1">
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-semibold text-stone-900">
                            {identity.displayName}
                          </span>
                          <RoleBadge role={identity.role} />
                        </div>
                        <p className="font-mono text-[11px] text-stone-500">{identity.email}</p>
                        <p className="text-xs text-stone-600">{identity.description}</p>
                      </div>

                      <button
                        type="button"
                        onClick={() => void handleDevLogin(identity.id)}
                        disabled={loggingInId !== null}
                        className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-md bg-stone-900 px-3.5 py-2 text-xs font-medium text-white hover:bg-stone-800 disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        {loggingInId === identity.id ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <LogIn className="h-3.5 w-3.5" />
                        )}
                        Sign In as {identity.role}
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    );
  }

  const currentUser = session.user;

  return (
    <div className="min-h-screen bg-stone-50 text-stone-900">
      <header className="border-b border-stone-200 bg-white">
        <div className="mx-auto flex max-w-6xl flex-col gap-4 px-6 py-5">
          <div className="flex flex-col gap-3 border-b border-stone-100 pb-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h1 className="text-2xl font-semibold tracking-tight text-stone-900">
                Behind Our Behaviour
              </h1>
              <p className="mt-0.5 text-sm text-stone-600">
                AI storytelling production studio — mystery, suspense, drama, thrillers, documented real stories, and original fiction
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <div className="flex items-center gap-2 rounded-md border border-stone-200 bg-stone-50 px-3 py-1.5 text-xs">
                <UserCheck className="h-3.5 w-3.5 text-stone-600" />
                <div className="leading-tight">
                  <div className="font-semibold text-stone-900">{currentUser.displayName}</div>
                  <div className="font-mono text-[10px] text-stone-500">{currentUser.email}</div>
                </div>
                <RoleBadge role={currentUser.role} />
                {session.isDevelopmentMock && (
                  <span className="rounded border border-amber-300 bg-amber-50 px-1.5 py-0.5 text-[10px] font-medium text-amber-900">
                    Dev Mock
                  </span>
                )}
              </div>

              <button
                type="button"
                onClick={() => void handleLogout()}
                className="inline-flex items-center gap-1.5 rounded-md border border-stone-300 bg-white px-3 py-1.5 text-xs font-medium text-stone-700 hover:bg-stone-100"
              >
                <LogOut className="h-3.5 w-3.5" />
                Sign Out
              </button>
            </div>
          </div>

          <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
            {isViewerOnly ? (
              <div className="inline-flex items-center gap-2 rounded-md border border-stone-200 bg-stone-100 px-3 py-2 text-xs text-stone-700">
                <Lock className="h-3.5 w-3.5 text-stone-600" />
                <span>
                  <strong>Read-Only Viewer Mode:</strong> Topic creation, synchronous pipeline runs,
                  and job queueing are disabled for the VIEWER role.
                </span>
              </div>
            ) : (
              <form onSubmit={handleAddTopic} className="flex w-full max-w-md items-center gap-2">
                <input
                  type="text"
                  value={newTopic}
                  onChange={(e) => setNewTopic(e.target.value)}
                  placeholder="Queue new research topic..."
                  disabled={!canWriteResearch}
                  className="w-full rounded-md border border-stone-300 bg-white px-3 py-2 text-sm text-stone-900 placeholder:text-stone-400 focus:border-stone-700 focus:outline-none disabled:bg-stone-100"
                />
                <button
                  type="submit"
                  disabled={!canWriteResearch || addingTopic || !newTopic.trim()}
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-md bg-stone-900 px-3.5 py-2 text-sm font-medium text-white hover:bg-stone-800 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {addingTopic ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Plus className="h-4 w-4" />
                  )}
                  Queue Topic
                </button>
              </form>
            )}
          </div>

          <nav
            aria-label="Studio workspace navigation"
            className="-mx-6 flex overflow-x-auto border-t border-stone-100 px-6 pt-2"
          >
            {(
              [
                { id: 'research', label: '1–2. Research & Dossiers', icon: <BookOpen className="h-3.5 w-3.5" /> },
                { id: 'stories', label: '3. Story Studio', icon: <Sparkles className="h-3.5 w-3.5" /> },
                { id: 'production', label: '4–10. Production Studio', icon: <Clapperboard className="h-3.5 w-3.5" /> },
                { id: 'ops', label: '11–12. Analytics & Ops', icon: <BarChart3 className="h-3.5 w-3.5" /> },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setWorkspaceTab(tab.id)}
                className={`inline-flex shrink-0 items-center gap-1.5 border-b-2 px-3.5 py-2.5 text-xs font-medium transition ${
                  workspaceTab === tab.id
                    ? 'border-stone-900 text-stone-900'
                    : 'border-transparent text-stone-500 hover:text-stone-800'
                }`}
              >
                {tab.icon}
                {tab.label}
              </button>
            ))}
          </nav>
        </div>
      </header>

      <main className="mx-auto max-w-6xl space-y-6 px-6 py-6">
        {errorMessage && (
          <div className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
            {errorMessage}
          </div>
        )}

        {stageSummary && (
          <div
            className={`rounded-md border px-4 py-3 text-sm ${
              stageSummaryTone === 'warning'
                ? 'border-amber-300 bg-amber-50 text-amber-950'
                : 'border-emerald-200 bg-emerald-50 text-emerald-900'
            }`}
          >
            <div className="flex items-start gap-2">
              {stageSummaryTone === 'warning' ? (
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
              ) : (
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700" />
              )}
              <div className="space-y-1">
                <p>{stageSummary}</p>
                {stageWarnings.length > 0 && (
                  <ul className="list-disc pl-5 text-xs text-amber-900">
                    {stageWarnings.map((warning, idx) => (
                      <li key={idx}>{warning}</li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          </div>
        )}

        {workspaceTab === 'research' && (
          <>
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
                    const nextProfileId =
                      nextItem?.topic_profile_id ||
                      state?.defaultTopicProfileId ||
                      'procrastination';
                    handleProfileChange(nextProfileId);
                    void loadState(id);
                  }}
                  className="mt-1.5 w-full rounded-md border border-stone-300 bg-white px-3 py-2 text-sm font-medium text-stone-900 focus:border-stone-700 focus:outline-none"
                >
                  {(state?.queue ?? []).map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.topic} [{item.topic_profile_id || 'procrastination'}] ({item.status})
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
                    disabled={isViewerOnly}
                    className="mt-1.5 w-full rounded-md border border-stone-300 bg-white px-3 py-2 text-sm font-medium text-stone-900 focus:border-stone-700 focus:outline-none disabled:bg-stone-100"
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

            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-7">
              <MetricBox label="Sources" value={metrics.sources} />
              <MetricBox label="Papers" value={metrics.total} />
              <MetricBox label="Missing Abs" value={metrics.missingAbstract} />
              <MetricBox label="Relevant" value={metrics.relevant} tone="emerald" />
              <MetricBox label="Uncertain" value={metrics.uncertain} tone="amber" />
              <MetricBox label="Irrelevant" value={metrics.irrelevant} tone="stone" />
              <MetricBox label="Pending" value={metrics.pending} tone="blue" />
            </div>
          </div>

          {activeTopic?.error_message && (
            <div className="mt-4 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
              <span className="font-semibold">Last topic error: </span>
              {activeTopic.error_message}
            </div>
          )}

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
            runDisabled={!canRunResearch || runningStage !== null || loadingState}
            queueDisabled={!canCreateJobs || queuingStage === 'collect' || loadingState}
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
                disabled={!canRunResearch && !canCreateJobs}
                className="w-full rounded border border-stone-300 px-2 py-1.5 text-xs text-stone-800 focus:border-stone-600 focus:outline-none disabled:bg-stone-100"
              />
              <div className="flex items-center justify-between text-xs text-stone-600">
                <span>Results / phrase:</span>
                <input
                  type="number"
                  min={1}
                  max={25}
                  value={resultsPerSearch}
                  disabled={!canRunResearch && !canCreateJobs}
                  onChange={(e) => setResultsPerSearch(Number(e.target.value) || 5)}
                  className="w-16 rounded border border-stone-300 px-2 py-1 text-right text-xs disabled:bg-stone-100"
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
            runDisabled={!canRunResearch || runningStage !== null || loadingState}
            queueDisabled={!canCreateJobs || queuingStage === 'enrich' || loadingState}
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
            runDisabled={!canRunResearch || runningStage !== null || loadingState}
            queueDisabled={!canCreateJobs || queuingStage === 'recover' || loadingState}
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
            runDisabled={!canRunResearch || runningStage !== null || loadingState}
            queueDisabled={!canCreateJobs || queuingStage === 'evaluate' || loadingState}
            actionLabel="Evaluate Papers"
            onRun={() => void runStage('evaluate')}
            onQueueJob={() => void queueBackgroundJob('evaluate')}
          >
            <label className="mt-3 flex items-center gap-2 text-xs text-stone-700">
              <input
                type="checkbox"
                checked={reevaluateAll}
                disabled={!canRunResearch && !canCreateJobs}
                onChange={(e) => setReevaluateAll(e.target.checked)}
                className="rounded border-stone-300"
              />
              Re-evaluate already scored papers
            </label>
          </PipelineCard>
        </section>

        {/* Admin Foundation Panel (ADMIN role only) */}
        {currentUser.role === 'ADMIN' && (
          <section className="rounded-lg border border-stone-200 bg-white">
            <div className="flex flex-col gap-2 border-b border-stone-200 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-center gap-2">
                <ShieldCheck className="h-4 w-4 text-stone-700" />
                <h2 className="text-sm font-semibold text-stone-900">
                  Administration Foundation
                </h2>
                <span className="rounded border border-amber-300 bg-amber-50 px-1.5 py-0.5 text-[10px] font-medium text-amber-900">
                  In-Memory Staging Registry
                </span>
              </div>

              <button
                type="button"
                onClick={() => void loadAdminUsers()}
                disabled={loadingAdmin}
                className="inline-flex items-center gap-1 rounded border border-stone-300 px-2.5 py-1 text-xs font-medium text-stone-700 hover:bg-stone-100 disabled:opacity-50"
              >
                <RefreshCw className={`h-3 w-3 ${loadingAdmin ? 'animate-spin' : ''}`} />
                Refresh Users
              </button>
            </div>

            <div className="p-4 space-y-4">
              {adminUsers.length === 0 ? (
                <div className="flex items-center gap-2 text-xs text-stone-500">
                  <Users className="h-4 w-4" />
                  <span>{loadingAdmin ? 'Loading users...' : 'No test users available.'}</span>
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-stone-200 text-stone-500 uppercase">
                        <th className="py-2 pr-4 font-semibold">Identity</th>
                        <th className="py-2 pr-4 font-semibold">Email</th>
                        <th className="py-2 pr-4 font-semibold">Assigned Role</th>
                        <th className="py-2 font-semibold">Update Role</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-stone-100">
                      {adminUsers.map((user) => {
                        const isSelf = user.id === currentUser.id;
                        return (
                          <tr key={user.id}>
                            <td className="py-2.5 pr-4 font-medium text-stone-900">
                              {user.displayName}
                              {isSelf && (
                                <span className="ml-2 text-[10px] text-stone-500">(You)</span>
                              )}
                            </td>
                            <td className="py-2.5 pr-4 font-mono text-[11px] text-stone-600">
                              {user.email}
                            </td>
                            <td className="py-2.5 pr-4">
                              <RoleBadge role={user.role} />
                            </td>
                            <td className="py-2.5">
                              <select
                                aria-label={`Role for ${user.displayName}`}
                                value={user.role}
                                disabled={!canManageAdmin || isSelf || updatingRoleUserId === user.id}
                                onChange={(e) =>
                                  void handleRoleChange(user.id, e.target.value as UserRole)
                                }
                                className="rounded border border-stone-300 bg-white px-2 py-1 text-xs font-medium text-stone-800 disabled:cursor-not-allowed disabled:bg-stone-100"
                              >
                                <option value="ADMIN">ADMIN</option>
                                <option value="RESEARCHER">RESEARCHER</option>
                                <option value="VIEWER">VIEWER</option>
                              </select>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}

              {rolePermissions && (
                <div className="grid gap-3 border-t border-stone-100 pt-3 sm:grid-cols-3">
                  {(['ADMIN', 'RESEARCHER', 'VIEWER'] as const).map((role) => (
                    <div
                      key={role}
                      className="rounded-md border border-stone-200 bg-stone-50 p-2.5 text-[11px]"
                    >
                      <div className="mb-1.5 flex items-center justify-between">
                        <RoleBadge role={role} />
                        <span className="text-stone-500">
                          {rolePermissions[role]?.length ?? 0} permissions
                        </span>
                      </div>
                      <div className="font-mono text-[10px] text-stone-600">
                        {(rolePermissions[role] ?? []).join(', ')}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </section>
        )}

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
              {canCreateJobs
                ? 'No background jobs queued yet. Use “Queue Async Job” on any pipeline stage above.'
                : 'No background jobs recorded yet.'}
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
                      {job.createdBy && (
                        <span className="rounded bg-stone-100 px-1.5 py-0.5 font-mono text-[10px] text-stone-600">
                          by {job.createdBy.userId} ({job.createdBy.role})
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

                  {Array.isArray(job.resultSummary?.providerErrors) &&
                    job.resultSummary.providerErrors.length > 0 && (
                      <div className="mt-1.5 rounded border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-xs text-amber-900">
                        <span className="font-semibold">Provider warning(s): </span>
                        {(job.resultSummary.providerErrors as string[]).join(' | ')}
                      </div>
                    )}
                </li>
              ))}
            </ul>
          )}
        </section>

        {/* Research Dossier (Stage 1G) */}
        <DossierPanel
          contentId={selectedContentId}
          profileId={selectedProfileId}
          canWrite={canWriteResearch}
          apiFetch={apiFetch}
          onNotice={(message, tone = 'success') => {
            setErrorMessage(null);
            setStageWarnings([]);
            setStageSummaryTone(tone);
            setStageSummary(message);
          }}
          onError={(message) => {
            setErrorMessage(message);
          }}
        />
          </>
        )}

        {workspaceTab === 'stories' && (
        <StoryStudioPanel
          canWrite={canWriteStories}
          canApprove={canApproveStories}
          apiFetch={apiFetch}
          onNotice={(message, tone = 'success') => {
            setErrorMessage(null);
            setStageWarnings([]);
            setStageSummaryTone(tone);
            setStageSummary(message);
          }}
          onError={(message) => {
            setErrorMessage(message);
          }}
        />
        )}

        {workspaceTab === 'production' && (
        <ProductionStudioPanel
          canWrite={canWriteProduction}
          canApprove={canApproveProduction}
          canPublish={canPublish}
          apiFetch={apiFetch}
          onNotice={(message, tone = 'success') => {
            setErrorMessage(null);
            setStageWarnings([]);
            setStageSummaryTone(tone);
            setStageSummary(message);
          }}
          onError={(message) => {
            setErrorMessage(message);
          }}
          onWorkflowQueued={() => {
            setOpsRefreshSignal((n) => n + 1);
            setWorkspaceTab('ops');
          }}
        />
        )}

        {workspaceTab === 'ops' && (
        <OperationsAnalyticsPanel
          canWriteAnalytics={canWriteAnalytics}
          canCreateJobs={canCreateJobs}
          canManageSchedules={canManageSchedules}
          apiFetch={apiFetch}
          refreshSignal={opsRefreshSignal}
          onNotice={(message, tone = 'success') => {
            setErrorMessage(null);
            setStageWarnings([]);
            setStageSummaryTone(tone);
            setStageSummary(message);
          }}
          onError={(message) => {
            setErrorMessage(message);
          }}
        />
        )}

        {/* Papers List */}
        {workspaceTab === 'research' && (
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
              {canRunResearch
                ? 'No papers match the current filter. Run Collect Research to gather academic works.'
                : 'No papers match the current filter.'}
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
        )}
      </main>
    </div>
  );
}

function RoleBadge({ role }: { role: UserRole }) {
  const styles: Record<UserRole, string> = {
    ADMIN: 'bg-stone-900 text-white',
    RESEARCHER: 'bg-blue-100 text-blue-900',
    VIEWER: 'bg-stone-200 text-stone-800',
  };
  return (
    <span className={`rounded px-1.5 py-0.5 text-[10px] font-semibold tracking-wide ${styles[role]}`}>
      {role}
    </span>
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
  runDisabled,
  queueDisabled,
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
  runDisabled: boolean;
  queueDisabled: boolean;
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
          disabled={runDisabled}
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
          disabled={queueDisabled}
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
    const skipped = Number(summary.skippedDuplicates ?? 0);
    const warnings = Array.isArray(summary.providerErrors) ? summary.providerErrors.length : 0;
    const parts = [
      `Saved ${summary.totalSaved ?? 0} (OA ${summary.openalexSaved ?? 0}, CR ${summary.crossrefSaved ?? 0})`,
    ];
    if (skipped > 0) parts.push(`${skipped} dup skipped`);
    if (warnings > 0) parts.push(`${warnings} warning${warnings === 1 ? '' : 's'}`);
    return parts.join(' • ');
  }
  if (operation === 'enrich') {
    return `Enriched ${summary.enriched ?? 0}/${summary.totalMissing ?? 0} (${summary.failed ?? 0} failed, ${summary.noDoi ?? 0} no DOI)`;
  }
  if (operation === 'recover') {
    return `Recovered ${summary.recovered ?? 0}/${summary.missingFound ?? 0} (${summary.failed ?? 0} unrecovered)`;
  }
  const preserved = Number(summary.preservedHistorical ?? 0);
  return `Scored ${summary.newEvaluations ?? 0} (R:${summary.relevant ?? 0} U:${summary.uncertain ?? 0} I:${summary.irrelevant ?? 0}${preserved > 0 ? `, ${preserved} v1 kept` : ''})`;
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
