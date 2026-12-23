import { randomUUID } from 'node:crypto';

export type LogLevel = 'info' | 'warn' | 'error';

export type LogCategory =
  | 'research'
  | 'story'
  | 'script'
  | 'audio'
  | 'visual'
  | 'render'
  | 'qc'
  | 'approval'
  | 'publish'
  | 'analytics'
  | 'schedule'
  | 'job'
  | 'auth'
  | 'system';

export interface LogActor {
  userId: string;
  role: string;
}

export interface StructuredLogEntry {
  id: string;
  timestamp: string;
  level: LogLevel;
  category: LogCategory;
  message: string;
  storyId: string | null;
  productionId: string | null;
  jobId: string | null;
  actor: LogActor | null;
  metadata: Record<string, unknown> | null;
}

const MAX_LOG_ENTRIES = 500;
const SENSITIVE_KEY_PATTERN = /(token|secret|password|apikey|api_key|authorization|credential|cookie)/i;

const logBuffer: StructuredLogEntry[] = [];

function scrubSensitivePatterns(text: string): string {
  return text
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [REDACTED]')
    .replace(/AIza[0-9A-Za-z_-]{12,}/g, '[REDACTED]')
    .replace(/sk-[0-9A-Za-z_-]{12,}/g, '[REDACTED]')
    .replace(/([?&]key=)[^&\s"']+/gi, '$1[REDACTED]');
}

function redactValue(value: unknown, depth = 0): unknown {
  if (depth > 4 || value === null || value === undefined) return value;
  if (typeof value === 'string') return scrubSensitivePatterns(value).slice(0, 600);
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (Array.isArray(value)) {
    return value.slice(0, 20).map((item) => redactValue(item, depth + 1));
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEY_PATTERN.test(k)) {
        out[k] = '[REDACTED]';
      } else {
        out[k] = redactValue(v, depth + 1);
      }
    }
    return out;
  }
  return scrubSensitivePatterns(String(value)).slice(0, 200);
}

export function logEvent(input: {
  level?: LogLevel;
  category: LogCategory;
  message: string;
  storyId?: string | null;
  productionId?: string | null;
  jobId?: string | null;
  actor?: LogActor | null;
  metadata?: Record<string, unknown> | null;
}): StructuredLogEntry {
  const entry: StructuredLogEntry = {
    id: `log-${randomUUID()}`,
    timestamp: new Date().toISOString(),
    level: input.level ?? 'info',
    category: input.category,
    message: scrubSensitivePatterns(String(input.message)).slice(0, 1000),
    storyId: input.storyId ?? null,
    productionId: input.productionId ?? null,
    jobId: input.jobId ?? null,
    actor: input.actor ? { userId: input.actor.userId, role: input.actor.role } : null,
    metadata: input.metadata
      ? (redactValue(input.metadata) as Record<string, unknown>)
      : null,
  };

  logBuffer.unshift(entry);
  if (logBuffer.length > MAX_LOG_ENTRIES) {
    logBuffer.length = MAX_LOG_ENTRIES;
  }
  return structuredClone(entry);
}

export function listLogs(filters?: {
  level?: LogLevel;
  category?: LogCategory;
  productionId?: string;
  storyId?: string;
  jobId?: string;
  limit?: number;
}): StructuredLogEntry[] {
  const limit = Math.max(1, Math.min(200, filters?.limit ?? 100));
  return logBuffer
    .filter((entry) => {
      if (filters?.level && entry.level !== filters.level) return false;
      if (filters?.category && entry.category !== filters.category) return false;
      if (filters?.productionId && entry.productionId !== filters.productionId) return false;
      if (filters?.storyId && entry.storyId !== filters.storyId) return false;
      if (filters?.jobId && entry.jobId !== filters.jobId) return false;
      return true;
    })
    .slice(0, limit)
    .map((e) => structuredClone(e));
}

export function clearLogsForTests(): void {
  logBuffer.length = 0;
}
