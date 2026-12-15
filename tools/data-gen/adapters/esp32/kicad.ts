/**
 * Narrow readers for Espressif KiCad symbol and footprint files.
 * Only pin names, numbers, electrical types, and pad geometry are read.
 */
import type { KicadFootprint, KicadSymbol, KicadSymbolPin, PadSide } from './types';

/** Extract a balanced parenthesized expression starting at `start`. */
function balanced(text: string, start: number): string {
  let depth = 0;
  let quoted = false;
  for (let i = start; i < text.length; i++) {
    const c = text[i];
    if (c === '"' && text[i - 1] !== '\\') {
      quoted = !quoted;
      continue;
    }
    if (quoted) continue;
    if (c === '(') depth++;
    else if (c === ')') {
      depth--;
      if (depth === 0) return text.slice(start, i + 1);
    }
  }
  return text.slice(start);
}

/**
 * Expands KiCad grouped numeric pin syntax such as `"[1,2,11,14,36-53]"`
 * into individual pad numbers while leaving plain pin numbers intact.
 */
export function expandKicadPinNumbers(raw: string): string[] {
  const trimmed = raw.trim();
  if (!trimmed.startsWith('[') || !trimmed.endsWith(']')) return [trimmed];
  const inner = trimmed.slice(1, -1);
  const out: string[] = [];
  for (const token of inner.split(',')) {
    const part = token.trim();
    const range = /^(\d+)-(\d+)$/.exec(part);
    if (range) {
      const start = Number.parseInt(range[1], 10);
      const end = Number.parseInt(range[2], 10);
      if (start <= end && end - start <= 256) {
        for (let n = start; n <= end; n++) out.push(String(n));
        continue;
      }
    }
    if (part) out.push(part);
  }
  return out.length > 0 ? out : [trimmed];
}

/** Parsed package metadata from a KiCad symbol `Footprint` property string. */
export interface KicadFootprintProperty {
  rawName: string;
  packageName: string;
  declaredPerimeterPads: number | null;
  hasExposedPad: boolean;
}

/**
 * Extracts package name and standard QFN/WQFN/LGA pad metadata from a KiCad
 * symbol `Footprint` property (e.g. `Package_DFN_QFN:QFN-56-1EP_7x7mm_...`).
 */
export function parseKicadFootprintProperty(footprintProp: string): KicadFootprintProperty | null {
  const trimmed = footprintProp.trim();
  if (!trimmed) return null;
  const colonIdx = trimmed.indexOf(':');
  const rawName = colonIdx >= 0 ? trimmed.slice(colonIdx + 1) : trimmed;
  if (!rawName) return null;
  const standardMatch = /^((?:W?QFN|LGA|LQFP|TQFP|TSSOP|SOIC)-(\d+))(?:-(\d+)EP)?(?:_|$)/i.exec(
    rawName,
  );
  if (standardMatch) {
    return {
      rawName,
      packageName: standardMatch[1].toUpperCase(),
      declaredPerimeterPads: Number.parseInt(standardMatch[2], 10),
      hasExposedPad: Boolean(standardMatch[3]) || /-1EP\b/i.test(rawName),
    };
  }
  return {
    rawName,
    packageName: rawName.replace(/-1EP.*$/, ''),
    declaredPerimeterPads: null,
    hasExposedPad: /-1EP\b/i.test(rawName),
  };
}

/** Parse every top-level symbol of an Espressif `.kicad_sym` file. */
export function parseEspKicadSymbols(text: string): Map<string, KicadSymbol> {
  const out = new Map<string, KicadSymbol>();
  const parentRefs = new Map<string, string>();
  const header = /^\t\(symbol "([^"]+)"/gm;
  let match: RegExpExecArray | null;
  while ((match = header.exec(text)) !== null) {
    const block = balanced(text, match.index + 1);
    const extendsMatch = /\(extends "([^"]+)"\)/.exec(block);
    if (extendsMatch) parentRefs.set(match[1], extendsMatch[1]);

    const pins = new Map<string, KicadSymbolPin>();
    const pinHeader = /\(pin\s+([a-z_]+)\s+([a-z_]+)/g;
    let pinMatch: RegExpExecArray | null;
    while ((pinMatch = pinHeader.exec(block)) !== null) {
      const pinBlock = balanced(block, pinMatch.index);
      const name = /\(name\s+"([^"]*)"/.exec(pinBlock)?.[1] ?? '';
      const rawNumber = /\(number\s+"([^"]*)"/.exec(pinBlock)?.[1] ?? '';
      if (!rawNumber) continue;
      for (const number of expandKicadPinNumbers(rawNumber)) {
        if (!number || pins.has(number)) continue;
        pins.set(number, { number, name, electrical: pinMatch[1] });
      }
    }
    const description = /\(property "Description" "([^"]*)"/.exec(block)?.[1] ?? '';
    const footprint = /\(property "Footprint" "([^"]*)"/.exec(block)?.[1] ?? '';
    out.set(match[1], {
      name: match[1],
      description,
      footprint,
      pins: Array.from(pins.values()).sort((a, b) =>
        a.number.localeCompare(b.number, undefined, { numeric: true }),
      ),
    });
    header.lastIndex = match.index + block.length;
  }

  // Inherit pin definitions for symbols declared via `(extends "<parent>")`.
  for (const [name, parentName] of parentRefs) {
    const child = out.get(name);
    const parent = out.get(parentName);
    if (child && parent && child.pins.length === 0 && parent.pins.length > 0) {
      child.pins = parent.pins.map((pin) => ({ ...pin }));
    }
  }

  return out;
}

