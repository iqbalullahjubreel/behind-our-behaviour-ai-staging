import { DEFAULT_CONTENT_ID, ResearchPaper, store } from './store.js';
import {
  PUBLIC_HEADERS,
  cleanNullableText,
  fetchJsonWithTimeout,
  normalizeDoi,
  reconstructOpenAlexAbstract,
  sleep,
} from './textUtils.js';

interface EnrichmentData {
  abstract: string;
  title: string | null;
  authors: string[];
  year: number | null;
  publication_name: string | null;
  source_url: string | null;
  provider: 'Crossref' | 'OpenAlex';
}

export interface EnrichResearchResult {
  contentId: string;
  totalMissing: number;
  enriched: number;
  failed: number;
  noDoi: number;
  logs: string[];
}

async function getCrossrefData(doi: string, logs: string[]): Promise<EnrichmentData | null> {
  const cleanDoi = normalizeDoi(doi);
  if (!cleanDoi) return null;

  const url = `https://api.crossref.org/works/${encodeURIComponent(cleanDoi)}`;
  try {
    const { status, data } = await fetchJsonWithTimeout<{
      message?: {
        abstract?: string;
        author?: Array<{ given?: string; family?: string }>;
        published?: { 'date-parts'?: number[][] };
        title?: string[];
        'container-title'?: string[];
        URL?: string;
      };
    }>(url, { headers: PUBLIC_HEADERS }, 20000);

    if (status !== 200 || !data?.message) {
      logs.push(`  Crossref returned status: ${status}`);
      return null;
    }

    const msg = data.message;
    const abstract = cleanNullableText(msg.abstract);
    if (!abstract) return null;

    const authors = (msg.author ?? [])
      .map((a) => [a.given, a.family].filter(Boolean).join(' '))
      .filter(Boolean);

    const dateParts = msg.published?.['date-parts'] ?? [];
    const year =
      dateParts.length > 0 && Array.isArray(dateParts[0]) && dateParts[0].length > 0
        ? dateParts[0][0]
        : null;

    const title = Array.isArray(msg.title) && msg.title.length > 0 ? msg.title[0] : null;
    const publicationName =
      Array.isArray(msg['container-title']) && msg['container-title'].length > 0
        ? msg['container-title'][0]
        : null;

    return {
      abstract,
      title,
      authors,
      year,
      publication_name: publicationName,
      source_url: msg.URL ?? null,
      provider: 'Crossref',
    };
  } catch (error) {
    const errMsg = error instanceof Error ? error.message : String(error);
    logs.push(`  Crossref error: ${errMsg}`);
    return null;
  }
}

async function getOpenAlexData(doi: string, logs: string[]): Promise<EnrichmentData | null> {
  const cleanDoi = normalizeDoi(doi);
  if (!cleanDoi) return null;

  const url = `https://api.openalex.org/works/https://doi.org/${cleanDoi}`;
  try {
    const { status, data } = await fetchJsonWithTimeout<{
      abstract_inverted_index?: Record<string, number[]>;
      title?: string;
      authorships?: Array<{ author?: { display_name?: string } }>;
      publication_year?: number;
      primary_location?: { source?: { display_name?: string } | null } | null;
      doi?: string;
    }>(url, { headers: PUBLIC_HEADERS }, 20000);

    if (status !== 200 || !data) return null;

    const abstract = reconstructOpenAlexAbstract(data.abstract_inverted_index);
    if (!abstract) return null;

    const authors = (data.authorships ?? [])
      .map((a) => a.author?.display_name)
      .filter((name): name is string => Boolean(name));

    return {
      abstract,
      title: data.title ?? null,
      authors,
      year: data.publication_year ?? null,
      publication_name: data.primary_location?.source?.display_name ?? null,
      source_url: data.doi ?? null,
      provider: 'OpenAlex',
    };
  } catch (error) {
    const errMsg = error instanceof Error ? error.message : String(error);
    logs.push(`  OpenAlex error: ${errMsg}`);
    return null;
  }
}

export async function runEnrichResearch(
  contentId = DEFAULT_CONTENT_ID,
  onProgress?: (update: { stage: string; percent: number; message: string }) => void,
): Promise<EnrichResearchResult> {
  const logs: string[] = [];
  onProgress?.({
    stage: 'loading_papers',
    percent: 10,
    message: 'Loading papers missing abstracts...',
  });
  const allPapers = await store.listPapers(contentId);
  const missingPapers = allPapers.filter((p) => !cleanNullableText(p.abstract));

  logs.push(`Papers missing abstracts: ${missingPapers.length}`);

  let enriched = 0;
  let failed = 0;
  let noDoi = 0;

  for (let i = 0; i < missingPapers.length; i++) {
    const paper = missingPapers[i];
    const pct = 15 + Math.round(((i + 1) / Math.max(missingPapers.length, 1)) * 75);
    onProgress?.({
      stage: 'enriching',
      percent: pct,
      message: `Enriching paper ${i + 1} of ${missingPapers.length}...`,
    });
    logs.push(`[${i + 1}/${missingPapers.length}] ${paper.title}`);

    if (!paper.doi) {
      logs.push('  No DOI available. Skipping.');
      noDoi += 1;
      continue;
    }

    let enrichment = await getCrossrefData(paper.doi, logs);
    if (enrichment) {
      logs.push('  Abstract retrieved from Crossref.');
    } else {
      logs.push('  Crossref unavailable. Trying OpenAlex...');
      enrichment = await getOpenAlexData(paper.doi, logs);
    }

    if (!enrichment) {
      logs.push('  No abstract found from either provider.');
      failed += 1;
      continue;
    }

    const existingMetadata =
      paper.metadata && typeof paper.metadata === 'object' ? { ...paper.metadata } : {};

    existingMetadata.enrichment = {
      provider: enrichment.provider,
      retrieved_at: new Date().toISOString(),
    };

    const updates: Partial<ResearchPaper> = {
      abstract: enrichment.abstract,
      metadata: existingMetadata,
    };

    if ((!paper.authors || paper.authors.length === 0) && enrichment.authors.length > 0) {
      updates.authors = enrichment.authors;
    }
    if (!paper.publication_year && enrichment.year) {
      updates.publication_year = enrichment.year;
    }
    if (!paper.publication_name && enrichment.publication_name) {
      updates.publication_name = enrichment.publication_name;
    }
    if (!paper.source_url && enrichment.source_url) {
      updates.source_url = enrichment.source_url;
    }

    await store.updatePaper(paper.id, updates);
    enriched += 1;
    logs.push(`  Successfully enriched using ${enrichment.provider}.`);

    await sleep(300);
  }

  logs.push(
    `Enrichment summary — Missing: ${missingPapers.length}, Enriched: ${enriched}, Failed: ${failed}, Without DOI: ${noDoi}`,
  );

  return {
    contentId,
    totalMissing: missingPapers.length,
    enriched,
    failed,
    noDoi,
    logs,
  };
}
