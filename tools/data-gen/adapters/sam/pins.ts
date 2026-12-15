/** Physical pin geometry derived from ATDF `<pinouts><pin position pad>` entries. */
import type { PackageInfo, PinInfo, PinType } from '../../../../src/core/types';
import type { AtdfPin, AtdfPinout } from './types';

/** Pin type classified from the ATDF pad name alone. */
export function pinTypeForPad(pad: string): PinType {
  const name = pad.toUpperCase();
  if (/RESET|RST_N|NRST/.test(name)) return 'reset';
  if (/^GND|GND/.test(name)) return 'power';
  if (/^V(DD|CC|BAT|BUS|SW)|VDD|VCC/.test(name)) return 'power';
  return 'io';
}

/** Sort BGA positions by JEDEC row letters, skipping omitted I and O. */
function rowRank(row: string): number {
  let rank = 0;
  for (const char of row) {
    const code = char.charCodeAt(0) - 64;
    rank = rank * 26 + code - (code > 8 ? 1 : 0) - (code > 14 ? 1 : 0);
  }
  return rank;
}

/**
 * Returns true when an ATDF pin entry represents an underside exposed thermal
 * pad (e.g. `<pin position="GND" pad="GNDANA"/>` on QFN32 `SAMD21EM`) rather
 * than a perimeter lead.
 */
export function isExposedPadPin(pin: AtdfPin, hasNumericPerimeter: boolean): boolean {
  if (!hasNumericPerimeter) return false;
  const pos = (pin.position ?? '').trim().toUpperCase();
  if (!pos || /^\d+$/.test(pos)) return false;
  return /^(GND|EP|EPAD|PAD|DAP|THERMAL)$/.test(pos);
}

/** Partition ATDF pinout entries into positioned perimeter/grid pins and exposed pads. */
export function partitionPinoutPins(pinout: AtdfPinout): {
  physical: AtdfPin[];
  exposedPads: AtdfPin[];
} {
  const positioned = pinout.pins.filter(
    (pin) => pin.position !== undefined && pin.position !== '' && pin.pad !== '',
  );
  const numericCount = positioned.filter((pin) => /^\d+$/.test(pin.position!)).length;
  const hasNumericPerimeter = numericCount > 0 && numericCount >= positioned.length / 2;

  const physical: AtdfPin[] = [];
  const exposedPads: AtdfPin[] = [];
  for (const pin of positioned) {
    if (isExposedPadPin(pin, hasNumericPerimeter)) {
      exposedPads.push(pin);
    } else {
      physical.push(pin);
    }
  }
  return { physical, exposedPads };
}

/** Count positioned physical pins in a pinout, excluding exposed thermal pads. */
export function countPhysicalPins(pinout: AtdfPinout): number {
  return partitionPinoutPins(pinout).physical.length;
}

/** Rows and columns of a BGA/WLCSP pinout, or empty arrays for perimeter packages. */
export function gridGeometry(positions: string[]): { rows: string[]; cols: number[] } {
  if (positions.length === 0) return { rows: [], cols: [] };
  const rows = new Set<string>();
  const cols = new Set<number>();
  for (const pos of positions) {
    const match = pos.match(/^([A-Z]+)(\d+)$/);
    if (!match) return { rows: [], cols: [] };
    rows.add(match[1]);
    cols.add(Number.parseInt(match[2], 10));
  }
  return {
    rows: Array.from(rows).sort((a, b) => rowRank(a) - rowRank(b)),
    cols: Array.from(cols).sort((a, b) => a - b),
  };
}

/** Perimeter side counts `[left, bottom, right, top]` summing to `count`. */
export function perimeterSides(packageName: string, count: number): [number, number, number, number] {
  if (count <= 0) return [0, 0, 0, 0];
  const isTwoSided = /^(TSSOP|SO|SOIC|DIP|PDIP|SSOP|MSOP|DFN|WSON|UDFN)/i.test(packageName);
  if (isTwoSided) {
    const left = Math.ceil(count / 2);
    return [left, 0, count - left, 0];
  }
  if (count % 4 === 0 && /QFP|QFN|LGA/i.test(packageName)) {
    const side = count / 4;
    return [side, side, side, side];
  }
  if (/QFP|QFN|LGA/i.test(packageName)) {
    const base = Math.floor(count / 4);
    const rem = count % 4;
    return [
      base + (rem >= 1 ? 1 : 0),
      base + (rem >= 3 ? 1 : 0),
      base + (rem >= 2 ? 1 : 0),
      base,
    ];
  }
  const left = Math.ceil(count / 2);
  return [left, 0, count - left, 0];
}

/** Package descriptor for the selected pinout. */
export function buildPackage(pinout: AtdfPinout, packageName: string): PackageInfo {
  const { physical, exposedPads } = partitionPinoutPins(pinout);
  const positions = physical.map((pin) => pin.position ?? '');
  const allGridPositions = positions.length > 0 && positions.every((pos) => /^[A-Z]+\d+$/.test(pos));
  const grid =
    /BGA|WLCSP|CSP/i.test(packageName) || allGridPositions
      ? gridGeometry(positions)
      : { rows: [], cols: [] };
  const kind = grid.rows.length > 0 && grid.cols.length > 0 ? 'grid' : 'perimeter';
  const hasExposedPad =
    kind === 'perimeter' && (exposedPads.length > 0 || /QFN|DFN/i.test(packageName));
  return {
    name: packageName,
    kind,
    pinCount: physical.length,
    ...(kind === 'grid'
      ? { rows: grid.rows, cols: grid.cols }
      : { sides: perimeterSides(packageName, physical.length) }),
    ...(hasExposedPad ? { hasExposedPad: true } : {}),
  };
}

/**
 * Builds physical pins in ATDF position order. Entries without a position are
 * skipped and reported through `defer` so no pin number is invented. Exposed
 * thermal pad entries (such as `position="GND"` on QFN32) are omitted from the
 * perimeter pin list and represented by `package.hasExposedPad`.
 */
export function buildPins(
  pinout: AtdfPinout,
  defer: (reason: string) => void,
): PinInfo[] {
  const numericCount = pinout.pins.filter((pin) => /^\d+$/.test(pin.position ?? '')).length;
  const positionedCount = pinout.pins.filter(
    (pin) => pin.position !== undefined && pin.position !== '' && pin.pad !== '',
  ).length;
  const hasNumericPerimeter = numericCount > 0 && numericCount >= positionedCount / 2;

  const pins: PinInfo[] = [];
  for (const pin of pinout.pins) {
    if (pin.position === undefined || pin.position === '') {
      defer(`ATDF pinout ${pinout.name} has a pad ${pin.pad} with no position; pin deferred.`);
      continue;
    }
    if (pin.pad === '') {
      defer(`ATDF pinout ${pinout.name} has position ${pin.position} with no pad name; pin deferred.`);
      continue;
    }
    if (isExposedPadPin(pin, hasNumericPerimeter)) {
      continue;
    }
    pins.push({ pos: pin.position, name: pin.pad, type: pinTypeForPad(pin.pad), signals: [] });
  }
  pins.sort((a, b) =>
    a.pos.localeCompare(b.pos, undefined, { numeric: true, sensitivity: 'base' }),
  );
  return pins;
}
