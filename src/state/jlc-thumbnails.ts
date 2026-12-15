/**
 * Session-only lazy IC product photo resolver.
 *
 * Resolves real physical component photographs hosted on `assets.lcsc.com`
 * (never EasyEDA schematic symbols):
 * 1. Checks an optional build-time `data/ic-photos.json` manifest (works in
 *    static GitHub Pages deployments with zero runtime CORS calls).
 * 2. In Vite dev mode, falls back to resolving the LCSC part code through
 *    `jlcsearch.tscircuit.com` and querying LCSC product images via Vite's
 *    dev proxy (`/__lcsc_product`).
 *
 * All results live strictly in memory for the current browser session and are
 * never written to localStorage, share URLs, or project files.
 */

import { dataUrl } from '../core/data-url';
import {
  buildLcscPhotoUrl,
  extractLcscProductPhotoUrl,
  pickMatchingJlcComponent,
  type JlcSearchCandidate,
} from '../core/jlc-thumbnail';

const JLCSEARCH_BASE = 'https://jlcsearch.tscircuit.com';
const DEV_LCSC_PROXY_BASE = '/__lcsc_product';
const MAX_CONCURRENT = 3;
const REQUEST_TIMEOUT_MS = 6000;

interface QueueTask {
  key: string;
  partId: string;
  signal?: AbortSignal;
  resolve: (url: string | null) => void;
}

const sessionCache = new Map<string, string | null>();
const inFlight = new Map<string, Promise<string | null>>();
const pendingQueue: QueueTask[] = [];
let activeCount = 0;

let staticManifestPromise: Promise<Record<string, string> | null> | null = null;
let staticManifestLoaded = false;
let staticManifest: Record<string, string> | null = null;

function cacheKey(partId: string): string {
  return partId.trim().toUpperCase();
}

function loadStaticManifest(): Promise<Record<string, string> | null> {
  if (staticManifestLoaded) return Promise.resolve(staticManifest);
  if (staticManifestPromise) return staticManifestPromise;

  const url = dataUrl(import.meta.env.BASE_URL || '/', 'ic-photos.json');
  staticManifestPromise = fetch(url, { headers: { Accept: 'application/json' } })
    .then(async (response) => {
      const contentType = response.headers?.get?.('content-type') ?? '';
      if (!response.ok || contentType.toLowerCase().includes('text/html')) return null;
      const parsed: unknown = await response.json();
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
      const normalized: Record<string, string> = {};
      for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
        if (typeof value === 'string') {
          normalized[key.trim().toUpperCase()] = value;
        }
      }
      return normalized;
    })
    .catch(() => null)
    .then((result) => {
      staticManifest = result;
      staticManifestLoaded = true;
      return result;
    });

  return staticManifestPromise;
}

/** Return the cached URL, null if confirmed unavailable, or undefined if not fetched yet. */
export function getCachedJlcThumbnailUrl(partId: string): string | null | undefined {
  const key = cacheKey(partId);
  if (sessionCache.has(key)) return sessionCache.get(key) ?? null;
  if (staticManifestLoaded && staticManifest && key in staticManifest) {
    const url = buildLcscPhotoUrl(staticManifest[key], '96x96');
    sessionCache.set(key, url);
    return url;
  }
  return undefined;
}

/** Record an image load failure so the row immediately keeps its SVG fallback. */
export function markJlcThumbnailFailed(partId: string): void {
  sessionCache.set(cacheKey(partId), null);
}

async function fetchJsonWithTimeout(url: string, outerSignal?: AbortSignal): Promise<unknown> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  const onOuterAbort = () => controller.abort();

  if (outerSignal) {
    if (outerSignal.aborted) {
      clearTimeout(timeout);
      throw new DOMException('Aborted', 'AbortError');
    }
    outerSignal.addEventListener('abort', onOuterAbort, { once: true });
  }

  try {
    const response = await fetch(url, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });
    if (!response.ok) return null;
    return await response.json();
  } finally {
    clearTimeout(timeout);
    outerSignal?.removeEventListener('abort', onOuterAbort);
  }
}

async function lookupLiveLcscPhoto(partId: string, signal?: AbortSignal): Promise<string | null> {
  if (!import.meta.env.DEV) return null;

  const searchUrl = `${JLCSEARCH_BASE}/api/search?q=${encodeURIComponent(partId)}&limit=5`;
  const searchPayload = await fetchJsonWithTimeout(searchUrl, signal);
  if (!searchPayload || typeof searchPayload !== 'object') return null;

  const components = (searchPayload as { components?: unknown }).components;
  if (!Array.isArray(components)) return null;

  const lcscCode = pickMatchingJlcComponent(partId, components as JlcSearchCandidate[]);
  if (!lcscCode) return null;

  const detailUrl = `${DEV_LCSC_PROXY_BASE}/ftps/wm/product/detail?productCode=${encodeURIComponent(lcscCode)}`;
  const detailPayload = await fetchJsonWithTimeout(detailUrl, signal);
  return extractLcscProductPhotoUrl(detailPayload, '96x96');
}

function drainQueue(): void {
  while (activeCount < MAX_CONCURRENT && pendingQueue.length > 0) {
    const task = pendingQueue.shift()!;
    if (task.signal?.aborted) {
      task.resolve(null);
      continue;
    }
    if (sessionCache.has(task.key)) {
      task.resolve(sessionCache.get(task.key) ?? null);
      continue;
    }
    const existing = inFlight.get(task.key);
    if (existing) {
      existing.then(task.resolve, () => task.resolve(null));
      continue;
    }

    activeCount += 1;
    const promise = (async () => {
      try {
        const manifest = await loadStaticManifest();
        if (task.signal?.aborted) return null;
        if (manifest && task.key in manifest) {
          const manifestUrl = buildLcscPhotoUrl(manifest[task.key], '96x96');
          sessionCache.set(task.key, manifestUrl);
          return manifestUrl;
        }
        const liveUrl = await lookupLiveLcscPhoto(task.partId, task.signal);
        if (!task.signal?.aborted) {
          sessionCache.set(task.key, liveUrl);
        }
        return liveUrl;
      } catch {
        if (!task.signal?.aborted) {
          sessionCache.set(task.key, null);
        }
        return null;
      } finally {
        inFlight.delete(task.key);
        activeCount -= 1;
        drainQueue();
      }
    })();

    inFlight.set(task.key, promise);
    promise.then(task.resolve, () => task.resolve(null));
  }
}

/**
 * Lazily resolve a physical LCSC IC photo URL for a part ID through the session queue.
 * Never throws; returns null on miss, abort, or network error.
 */
export function resolveJlcThumbnailUrl(
  partId: string,
  signal?: AbortSignal,
): Promise<string | null> {
  const key = cacheKey(partId);
  if (!key || signal?.aborted) return Promise.resolve(null);
  const cached = getCachedJlcThumbnailUrl(partId);
  if (cached !== undefined) return Promise.resolve(cached);

  const existing = inFlight.get(key);
  if (existing) return existing;

  return new Promise<string | null>((resolve) => {
    const task: QueueTask = { key, partId, signal, resolve };
    pendingQueue.push(task);

    if (signal) {
      signal.addEventListener(
        'abort',
        () => {
          const idx = pendingQueue.indexOf(task);
          if (idx !== -1) {
            pendingQueue.splice(idx, 1);
            resolve(null);
          }
        },
        { once: true },
      );
    }

    drainQueue();
  });
}
