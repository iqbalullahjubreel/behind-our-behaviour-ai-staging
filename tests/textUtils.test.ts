import { describe, expect, it, vi } from 'vitest';
import {
  cleanNullableText,
  cleanRecoveredAbstract,
  cleanText,
  decodeHtmlEntities,
  fetchJsonWithTimeout,
  isRelevantToProcrastination,
  normalizeDoi,
  normalizeTitle,
  reconstructOpenAlexAbstract,
} from '../src/server/textUtils.js';

describe('textUtils', () => {
  it('decodes named and numeric HTML entities', () => {
    expect(decodeHtmlEntities('Self-regulation &amp; mood &#8212; test &#x2019;ok&#x2019;')).toBe(
      'Self-regulation & mood — test ’ok’',
    );
    expect(decodeHtmlEntities('Unknown &madeup; entity')).toBe('Unknown &madeup; entity');
  });

  it('cleans HTML/JATS markup and collapses whitespace', () => {
    expect(cleanText('<jats:p>Procrastination &amp;   emotion\n\tregulation.</jats:p>')).toBe(
      'Procrastination & emotion regulation.',
    );
    expect(cleanText(['  First  <i>item</i>  ', 'Second'])).toBe('First item');
    expect(cleanText('')).toBe('');
    expect(cleanNullableText('   ')).toBeNull();
  });

  it('enforces 80-character minimum in cleanRecoveredAbstract', () => {
    expect(cleanRecoveredAbstract('Too short abstract.')).toBeNull();
    const valid =
      'This empirical study investigates procrastination and self-regulatory failure across undergraduate cohorts over a full semester.';
    expect(cleanRecoveredAbstract(`<p>${valid}</p>`)).toBe(valid);
  });

  it('reconstructs OpenAlex inverted index abstracts in word-position order', () => {
    const inverted = {
      regulation: [3],
      Procrastination: [0],
      reflects: [1],
      emotional: [2],
      failure: [4],
    };
    expect(reconstructOpenAlexAbstract(inverted)).toBe(
      'Procrastination reflects emotional regulation failure',
    );
    expect(reconstructOpenAlexAbstract(null)).toBe('');
    expect(reconstructOpenAlexAbstract(undefined)).toBe('');
  });

  it('normalizes DOIs and titles consistently', () => {
    expect(normalizeDoi(' HTTPS://DX.DOI.ORG/10.1037/0033-2909.133.1.65. ')).toBe(
      '10.1037/0033-2909.133.1.65',
    );
    expect(normalizeDoi('')).toBe('');
    expect(normalizeTitle('The <em>Nature</em> of Procrastination: A Review!')).toBe(
      'the nature of procrastination a review',
    );
  });

  it('screens procrastination relevance across title and abstract', () => {
    expect(isRelevantToProcrastination('Academic Procrastinators', '')).toBe(true);
    expect(isRelevantToProcrastination('Time Management', 'Chronic procrastinating behaviour')).toBe(
      true,
    );
    expect(isRelevantToProcrastination('Sleep Hygiene', 'Circadian rhythm regulation')).toBe(false);
  });

  it('handles 200, 404, and non-OK responses in fetchJsonWithTimeout', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ ok: true }), { status: 200 }),
      )
      .mockResolvedValueOnce(new Response('', { status: 404 }))
      .mockResolvedValueOnce(new Response('Server error', { status: 500 }));

    vi.stubGlobal('fetch', fetchMock);

    await expect(fetchJsonWithTimeout('https://example.test/ok')).resolves.toEqual({
      status: 200,
      data: { ok: true },
    });
    await expect(fetchJsonWithTimeout('https://example.test/missing')).resolves.toEqual({
      status: 404,
      data: null,
    });
    await expect(fetchJsonWithTimeout('https://example.test/fail')).rejects.toThrow('HTTP 500');
  });
});
