import { DEFAULT_CONTENT_ID, ResearchPaper, store } from './store.js';
import {
  PUBLIC_HEADERS,
  cleanRecoveredAbstract,
  fetchJsonWithTimeout,
  normalizeDoi,
  normalizeTitle,
  reconstructOpenAlexAbstract,
  sleep,
} from './textUtils.js';

interface RecoveryMatch {
  abstract: string;
  provider: 'crossref' | 'openalex';
  match_method: 'doi' | 'exact_title';
}

export interface RecoverAbstractsResult {
  contentId: string;
  missingFound: number;
  recovered: number;
  failed: number;
  logs: string[];
}

function titleMatches(candidateTitle: string | null | undefined, paper: ResearchPaper): boolean {
  return normalizeTitle(candidateTitle) === normalizeTitle(paper.title);
}

function yearMatches(
  candidateYear: number | string | null | undefined,
  paperYear: number | null | undefined,
): boolean {
  if (!candidateYear || !paperYear) return true;
  const c = Number(candidateYear);
  const p = Number(paperYear);
  if (!Number.isFinite(c) || !Number.isFinite(p)) return true;
  return Math.abs(c - p) <= 1;
}

function doiMatches(
  candidateDoi: string | null | undefined,
  paperDoi: string | null | undefined,
): boolean {
  if (!paperDoi) return true;
  if (!candidateDoi) return false;
  return normalizeDoi(candidateDoi) === normalizeDoi(paperDoi);
}

async function searchCrossref(paper: ResearchPaper, logs: string[]): Promise<RecoveryMatch | null> {
  const doi = paper.doi;
  interface CrossrefCandidate {
    title?: string[];
    DOI?: string;
    'published-print'?: { 'date-parts'?: number[][] };
    'published-online'?: { 'date-parts'?: number[][] };
    published?: { 'date-parts'?: number[][] };
    abstract?: string;
  }

  let candidates: CrossrefCandidate[] = [];

  try {
    if (doi) {
      const url = `https://api.crossref.org/works/${encodeURIComponent(doi)}`;
      const { data } = await fetchJsonWithTimeout<{ message?: CrossrefCandidate }>(
        url,
        { headers: PUBLIC_HEADERS },
        25000,
      );
      if (data?.message) candidates = [data.message];
    } else {
      const params = new URLSearchParams({
        'query.bibliographic': paper.title,
        rows: '5',
      });
      const { data } = await fetchJsonWithTimeout<{
        message?: { items?: CrossrefCandidate[] };
      }>(`https://api.crossref.org/works?${params.toString()}`, { headers: PUBLIC_HEADERS }, 25000);
      candidates = data?.message?.items ?? [];
    }
  } catch (error) {
    logs.push(`    Crossref request failed: ${error instanceof Error ? error.message : String(error)}`);
    return null;
  }

  for (const candidate of candidates) {
    const candidateTitle = candidate.title?.[0] ?? null;
    if (!titleMatches(candidateTitle, paper)) continue;
    if (!doiMatches(candidate.DOI, doi)) continue;

    const dateParts =
      (
        candidate['published-print'] ??
        candidate['published-online'] ??
        candidate.published ??
        {}
      )['date-parts'] ?? [];
    const candidateYear =
      dateParts.length > 0 && Array.isArray(dateParts[0]) ? dateParts[0][0] : null;

    if (!yearMatches(candidateYear, paper.publication_year)) continue;

    const abstract = cleanRecoveredAbstract(candidate.abstract);
    if (abstract) {
      return {
        abstract,
        provider: 'crossref',
        match_method: doi ? 'doi' : 'exact_title',
      };
    }
  }

  return null;
}

async function searchOpenAlex(paper: ResearchPaper, logs: string[]): Promise<RecoveryMatch | null> {
  const doi = paper.doi;
  interface OpenAlexCandidate {
    title?: string;
    doi?: string;
    publication_year?: number;
    abstract_inverted_index?: Record<string, number[]>;
  }

  let candidates: OpenAlexCandidate[] = [];

  try {
    if (doi) {
      const url = `https://api.openalex.org/works/https://doi.org/${encodeURIComponent(doi)}`;
      const { data } = await fetchJsonWithTimeout<OpenAlexCandidate>(
        url,
        { headers: PUBLIC_HEADERS },
        25000,
      );
      if (data) candidates = [data];
    } else {
      const params = new URLSearchParams({
        search: paper.title,
        'per-page': '5',
      });
      const { data } = await fetchJsonWithTimeout<{ results?: OpenAlexCandidate[] }>(
        `https://api.openalex.org/works?${params.toString()}`,
        { headers: PUBLIC_HEADERS },
        25000,
      );
      candidates = data?.results ?? [];
    }
  } catch (error) {
    logs.push(`    OpenAlex request failed: ${error instanceof Error ? error.message : String(error)}`);
    return null;
  }

  for (const candidate of candidates) {
    if (!titleMatches(candidate.title, paper)) continue;

    const candidateDoi = candidate.doi
      ? candidate.doi.replace('https://doi.org/', '')
      : null;
    if (!doiMatches(candidateDoi, doi)) continue;
    if (!yearMatches(candidate.publication_year, paper.publication_year)) continue;

    const reconstructed = reconstructOpenAlexAbstract(candidate.abstract_inverted_index);
    const abstract = cleanRecoveredAbstract(reconstructed);
    if (abstract) {
      return {
        abstract,
        provider: 'openalex',
        match_method: doi ? 'doi' : 'exact_title',
      };
    }
  }

  return null;
}

export async function runRecoverAbstracts(
  contentId = DEFAULT_CONTENT_ID,
  onProgress?: (update: { stage: string; percent: number; message: string }) => void,
): Promise<RecoverAbstractsResult> {
  const logs: string[] = [];
  onProgress?.({
    stage: 'loading_papers',
    percent: 10,
    message: 'Scanning papers for missing abstracts...',
  });
  const allPapers = await store.listPapers(contentId);
  const missingPapers = allPapers.filter((p) => !(p.abstract ?? '').trim());

  logs.push(`Missing abstracts found: ${missingPapers.length}`);

  let recovered = 0;
  let failed = 0;

  for (let i = 0; i < missingPapers.length; i++) {
    const paper = missingPapers[i];
    const pct = 15 + Math.round(((i + 1) / Math.max(missingPapers.length, 1)) * 75);
    onProgress?.({
      stage: 'recovering',
      percent: pct,
      message: `Recovering abstract ${i + 1} of ${missingPapers.length}...`,
    });
    logs.push(`[${i + 1}/${missingPapers.length}] ${paper.title}`);

    let recovery = await searchCrossref(paper, logs);
    if (!recovery) {
      await sleep(150);
      recovery = await searchOpenAlex(paper, logs);
    }

    if (recovery) {
      const metadata =
        paper.metadata && typeof paper.metadata === 'object' ? { ...paper.metadata } : {};
      metadata.abstract_recovery = {
        provider: recovery.provider,
        match_method: recovery.match_method,
        retrieved_at: new Date().toISOString(),
      };

      await store.updatePaper(paper.id, {
        abstract: recovery.abstract,
        metadata,
      });

      recovered += 1;
      logs.push(`    RECOVERED via ${recovery.provider} (${recovery.match_method})`);
    } else {
      failed += 1;
      logs.push('    No verified abstract found');
    }

    await sleep(150);
  }

  logs.push(`Recovery complete — Recovered: ${recovered}, Unrecovered/failed: ${failed}`);

  return {
    contentId,
    missingFound: missingPapers.length,
    recovered,
    failed,
    logs,
  };
}
