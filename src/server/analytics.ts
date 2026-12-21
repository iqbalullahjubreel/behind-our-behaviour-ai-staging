import { randomUUID } from 'node:crypto';
import { logEvent } from './logger.js';
import { PublishingPlatform } from './providers.js';
import { VALID_PLATFORMS, getPublishRecord } from './publishing.js';

export type CommentSentiment = 'positive' | 'curious' | 'critical' | 'neutral';

export type FeedbackTheme =
  | 'hook_strength'
  | 'pacing'
  | 'mystery_twist'
  | 'factual_question'
  | 'character_attachment'
  | 'audio_visual'
  | 'sequel_request';

export interface RetentionPoint {
  second: number;
  percent_remaining: number;
}

export interface AnalyticsSnapshot {
  id: string;
  publish_id: string | null;
  production_id: string | null;
  story_id: string | null;
  story_title: string;
  story_genre: string;
  platform: PublishingPlatform;
  source: 'manual_entry' | 'json_import';
  views: number;
  likes: number;
  comments_count: number;
  shares: number;
  saves: number;
  watch_time_seconds: number;
  avg_view_duration_seconds: number;
  completion_rate: number;
  engagement_rate: number;
  retention_points: RetentionPoint[];
  recorded_at: string;
}

export interface AudienceComment {
  id: string;
  snapshot_id: string | null;
  story_id: string | null;
  platform: PublishingPlatform;
  author_label: string;
  text: string;
  sentiment: CommentSentiment;
  themes: FeedbackTheme[];
  created_at: string;
}

export interface AnalyticsSummaryReport {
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
  sentiment_breakdown: Record<CommentSentiment, number>;
  top_themes: Array<{ theme: FeedbackTheme; count: number }>;
  recommendations: string[];
  data_source_note: string;
}

export class AnalyticsError extends Error {
  statusCode: number;

  constructor(message: string, statusCode = 400) {
    super(message);
    this.name = 'AnalyticsError';
    this.statusCode = statusCode;
  }
}

const snapshots: AnalyticsSnapshot[] = [];
const comments: AudienceComment[] = [];

const POSITIVE_WORDS = ['love', 'amazing', 'great', 'brilliant', 'hooked', 'chills', 'incredible', 'best', 'wow', 'obsessed', 'subscribed', 'part 2', 'more'];
const CURIOUS_WORDS = ['why', 'how', 'source', 'study', 'true', 'real', 'what happened', 'part 2', 'episode', 'sequel', 'next', 'explain', '?'];
const CRITICAL_WORDS = ['boring', 'slow', 'fake', 'wrong', 'clickbait', 'confusing', 'bad audio', 'too long', 'misleading', 'unfollowed'];

const THEME_PATTERNS: Array<{ theme: FeedbackTheme; terms: string[] }> = [
  { theme: 'hook_strength', terms: ['hook', 'first 3', 'opening', 'scrolled', 'immediately', 'stopped me'] },
  { theme: 'pacing', terms: ['slow', 'fast', 'pacing', 'too long', 'dragged', 'rushed', 'short'] },
  { theme: 'mystery_twist', terms: ['twist', 'ending', 'did not expect', 'chills', 'plot', 'reveal', 'cliffhanger'] },
  { theme: 'factual_question', terms: ['source', 'study', 'proof', 'true', 'real', 'citation', 'fact', 'research'] },
  { theme: 'character_attachment', terms: ['character', 'elena', 'tomas', 'protagonist', 'acting', 'relate', 'felt bad'] },
  { theme: 'audio_visual', terms: ['music', 'audio', 'voice', 'sound', 'caption', 'subtitle', 'visual', 'lighting'] },
  { theme: 'sequel_request', terms: ['part 2', 'next episode', 'sequel', 'follow up', 'continue', 'more of this'] },
];

