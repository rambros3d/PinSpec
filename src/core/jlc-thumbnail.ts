/**
 * Pure matching and URL validation helpers for real LCSC IC product photographs.
 *
 * Explicitly rejects EasyEDA schematic/footprint preview hosts (`image.lceda.cn`,
 * `image.easyeda.com`) so the catalog Outline column only overlays real physical
 * component photos from `assets.lcsc.com` and keeps the exact SVG package outline
 * otherwise. Kept 100% DOM- and Svelte-free for deterministic unit testing.
 */

export interface JlcSearchCandidate {
  lcsc?: number | string | null;
  mfr?: string | null;
  package?: string | null;
  description?: string | null;
  category?: string | null;
  subcategory?: string | null;
  stock?: number | null;
}

export type LcscPhotoSize = '96x96' | '224x224' | '900x900';

const LCSC_PHOTO_HOST = 'assets.lcsc.com';
const LCSC_PHOTO_PATH_PATTERN = /^\/images\/lcsc\/(?:96x96|224x224|900x900)\/([A-Za-z0-9._-]+\.(?:jpe?g|png|webp))$/i;
const LCSC_FILENAME_PATTERN = /^[A-Za-z0-9._-]+\.(?:jpe?g|png|webp)$/i;

const BOARD_OR_KIT_PATTERN =
  /\b(development\s+boards?|dev\s+board|eval(?:uation)?\s+board|kits?|breakout|shield|adapter\s+board|programmer|debugger)\b/i;

const REEL_SUFFIX_PATTERN = /^(?:-?(?:TR|T&R|REEL|TAPE)|T)$/;

const FRONT_VIEW_PATTERN = /_front\.(?:jpe?g|png|webp)$/i;
const SECONDARY_VIEW_PATTERN = /_(?:blank|package|reel|tape|tray|tube|dimension)\.(?:jpe?g|png|webp)$/i;

/** Strip punctuation and normalize case for fuzzy MPN comparison. */
export function normalizeMpnToken(value: string): string {
  return value.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
}

/** Convert a numeric or prefixed LCSC code into canonical `C<digits>` form. */
export function formatLcscCode(lcsc: number | string | null | undefined): string | null {
  if (typeof lcsc === 'number') {
    if (!Number.isInteger(lcsc) || lcsc <= 0) return null;
    return `C${lcsc}`;
  }
  if (typeof lcsc === 'string') {
    const trimmed = lcsc.trim().toUpperCase();
    const digits = trimmed.startsWith('C') ? trimmed.slice(1) : trimmed;
    if (!/^[1-9][0-9]*$/.test(digits)) return null;
    return `C${digits}`;
  }
  return null;
}

/** Detect development boards, evaluation kits, and breakout modules in candidate metadata. */
export function isBoardOrKitCandidate(candidate: JlcSearchCandidate): boolean {
  const haystack = [candidate.description, candidate.category, candidate.subcategory]
    .filter((value): value is string => typeof value === 'string' && value.length > 0)
    .join(' ');
  return BOARD_OR_KIT_PATTERN.test(haystack);
}

/**
 * Select the best matching LCSC code for a PinSpec part ID from jlcsearch results.
 * Rejects development boards and unrelated suffix variants (such as `RP2040-Zero`).
 */
export function pickMatchingJlcComponent(
  partId: string,
  candidates: readonly JlcSearchCandidate[],
): string | null {
  const targetExact = partId.trim().toUpperCase();
  const targetNorm = normalizeMpnToken(partId);
  if (!targetExact || !targetNorm) return null;

  let bestTier = Number.POSITIVE_INFINITY;
  let bestStock = -1;
  let bestCode: string | null = null;

  for (const candidate of candidates) {
    const code = formatLcscCode(candidate.lcsc);
    if (!code || typeof candidate.mfr !== 'string' || !candidate.mfr.trim()) continue;
    if (isBoardOrKitCandidate(candidate)) continue;

    const mfrExact = candidate.mfr.trim().toUpperCase();
    const mfrNorm = normalizeMpnToken(candidate.mfr);

    let tier = Number.POSITIVE_INFINITY;
    if (mfrExact === targetExact) {
      tier = 1;
    } else if (mfrNorm === targetNorm) {
      tier = 2;
    } else if (targetExact.length >= 6 && mfrExact.startsWith(targetExact)) {
      const suffix = mfrExact.slice(targetExact.length);
      if (REEL_SUFFIX_PATTERN.test(suffix)) {
        tier = 3;
      }
    }

    if (!Number.isFinite(tier)) continue;

    const stock = typeof candidate.stock === 'number' && Number.isFinite(candidate.stock) ? candidate.stock : 0;
    if (tier < bestTier || (tier === bestTier && stock > bestStock)) {
      bestTier = tier;
      bestStock = stock;
      bestCode = code;
    }
  }

  return bestCode;
}

