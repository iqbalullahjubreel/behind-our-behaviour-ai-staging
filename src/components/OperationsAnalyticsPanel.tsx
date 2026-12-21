import { FormEvent, useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  BarChart3,
  CalendarClock,
  Cpu,
  Loader2,
  MessageSquareText,
  Play,
  RefreshCw,
  RotateCcw,
  ScrollText,
  Trash2,
} from 'lucide-react';

interface AnalyticsSummary {
  total_snapshots: number;
  total_views: number;
  total_likes: number;
  total_shares: number;
  total_saves: number;
  total_comments_analyzed: number;
  average_completion_rate: number;
  average_engagement_rate: number;
  by_platform: Record<string, { views: number; engagement_rate: number; count: number }>;
  by_genre: Record<string, { views: number; avg_completion_rate: number; count: number }>;
  sentiment_breakdown: Record<'positive' | 'curious' | 'critical' | 'neutral', number>;
  top_themes: Array<{ theme: string; count: number }>;
  recommendations: string[];
  data_source_note: string;
}

interface AudienceComment {
  id: string;
  platform: string;
  author_label: string;
  text: string;
  sentiment: string;
  themes: string[];
  created_at: string;
}

interface WorkflowRun {
  id: string;
  action: string;
  target_id: string;
  status: 'queued' | 'running' | 'completed' | 'failed';
  stage: string;
  percent: number;
  message: string;
  retry_count: number;
  max_retries: number;
  last_error: string | null;
  result_production_id: string | null;
  created_at: string;
}

interface WorkflowSchedule {
  id: string;
  name: string;
  action: string;
  target_id: string;
  interval_minutes: number | null;
  enabled: boolean;
  run_count: number;
  next_run_at: string | null;
  last_status: string | null;
}

interface StructuredLog {
  id: string;
  timestamp: string;
  level: 'info' | 'warn' | 'error';
  category: string;
  message: string;
  actor: { userId: string; role: string } | null;
}

interface ProviderEntry {
  id: string;
  stage: string;
  name: string;
  mode:
    | 'operational_local'
    | 'configured_unverified'
    | 'mock_adapter'
    | 'unimplemented'
    | 'awaiting_credentials';
  credentialsConfigured: boolean;
  clientImplemented?: boolean;
  liveVerified?: boolean;
  missingEnvVars: string[];
  description: string;
}

interface OperationsAnalyticsPanelProps {
  canWriteAnalytics: boolean;
  canCreateJobs: boolean;
  canManageSchedules: boolean;
  apiFetch: (input: string, init?: RequestInit) => Promise<Response>;
  onNotice: (message: string, tone?: 'success' | 'warning') => void;
  onError: (message: string) => void;
  refreshSignal?: number;
}