export function classifyComment(text: string): {
  sentiment: CommentSentiment;
  themes: FeedbackTheme[];
} {
  const lower = text.toLowerCase();
  const posScore = POSITIVE_WORDS.filter((w) => lower.includes(w)).length;
  const critScore = CRITICAL_WORDS.filter((w) => lower.includes(w)).length;
  const curScore = CURIOUS_WORDS.filter((w) => lower.includes(w)).length;

  let sentiment: CommentSentiment = 'neutral';
  if (critScore > posScore && critScore > 0) sentiment = 'critical';
  else if (posScore > critScore && posScore > 0) sentiment = 'positive';
  else if (curScore > 0) sentiment = 'curious';

  const themes: FeedbackTheme[] = THEME_PATTERNS
    .filter(({ terms }) => terms.some((t) => lower.includes(t)))
    .map(({ theme }) => theme);

  return { sentiment, themes };
}

function nonNegInt(value: unknown, fallback = 0): number {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) return fallback;
  return Math.round(n);
}

function clampPct(value: unknown, fallback = 0): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Number(Math.max(0, Math.min(100, n)).toFixed(2));
}

export function recordAnalyticsSnapshot(input: {
  publishId?: unknown;
  productionId?: unknown;
  storyId?: unknown;
  storyTitle?: unknown;
  storyGenre?: unknown;
  platform: unknown;
  source?: 'manual_entry' | 'json_import';
  views: unknown;
  likes?: unknown;
  commentsCount?: unknown;
  shares?: unknown;
  saves?: unknown;
  watchTimeSeconds?: unknown;
  avgViewDurationSeconds?: unknown;
  completionRate?: unknown;
  retentionPoints?: unknown;
}): AnalyticsSnapshot {
  const rawPlatform = typeof input.platform === 'string' ? input.platform.trim().toLowerCase() : '';
  if (!VALID_PLATFORMS.has(rawPlatform as PublishingPlatform)) {
    throw new AnalyticsError('Invalid platform. Expected youtube, tiktok, instagram, facebook, or x.', 400);
  }
  const platform = rawPlatform as PublishingPlatform;

  const publishId = typeof input.publishId === 'string' && input.publishId.trim() ? input.publishId.trim() : null;
  const linkedPub = publishId ? getPublishRecord(publishId) : null;

  const views = nonNegInt(input.views, -1);
  if (views < 0) throw new AnalyticsError('views must be a non-negative number.', 400);

  const likes = nonNegInt(input.likes, 0);
  const commentsCount = nonNegInt(input.commentsCount, 0);
  const shares = nonNegInt(input.shares, 0);
  const saves = nonNegInt(input.saves, 0);
  const watchTimeSeconds = nonNegInt(input.watchTimeSeconds, 0);
  const avgViewDurationSeconds = Number(
    Math.max(0, Number(input.avgViewDurationSeconds) || 0).toFixed(2),
  );
  const completionRate = clampPct(input.completionRate, 0);
  const engagementRate =
    views > 0
      ? Number((((likes + commentsCount + shares + saves) / views) * 100).toFixed(2))
      : 0;

  const retentionPoints: RetentionPoint[] = Array.isArray(input.retentionPoints)
    ? input.retentionPoints
        .filter((p): p is Record<string, unknown> => Boolean(p && typeof p === 'object'))
        .map((p) => ({
          second: Math.max(0, Number(p.second) || 0),
          percent_remaining: clampPct(p.percent_remaining, 0),
        }))
        .sort((a, b) => a.second - b.second)
    : [];

  const snap: AnalyticsSnapshot = {
    id: `an-${randomUUID()}`,
    publish_id: linkedPub?.id ?? publishId,
    production_id:
      linkedPub?.production_id ??
      (typeof input.productionId === 'string' ? input.productionId.trim() || null : null),
    story_id:
      linkedPub?.story_id ??
      (typeof input.storyId === 'string' ? input.storyId.trim() || null : null),
    story_title:
      linkedPub?.story_title ??
      (typeof input.storyTitle === 'string' && input.storyTitle.trim()
        ? input.storyTitle.trim().slice(0, 160)
        : 'Untitled Story'),
    story_genre:
      linkedPub?.story_genre ??
      (typeof input.storyGenre === 'string' && input.storyGenre.trim()
        ? input.storyGenre.trim().toLowerCase().slice(0, 80)
        : 'general'),
    platform,
    source: input.source === 'json_import' ? 'json_import' : 'manual_entry',
    views,
    likes,
    comments_count: commentsCount,
    shares,
    saves,
    watch_time_seconds: watchTimeSeconds,
    avg_view_duration_seconds: avgViewDurationSeconds,
    completion_rate: completionRate,
    engagement_rate: engagementRate,
    retention_points: retentionPoints,
    recorded_at: new Date().toISOString(),
  };

  snapshots.unshift(snap);
  logEvent({
    category: 'analytics',
    message: `Recorded ${platform.toUpperCase()} analytics snapshot: ${views} views, ${engagementRate}% engagement, ${completionRate}% completion.`,
    storyId: snap.story_id,
    productionId: snap.production_id,
  });
  return structuredClone(snap);
}

