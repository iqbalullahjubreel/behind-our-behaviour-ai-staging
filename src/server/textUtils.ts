export const PUBLIC_HEADERS: Record<string, string> = {
  'User-Agent': 'BehindOurBehaviour/1.0 (academic research pipeline)',
  Accept: 'application/json',
};

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  ndash: '–',
  mdash: '—',
  lsquo: '‘',
  rsquo: '’',
  ldquo: '“',
  rdquo: '”',
};

export function decodeHtmlEntities(input: string): string {
  return input.replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z]+);/g, (match, entity) => {
    if (entity.startsWith('#x') || entity.startsWith('#X')) {
      const code = parseInt(entity.slice(2), 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : match;
    }
    if (entity.startsWith('#')) {
      const code = parseInt(entity.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : match;
    }
    return NAMED_ENTITIES[entity.toLowerCase()] ?? match;
  });
}

export function cleanText(value: unknown): string {
  if (!value) return '';
  const raw = Array.isArray(value) ? (value[0] ?? '') : value;
  const unescaped = decodeHtmlEntities(String(raw));
  const stripped = unescaped.replace(/<[^>]+>/g, ' ');
  return stripped.replace(/\s+/g, ' ').trim();
}

export function cleanNullableText(value: unknown): string | null {
  const cleaned = cleanText(value);
  return cleaned || null;
}

export function cleanRecoveredAbstract(value: unknown): string | null {
  const cleaned = cleanText(value);
  return cleaned.length >= 80 ? cleaned : null;
}

export function reconstructOpenAlexAbstract(
  invertedIndex: Record<string, number[]> | null | undefined,
): string {
  if (!invertedIndex || typeof invertedIndex !== 'object' || Array.isArray(invertedIndex)) {
    return '';
  }

  const words: Array<[number, string]> = [];
  for (const [word, positions] of Object.entries(invertedIndex)) {
    if (!Array.isArray(positions)) continue;
    for (const pos of positions) {
      if (typeof pos === 'number' && Number.isFinite(pos)) {
        words.push([pos, word]);
      }
    }
  }

  words.sort((a, b) => a[0] - b[0]);
  return cleanText(words.map(([, word]) => word).join(' '));
}

export function normalizeDoi(doi: unknown): string {
  if (!doi) return '';
  return String(doi)
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\/(dx\.)?doi\.org\//i, '')
    .replace(/[.\s]+$/, '');
}

export function normalizeTitle(value: unknown): string {
  if (!value) return '';
  const unescaped = decodeHtmlEntities(String(value)).toLowerCase();
  const noTags = unescaped.replace(/<[^>]+>/g, ' ');
  const alnum = noTags.replace(/[^a-z0-9]+/g, ' ');
  return alnum.trim().replace(/\s+/g, ' ');
}

export function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function isRelevantToTopic(
  title: string,
  abstract: string,
  primarySearchTerms: string[],
  excludedTerms: string[] = [],
): boolean {
  const searchable = `${title} ${abstract}`.toLowerCase();

  for (const excluded of excludedTerms) {
    const cleanExcluded = excluded.trim().toLowerCase();
    if (cleanExcluded && searchable.includes(cleanExcluded)) {
      return false;
    }
  }

  return primarySearchTerms.some((term) => {
    const cleanTerm = term.trim().toLowerCase();
    if (!cleanTerm) return false;
    return searchable.includes(cleanTerm);
  });
}

export function isRelevantToProcrastination(title: string, abstract: string): boolean {
  return isRelevantToTopic(title, abstract, ['procrastinat']);
}

export async function fetchJsonWithTimeout<T = unknown>(
  url: string,
  init: RequestInit = {},
  timeoutMs = 25000,
): Promise<{ status: number; data: T | null }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      ...init,
      signal: controller.signal,
    });
    if (response.status === 404) {
      return { status: 404, data: null };
    }
    const text = await response.text();
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}: ${text.slice(0, 300)}`);
    }
    return {
      status: response.status,
      data: text ? (JSON.parse(text) as T) : null,
    };
  } finally {
    clearTimeout(timer);
  }
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