export function OperationsAnalyticsPanel({
  canWriteAnalytics,
  canCreateJobs,
  canManageSchedules,
  apiFetch,
  onNotice,
  onError,
  refreshSignal = 0,
}: OperationsAnalyticsPanelProps) {
  const [summary, setSummary] = useState<AnalyticsSummary | null>(null);
  const [comments, setComments] = useState<AudienceComment[]>([]);
  const [runs, setRuns] = useState<WorkflowRun[]>([]);
  const [schedules, setSchedules] = useState<WorkflowSchedule[]>([]);
  const [logs, setLogs] = useState<StructuredLog[]>([]);
  const [providers, setProviders] = useState<ProviderEntry[]>([]);
  const [toolchainNotes, setToolchainNotes] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);

  // Analytics snapshot form
  const [snapPlatform, setSnapPlatform] = useState('youtube');
  const [snapTitle, setSnapTitle] = useState('');
  const [snapGenre, setSnapGenre] = useState('mystery');
  const [snapViews, setSnapViews] = useState('1200');
  const [snapLikes, setSnapLikes] = useState('95');
  const [snapComments, setSnapComments] = useState('14');
  const [snapShares, setSnapShares] = useState('22');
  const [snapCompletion, setSnapCompletion] = useState('64');
  const [importJson, setImportJson] = useState('');

  // Comment feedback form
  const [cmtPlatform, setCmtPlatform] = useState('tiktok');
  const [cmtAuthor, setCmtAuthor] = useState('');
  const [cmtText, setCmtText] = useState('');

  // Schedule form
  const [schedName, setSchedName] = useState('');
  const [schedAction, setSchedAction] = useState<'analytics_digest' | 'production_pipeline' | 'research_evaluate'>('analytics_digest');
  const [schedTarget, setSchedTarget] = useState('');
  const [schedInterval, setSchedInterval] = useState('60');

  // Log filters
  const [logLevel, setLogLevel] = useState('');
  const [logCategory, setLogCategory] = useState('');

  const loadAll = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      try {
        const logQs = new URLSearchParams();
        if (logLevel) logQs.set('level', logLevel);
        if (logCategory) logQs.set('category', logCategory);
        logQs.set('limit', '60');

        const [anRes, runsRes, schedRes, logsRes, provRes] = await Promise.all([
          apiFetch('/api/analytics'),
          apiFetch('/api/workflows/runs?limit=25'),
          apiFetch('/api/schedules'),
          apiFetch(`/api/logs?${logQs.toString()}`),
          apiFetch('/api/providers'),
        ]);

        const [anData, runsData, schedData, logsData, provData] = await Promise.all([
          anRes.json(),
          runsRes.json(),
          schedRes.json(),
          logsRes.json(),
          provRes.json(),
        ]);

        if (anRes.ok) {
          setSummary(anData.summary ?? null);
          setComments(Array.isArray(anData.comments) ? anData.comments : []);
        }
        if (runsRes.ok) setRuns(Array.isArray(runsData.runs) ? runsData.runs : []);
        if (schedRes.ok) setSchedules(Array.isArray(schedData.schedules) ? schedData.schedules : []);
        if (logsRes.ok) setLogs(Array.isArray(logsData.logs) ? logsData.logs : []);
        if (provRes.ok) {
          setProviders(Array.isArray(provData.providers) ? provData.providers : []);
          setToolchainNotes(Array.isArray(provData.toolchain?.notes) ? provData.toolchain.notes : []);
        }
      } catch (err) {
        if (!silent) {
          onError(err instanceof Error ? err.message : 'Failed to load analytics and operations data.');
        }
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [apiFetch, logLevel, logCategory, onError],
  );

  useEffect(() => {
    void loadAll();
  }, [loadAll, refreshSignal]);

  const hasActiveRuns = useMemo(
    () => runs.some((r) => r.status === 'queued' || r.status === 'running'),
    [runs],
  );

  useEffect(() => {
    if (!hasActiveRuns) return;
    const t = setInterval(() => void loadAll(true), 1200);
    return () => clearInterval(t);
  }, [hasActiveRuns, loadAll]);

  async function handleRecordSnapshot(e: FormEvent) {
    e.preventDefault();
    try {
      const res = await apiFetch('/api/analytics/snapshots', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          platform: snapPlatform,
          storyTitle: snapTitle.trim() || 'Untitled Story',
          storyGenre: snapGenre,
          views: Number(snapViews),
          likes: Number(snapLikes),
          commentsCount: Number(snapComments),
          shares: Number(snapShares),
          completionRate: Number(snapCompletion),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to record snapshot.');
      setSnapTitle('');
      onNotice(`Recorded ${data.platform.toUpperCase()} analytics snapshot (${data.views} views).`);
      await loadAll(true);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to record snapshot.');
    }
  }

  async function handleImportJson() {
    try {
      const parsed = JSON.parse(importJson);
      const payload = Array.isArray(parsed) ? { snapshots: parsed } : parsed;
      const res = await apiFetch('/api/analytics/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'JSON import failed.');
      setImportJson('');
      onNotice(`Imported ${data.importedCount} analytics snapshot(s).`);
      await loadAll(true);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Invalid JSON format for analytics import.');
    }
  }

  async function handleAddComment(e: FormEvent) {
    e.preventDefault();
    if (!cmtText.trim()) return;
    try {
      const res = await apiFetch('/api/analytics/comments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          platform: cmtPlatform,
          authorLabel: cmtAuthor.trim() || 'Viewer',
          text: cmtText.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to analyze comment.');
      setCmtText('');
      setCmtAuthor('');
      onNotice(`Analyzed comment (sentiment: ${data.sentiment}).`);
      await loadAll(true);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to analyze comment.');
    }
  }

  async function handleCreateSchedule(e: FormEvent) {
    e.preventDefault();
    if (!schedName.trim()) return;
    try {
      const res = await apiFetch('/api/schedules', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: schedName.trim(),
          action: schedAction,
          targetId: schedTarget.trim() || 'global',
          intervalMinutes: schedInterval ? Number(schedInterval) : null,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to create schedule.');
      setSchedName('');
      onNotice(`Created schedule "${data.name}".`);
      await loadAll(true);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to create schedule.');
    }
  }

  async function handleToggleSchedule(s: WorkflowSchedule) {
    try {
      const res = await apiFetch(`/api/schedules/${encodeURIComponent(s.id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled: !s.enabled }),
      });
      if (!res.ok) throw new Error('Failed to update schedule.');
      await loadAll(true);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to update schedule.');
    }
  }

  async function handleTriggerSchedule(scheduleId: string) {
    try {
      const res = await apiFetch(`/api/schedules/${encodeURIComponent(scheduleId)}/trigger`, {
        method: 'POST',
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to trigger schedule.');
      onNotice(`Triggered schedule run #${String(data.id).slice(0, 8)}.`);
      await loadAll(true);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to trigger schedule.');
    }
  }

  async function handleDeleteSchedule(scheduleId: string) {
    try {
      const res = await apiFetch(`/api/schedules/${encodeURIComponent(scheduleId)}`, {
        method: 'DELETE',
      });
      if (!res.ok) throw new Error('Failed to delete schedule.');
      await loadAll(true);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to delete schedule.');
    }
  }

  async function handleRetryRun(runId: string) {
    try {
      const res = await apiFetch(`/api/workflows/runs/${encodeURIComponent(runId)}/retry`, {
        method: 'POST',
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to retry workflow run.');
      onNotice(`Retry queued for run #${String(data.id).slice(0, 8)}.`);
      await loadAll(true);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to retry workflow run.');
    }
  }

  return (
    <div className="space-y-6">
      {/* Stage 11: Analytics & Audience Feedback */}
      <section className="rounded-lg border border-stone-200 bg-white">
        <div className="flex flex-col gap-2 border-b border-stone-200 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-2">
            <BarChart3 className="h-4 w-4 text-stone-800" />
            <div>
              <h2 className="text-sm font-semibold text-stone-900">
                Analytics &amp; Audience Feedback (Stage 11)
              </h2>
              <p className="text-xs text-stone-500">
                {summary?.data_source_note ?? 'Derived strictly from recorded/imported metrics and comments.'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void loadAll()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 self-start rounded border border-stone-300 px-2.5 py-1.5 text-xs font-medium text-stone-700 hover:bg-stone-100 sm:self-auto"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>

        <div className="space-y-4 p-4">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
            <KpiCard label="Snapshots" value={String(summary?.total_snapshots ?? 0)} />
            <KpiCard label="Total Views" value={(summary?.total_views ?? 0).toLocaleString()} />
            <KpiCard label="Avg Completion" value={`${summary?.average_completion_rate ?? 0}%`} />
            <KpiCard label="Avg Engagement" value={`${summary?.average_engagement_rate ?? 0}%`} />
            <KpiCard label="Likes + Shares" value={String((summary?.total_likes ?? 0) + (summary?.total_shares ?? 0))} />
            <KpiCard label="Comments" value={String(summary?.total_comments_analyzed ?? 0)} />
          </div>

          {summary && summary.recommendations.length > 0 && (
            <div className="rounded-md border border-blue-200 bg-blue-50 px-3 py-2.5 text-xs text-blue-950">
              <strong className="block mb-1">Rule-Based Recommendations</strong>
              <ul className="list-disc pl-4 space-y-0.5">
                {summary.recommendations.map((rec, i) => (
                  <li key={i}>{rec}</li>
                ))}
              </ul>
            </div>
          )}

          <div className="grid gap-4 lg:grid-cols-2">
            {/* Record Snapshot Form */}
            <form onSubmit={handleRecordSnapshot} className="rounded-md border border-stone-200 bg-stone-50 p-3 space-y-2.5">
              <h3 className="text-xs font-semibold text-stone-900">Record Real Performance Snapshot</h3>
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="text"
                  placeholder="Story title"
                  value={snapTitle}
                  onChange={(e) => setSnapTitle(e.target.value)}
                  disabled={!canWriteAnalytics}
                  className="col-span-2 rounded border border-stone-300 bg-white px-2.5 py-1.5 text-xs"
                />
                <select
                  value={snapPlatform}
                  onChange={(e) => setSnapPlatform(e.target.value)}
                  disabled={!canWriteAnalytics}
                  className="rounded border border-stone-300 bg-white px-2 py-1.5 text-xs"
                >
                  <option value="youtube">YouTube</option>
                  <option value="tiktok">TikTok</option>
                  <option value="instagram">Instagram</option>
                  <option value="facebook">Facebook</option>
                  <option value="x">X</option>
                </select>
                <input
                  type="text"
                  placeholder="Genre"
                  value={snapGenre}
                  onChange={(e) => setSnapGenre(e.target.value)}
                  disabled={!canWriteAnalytics}
                  className="rounded border border-stone-300 bg-white px-2 py-1.5 text-xs"
                />
                <input
                  type="number"
                  min={0}
                  placeholder="Views"
                  value={snapViews}
                  onChange={(e) => setSnapViews(e.target.value)}
                  disabled={!canWriteAnalytics}
                  className="rounded border border-stone-300 bg-white px-2 py-1.5 text-xs"
                />
                <input
                  type="number"
                  min={0}
                  placeholder="Likes"
                  value={snapLikes}
                  onChange={(e) => setSnapLikes(e.target.value)}
                  disabled={!canWriteAnalytics}
                  className="rounded border border-stone-300 bg-white px-2 py-1.5 text-xs"
                />
                <input
                  type="number"
                  min={0}
                  placeholder="Comments"
                  value={snapComments}
                  onChange={(e) => setSnapComments(e.target.value)}
                  disabled={!canWriteAnalytics}
                  className="rounded border border-stone-300 bg-white px-2 py-1.5 text-xs"
                />
                <input
                  type="number"
                  min={0}
                  max={100}
                  placeholder="Completion %"
                  value={snapCompletion}
                  onChange={(e) => setSnapCompletion(e.target.value)}
                  disabled={!canWriteAnalytics}
                  className="rounded border border-stone-300 bg-white px-2 py-1.5 text-xs"
                />
              </div>
              <input
                type="number"
                min={0}
                placeholder="Shares"
                value={snapShares}
                onChange={(e) => setSnapShares(e.target.value)}
                disabled={!canWriteAnalytics}
                className="w-full rounded border border-stone-300 bg-white px-2 py-1.5 text-xs"
              />
              <button
                type="submit"
                disabled={!canWriteAnalytics}
                className="rounded bg-stone-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-stone-800 disabled:opacity-50"
              >
                Save Snapshot
              </button>

              <div className="border-t border-stone-200 pt-2.5 space-y-1.5">
                <label className="block text-[11px] font-medium text-stone-600">
                  Or Import JSON Array Batch
                </label>
                <textarea
                  rows={2}
                  placeholder='[{"platform":"youtube","storyTitle":"Echoes","views":500,"likes":40,"completionRate":58}]'
                  value={importJson}
                  onChange={(e) => setImportJson(e.target.value)}
                  disabled={!canWriteAnalytics}
                  className="w-full rounded border border-stone-300 bg-white px-2 py-1 font-mono text-[11px]"
                />
                <button
                  type="button"
                  disabled={!canWriteAnalytics || !importJson.trim()}
                  onClick={() => void handleImportJson()}
                  className="rounded border border-stone-300 bg-white px-2.5 py-1 text-[11px] font-medium text-stone-700 hover:bg-stone-100 disabled:opacity-50"
                >
                  Import JSON Batch
                </button>
              </div>
            </form>

            {/* Audience Comment Analyzer */}
            <div className="rounded-md border border-stone-200 bg-stone-50 p-3 space-y-3">
              <form onSubmit={handleAddComment} className="space-y-2">
                <h3 className="flex items-center gap-1.5 text-xs font-semibold text-stone-900">
                  <MessageSquareText className="h-3.5 w-3.5" />
                  Analyze Audience Comment
                </h3>
                <div className="grid grid-cols-2 gap-2">
                  <select
                    value={cmtPlatform}
                    onChange={(e) => setCmtPlatform(e.target.value)}
                    disabled={!canWriteAnalytics}
                    className="rounded border border-stone-300 bg-white px-2 py-1.5 text-xs"
                  >
                    <option value="tiktok">TikTok</option>
                    <option value="youtube">YouTube</option>
                    <option value="instagram">Instagram</option>
                    <option value="facebook">Facebook</option>
                    <option value="x">X</option>
                  </select>
                  <input
                    type="text"
                    placeholder="Author label"
                    value={cmtAuthor}
                    onChange={(e) => setCmtAuthor(e.target.value)}
                    disabled={!canWriteAnalytics}
                    className="rounded border border-stone-300 bg-white px-2 py-1.5 text-xs"
                  />
                </div>
                <textarea
                  rows={2}
                  placeholder="Paste a real viewer comment to classify sentiment & themes..."
                  value={cmtText}
                  onChange={(e) => setCmtText(e.target.value)}
                  disabled={!canWriteAnalytics}
                  className="w-full rounded border border-stone-300 bg-white px-2 py-1.5 text-xs"
                />
                <button
                  type="submit"
                  disabled={!canWriteAnalytics || !cmtText.trim()}
                  className="rounded bg-stone-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-stone-800 disabled:opacity-50"
                >
                  Analyze Comment
                </button>
              </form>

              {comments.length > 0 && (
                <div className="max-h-44 space-y-1.5 overflow-y-auto border-t border-stone-200 pt-2">
                  {comments.map((c) => (
                    <div key={c.id} className="rounded border border-stone-200 bg-white px-2.5 py-1.5 text-[11px]">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-stone-800">
                          {c.author_label} • {c.platform.toUpperCase()}
                        </span>
                        <span className="rounded bg-stone-100 px-1.5 py-0.5 font-medium text-stone-700">
                          {c.sentiment}
                        </span>
                      </div>
                      <p className="mt-0.5 text-stone-700">{c.text}</p>
                      {c.themes.length > 0 && (
                        <div className="mt-1 font-mono text-[10px] text-stone-500">
                          themes: {c.themes.join(', ')}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* Stage 12: Schedules, Workflow Runs & Retries */}
      <section className="rounded-lg border border-stone-200 bg-white">
        <div className="flex items-center gap-2 border-b border-stone-200 px-4 py-3">
          <CalendarClock className="h-4 w-4 text-stone-800" />
          <h2 className="text-sm font-semibold text-stone-900">
            Schedules, End-to-End Workflow Runs &amp; Recovery (Stage 12)
          </h2>
          {hasActiveRuns && (
            <span className="ml-auto inline-flex items-center gap-1 text-xs font-medium text-blue-700">
              <Loader2 className="h-3 w-3 animate-spin" />
              Polling runs
            </span>
          )}
        </div>

        <div className="grid gap-4 p-4 lg:grid-cols-2">
          <div className="space-y-3">
            <h3 className="text-xs font-semibold text-stone-800 uppercase tracking-wide">
              Workflow Schedules
            </h3>
            {canManageSchedules && (
              <form onSubmit={handleCreateSchedule} className="grid gap-2 rounded-md border border-stone-200 bg-stone-50 p-3 sm:grid-cols-2">
                <input
                  type="text"
                  placeholder="Schedule name"
                  value={schedName}
                  onChange={(e) => setSchedName(e.target.value)}
                  className="rounded border border-stone-300 bg-white px-2.5 py-1.5 text-xs"
                />
                <select
                  value={schedAction}
                  onChange={(e) => setSchedAction(e.target.value as typeof schedAction)}
                  className="rounded border border-stone-300 bg-white px-2 py-1.5 text-xs"
                >
                  <option value="analytics_digest">Analytics Digest</option>
                  <option value="production_pipeline">Production Pipeline</option>
                  <option value="research_evaluate">Research Evaluate</option>
                </select>
                <input
                  type="text"
                  placeholder="Target ID (story/content or global)"
                  value={schedTarget}
                  onChange={(e) => setSchedTarget(e.target.value)}
                  className="rounded border border-stone-300 bg-white px-2.5 py-1.5 text-xs"
                />
                <input
                  type="number"
                  min={5}
                  placeholder="Interval (min)"
                  value={schedInterval}
                  onChange={(e) => setSchedInterval(e.target.value)}
                  className="rounded border border-stone-300 bg-white px-2.5 py-1.5 text-xs"
                />
                <button
                  type="submit"
                  className="sm:col-span-2 rounded bg-stone-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-stone-800"
                >
                  Add Schedule (ADMIN)
                </button>
              </form>
            )}
            {schedules.length === 0 ? (
              <p className="text-xs text-stone-500">No workflow schedules created yet.</p>
            ) : (
              <div className="space-y-2">
                {schedules.map((s) => (
                  <div key={s.id} className="flex flex-wrap items-center justify-between gap-2 rounded border border-stone-200 bg-white px-3 py-2 text-xs">
                    <div>
                      <div className="font-semibold text-stone-900">{s.name}</div>
                      <div className="text-[11px] text-stone-500">
                        {s.action} • target: {s.target_id} • every {s.interval_minutes ?? '—'}m • runs: {s.run_count}
                      </div>
                    </div>
                    {canManageSchedules && (
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => void handleToggleSchedule(s)}
                          className="rounded border border-stone-300 px-2 py-1 text-[11px]"
                        >
                          {s.enabled ? 'Pause' : 'Enable'}
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleTriggerSchedule(s.id)}
                          className="inline-flex items-center gap-1 rounded bg-stone-900 px-2 py-1 text-[11px] text-white"
                        >
                          <Play className="h-3 w-3" />
                          Run Now
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDeleteSchedule(s.id)}
                          aria-label={`Delete schedule ${s.name}`}
                          className="rounded border border-red-200 p-1 text-red-700 hover:bg-red-50"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="space-y-3">
            <h3 className="flex items-center gap-1.5 text-xs font-semibold text-stone-800 uppercase tracking-wide">
              <Activity className="h-3.5 w-3.5" />
              Recent Workflow Runs ({runs.length})
            </h3>
            {runs.length === 0 ? (
              <p className="text-xs text-stone-500">No workflow runs executed yet. Queue a run from Production Studio or trigger a schedule.</p>
            ) : (
              <div className="max-h-72 space-y-2 overflow-y-auto">
                {runs.map((r) => (
                  <div key={r.id} className="rounded border border-stone-200 bg-stone-50 px-3 py-2 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-stone-900">
                        {r.action} <code className="font-mono text-[10px] text-stone-500">#{r.id.slice(0, 8)}</code>
                      </span>
                      <span className="rounded bg-white border border-stone-200 px-1.5 py-0.5 text-[10px] font-semibold uppercase">
                        {r.status}
                      </span>
                    </div>
                    <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-stone-200">
                      <div
                        className={`h-full ${
                          r.status === 'failed'
                            ? 'bg-red-500'
                            : r.status === 'completed'
                              ? 'bg-emerald-600'
                              : 'bg-stone-900'
                        }`}
                        style={{ width: `${r.percent}%` }}
                      />
                    </div>
                    <div className="mt-1 flex items-center justify-between text-[11px] text-stone-600">
                      <span>{r.message}</span>
                      {r.status === 'failed' && canCreateJobs && (
                        <button
                          type="button"
                          onClick={() => void handleRetryRun(r.id)}
                          className="inline-flex items-center gap-1 rounded border border-stone-300 bg-white px-2 py-0.5 text-[10px] font-medium text-stone-800"
                        >
                          <RotateCcw className="h-3 w-3" />
                          Retry
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </section>

      {/* Structured Redacted Logs */}
      <section className="rounded-lg border border-stone-200 bg-white">
        <div className="flex flex-col gap-2 border-b border-stone-200 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-2">
            <ScrollText className="h-4 w-4 text-stone-800" />
            <h2 className="text-sm font-semibold text-stone-900">Structured Logs (Secret-Redacted)</h2>
          </div>
          <div className="flex flex-wrap gap-2">
            <select
              value={logLevel}
              onChange={(e) => setLogLevel(e.target.value)}
              className="rounded border border-stone-300 bg-white px-2 py-1 text-xs"
            >
              <option value="">All Levels</option>
              <option value="info">info</option>
              <option value="warn">warn</option>
              <option value="error">error</option>
            </select>
            <select
              value={logCategory}
              onChange={(e) => setLogCategory(e.target.value)}
              className="rounded border border-stone-300 bg-white px-2 py-1 text-xs"
            >
              <option value="">All Categories</option>
              {['auth', 'story', 'script', 'audio', 'visual', 'render', 'qc', 'approval', 'publish', 'analytics', 'schedule'].map((cat) => (
                <option key={cat} value={cat}>
                  {cat}
                </option>
              ))}
            </select>
          </div>
        </div>
        <div className="max-h-60 overflow-y-auto divide-y divide-stone-100 text-xs">
          {logs.length === 0 ? (
            <p className="px-4 py-6 text-center text-stone-500">No log entries match the current filter.</p>
          ) : (
            logs.map((entry) => (
              <div key={entry.id} className="flex flex-col gap-0.5 px-4 py-2 sm:flex-row sm:items-center sm:gap-3">
                <span className="shrink-0 font-mono text-[10px] text-stone-500">
                  {new Date(entry.timestamp).toLocaleTimeString()}
                </span>
                <span
                  className={`shrink-0 w-12 rounded px-1 py-0.5 text-center font-mono text-[10px] uppercase ${
                    entry.level === 'error'
                      ? 'bg-red-100 text-red-900'
                      : entry.level === 'warn'
                        ? 'bg-amber-100 text-amber-900'
                        : 'bg-stone-100 text-stone-700'
                  }`}
                >
                  {entry.level}
                </span>
                <span className="shrink-0 font-mono text-[10px] font-semibold text-stone-600 uppercase">
                  {entry.category}
                </span>
                <span className="text-stone-800">{entry.message}</span>
              </div>
            ))
          )}
        </div>
      </section>

      {/* Provider Capability Registry */}
      <section className="rounded-lg border border-stone-200 bg-white">
        <div className="flex items-center gap-2 border-b border-stone-200 px-4 py-3">
          <Cpu className="h-4 w-4 text-stone-800" />
          <h2 className="text-sm font-semibold text-stone-900">
            Provider &amp; Adapter Capability Registry
          </h2>
        </div>
        <div className="p-4 space-y-3">
          {toolchainNotes.length > 0 && (
            <ul className="rounded-md border border-stone-200 bg-stone-50 px-3 py-2 text-[11px] text-stone-700 list-disc list-inside space-y-0.5">
              {toolchainNotes.map((n, i) => (
                <li key={i}>{n}</li>
              ))}
            </ul>
          )}
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-stone-200 text-stone-500 uppercase">
                  <th className="py-2 pr-3">Stage</th>
                  <th className="py-2 pr-3">Adapter</th>
                  <th className="py-2 pr-3">Mode</th>
                  <th className="py-2">Notes</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100">
                {providers.map((p) => (
                  <tr key={p.id}>
                    <td className="py-2 pr-3 whitespace-nowrap font-medium text-stone-900">{p.stage}</td>
                    <td className="py-2 pr-3 text-stone-800">{p.name}</td>
                    <td className="py-2 pr-3 whitespace-nowrap">
                      <span
                        className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                          p.mode === 'operational_local'
                            ? 'bg-emerald-100 text-emerald-900'
                            : p.mode === 'configured_unverified'
                              ? 'bg-blue-100 text-blue-900'
                              : p.mode === 'mock_adapter'
                                ? 'bg-amber-100 text-amber-900'
                                : p.mode === 'unimplemented'
                                  ? 'bg-rose-100 text-rose-900'
                                  : 'bg-stone-200 text-stone-800'
                        }`}
                      >
                        {p.mode.replace(/_/g, ' ')}
                      </span>
                    </td>
                    <td className="py-2 text-[11px] text-stone-600">
                      {p.description}
                      {p.clientImplemented === false && (
                        <span className="ml-1 inline-block rounded bg-rose-50 px-1 py-0.5 font-mono text-[10px] text-rose-800 border border-rose-200">
                          client unwired
                        </span>
                      )}
                      {p.mode === 'configured_unverified' && (
                        <span className="ml-1 inline-block rounded bg-blue-50 px-1 py-0.5 font-mono text-[10px] text-blue-800 border border-blue-200">
                          not live-verified
                        </span>
                      )}
                      {p.missingEnvVars.length > 0 && (
                        <span className="ml-1 font-mono text-[10px] text-stone-500">
                          (env: {p.missingEnvVars.join(', ')})
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </section>
    </div>
  );
}

function KpiCard({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-md border border-stone-200 bg-stone-50 px-3 py-2 text-center">
      <div className="text-base font-semibold text-stone-900">{value}</div>
      <div className="text-[11px] font-medium text-stone-500">{label}</div>
    </div>
  );
}
