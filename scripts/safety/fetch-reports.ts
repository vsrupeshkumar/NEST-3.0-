/**
 * Real narratives: abstracts of published case reports of drug reactions under a CC BY licence, from Europe PMC.
 * Which reports are taken is decided by the query, simple words and a seeded shuffle, never by the detector.
 *
 *   npx vite-node scripts/safety/fetch-reports.ts OUT.json
 */
import { writeFileSync } from 'node:fs';

const QUERY =
  'PUB_TYPE:"case-report" AND LICENSE:"cc by" AND OPEN_ACCESS:y AND (TITLE:"induced" OR TITLE:"adverse drug reaction") AND FIRST_PDATE:[2018-01-01 TO 2026-06-30] AND ABSTRACT:"year-old"';
interface Hit {
  pmcid?: string;
  doi?: string;
  title: string;
  authorString?: string;
  license?: string;
  abstractText?: string;
  firstPublicationDate?: string;
  journalInfo?: { journal?: { title?: string } };
}
const plain = (s: string): string =>
  s
    .replace(/<\/?(?:h\d|p)[^>]*>/g, ' ')
    .replace(/<[^>]+>/g, '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#(\d+);/g, (_, d: string) => String.fromCodePoint(Number(d)))
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();

const all: Hit[] = [];
let cursor = '*';
for (let page = 0; page < 60; page++) {
  const url = new URL('https://www.ebi.ac.uk/europepmc/webservices/rest/search');
  for (const [k, v] of Object.entries({
    query: QUERY,
    resultType: 'core',
    pageSize: '200',
    format: 'json',
    cursorMark: cursor,
  }))
    url.searchParams.set(k, v);
  let res = await fetch(url);
  for (let wait = 2000; res.status >= 500 && wait <= 16000; wait *= 2) {
    await new Promise((r) => setTimeout(r, wait));
    res = await fetch(url);
  }
  if (!res.ok) throw new Error(`Europe PMC answered ${res.status}`);
  const j = (await res.json()) as { nextCursorMark?: string; resultList: { result: Hit[] } };
  all.push(...j.resultList.result);
  if (!j.nextCursorMark || j.nextCursorMark === cursor || !j.resultList.result.length) break;
  cursor = j.nextCursorMark;
}
const fit = all
  .filter((h) => h.pmcid && h.license === 'cc by' && h.abstractText)
  .map((h) => ({
    pmcid: h.pmcid!,
    doi: h.doi ?? '',
    title: plain(h.title),
    authors: h.authorString ?? '',
    journal: h.journalInfo?.journal?.title ?? '',
    published: h.firstPublicationDate ?? '',
    text: plain(h.abstractText!),
  })) // prettier-ignore
  .filter((h) => h.text.length >= 700 && h.text.length <= 2200)
  .filter((h) => /\b(?:drug|medication|therapy|treatment|mg|dose|vaccin|prescribed)\b/i.test(h.text))
  .filter((h) => (h.text.match(/year-old/g) ?? []).length === 1)
  .sort((a, b) => a.pmcid.localeCompare(b.pmcid));
// Mulberry32, so the same reports come out in the same order.
let seed = 20261224;
const next = (): number => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
for (let i = fit.length - 1; i > 0; i--) {
  const j = Math.floor(next() * (i + 1));
  [fit[i], fit[j]] = [fit[j]!, fit[i]!];
}
writeFileSync(process.argv[2]!, JSON.stringify(fit, null, 1));
console.log(`${all.length} found, ${fit.length} fit`);