interface RawPadInstance {
  x: number;
  y: number;
  maxDim: number;
  copperNoPaste: boolean;
}

/** Parse unique physical pad numbers, exposed thermal pads, and per-edge layout. */
export function parseEspKicadFootprint(text: string, name: string): KicadFootprint {
  const byPad = new Map<string, RawPadInstance[]>();
  let hasExposedPad = false;
  const padHeader = /\(pad "([^"]*)"/g;
  let match: RegExpExecArray | null;
  while ((match = padHeader.exec(text)) !== null) {
    const block = balanced(text, match.index);
    const padName = match[1];
    const atMatch = /\(at\s+([-\d.]+)\s+([-\d.]+)/.exec(block);
    const sizeMatch = /\(size\s+([\d.]+)(?:\s+([\d.]+))?/.exec(block);
    const layers = /\(layers\s+([^)]*)\)/.exec(block)?.[1] ?? '';
    const w = sizeMatch ? Number(sizeMatch[1]) : 0;
    const h = sizeMatch && sizeMatch[2] ? Number(sizeMatch[2]) : w;
    const maxDim = Math.max(w, h);
    const copperNoPaste = /F\.Cu/.test(layers) && !/F\.Paste/.test(layers) && maxDim > 1;
    if (copperNoPaste) hasExposedPad = true;

    if (/^\d+$/.test(padName)) {
      const list = byPad.get(padName) ?? [];
      list.push({
        x: atMatch ? Number(atMatch[1]) : 0,
        y: atMatch ? Number(atMatch[2]) : 0,
        maxDim,
        copperNoPaste,
      });
      byPad.set(padName, list);
    }
    padHeader.lastIndex = match.index + block.length;
  }

  const numberedPads = Array.from(byPad.keys()).sort((a, b) => Number(a) - Number(b));
  const padSides: Record<string, PadSide> = {};
  const exposedPadNumbers: string[] = [];

  // Multi-instance pads (e.g., segmented thermal pad "49" or "39" or "105") and
  // large paste-free copper pads are thermal/exposed pads rather than perimeter leads.
  const perimeterCandidates: Array<{ num: string; x: number; y: number }> = [];
  for (const num of numberedPads) {
    const instances = byPad.get(num)!;
    const isSegmentedThermal = instances.length > 1;
    const isLargeThermal = instances.some((inst) => inst.copperNoPaste);
    if (isSegmentedThermal || isLargeThermal) {
      padSides[num] = 'inner';
      exposedPadNumbers.push(num);
      hasExposedPad = true;
    } else {
      perimeterCandidates.push({ num, x: instances[0].x, y: instances[0].y });
    }
  }

  if (perimeterCandidates.length > 0) {
    const xs = perimeterCandidates.map((p) => p.x);
    const ys = perimeterCandidates.map((p) => p.y);
    const minX = Math.min(...xs);
    const maxX = Math.max(...xs);
    const minY = Math.min(...ys);
    const maxY = Math.max(...ys);
    const edgeTol = 0.6;

    for (const pad of perimeterCandidates) {
      const dLeft = Math.abs(pad.x - minX);
      const dRight = Math.abs(maxX - pad.x);
      const dBottom = Math.abs(maxY - pad.y);
      const dTop = Math.abs(pad.y - minY);
      const minDist = Math.min(dLeft, dRight, dBottom, dTop);

      if (minDist > edgeTol) {
        padSides[pad.num] = 'inner';
        exposedPadNumbers.push(pad.num);
        hasExposedPad = true;
      } else if (dLeft === minDist) {
        padSides[pad.num] = 'left';
      } else if (dRight === minDist) {
        padSides[pad.num] = 'right';
      } else if (dBottom === minDist) {
        padSides[pad.num] = 'bottom';
      } else {
        padSides[pad.num] = 'top';
      }
    }
  }

  return {
    name,
    numberedPads,
    hasExposedPad,
    exposedPadNumbers,
    padSides,
  };
}