export function addAudienceComment(input: {
  snapshotId?: unknown;
  storyId?: unknown;
  platform: unknown;
  authorLabel?: unknown;
  text: unknown;
}): AudienceComment {
  const rawPlatform = typeof input.platform === 'string' ? input.platform.trim().toLowerCase() : '';
  if (!VALID_PLATFORMS.has(rawPlatform as PublishingPlatform)) {
    throw new AnalyticsError('Invalid platform.', 400);
  }
  const text = typeof input.text === 'string' ? input.text.trim().slice(0, 1000) : '';
  if (!text) throw new AnalyticsError('Comment text is required.', 400);

  const { sentiment, themes } = classifyComment(text);
  const entry: AudienceComment = {
    id: `cmt-${randomUUID()}`,
    snapshot_id: typeof input.snapshotId === 'string' && input.snapshotId.trim() ? input.snapshotId.trim() : null,
    story_id: typeof input.storyId === 'string' && input.storyId.trim() ? input.storyId.trim() : null,
    platform: rawPlatform as PublishingPlatform,
    author_label:
      typeof input.authorLabel === 'string' && input.authorLabel.trim()
        ? input.authorLabel.trim().slice(0, 60)
        : 'Viewer',
    text,
    sentiment,
    themes,
    created_at: new Date().toISOString(),
  };

  comments.unshift(entry);
  logEvent({
    category: 'analytics',
    message: `Analyzed ${entry.platform.toUpperCase()} audience comment (sentiment: ${sentiment}, themes: ${themes.join(', ') || 'none'}).`,
    storyId: entry.story_id,
  });
  return structuredClone(entry);
}

export function listAnalyticsSnapshots(): AnalyticsSnapshot[] {
  return snapshots.map((s) => structuredClone(s));
}

export function listAudienceComments(): AudienceComment[] {
  return comments.map((c) => structuredClone(c));
}

