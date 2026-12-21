import { store } from './store.js';
import {
  PUBLIC_HEADERS,
  cleanText,
  fetchJsonWithTimeout,
  isRelevantToTopic,
  normalizeDoi,
  reconstructOpenAlexAbstract,
  sleep,
} from './textUtils.js';
import {
  DEFAULT_TOPIC_PROFILE_ID,
  TOPIC_PROFILES,
  TopicEvaluationProfile,
  resolveTopicProfile,
} from './topicProfiles.js';

export const DEFAULT_SEARCH_PHRASES = TOPIC_PROFILES[DEFAULT_TOPIC_PROFILE_ID].searchPhrases;

export const DEFAULT_RESULTS_PER_SEARCH = 10;

interface OpenAlexItem {
  id?: string;
  doi?: string;
  title?: string;
  publication_year?: number;
  authorships?: Array<{ author?: { display_name?: string } }>;
  primary_location?: { source?: { display_name?: string } | null } | null;
  best_oa_location?: { landing_page_url?: string } | null;
  type?: string;
  cited_by_count?: number;
  abstract_inverted_index?: Record<string, number[]> | null;
}

interface CrossrefItem {
  DOI?: string;
  title?: string[];
  author?: Array<{ given?: string; family?: string }>;
  published?: { 'date-parts'?: number[][] };
  'container-title'?: string[];
  URL?: string;
  type?: string;
  publisher?: string;
  abstract?: string;
}

export interface CollectResearchResult {
  topicId: string;
  topic: string;
  profileId: string;
  profileDisplayName: string;
  openalexChecked: number;
  openalexSaved: number;
  crossrefChecked: number;
  crossrefSaved: number;
  totalSaved: number;
  skippedDuplicates: number;
  uniqueDois: number;
  providerErrors: string[];
  notes: string;
  logs: string[];
}

async function collectOpenAlex(
  contentId: string,
  profile: TopicEvaluationProfile,
  existingDois: Set<string>,
  seenDois: Set<string>,
  searchPhrases: string[],
  resultsPerSearch: number,
  logs: string[],
): Promise<{ checked: number; saved: number; skippedDuplicates: number }> {
  let saved = 0;
  let checked = 0;
  let skippedDuplicates = 0;

  for (const phrase of searchPhrases) {
    const params = new URLSearchParams({
      search: phrase,
      'per-page': String(resultsPerSearch),
      select:
        'id,doi,title,publication_year,authorships,primary_location,best_oa_location,type,cited_by_count,abstract_inverted_index',
    });

    const url = `https://api.openalex.org/works?${params.toString()}`;
    const { data } = await fetchJsonWithTimeout<{ results?: OpenAlexItem[] }>(
      url,
      { headers: PUBLIC_HEADERS },
      45000,
    );

    if (!data || typeof data !== 'object') {
      throw new Error('OpenAlex returned an invalid response.');
    }

    for (const item of data.results ?? []) {
      checked += 1;

      const title = cleanText(item.title);
      const abstract = reconstructOpenAlexAbstract(item.abstract_inverted_index);

      if (
        !isRelevantToTopic(
          title,
          abstract,
          profile.primarySearchTerms,
          profile.excludedTerms ?? [],
        )
      ) {
        continue;
      }

      const doi = normalizeDoi(item.doi);
      if (doi && (seenDois.has(doi) || existingDois.has(doi))) {
        skippedDuplicates += 1;
        continue;
      }

      const bestOa = item.best_oa_location ?? {};
      const primaryLoc = item.primary_location ?? {};
      const pubSource = primaryLoc.source ?? {};

      const sourceUrl = doi
        ? `https://doi.org/${doi}`
        : bestOa.landing_page_url || item.id || '';

      if (!title || !sourceUrl) {
        continue;
      }

      const authors: string[] = [];
      for (const entry of item.authorships ?? []) {
        const name = entry?.author?.display_name;
        if (name) authors.push(name);
      }

      const didSave = await store.saveSource({
        content_id: contentId,
        source_provider: 'openalex',
        source_type: 'academic',
        title,
        authors,
        publication_year: item.publication_year ?? null,
        publication_name: pubSource.display_name ?? null,
        doi: doi || null,
        source_url: sourceUrl,
        evidence_note:
          'Academic metadata retrieved automatically. Relevance was screened using title and abstract text. Research findings have not yet been evaluated.',
        source_metadata: {
          openalex_id: item.id,
          work_type: item.type,
          cited_by_count: item.cited_by_count,
          search_phrase: phrase,
          topic_profile_id: profile.id,
          abstract: abstract || null,
        },
      });

      if (didSave) {
        saved += 1;
        if (doi) seenDois.add(doi);
      } else {
        skippedDuplicates += 1;
      }
    }

    await sleep(150);
  }

  logs.push(`OpenAlex checked: ${checked}; saved: ${saved}; duplicates skipped: ${skippedDuplicates}`);
  return { checked, saved, skippedDuplicates };
}

