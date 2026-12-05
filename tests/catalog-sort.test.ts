import { describe, expect, it } from 'vitest';
import {
  nextCatalogSort,
  sortCatalogEntries,
  type CatalogSortDirection,
  type CatalogSortField,
} from '../src/core/catalog-sort';
import type { CatalogIndexEntry, VendorId } from '../src/core/types';

function entry(
  id: string,
  opts: {
    vendor?: VendorId;
    family?: string;
    pkg?: string;
    pinCount: number;
    flashKb: number | null;
    ramKb: number;
  },
): CatalogIndexEntry {
  return {
    id,
    vendor: opts.vendor ?? 'stm32',
    family: opts.family ?? 'STM32G4',
    core: 'Cortex-M4',
    package: opts.pkg ?? 'LQFP48',
    pinCount: opts.pinCount,
    flashKb: opts.flashKb,
    ramKb: opts.ramKb,
    geometry: { kind: 'perimeter', sides: [12, 12, 12, 12], rows: [], cols: [], hasExposedPad: false },
  };
}

const ENTRIES = [
  entry('STM32G431CBU6', { vendor: 'stm32', family: 'STM32G4', pkg: 'UFQFPN48', pinCount: 48, flashKb: 128, ramKb: 32 }),
  entry('STM32G474RET6', { vendor: 'stm32', family: 'STM32G4', pkg: 'LQFP64', pinCount: 64, flashKb: 512, ramKb: 128 }),
  entry('RP2040', { vendor: 'rp', family: 'RP2040', pkg: 'QFN56', pinCount: 56, flashKb: null, ramKb: 264 }),
  entry('CH32V003J4M6', { vendor: 'ch32', family: 'CH32V003', pkg: 'SOP8', pinCount: 8, flashKb: 16, ramKb: 2 }),
  entry('STM32G431CBU7', { vendor: 'stm32', family: 'STM32G4', pkg: 'LQFP100', pinCount: 48, flashKb: 128, ramKb: 32 }),
];

function ids(field: CatalogSortField, direction: CatalogSortDirection = 'asc'): string[] {
  return sortCatalogEntries(ENTRIES, field, direction).map((item) => item.id);
}

describe('catalog result sorting', () => {
  it('orders by part number ascending and descending', () => {
    expect(ids('part', 'asc')).toEqual([
      'CH32V003J4M6',
      'RP2040',
      'STM32G431CBU6',
      'STM32G431CBU7',
      'STM32G474RET6',
    ]);
    expect(ids('part', 'desc')).toEqual([
      'STM32G474RET6',
      'STM32G431CBU7',
      'STM32G431CBU6',
      'RP2040',
      'CH32V003J4M6',
    ]);
  });

  it('orders by vendor and family with stable part-ID tie-breaking', () => {
    expect(ids('vendor', 'asc')).toEqual([
      'CH32V003J4M6',
      'RP2040',
      'STM32G431CBU6',
      'STM32G431CBU7',
      'STM32G474RET6',
    ]);
    expect(ids('vendor', 'desc')).toEqual([
      'STM32G431CBU6',
      'STM32G431CBU7',
      'STM32G474RET6',
      'RP2040',
      'CH32V003J4M6',
    ]);
    expect(ids('family', 'asc')).toEqual([
      'CH32V003J4M6',
      'RP2040',
      'STM32G431CBU6',
      'STM32G431CBU7',
      'STM32G474RET6',
    ]);
  });

  it('orders packages naturally so LQFP64 precedes LQFP100', () => {
    expect(ids('package', 'asc')).toEqual([
      'STM32G474RET6',
      'STM32G431CBU7',
      'RP2040',
      'CH32V003J4M6',
      'STM32G431CBU6',
    ]);
    expect(ids('package', 'desc')).toEqual([
      'STM32G431CBU6',
      'CH32V003J4M6',
      'RP2040',
      'STM32G431CBU7',
      'STM32G474RET6',
    ]);
  });

  it('orders by pin count ascending and descending with stable part order for ties', () => {
    expect(ids('pins', 'asc')).toEqual([
      'CH32V003J4M6',
      'STM32G431CBU6',
      'STM32G431CBU7',
      'RP2040',
      'STM32G474RET6',
    ]);
    expect(ids('pins', 'desc')).toEqual([
      'STM32G474RET6',
      'RP2040',
      'STM32G431CBU6',
      'STM32G431CBU7',
      'CH32V003J4M6',
    ]);
  });

  it('orders by flash with absent values last in both directions', () => {
    expect(ids('flash', 'asc')).toEqual([
      'CH32V003J4M6',
      'STM32G431CBU6',
      'STM32G431CBU7',
      'STM32G474RET6',
      'RP2040',
    ]);
    expect(ids('flash', 'desc')).toEqual([
      'STM32G474RET6',
      'STM32G431CBU6',
      'STM32G431CBU7',
      'CH32V003J4M6',
      'RP2040',
    ]);
  });

  it('orders by RAM ascending and descending with stable part order for ties', () => {
    expect(ids('ram', 'asc')).toEqual([
      'CH32V003J4M6',
      'STM32G431CBU6',
      'STM32G431CBU7',
      'STM32G474RET6',
      'RP2040',
    ]);
    expect(ids('ram', 'desc')).toEqual([
      'RP2040',
      'STM32G474RET6',
      'STM32G431CBU6',
      'STM32G431CBU7',
      'CH32V003J4M6',
    ]);
  });

  it('toggles direction when clicking the active heading and resets to asc on a new column', () => {
    expect(nextCatalogSort('part', 'asc', 'part')).toEqual({ field: 'part', direction: 'desc' });
    expect(nextCatalogSort('part', 'desc', 'part')).toEqual({ field: 'part', direction: 'asc' });
    expect(nextCatalogSort('part', 'desc', 'pins')).toEqual({ field: 'pins', direction: 'asc' });
  });

  it('does not mutate the input index slice', () => {
    const before = ENTRIES.map((item) => item.id);
    sortCatalogEntries(ENTRIES, 'flash', 'desc');
    expect(ENTRIES.map((item) => item.id)).toEqual(before);
  });
});
