/**
 * Pure matching and URL validation helpers for lazy jlcsearch IC thumbnails.
 * Kept strictly DOM- and Svelte-free so matching logic is unit-testable.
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

const ALLOWED_THUMB_HOSTS = new Set([
  'image.lceda.cn',
  'image.easyeda.com',
  'wmsc.lcsc.com',
  'assets.lcsc.com',
]);

const BOARD_OR_KIT_PATTERN =
  /\b(development\s+boards?|dev\s+board|eval(?:uation)?\s+board|kits?|breakout|shield|adapter\s+board|programmer|debugger)\b/i;

const REEL_SUFFIX_PATTERN = /^(?:-?(?:TR|T&R|REEL|TAPE)|T)$/;

const IMAGE_EXT_PATTERN = /\.(?:png|jpe?g|webp)$/i;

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

/** Normalize and validate an EasyEDA/LCSC thumbnail URL against allowed HTTPS image hosts. */
export function normalizeEasyEdaThumbUrl(rawThumb: unknown): string | null {
  if (typeof rawThumb !== 'string') return null;
  const trimmed = rawThumb.trim();
  if (!trimmed) return null;

  const withProtocol = trimmed.startsWith('//') ? `https:${trimmed}` : trimmed;
  let parsed: URL;
  try {
    parsed = new URL(withProtocol);
  } catch {
    return null;
  }

  if (parsed.protocol !== 'https:') return null;
  if (!ALLOWED_THUMB_HOSTS.has(parsed.hostname.toLowerCase())) return null;
  if (!IMAGE_EXT_PATTERN.test(parsed.pathname)) return null;

  return parsed.toString();
}

/** Extract a validated thumbnail URL from a jlcsearch EasyEDA component response payload. */
export function extractEasyEdaThumbUrl(payload: unknown): string | null {
  if (!payload || typeof payload !== 'object') return null;
  const record = payload as Record<string, unknown>;
  const details =
    record.easyeda_component_details && typeof record.easyeda_component_details === 'object'
      ? (record.easyeda_component_details as Record<string, unknown>)
      : record;
  const easyedaJson =
    details.easyeda_json && typeof details.easyeda_json === 'object'
      ? (details.easyeda_json as Record<string, unknown>)
      : null;
  return normalizeEasyEdaThumbUrl(easyedaJson?.thumb);
}