async function collectCrossref(
  contentId: string,
  profile: TopicEvaluationProfile,
  existingDois: Set<string>,
  seenDois: Set<string>,
  searchPhrases: string[],
  resultsPerSearch: number,
  logs: string[],
): Promise<{ checked: number; saved: number; skippedDuplicates: number }> {
  let saved = 0;
  let checked = 0;
  let skippedDuplicates = 0;

  for (const phrase of searchPhrases) {
    const params = new URLSearchParams({
      'query.bibliographic': phrase,
      rows: String(resultsPerSearch),
      select: 'DOI,title,author,published,container-title,URL,type,publisher,abstract',
    });

    const url = `https://api.crossref.org/works?${params.toString()}`;
    const { data } = await fetchJsonWithTimeout<{ message?: { items?: CrossrefItem[] } }>(
      url,
      { headers: PUBLIC_HEADERS },
      45000,
    );

    if (!data || typeof data !== 'object') {
      throw new Error('Crossref returned an invalid response.');
    }

    const items = data.message?.items ?? [];
    for (const item of items) {
      if (!item || typeof item !== 'object') continue;
      checked += 1;

      const title = cleanText(item.title);
      const abstract = cleanText(item.abstract);

      if (
        !isRelevantToTopic(
          title,
          abstract,
          profile.primarySearchTerms,
          profile.excludedTerms ?? [],
        )
      ) {
        continue;
      }

      const doi = normalizeDoi(item.DOI);
      if (doi && (seenDois.has(doi) || existingDois.has(doi))) {
        skippedDuplicates += 1;
        continue;
      }

      const sourceUrl = doi ? `https://doi.org/${doi}` : item.URL || '';
      if (!title || !sourceUrl) {
        continue;
      }

      const authors: string[] = [];
      for (const author of item.author ?? []) {
        if (!author || typeof author !== 'object') continue;
        const name = [author.given, author.family].filter(Boolean).join(' ');
        if (name) authors.push(name);
      }

      const dateParts = item.published?.['date-parts'] ?? [];
      const year =
        dateParts.length > 0 && Array.isArray(dateParts[0]) && dateParts[0].length > 0
          ? dateParts[0][0]
          : null;

      const publication = cleanText(item['container-title']) || null;

      const didSave = await store.saveSource({
        content_id: contentId,
        source_provider: 'crossref',
        source_type: 'academic',
        title,
        authors,
        publication_year: year,
        publication_name: publication,
        doi: doi || null,
        source_url: sourceUrl,
        evidence_note:
          'Academic metadata retrieved automatically. Relevance was screened using title and abstract text. Research findings have not yet been evaluated.',
        source_metadata: {
          work_type: item.type,
          publisher: item.publisher,
          search_phrase: phrase,
          topic_profile_id: profile.id,
          abstract: abstract || null,
        },
      });

      if (didSave) {
        saved += 1;
        if (doi) seenDois.add(doi);
      } else {
        skippedDuplicates += 1;
      }
    }

    await sleep(150);
  }

  logs.push(`Crossref checked: ${checked}; saved: ${saved}; duplicates skipped: ${skippedDuplicates}`);
  return { checked, saved, skippedDuplicates };
}

export type PipelineProgressCallback = (update: {
  stage: string;
  percent: number;
  message: string;
}) => void;

