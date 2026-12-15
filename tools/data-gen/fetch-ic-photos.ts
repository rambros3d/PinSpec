/**
 * Optional build-time IC photo manifest generator (`npm run gen-photos`).
 *
 * Reads the generated `public/data/index.json`, resolves matching LCSC codes via
 * `jlcsearch.tscircuit.com`, fetches physical product photos from LCSC's product
 * detail endpoint in Node.js (where CORS does not apply), caches lookups in
 * `.cache/ic-photos.json`, and writes a compact `public/data/ic-photos.json`
 * mapping `{ "<PART_ID>": "<LCSC_FILENAME>" }` for static deployments.
 */

import fs from 'node:fs';
import path from 'node:path';
import {
  extractLcscPhotoFilename,
  extractLcscProductPhotoUrl,
  pickMatchingJlcComponent,
  type JlcSearchCandidate,
} from '../../src/core/jlc-thumbnail';
import type { CatalogIndexEntry } from '../../src/core/types';

const ROOT = process.cwd();
const INDEX_PATH = path.join(ROOT, 'public', 'data', 'index.json');
const CACHE_PATH = path.join(ROOT, '.cache', 'ic-photos.json');
const OUTPUT_PATH = path.join(ROOT, 'public', 'data', 'ic-photos.json');

const JLCSEARCH_BASE = 'https://jlcsearch.tscircuit.com';
const LCSC_DETAIL_BASE = 'https://wmsc.lcsc.com/ftps/wm/product/detail?productCode=';
const CONCURRENCY = 10;
const REQUEST_TIMEOUT_MS = 8000;

async function fetchJson(url: string): Promise<unknown> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

async function resolvePhotoFilename(partId: string): Promise<string | null> {
  const searchPayload = await fetchJson(
    `${JLCSEARCH_BASE}/api/search?q=${encodeURIComponent(partId)}&limit=5`,
  );
  if (!searchPayload || typeof searchPayload !== 'object') return null;
  const components = (searchPayload as { components?: unknown }).components;
  if (!Array.isArray(components)) return null;

  const lcscCode = pickMatchingJlcComponent(partId, components as JlcSearchCandidate[]);
  if (!lcscCode) return null;

  const detailPayload = await fetchJson(`${LCSC_DETAIL_BASE}${encodeURIComponent(lcscCode)}`);
  const photoUrl = extractLcscProductPhotoUrl(detailPayload, '96x96');
  return photoUrl ? extractLcscPhotoFilename(photoUrl) : null;
}

async function main(): Promise<void> {
  if (!fs.existsSync(INDEX_PATH)) {
    throw new Error('public/data/index.json not found. Run "npm run gen-data" first.');
  }

  const index = JSON.parse(fs.readFileSync(INDEX_PATH, 'utf8')) as CatalogIndexEntry[];
  let cache: Record<string, string | null> = {};
  if (fs.existsSync(CACHE_PATH)) {
    try {
      cache = JSON.parse(fs.readFileSync(CACHE_PATH, 'utf8')) as Record<string, string | null>;
    } catch {
      cache = {};
    }
  }

  const pending = index
    .map((entry) => entry.id.trim().toUpperCase())
    .filter((id) => !(id in cache));

  let cursor = 0;
  let fetched = 0;

  async function worker(): Promise<void> {
    while (cursor < pending.length) {
      const partId = pending[cursor++];
      cache[partId] = await resolvePhotoFilename(partId);
      fetched += 1;
      if (fetched % 100 === 0) {
        fs.mkdirSync(path.dirname(CACHE_PATH), { recursive: true });
        fs.writeFileSync(CACHE_PATH, JSON.stringify(cache));
        console.log(`Processed ${fetched}/${pending.length} parts...`);
      }
    }
  }

  await Promise.all(Array.from({ length: CONCURRENCY }, () => worker()));

  fs.mkdirSync(path.dirname(CACHE_PATH), { recursive: true });
  fs.writeFileSync(CACHE_PATH, JSON.stringify(cache));

  const manifest: Record<string, string> = {};
  for (const entry of index) {
    const key = entry.id.trim().toUpperCase();
    const filename = cache[key];
    if (typeof filename === 'string' && filename.length > 0) {
      manifest[key] = filename;
    }
  }

  fs.writeFileSync(OUTPUT_PATH, JSON.stringify(manifest));
  console.log(
    `Wrote ${Object.keys(manifest).length} IC photo entries (of ${index.length} parts) to public/data/ic-photos.json`,
  );
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
