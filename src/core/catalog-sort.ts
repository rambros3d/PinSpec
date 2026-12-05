/**
 * Pure ordering for catalog search results. Sorting is presentation state: it
 * never changes the generated index, discovery filters, share URLs, or project
 * files. Absent memory values sort last in both directions so bare dies stay reachable.
 */

import type { CatalogIndexEntry } from './types';

/** Fields offered by catalog table column-header sorting. */
export type CatalogSortField =
  | 'part'
  | 'vendor'
  | 'family'
  | 'package'
  | 'pins'
  | 'flash'
  | 'ram';

/** Sort direction for the active catalog column. */
export type CatalogSortDirection = 'asc' | 'desc';

/** Active catalog table sort configuration. */
export interface CatalogSortState {
  field: CatalogSortField;
  direction: CatalogSortDirection;
}

/** Natural case-insensitive text comparison used for string columns and tie-breaking. */
function compareText(a: string, b: string): number {
  return a.localeCompare(b, 'en', { numeric: true, sensitivity: 'base' });
}

/** Nullable numeric comparison with absent values always placed after present values. */
function compareNullableNumber(
  a: number | null,
  b: number | null,
  direction: CatalogSortDirection,
): number {
  if (a === null && b === null) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return direction === 'asc' ? a - b : b - a;
}

/** Compute the next sort field and direction when a column heading is activated. */
export function nextCatalogSort(
  currentField: CatalogSortField,
  currentDirection: CatalogSortDirection,
  clickedField: CatalogSortField,
): CatalogSortState {
  if (clickedField === currentField) {
    return {
      field: currentField,
      direction: currentDirection === 'asc' ? 'desc' : 'asc',
    };
  }
  return { field: clickedField, direction: 'asc' };
}

/** Return a new array ordered by the requested field, direction, and stable part tie-break. */
export function sortCatalogEntries(
  entries: readonly CatalogIndexEntry[],
  field: CatalogSortField,
  direction: CatalogSortDirection = 'asc',
): CatalogIndexEntry[] {
  const factor = direction === 'asc' ? 1 : -1;
  return [...entries].sort((a, b) => {
    let primary = 0;
    if (field === 'part') primary = compareText(a.id, b.id) * factor;
    else if (field === 'vendor') primary = compareText(a.vendor, b.vendor) * factor;
    else if (field === 'family') primary = compareText(a.family, b.family) * factor;
    else if (field === 'package') primary = compareText(a.package, b.package) * factor;
    else if (field === 'pins') primary = (a.pinCount - b.pinCount) * factor;
    else if (field === 'flash') primary = compareNullableNumber(a.flashKb, b.flashKb, direction);
    else primary = compareNullableNumber(a.ramKb, b.ramKb, direction);
    return primary || compareText(a.id, b.id);
  });
}