/**
 * Validate and normalize an LCSC physical product photo URL (`assets.lcsc.com/images/lcsc/...`).
 * Rejects EasyEDA schematic/footprint preview hosts and resizes to the requested thumbnail size.
 */
export function normalizeLcscProductPhotoUrl(
  rawUrl: unknown,
  targetSize: LcscPhotoSize = '96x96',
): string | null {
  if (typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;

  const withProtocol = trimmed.startsWith('//') ? `https:${trimmed}` : trimmed;
  let parsed: URL;
  try {
    parsed = new URL(withProtocol);
  } catch {
    return null;
  }

  if (parsed.protocol !== 'https:') return null;
  if (parsed.hostname.toLowerCase() !== LCSC_PHOTO_HOST) return null;

  const match = LCSC_PHOTO_PATH_PATTERN.exec(parsed.pathname);
  if (!match) return null;
  const filename = match[1];
  if (filename.includes('..')) return null;

  return `https://${LCSC_PHOTO_HOST}/images/lcsc/${targetSize}/${filename}`;
}

/** Build a validated LCSC photo URL from either a bare filename or a full `assets.lcsc.com` URL. */
export function buildLcscPhotoUrl(
  filenameOrUrl: unknown,
  targetSize: LcscPhotoSize = '96x96',
): string | null {
  if (typeof filenameOrUrl !== 'string') return null;
  const trimmed = filenameOrUrl.trim();
  if (!trimmed) return null;

  if (trimmed.startsWith('https://') || trimmed.startsWith('//')) {
    return normalizeLcscProductPhotoUrl(trimmed, targetSize);
  }

  const clean = trimmed.replace(/^\/+/, '');
  if (!LCSC_FILENAME_PATTERN.test(clean) || clean.includes('..')) return null;
  return `https://${LCSC_PHOTO_HOST}/images/lcsc/${targetSize}/${clean}`;
}

/** Extract the bare filename from a validated LCSC product photo URL for compact manifests. */
export function extractLcscPhotoFilename(rawUrl: unknown): string | null {
  const normalized = normalizeLcscProductPhotoUrl(rawUrl, '96x96');
  if (!normalized) return null;
  const parsed = new URL(normalized);
  const match = LCSC_PHOTO_PATH_PATTERN.exec(parsed.pathname);
  return match ? match[1] : null;
}

/**
 * Extract the best physical IC photo URL from an LCSC product detail payload
 * (`wmsc.lcsc.com/ftps/wm/product/detail`), preferring `_front` top-view photos.
 */
export function extractLcscProductPhotoUrl(
  payload: unknown,
  targetSize: LcscPhotoSize = '96x96',
): string | null {
  if (!payload || typeof payload !== 'object') return null;
  const record = payload as Record<string, unknown>;
  const result =
    record.result && typeof record.result === 'object'
      ? (record.result as Record<string, unknown>)
      : record;

  const rawCandidates: unknown[] = [];
  if (Array.isArray(result.productImages)) {
    rawCandidates.push(...result.productImages);
  }
  if (typeof result.productImageUrl === 'string') {
    rawCandidates.push(result.productImageUrl);
  }
  if (typeof result.productImageUrlBig === 'string') {
    rawCandidates.push(result.productImageUrlBig);
  }

  const validUrls: string[] = [];
  for (const candidate of rawCandidates) {
    const normalized = buildLcscPhotoUrl(candidate, targetSize);
    if (normalized && !validUrls.includes(normalized)) {
      validUrls.push(normalized);
    }
  }

  if (validUrls.length === 0) return null;

  const front = validUrls.find((url) => FRONT_VIEW_PATTERN.test(url));
  if (front) return front;

  const primary = validUrls.find((url) => !SECONDARY_VIEW_PATTERN.test(url));
  return primary ?? validUrls[0];
}