export function buildAnalyticsSummaryReport(): AnalyticsSummaryReport {
  const totalViews = snapshots.reduce((sum, s) => sum + s.views, 0);
  const totalLikes = snapshots.reduce((sum, s) => sum + s.likes, 0);
  const totalShares = snapshots.reduce((sum, s) => sum + s.shares, 0);
  const totalSaves = snapshots.reduce((sum, s) => sum + s.saves, 0);
  const avgCompletion =
    snapshots.length > 0
      ? Number(
          (snapshots.reduce((sum, s) => sum + s.completion_rate, 0) / snapshots.length).toFixed(2),
        )
      : 0;
  const avgEngagement =
    snapshots.length > 0
      ? Number(
          (snapshots.reduce((sum, s) => sum + s.engagement_rate, 0) / snapshots.length).toFixed(2),
        )
      : 0;

  const byPlatform: Record<string, { views: number; engagement_rate: number; count: number }> = {};
  const byGenre: Record<string, { views: number; avg_completion_rate: number; count: number }> = {};

  for (const s of snapshots) {
    const p = byPlatform[s.platform] ?? { views: 0, engagement_rate: 0, count: 0 };
    byPlatform[s.platform] = {
      views: p.views + s.views,
      engagement_rate: Number(((p.engagement_rate * p.count + s.engagement_rate) / (p.count + 1)).toFixed(2)),
      count: p.count + 1,
    };
    const g = byGenre[s.story_genre] ?? { views: 0, avg_completion_rate: 0, count: 0 };
    byGenre[s.story_genre] = {
      views: g.views + s.views,
      avg_completion_rate: Number(
        ((g.avg_completion_rate * g.count + s.completion_rate) / (g.count + 1)).toFixed(2),
      ),
      count: g.count + 1,
    };
  }

  const sentimentBreakdown: Record<CommentSentiment, number> = {
    positive: 0,
    curious: 0,
    critical: 0,
    neutral: 0,
  };
  const themeCounts = new Map<FeedbackTheme, number>();
  for (const c of comments) {
    sentimentBreakdown[c.sentiment] += 1;
    for (const t of c.themes) {
      themeCounts.set(t, (themeCounts.get(t) ?? 0) + 1);
    }
  }
  const topThemes = Array.from(themeCounts.entries())
    .map(([theme, count]) => ({ theme, count }))
    .sort((a, b) => b.count - a.count);

  const recommendations: string[] = [];
  if (snapshots.length === 0 && comments.length === 0) {
    recommendations.push(
      'No real performance records imported yet. Record metrics or import JSON after publishing to unlock retention and genre insights.',
    );
  } else {
    if (avgCompletion > 0 && avgCompletion < 45) {
      recommendations.push(
        `Average completion rate is ${avgCompletion}%. Tighten the cold-open hook and trim setup scenes to boost retention.`,
      );
    }
    const dropoffSnapshots = snapshots.filter((s) =>
      s.retention_points.some((p) => p.second <= 3 && p.percent_remaining < 60),
    );
    if (dropoffSnapshots.length > 0) {
      recommendations.push(
        `${dropoffSnapshots.length} video(s) dropped below 60% retention within 3 seconds — test sharper visual contrast or question hooks.`,
      );
    }
    if ((themeCounts.get('sequel_request') ?? 0) > 0) {
      recommendations.push(
        `Audience requested follow-ups (${themeCounts.get('sequel_request')} comment(s)). Consider extending top stories into connected series episodes.`,
      );
    }
    if ((themeCounts.get('factual_question') ?? 0) > 0) {
      recommendations.push(
        `Viewers asked factual/source questions (${themeCounts.get('factual_question')} comment(s)). Link research references clearly in captions for documented stories.`,
      );
    }
    if ((themeCounts.get('audio_visual') ?? 0) > 0 && sentimentBreakdown.critical > 0) {
      recommendations.push(
        'Audio/visual feedback flagged alongside critical sentiment — review voiceover mix and subtitle reading speed.',
      );
    }
    const topGenreEntry = Object.entries(byGenre).sort((a, b) => b[1].views - a[1].views)[0];
    if (topGenreEntry) {
      recommendations.push(
        `Top genre by recorded views: "${topGenreEntry[0]}" (${topGenreEntry[1].views.toLocaleString()} views, ${topGenreEntry[1].avg_completion_rate}% avg completion).`,
      );
    }
  }

  return {
    total_snapshots: snapshots.length,
    total_views: totalViews,
    total_likes: totalLikes,
    total_shares: totalShares,
    total_saves: totalSaves,
    total_comments_analyzed: comments.length,
    average_completion_rate: avgCompletion,
    average_engagement_rate: avgEngagement,
    by_platform: byPlatform,
    by_genre: byGenre,
    sentiment_breakdown: sentimentBreakdown,
    top_themes: topThemes,
    recommendations,
    data_source_note:
      'Derived strictly from locally recorded/imported metrics and comments. External platform analytics API pulls await credentials.',
  };
}

export function resetAnalyticsForTests(): void {
  snapshots.length = 0;
  comments.length = 0;
}
