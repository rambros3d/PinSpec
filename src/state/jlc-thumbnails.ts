/**
 * Session-only lazy IC thumbnail resolver backed by jlcsearch.tscircuit.com.
 *
 * All results live strictly in memory for the current browser session: they are
 * never written to localStorage, share URLs, or exported project JSON. Any
 * network failure, timeout, or unmatched part resolves to null so the caller
 * keeps the exact-geometry SVG package outline visible.
 */

import {
  extractEasyEdaThumbUrl,
  pickMatchingJlcComponent,
  type JlcSearchCandidate,
} from '../core/jlc-thumbnail';

const JLCSEARCH_BASE = 'https://jlcsearch.tscircuit.com';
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

function cacheKey(partId: string): string {
  return partId.trim().toUpperCase();
}

/** Return the cached URL, null if confirmed unavailable, or undefined if not fetched yet. */
export function getCachedJlcThumbnailUrl(partId: string): string | null | undefined {
  const key = cacheKey(partId);
  if (!sessionCache.has(key)) return undefined;
  return sessionCache.get(key) ?? null;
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

async function lookupJlcThumbnail(partId: string, signal?: AbortSignal): Promise<string | null> {
  const searchUrl = `${JLCSEARCH_BASE}/api/search?q=${encodeURIComponent(partId)}&limit=5`;
  const searchPayload = await fetchJsonWithTimeout(searchUrl, signal);
  if (!searchPayload || typeof searchPayload !== 'object') return null;

  const components = (searchPayload as { components?: unknown }).components;
  if (!Array.isArray(components)) return null;

  const lcscCode = pickMatchingJlcComponent(partId, components as JlcSearchCandidate[]);
  if (!lcscCode) return null;

  const detailUrl = `${JLCSEARCH_BASE}/api/easyeda_components/${encodeURIComponent(lcscCode)}`;
  const detailPayload = await fetchJsonWithTimeout(detailUrl, signal);
  return extractEasyEdaThumbUrl(detailPayload);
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
        const url = await lookupJlcThumbnail(task.partId, task.signal);
        if (!task.signal?.aborted) {
          sessionCache.set(task.key, url);
        }
        return url;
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
 * Lazily resolve a thumbnail URL for a part ID through the bounded session queue.
 * Never throws; returns null on miss, abort, or network error.
 */
export function resolveJlcThumbnailUrl(
  partId: string,
  signal?: AbortSignal,
): Promise<string | null> {
  const key = cacheKey(partId);
  if (!key || signal?.aborted) return Promise.resolve(null);
  if (sessionCache.has(key)) return Promise.resolve(sessionCache.get(key) ?? null);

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
