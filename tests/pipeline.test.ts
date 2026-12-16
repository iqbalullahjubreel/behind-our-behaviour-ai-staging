import { beforeEach, describe, expect, it, vi } from 'vitest';
import { runCollectResearch } from '../src/server/collectResearch.js';
import { runEnrichResearch } from '../src/server/enrichResearch.js';
import { runRecoverAbstracts } from '../src/server/recoverAbstracts.js';
import { DEFAULT_CONTENT_ID, resetMockStoreForTests, store } from '../src/server/store.js';
import * as textUtils from '../src/server/textUtils.js';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('research pipeline (offline mocked OpenAlex & Crossref)', () => {
  beforeEach(() => {
    resetMockStoreForTests();
    vi.spyOn(textUtils, 'sleep').mockResolvedValue(undefined);
  });

  it('collects from OpenAlex and Crossref, screens relevance, and deduplicates DOIs', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith('https://api.openalex.org/works?')) {
        return jsonResponse({
          results: [
            {
              id: 'https://openalex.org/W1',
              doi: 'https://doi.org/10.1000/procrast-1',
              title: 'Procrastination and Emotion Regulation',
              publication_year: 2022,
              authorships: [{ author: { display_name: 'Jane Doe' } }],
              primary_location: { source: { display_name: 'Behavior Journal' } },
              type: 'article',
              cited_by_count: 14,
              abstract_inverted_index: { Procrastination: [0], involves: [1], mood: [2], repair: [3] },
            },
            {
              id: 'https://openalex.org/W2',
              doi: 'https://doi.org/10.1000/irrelevant',
              title: 'Marine Algae Diversity',
              publication_year: 2021,
              abstract_inverted_index: { Algae: [0], study: [1] },
            },
          ],
        });
      }

      if (url.startsWith('https://api.crossref.org/works?')) {
        return jsonResponse({
          message: {
            items: [
              // Duplicate DOI from OpenAlex should be skipped
              {
                DOI: '10.1000/procrast-1',
                title: ['Procrastination and Emotion Regulation'],
              },
              {
                DOI: '10.1000/procrast-2',
                title: ['Procrastination and Temporal Motivation'],
                author: [{ given: 'John', family: 'Smith' }],
                published: { 'date-parts': [[2021, 5, 1]] },
                'container-title': ['Motivation Science'],
                URL: 'https://doi.org/10.1000/procrast-2',
                abstract: '<jats:p>Procrastination and self-regulation findings.</jats:p>',
              },
            ],
          },
        });
      }

      throw new Error(`Unexpected URL in test: ${url}`);
    });

    vi.stubGlobal('fetch', fetchMock);

    const result = await runCollectResearch({
      contentId: DEFAULT_CONTENT_ID,
      searchPhrases: ['procrastination and emotion regulation'],
      resultsPerSearch: 5,
    });

    expect(result).not.toBeNull();
    expect(result!.openalexChecked).toBe(2);
    expect(result!.openalexSaved).toBe(1);
    expect(result!.crossrefChecked).toBe(2);
    expect(result!.crossrefSaved).toBe(1);
    expect(result!.totalSaved).toBe(2);
    expect(result!.uniqueDois).toBe(2);

    const sources = await store.listSources(DEFAULT_CONTENT_ID);
    expect(sources).toHaveLength(2);
    const papers = await store.listPapers(DEFAULT_CONTENT_ID);
    expect(papers.length).toBe(6); // 4 seeded + 2 newly collected

    const queue = await store.listQueue();
    expect(queue[0].status).toBe('researching');
    expect(queue[0].research_notes).toContain('OpenAlex records saved: 1');
  });

  it('continues if one provider fails and marks topic failed if both fail', async () => {
    const partialFailureFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith('https://api.openalex.org/')) {
        return new Response('OpenAlex down', { status: 503 });
      }
      return jsonResponse({
        message: {
          items: [
            {
              DOI: '10.1000/cr-only',
              title: ['Procrastination Under Deadline Pressure'],
              URL: 'https://doi.org/10.1000/cr-only',
            },
          ],
        },
      });
    });
    vi.stubGlobal('fetch', partialFailureFetch);

    const partialResult = await runCollectResearch({
      contentId: DEFAULT_CONTENT_ID,
      searchPhrases: ['procrastination'],
      resultsPerSearch: 2,
    });
    expect(partialResult?.providerErrors).toHaveLength(1);
    expect(partialResult?.crossrefSaved).toBe(1);

    const bothFailFetch = vi.fn(async () => new Response('Unavailable', { status: 503 }));
    vi.stubGlobal('fetch', bothFailFetch);

    await expect(
      runCollectResearch({
        contentId: DEFAULT_CONTENT_ID,
        searchPhrases: ['procrastination'],
        resultsPerSearch: 2,
      }),
    ).rejects.toThrow('Both research providers failed');

    const queue = await store.listQueue();
    expect(queue[0].status).toBe('failed');
    expect(queue[0].error_message).toContain('Both research providers failed');
  });

  it('returns null when no matching queued topic exists', async () => {
    const res = await runCollectResearch({ contentId: 'non-existent-id' });
    expect(res).toBeNull();
  });

  it('collects research using alternative topic profiles and filters excluded terms', async () => {
    const topic = await store.createQueueTopic('Habit Loops & Daily Cues', 'habit-formation');
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith('https://api.openalex.org/works?')) {
        return jsonResponse({
          results: [
            {
              id: 'https://openalex.org/W-habit-1',
              doi: 'https://doi.org/10.1000/habit-psych',
              title: 'Habit Formation and Behavioral Automaticity in Daily Routines',
              publication_year: 2023,
              abstract_inverted_index: {
                Habit: [0],
                formation: [1],
                depends: [2],
                on: [3],
                context: [4],
                cue: [5],
                repetition: [6],
              },
            },
            {
              id: 'https://openalex.org/W-habit-excluded',
              doi: 'https://doi.org/10.1000/habit-crystal',
              title: 'Crystal Habit Growth in Quartz',
              publication_year: 2023,
              abstract_inverted_index: {
                Crystal: [0],
                habit: [1],
                mineral: [2],
              },
            },
          ],
        });
      }
      if (url.startsWith('https://api.crossref.org/works?')) {
        return jsonResponse({ message: { items: [] } });
      }
      throw new Error(`Unexpected URL: ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    const res = await runCollectResearch({
      contentId: topic.id,
      profileId: 'habit-formation',
      searchPhrases: ['habit formation and automaticity'],
      resultsPerSearch: 5,
    });

    expect(res).not.toBeNull();
    expect(res!.profileId).toBe('habit-formation');
    expect(res!.openalexChecked).toBe(2);
    expect(res!.openalexSaved).toBe(1);
    expect(res!.notes).toContain('Habit Formation (habit-formation)');

    const sources = await store.listSources(topic.id);
    expect(sources).toHaveLength(1);
    expect(sources[0].source_metadata.topic_profile_id).toBe('habit-formation');

    await expect(
      runCollectResearch({ contentId: topic.id, profileId: 'invalid-profile-id' }),
    ).rejects.toThrow('Unknown topic profile');
  });

  it('enriches missing abstracts from Crossref with OpenAlex fallback and tracks missing DOIs', async () => {
    const topic = await store.createQueueTopic('Enrichment Test Topic');
    const crPaperId = 'enrich-cr-1';
    const oaPaperId = 'enrich-oa-1';
    const noDoiPaperId = 'enrich-nodoi-1';

    await store.saveSource({
      content_id: topic.id,
      source_provider: 'openalex',
      source_type: 'academic',
      title: 'Paper One With Crossref Abstract',
      authors: [],
      publication_year: null,
      publication_name: null,
      doi: '10.1000/cr-enrich',
      source_url: 'https://doi.org/10.1000/cr-enrich',
      evidence_note: 'test',
      source_metadata: { abstract: null },
    });
    await store.saveSource({
      content_id: topic.id,
      source_provider: 'openalex',
      source_type: 'academic',
      title: 'Paper Two With OpenAlex Fallback',
      authors: ['Existing Author'],
      publication_year: 2020,
      publication_name: 'Existing Journal',
      doi: '10.1000/oa-enrich',
      source_url: 'https://doi.org/10.1000/oa-enrich',
      evidence_note: 'test',
      source_metadata: { abstract: null },
    });
    await store.saveSource({
      content_id: topic.id,
      source_provider: 'openalex',
      source_type: 'academic',
      title: 'Paper Three Without DOI',
      authors: ['No DOI Author'],
      publication_year: 2019,
      publication_name: 'Journal',
      doi: null,
      source_url: 'https://openalex.org/W999',
      evidence_note: 'test',
      source_metadata: { abstract: null },
    });

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === 'https://api.crossref.org/works/10.1000%2Fcr-enrich') {
        return jsonResponse({
          message: {
            abstract: '<p>Recovered abstract from Crossref API.</p>',
            author: [{ given: 'Alice', family: 'Researcher' }],
            published: { 'date-parts': [[2024]] },
            'container-title': ['Journal of Testing'],
            URL: 'https://doi.org/10.1000/cr-enrich',
          },
        });
      }
      if (url === 'https://api.crossref.org/works/10.1000%2Foa-enrich') {
        return new Response('', { status: 404 });
      }
      if (url === 'https://api.openalex.org/works/https://doi.org/10.1000/oa-enrich') {
        return jsonResponse({
          abstract_inverted_index: {
            Fallback: [0],
            abstract: [1],
            from: [2],
            OpenAlex: [3],
          },
        });
      }
      throw new Error(`Unexpected URL: ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    // Silence unused variable lint on test IDs by checking papers directly
    expect(crPaperId && oaPaperId && noDoiPaperId).toBeTruthy();

    const enrichRes = await runEnrichResearch(topic.id);
    expect(enrichRes.totalMissing).toBe(3);
    expect(enrichRes.enriched).toBe(2);
    expect(enrichRes.noDoi).toBe(1);
    expect(enrichRes.failed).toBe(0);

    const papers = await store.listPapers(topic.id);
    const crPaper = papers.find((p) => p.doi === '10.1000/cr-enrich');
    const oaPaper = papers.find((p) => p.doi === '10.1000/oa-enrich');

    expect(crPaper?.abstract).toBe('Recovered abstract from Crossref API.');
    expect(crPaper?.authors).toEqual(['Alice Researcher']);
    expect(crPaper?.publication_year).toBe(2024);
    expect((crPaper?.metadata.enrichment as { provider: string }).provider).toBe('Crossref');

    expect(oaPaper?.abstract).toBe('Fallback abstract from OpenAlex');
    expect((oaPaper?.metadata.enrichment as { provider: string }).provider).toBe('OpenAlex');
  });

  it('recovers missing abstracts with strict title, DOI, year, and 80-char verification', async () => {
    const topic = await store.createQueueTopic('Recovery Test Topic');
    const longAbstract =
      'This longitudinal behavioral study demonstrates that procrastination correlates strongly with emotion regulation difficulties across academic tasks.';

    await store.saveSource({
      content_id: topic.id,
      source_provider: 'crossref',
      source_type: 'academic',
      title: 'Exact Title Match Paper',
      authors: ['A. Scholar'],
      publication_year: 2022,
      publication_name: 'Psych Review',
      doi: null,
      source_url: 'https://example.org/paper-title',
      evidence_note: 'test',
      source_metadata: { abstract: null },
    });

    await store.saveSource({
      content_id: topic.id,
      source_provider: 'crossref',
      source_type: 'academic',
      title: 'Short Abstract Rejected Paper',
      authors: ['B. Scholar'],
      publication_year: 2022,
      publication_name: 'Psych Review',
      doi: '10.1000/short-abs',
      source_url: 'https://doi.org/10.1000/short-abs',
      evidence_note: 'test',
      source_metadata: { abstract: null },
    });

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('query.bibliographic=Exact+Title+Match+Paper')) {
        return jsonResponse({
          message: {
            items: [
              // Wrong year should be skipped
              {
                title: ['Exact Title Match Paper'],
                'published-print': { 'date-parts': [[2015]] },
                abstract: longAbstract,
              },
              // Matching year (+/- 1) and exact title succeeds
              {
                title: ['Exact Title Match Paper'],
                'published-online': { 'date-parts': [[2023]] },
                abstract: `<jats:p>${longAbstract}</jats:p>`,
              },
            ],
          },
        });
      }
      if (url === 'https://api.crossref.org/works/10.1000%2Fshort-abs') {
        return jsonResponse({
          message: {
            title: ['Short Abstract Rejected Paper'],
            DOI: '10.1000/short-abs',
            published: { 'date-parts': [[2022]] },
            abstract: 'Too short (<80 chars).',
          },
        });
      }
      if (url === 'https://api.openalex.org/works/https://doi.org/10.1000%2Fshort-abs') {
        return new Response('', { status: 404 });
      }
      throw new Error(`Unexpected URL: ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    const recoveryRes = await runRecoverAbstracts(topic.id);
    expect(recoveryRes.missingFound).toBe(2);
    expect(recoveryRes.recovered).toBe(1);
    expect(recoveryRes.failed).toBe(1);

    const papers = await store.listPapers(topic.id);
    const recoveredPaper = papers.find((p) => p.title === 'Exact Title Match Paper');
    expect(recoveredPaper?.abstract).toBe(longAbstract);
    expect(recoveredPaper?.metadata.abstract_recovery).toMatchObject({
      provider: 'crossref',
      match_method: 'exact_title',
    });
  });
});