export async function runCollectResearch(options?: {
  contentId?: string;
  profileId?: string;
  customProfile?: TopicEvaluationProfile;
  searchPhrases?: string[];
  resultsPerSearch?: number;
  onProgress?: PipelineProgressCallback;
}): Promise<CollectResearchResult | null> {
  // Validate explicit profile overrides before touching queue state
  const explicitProfile =
    options?.profileId !== undefined || options?.customProfile !== undefined
      ? resolveTopicProfile(options?.profileId, options?.customProfile)
      : null;

  const logs: string[] = [];
  const topicRecord = await store.getNextTopic(options?.contentId);

  if (!topicRecord) {
    logs.push('No matching topic found. Nothing to process.');
    return null;
  }

  const profile =
    explicitProfile ??
    resolveTopicProfile(topicRecord.topic_profile_id ?? DEFAULT_TOPIC_PROFILE_ID);

  const searchPhrases =
    options?.searchPhrases && options.searchPhrases.length > 0
      ? options.searchPhrases
      : profile.searchPhrases;
  const resultsPerSearch = options?.resultsPerSearch ?? DEFAULT_RESULTS_PER_SEARCH;

  logs.push(`Researching topic: ${topicRecord.topic}`);
  logs.push(`Content ID: ${topicRecord.id}`);
  logs.push(`Topic profile: ${profile.id} (${profile.displayName})`);

  await store.updateTopic(topicRecord.id, {
    status: 'researching',
    error_message: null,
  });

  // Seed existing normalized DOIs so re-running collection does not duplicate records across runs/providers
  const [existingPapers, existingSources] = await Promise.all([
    store.listPapers(topicRecord.id),
    store.listSources(topicRecord.id),
  ]);
  const existingDois = new Set<string>();
  for (const paper of existingPapers) {
    const norm = normalizeDoi(paper.doi);
    if (norm) existingDois.add(norm);
  }
  for (const source of existingSources) {
    const norm = normalizeDoi(source.doi);
    if (norm) existingDois.add(norm);
  }

  const seenDois = new Set<string>();
  const providerErrors: string[] = [];
  let openalexChecked = 0;
  let openalexSaved = 0;
  let crossrefChecked = 0;
  let crossrefSaved = 0;
  let skippedDuplicates = 0;

  try {
    options?.onProgress?.({
      stage: 'collecting_openalex',
      percent: 20,
      message: `Querying OpenAlex for ${profile.displayName}...`,
    });
    try {
      const oa = await collectOpenAlex(
        topicRecord.id,
        profile,
        existingDois,
        seenDois,
        searchPhrases,
        resultsPerSearch,
        logs,
      );
      openalexChecked = oa.checked;
      openalexSaved = oa.saved;
      skippedDuplicates += oa.skippedDuplicates;
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      providerErrors.push(`OpenAlex: ${msg.slice(0, 400)}`);
      logs.push(`OpenAlex failed: ${msg}`);
    }

    options?.onProgress?.({
      stage: 'collecting_crossref',
      percent: 55,
      message: `Querying Crossref for ${profile.displayName}...`,
    });
    try {
      const cr = await collectCrossref(
        topicRecord.id,
        profile,
        existingDois,
        seenDois,
        searchPhrases,
        resultsPerSearch,
        logs,
      );
      crossrefChecked = cr.checked;
      crossrefSaved = cr.saved;
      skippedDuplicates += cr.skippedDuplicates;
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      providerErrors.push(`Crossref: ${msg.slice(0, 400)}`);
      logs.push(`Crossref failed: ${msg}`);
    }

    if (providerErrors.length === 2) {
      throw new Error(`Both research providers failed. ${providerErrors.join(' | ')}`);
    }

    const totalSaved = openalexSaved + crossrefSaved;
    const screeningNote =
      profile.id === DEFAULT_TOPIC_PROFILE_ID
        ? 'Records were screened for procrastination-related title or abstract text. '
        : `Records were screened for ${profile.displayName.toLowerCase()}-related title or abstract text (profile: ${profile.id}). `;

    let notes =
      'Focused academic source discovery completed.\n' +
      `Topic profile: ${profile.displayName} (${profile.id})\n` +
      `OpenAlex records checked: ${openalexChecked}\n` +
      `OpenAlex records saved: ${openalexSaved}\n` +
      `Crossref records checked: ${crossrefChecked}\n` +
      `Crossref records saved: ${crossrefSaved}\n` +
      `Total records saved or submitted: ${totalSaved}\n` +
      `Duplicate records skipped: ${skippedDuplicates}\n` +
      `Unique DOI values saved in run: ${seenDois.size}\n\n` +
      screeningNote +
      'Some records may still need manual relevance review. ' +
      'Metadata and abstracts are not proof that a paper supports a particular claim.\n';

    if (providerErrors.length > 0) {
      notes += `\nProvider warnings:\n${providerErrors.join('\n')}`;
    }

    options?.onProgress?.({
      stage: 'saving_notes',
      percent: 90,
      message: 'Saving research collection notes...',
    });

    await store.updateTopic(topicRecord.id, {
      research_notes: notes,
      status: 'researching',
      error_message: null,
    });

    logs.push(`Research collection finished. Saved: ${totalSaved}; duplicates skipped: ${skippedDuplicates}`);

    return {
      topicId: topicRecord.id,
      topic: topicRecord.topic,
      profileId: profile.id,
      profileDisplayName: profile.displayName,
      openalexChecked,
      openalexSaved,
      crossrefChecked,
      crossrefSaved,
      totalSaved,
      skippedDuplicates,
      uniqueDois: seenDois.size,
      providerErrors,
      notes,
      logs,
    };
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    await store.updateTopic(topicRecord.id, {
      status: 'failed',
      error_message: msg.slice(0, 1000),
    });
    throw error;
  }
}
