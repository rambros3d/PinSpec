import {
  PLACEMENT_RINGS,
  PLACEMENT_RING_RANK,
  type ChipData,
  type AlternatePinCandidate,
  type PackageInfo,
  type PeripheralStatus,
  type PinAssignment,
  type PinInfo,
  type PinPlacementPreference,
  type PinSignal,
  type PinTag,
  type PlacementRing,
  type WorkspaceState,
} from './types';
import { RING_RADIUS_FACTORS } from './placement-rings';
import { partitionPeripherals } from './vendor-view';

/** Normalized shareable placement preferences used by every persistence surface. */
export interface PlacementSettings {
  preferences: Record<string, PinPlacementPreference>;
}

/** One draggable peripheral indicator shown by the placement overlay. */
export interface PlacementIndicator {
  name: string;
  preference: PinPlacementPreference | null;
  claimed: string[];
}

/** Normalize a persisted ring name to the current priority identifiers. */
export function normalizePlacementRing(value: unknown): PlacementRing | null {
  if (typeof value !== 'string') return null;
  return (PLACEMENT_RINGS as readonly string[]).includes(value) ? (value as PlacementRing) : null;
}

/** Derive an angle from a peripheral preference, wrapping into [0, 360). */
export function normalizeAngle(angle: number): number {
  if (!Number.isFinite(angle)) return 0;
  return ((angle % 360) + 360) % 360;
}

/** Angular separation in degrees, always in [0, 180]. */
export function angularGap(a: number, b: number): number {
  const diff = Math.abs(normalizeAngle(a) - normalizeAngle(b)) % 360;
  return Math.min(diff, 360 - diff);
}

/**
 * Convert a stored canonical package-space angle into its screen polar angle.
 * Clockwise package rotation subtracts from standard counter-clockwise polar
 * angles, while display-only overlay rotation adds directly.
 */
export function displayAngleForPlacement(
  storedAngle: number,
  packageRotation = 0,
  overlayRotation = 0,
): number {
  return normalizeAngle(storedAngle - packageRotation + overlayRotation);
}

/** Outward SVG text position and alignment for a horizontal placement bubble label. */
export interface PlacementLabelAnchor {
  x: number;
  y: number;
  textAnchor: 'start' | 'middle' | 'end';
}

/**
 * Compute a smooth radial outward offset around all 360 degrees so a
 * horizontal placement bubble label always points away from the IC body with a
 * tight gap outside the bubble circle.
 */
export function placementLabelAnchor(
  point: { x: number; y: number },
  displayAngle: number,
  bubbleRadius = 9,
): PlacementLabelAnchor {
  const radians = (displayAngle * Math.PI) / 180;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  const offset = bubbleRadius + 4;
  // Extra vertical padding proportional to |sin| keeps 11px horizontal text
  // clear of the bubble circle near top/bottom without affecting left/right.
  const yPad = Math.abs(sin) * 5;
  const textAnchor: 'start' | 'middle' | 'end' =
    cos > 0.25 ? 'start' : cos < -0.25 ? 'end' : 'middle';
  return {
    x: point.x + cos * offset,
    y: point.y - sin * (offset + yPad),
    textAnchor,
  };
}

/**
 * Convert a screen pointer polar angle back into a canonical package-space
 * angle, inverting `displayAngleForPlacement`.
 */
export function storedAngleFromDisplay(
  displayAngle: number,
  packageRotation = 0,
  overlayRotation = 0,
): number {
  return normalizeAngle(displayAngle + packageRotation - overlayRotation);
}

/** Validate one untrusted persisted placement preference against current rings. */
export function parsePinPlacementPreference(value: unknown): PinPlacementPreference | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const rec = value as Record<string, unknown>;
  if (typeof rec.angle !== 'number' || !Number.isFinite(rec.angle)) return null;
  const ring = normalizePlacementRing(rec.ring);
  if (!ring) return null;
  if (typeof rec.enabled !== 'boolean') return null;
  return { angle: normalizeAngle(rec.angle), ring, enabled: rec.enabled };
}

/** Emit preference fields in a fixed order, with only current ring names. */
export function canonicalPinPlacementPreference(
  preference: PinPlacementPreference,
): PinPlacementPreference {
  return {
    angle: normalizeAngle(preference.angle),
    ring: normalizePlacementRing(preference.ring) ?? 'low',
    enabled: preference.enabled,
  };
}

/**
 * Supply disabled defaults for missing placement data. All codecs and the UI
 * read this normalizer so version-2 payloads without placement remain valid.
 * Ring visibility is derived from enabled bubbles and is deliberately omitted.
 */
export function normalizePlacement(
  state: Pick<WorkspaceState, 'placement'>,
): PlacementSettings {
  const preferences: Record<string, PinPlacementPreference> = {};
  if (state.placement && typeof state.placement === 'object') {
    for (const [peripheral, raw] of Object.entries(state.placement)) {
      const parsed = parsePinPlacementPreference(raw);
      if (parsed) preferences[peripheral] = parsed;
    }
  }
  return { preferences };
}

/** One pad centre in package space, in both Cartesian and polar form. */
export interface PinGeometry {
  pos: string;
  angle: number;
  radius: number;
  x: number;
  y: number;
}

/** Precomputed pin geometry plus the largest radius for radial normalization. */
export interface PinGeometryMap {
  byPos: Map<string, PinGeometry>;
  maxRadius: number;
}

function fallbackSides(packageInfo: PackageInfo): [number, number, number, number] {
  const n = Math.max(0, packageInfo.pinCount || 0);
  const left = Math.ceil(n / 4);
  const bottom = Math.ceil(n / 4);
  const right = Math.ceil(n / 4);
  return [left, bottom, right, Math.max(0, n - left - bottom - right)];
}

function sortPerimeterPins(pins: readonly PinInfo[]): PinInfo[] {
  return [...pins].sort((a, b) => {
    const na = Number.parseInt(a.pos, 10);
    const nb = Number.parseInt(b.pos, 10);
    if (!Number.isNaN(na) && !Number.isNaN(nb)) return na - nb;
    return a.pos.localeCompare(b.pos, undefined, { numeric: true });
  });
}

function resolvePerimeterSides(
  pinCount: number,
  packageInfo: PackageInfo,
): [number, number, number, number] {
  const packageName = (packageInfo.name ?? '').toUpperCase();
  const twoSidedPackage = /SOP|SOIC|SSOP|DIP|SO-/.test(packageName);
  const declaredSides = packageInfo.sides ?? fallbackSides(packageInfo);
  const rawSides =
    twoSidedPackage && (declaredSides[1] > 0 || declaredSides[3] > 0)
      ? [Math.ceil(pinCount / 2), 0, Math.floor(pinCount / 2), 0]
      : declaredSides;
  return rawSides.map((n) => Math.max(0, n)) as [number, number, number, number];
}

function perimeterGeometry(pins: PinInfo[], packageInfo: PackageInfo): PinGeometryMap {
  const orderedPins = sortPerimeterPins(pins);
  const [left, bottom, right, top] = resolvePerimeterSides(orderedPins.length, packageInfo);
  const total = left + bottom + right + top;
  const isTwoSided = bottom === 0 && top === 0;
  const maxVertical = Math.max(left, right, 1);
  const maxHorizontal = Math.max(bottom, top, 1);
  const maxDim = Math.max(maxVertical, maxHorizontal);
  const halfW = isTwoSided
    ? Math.min(1, Math.max(0.45, 6 / Math.max(6, maxVertical)))
    : maxHorizontal / maxDim;
  const halfH = isTwoSided ? 1 : maxVertical / maxDim;
  const byPos = new Map<string, PinGeometry>();
  let maxRadius = 1e-6;

  for (const [index, pin] of orderedPins.entries()) {
    const i = total > 0 ? index % total : 0;
    let x = -halfW;
    let y = halfH;
    if (i < left) {
      x = -halfW;
      y = halfH - (2 * halfH * (i + 0.5)) / Math.max(1, left);
    } else if (i < left + bottom) {
      x = -halfW + (2 * halfW * (i - left + 0.5)) / Math.max(1, bottom);
      y = -halfH;
    } else if (i < left + bottom + right) {
      x = halfW;
      y = -halfH + (2 * halfH * (i - left - bottom + 0.5)) / Math.max(1, right);
    } else {
      x = halfW - (2 * halfW * (i - left - bottom - right + 0.5)) / Math.max(1, top);
      y = halfH;
    }
    const radius = Math.hypot(x, y);
    maxRadius = Math.max(maxRadius, radius);
    byPos.set(pin.pos, {
      pos: pin.pos,
      angle: normalizeAngle((Math.atan2(y, x) * 180) / Math.PI),
      radius,
      x,
      y,
    });
  }
  return { byPos, maxRadius: Math.max(1, maxRadius) };
}

function gridGeometry(pins: PinInfo[], packageInfo: PackageInfo): PinGeometryMap {
  const n = pins.length;
  const rows = packageInfo.rows ?? [];
  const cols = packageInfo.cols ?? [];
  const rowCount = rows.length || Math.max(1, Math.ceil(Math.sqrt(n)));
  const colCount = cols.length || Math.max(1, Math.ceil(n / rowCount));
  const rowIndex = new Map<string, number>(rows.map((r, i) => [r, i]));
  const colIndex = new Map<number, number>(cols.map((c, i) => [c, i]));
  const xCenter = (colCount - 1) / 2;
  const yCenter = (rowCount - 1) / 2;
  const scale = Math.max(1, xCenter, yCenter);
  const byPos = new Map<string, PinGeometry>();
  let maxRadius = 1e-6;

  for (const [index, pin] of pins.entries()) {
    let row = Math.floor(index / colCount);
    let col = index % colCount;
    const match = pin.pos.match(/^([A-Z]{1,2})(\d+)$/);
    if (match) {
      const ri = rowIndex.get(match[1]);
      const ci = colIndex.get(Number.parseInt(match[2], 10));
      if (ri !== undefined && ci !== undefined) {
        row = ri;
        col = ci;
      }
    }
    const x = xCenter > 0 ? (col - xCenter) / scale : 0;
    const y = yCenter > 0 ? (yCenter - row) / scale : 0;
    const radius = Math.hypot(x, y);
    maxRadius = Math.max(maxRadius, radius);
    byPos.set(pin.pos, {
      pos: pin.pos,
      angle: normalizeAngle((Math.atan2(y, x) * 180) / Math.PI),
      radius,
      x,
      y,
    });
  }
  return { byPos, maxRadius: Math.max(1, maxRadius) };
}

/**
 * Derive every pin's pad centre from the package centre in one coordinate
 * system. Perimeter packages use `sides` with the canonical pin order; grid
 * packages use `rows`/`cols`. Both retain angle and radius for existing
 * consumers and add Cartesian x/y for distance-based scoring. No DOM value
 * enters this pure helper.
 */
export function buildPinGeometryMap(chip: ChipData): PinGeometryMap {
  return chip.package.kind === 'grid'
    ? gridGeometry(chip.pins, chip.package)
    : perimeterGeometry(chip.pins, chip.package);
}

/** A placement bubble point in the same package-space coordinates as pad centres. */
export interface PlacementBubblePoint {
  x: number;
  y: number;
  radius: number;
}

/**
 * Map the stored angle and priority ring to a bubble point. Ring radii reuse
 * the canvas factors (1.4 / 1.55 / 1.7) applied to the shared geometry's
 * largest pad-centre radius, so scoring and the visible rings stay aligned.
 */
export function placementBubblePoint(
  preference: PinPlacementPreference,
  geometry: PinGeometryMap,
): PlacementBubblePoint {
  const ring = normalizePlacementRing(preference.ring) ?? 'low';
  const radius = RING_RADIUS_FACTORS[ring] * Math.max(1e-6, geometry.maxRadius);
  const radians = (normalizeAngle(preference.angle) * Math.PI) / 180;
  return { x: Math.cos(radians) * radius, y: Math.sin(radians) * radius, radius };
}

/** Optional scoring input: a preference and a reusable geometry cache. */
export interface PlacementAffinityContext {
  preference?: PinPlacementPreference | null;
  geometry?: PinGeometryMap;
}

/**
 * Additive placement term; exactly zero when no preference is enabled. The
 * ring rank dominates every other term; within one ring the penalty is the
 * Euclidean distance from the bubble to the pad centre normalized across the
 * reachable span [bubble.radius - maxRadius, bubble.radius + maxRadius] into
 * 0-60 so closer pads win cleanly across every ring.
 */
export function placementAffinityForPin(
  pin: PinInfo,
  chip: ChipData,
  preference: PinPlacementPreference | null | undefined,
  context: Pick<PlacementAffinityContext, 'geometry'> = {},
): number {
  if (!preference?.enabled) return 0;
  const geometry = context.geometry ?? buildPinGeometryMap(chip);
  const pinGeometry = geometry.byPos.get(pin.pos);
  const bubble = placementBubblePoint(preference, geometry);
  const distance = Math.hypot(
    (pinGeometry?.x ?? 0) - bubble.x,
    (pinGeometry?.y ?? 0) - bubble.y,
  );
  const minPossible = Math.max(0, bubble.radius - geometry.maxRadius);
  const maxPossible = Math.max(minPossible + 1e-6, bubble.radius + geometry.maxRadius);
  const normalized = Math.min(
    1,
    Math.max(0, (distance - minPossible) / (maxPossible - minPossible)),
  );
  const penalty = normalized * 60;

  const rank = PLACEMENT_RING_RANK[normalizePlacementRing(preference.ring) ?? 'low'] ?? 2;
  return rank * 10000 + penalty;
}

/** Fixed cap for matrix alternate lists after legality filtering. */
export const MATRIX_ALTERNATE_CAP = 12;

function pinHasTag(pin: PinInfo, tag: PinTag): boolean {
  return Boolean(pin.tags?.includes(tag));
}

/** True when a declared Wi-Fi or Bluetooth peripheral is active. */
function radioActive(chip: ChipData, state: WorkspaceState): boolean {
  return Object.entries(chip.peripherals).some(([name]) => {
    if (!/WIFI|BLUETOOTH|BLE|(^|_)BT($|_)/i.test(name)) return false;
    const mode = state.peripheralModes[name];
    if (mode !== undefined) return mode !== 'disabled';
    return Object.values(state.assignments).some((asgn) => asgn.peripheral === name);
  });
}

/** The matrix signal matching a request, using the emitted pin signal list. */
function matrixSignal(pin: PinInfo, peripheral: string, signal: string): PinSignal | null {
  return (
    pin.signals.find((s) => s.peripheral === peripheral && s.signal === signal) ?? null
  );
}

/**
 * Deterministic electrical penalty derived from chip shard hazard facts.
 * Missing hazard data yields zero, so chips without ESP32 tags are unaffected.
 */
export function matrixElectricalPenalty(
  pin: PinInfo,
  chip: ChipData,
  state: WorkspaceState,
  peripheral: string,
  signal: string,
): number {
  if (!pinHasTag(pin, 'strapping') && !pinHasTag(pin, 'input-only') && !pinHasTag(pin, 'adc') &&
      !pinHasTag(pin, 'flash') && !pinHasTag(pin, 'psram')) {
    return 0;
  }
  const match = matrixSignal(pin, peripheral, signal);
  const drives = peripheral === 'GPIO' ? signal === 'Output' : match?.direction === 'output';
  let penalty = 0;
  if (pinHasTag(pin, 'strapping')) penalty += 40;
  if (drives && pinHasTag(pin, 'input-only')) penalty += 60;
  if (
    radioActive(chip, state) &&
    (peripheral === 'ADC2' || /^ADC2/.test(signal)) &&
    (pinHasTag(pin, 'adc') || pinHasTag(pin, 'adc-only'))
  ) {
    penalty += 60;
  }
  if (pinHasTag(pin, 'flash') || pinHasTag(pin, 'psram')) penalty += 80;
  return penalty;
}

/** Inputs used by a matrix legality check and its search state. */
export interface MatrixLegalityContext {
  chip: ChipData;
  state: WorkspaceState;
  peripheral: string;
  signal: string;
  /** Signals already claimed from another pin; matrix outputs are exempt. */
  usedSignals: ReadonlySet<string>;
  /** Pins already claimed by the search or by an existing assignment. */
  usedPins: ReadonlySet<string>;
  /** Exclusive channel resources already claimed. */
  usedResources: ReadonlySet<string>;
}

/**
 * Pure matrix candidate legality. Rejects occupied or locked pins, duplicated
 * inputs, repeated channel resources, input-only output roles, and pins
 * reserved for flash or PSRAM. Geometry is never part of legality.
 */
export function isMatrixCandidateLegal(
  pin: PinInfo,
  context: MatrixLegalityContext,
): boolean {
  if (pin.type !== 'io') return false;
  if (context.state.locked[pin.pos] || context.usedPins.has(pin.pos)) return false;
  if (context.state.assignments[pin.pos]) return false;
  const match = matrixSignal(pin, context.peripheral, context.signal);
  if (!match) return false;
  const drives =
    context.peripheral === 'GPIO' ? context.signal === 'Output' : match.direction === 'output';
  if (drives && pinHasTag(pin, 'input-only')) return false;
  if (pinHasTag(pin, 'flash') || pinHasTag(pin, 'psram')) return false;
  if (match.resourceId && context.usedResources.has(match.resourceId)) return false;
  if (match.direction !== 'output' && context.usedSignals.has(`${context.peripheral}:${context.signal}`)) {
    return false;
  }
  return true;
}

/** Matrix alternate with the ranking inputs exposed for diagnostics and tests. */
export interface MatrixAlternateCandidate extends AlternatePinCandidate {
  penalty: number;
  affinity: number;
}

/**
 * Rank matrix alternates by legality, electrical penalty, unchanged geometry
 * affinity, then physical position, and cap the result deterministically.
 */
export function rankMatrixAlternates(
  pins: readonly PinInfo[],
  chip: ChipData,
  state: WorkspaceState,
  peripheral: string,
  signal: string,
  usedSignals: ReadonlySet<string>,
  usedResources: ReadonlySet<string>,
  geometry?: PinGeometryMap,
): MatrixAlternateCandidate[] {
  const usedPins = new Set(Object.keys(state.assignments));
  const context: MatrixLegalityContext = {
    chip,
    state,
    peripheral,
    signal,
    usedSignals,
    usedPins,
    usedResources,
  };
  const preference = state.placement?.[peripheral];
  const affinityContext: PlacementAffinityContext = { preference, geometry };
  const candidates: MatrixAlternateCandidate[] = [];
  for (const pin of pins) {
    if (!isMatrixCandidateLegal(pin, context)) continue;
    const match = matrixSignal(pin, peripheral, signal)!;
    candidates.push({
      pos: pin.pos,
      pinName: pin.name,
      af: match.af,
      ...(match.funcLabel !== undefined ? { funcLabel: match.funcLabel } : {}),
      ...(match.resourceId !== undefined ? { resourceId: match.resourceId } : {}),
      status: 'free',
      penalty: matrixElectricalPenalty(pin, chip, state, peripheral, signal),
      affinity: placementAffinityForPin(pin, chip, preference, affinityContext),
    });
  }
  candidates.sort(
    (a, b) =>
      a.penalty - b.penalty ||
      a.affinity - b.affinity ||
      a.pos.localeCompare(b.pos, undefined, { numeric: true }),
  );
  return candidates.slice(0, MATRIX_ALTERNATE_CAP);
}

const PRIORITY_SYSTEM_NAMES = new Set(['SYS', 'DEBUG', 'SDI', 'RCC', 'OSC', 'USB']);

/** True when a peripheral is USB, OSC/RCC, or SWD/debug. */
export function isPrioritySystemPeripheral(chip: ChipData | undefined, name: string): boolean {
  if (chip?.peripherals[name]?.kind === 'usb') return true;
  if (PRIORITY_SYSTEM_NAMES.has(name)) return true;
  return /^USB($|_|\d)/i.test(name);
}

/** True when a peripheral currently holds an assignment or an active mode. */
export function isSystemPeripheralActive(
  state: Pick<WorkspaceState, 'assignments' | 'peripheralModes'>,
  name: string,
): boolean {
  const mode = state.peripheralModes[name];
  if (mode !== undefined && mode !== 'disabled') return true;
  return Object.values(state.assignments).some((asgn) => asgn.peripheral === name);
}

const DEBUG_PERIPHERAL_NAMES = new Set(['SYS', 'DEBUG', 'SDI']);
const DEBUG_SIGNAL_PATTERN = /SWDIO|SWCLK|SWD|JTMS|JTCK|SWIO/;

/** True when any debug (SWD/JTAG) peripheral or signal is currently active or assigned. */
export function isDebugRoleActive(
  state: Pick<WorkspaceState, 'assignments' | 'peripheralModes'>,
): boolean {
  for (const name of DEBUG_PERIPHERAL_NAMES) {
    const mode = state.peripheralModes[name];
    if (mode !== undefined && mode !== 'disabled') return true;
  }
  return Object.values(state.assignments).some(
    (asgn) => DEBUG_PERIPHERAL_NAMES.has(asgn.peripheral) && DEBUG_SIGNAL_PATTERN.test(asgn.signal),
  );
}

/** True when any external clock (OSC_IN/OSC_OUT) role is currently active or assigned. */
export function isClockRoleActive(
  state: Pick<WorkspaceState, 'assignments' | 'peripheralModes'>,
): boolean {
  for (const name of ['RCC', 'OSC']) {
    const mode = state.peripheralModes[name];
    if (mode !== undefined && mode !== 'disabled') return true;
  }
  return Object.values(state.assignments).some(
    (asgn) => asgn.signal === 'OSC_IN' || asgn.signal === 'OSC_OUT',
  );
}

/** True when a specific USB peripheral is currently configured or assigned. */
export function isUsbPeripheralActive(
  state: Pick<WorkspaceState, 'assignments' | 'peripheralModes'>,
  usbPeripheral: string,
): boolean {
  return isSystemPeripheralActive(state, usbPeripheral);
}

/** Reason a physically closer supporting pin was skipped by placement allocation. */
export interface SkippedCloserPin {
  signal: string;
  assignedPos: string;
  assignedPinName: string;
  skippedPos: string;
  skippedPinName: string;
  reason: string;
}

/**
 * Inspect an enabled placement bubble's final assignments and report the
 * closest physically nearer supporting pin skipped for each signal (if any).
 * Pure helper with zero DOM or Svelte dependencies.
 */
export function findSkippedCloserPins(
  chip: ChipData,
  state: WorkspaceState,
  peripheral: string,
  sharedGeometry?: PinGeometryMap,
): SkippedCloserPin[] {
  const preference = state.placement?.[peripheral];
  if (!preference?.enabled) return [];

  const geometry = sharedGeometry ?? buildPinGeometryMap(chip);
  const bubble = placementBubblePoint(preference, geometry);
  const pinByPos = new Map(chip.pins.map((p) => [p.pos, p]));

  const distFor = (pos: string): number => {
    const g = geometry.byPos.get(pos);
    return Math.hypot((g?.x ?? 0) - bubble.x, (g?.y ?? 0) - bubble.y);
  };

  const debugActive = isDebugRoleActive(state);
  const clockActive = isClockRoleActive(state);

  const skipped: SkippedCloserPin[] = [];
  for (const [assignedPos, asgn] of Object.entries(state.assignments)) {
    if (asgn.peripheral !== peripheral) continue;
    if (state.locked[assignedPos]) continue;

    const assignedPin = pinByPos.get(assignedPos);
    if (!assignedPin) continue;
    const assignedDist = distFor(assignedPos);

    let best: { pin: PinInfo; dist: number; reason: string } | null = null;
    for (const candidate of chip.pins) {
      if (candidate.type !== 'io' || candidate.pos === assignedPos) continue;
      const supports = candidate.signals.some(
        (s) => s.peripheral === peripheral && s.signal === asgn.signal,
      );
      if (!supports) continue;

      const dist = distFor(candidate.pos);
      if (!(dist < assignedDist - 1e-6)) continue;

      let reason = 'better combined fit';
      if (state.locked[candidate.pos]) {
        reason = 'locked';
      } else if (state.assignments[candidate.pos]) {
        const owner = state.assignments[candidate.pos];
        reason = `assigned to ${owner.peripheral}`;
      } else if (
        debugActive &&
        !DEBUG_PERIPHERAL_NAMES.has(peripheral) &&
        (candidate.tags?.includes('debug-swd') ||
          candidate.tags?.includes('debug-sdi') ||
          candidate.signals.some(
            (s) =>
              DEBUG_PERIPHERAL_NAMES.has(s.peripheral) && DEBUG_SIGNAL_PATTERN.test(s.signal),
          ))
      ) {
        reason = 'reserved for SWD';
      } else if (
        clockActive &&
        peripheral !== 'RCC' &&
        peripheral !== 'OSC' &&
        candidate.signals.some((s) => s.signal === 'OSC_IN' || s.signal === 'OSC_OUT')
      ) {
        reason = 'reserved for OSC';
      } else if (
        candidate.signals.some(
          (s) =>
            chip.peripherals[s.peripheral]?.kind === 'usb' &&
            (s.signal.includes('DM') || s.signal.includes('DP')) &&
            s.peripheral !== peripheral &&
            isUsbPeripheralActive(state, s.peripheral),
        )
      ) {
        reason = 'reserved for USB';
      }

      if (!best || dist < best.dist) {
        best = { pin: candidate, dist, reason };
      }
    }

    if (best) {
      skipped.push({
        signal: asgn.signal,
        assignedPos,
        assignedPinName: assignedPin.name,
        skippedPos: best.pin.pos,
        skippedPinName: best.pin.name,
        reason: best.reason,
      });
    }
  }

  return skipped.sort((a, b) => a.signal.localeCompare(b.signal, undefined, { numeric: true }));
}

/**
 * Stable peripheral order for placement-driven allocation: active USB, OSC, and
 * SWD peripherals always run first (rank -1), then enabled high-ring
 * preferences, medium, low, and unplaced peripherals in original order. When
 * `priorityPeripheral` is provided, it sorts ahead of peers in the same rank
 * without violating strict inter-rank priority.
 */
export function orderPeripheralsByPlacement(
  peripherals: readonly string[],
  state: WorkspaceState,
  priorityPeripheral?: string,
  chip?: ChipData,
): string[] {
  const { preferences } = normalizePlacement(state);
  const originalIndex = new Map(peripherals.map((name, index) => [name, index]));
  const rankFor = (name: string): number => {
    if (isPrioritySystemPeripheral(chip, name) && isSystemPeripheralActive(state, name)) {
      return -1;
    }
    const pref = preferences[name];
    return pref?.enabled
      ? PLACEMENT_RING_RANK[normalizePlacementRing(pref.ring) ?? 'low']
      : Number.MAX_SAFE_INTEGER;
  };
  return [...peripherals].sort((a, b) => {
    const ra = rankFor(a);
    const rb = rankFor(b);
    if (ra !== rb) return ra - rb;
    if (priorityPeripheral) {
      if (a === priorityPeripheral && b !== priorityPeripheral) return -1;
      if (b === priorityPeripheral && a !== priorityPeripheral) return 1;
    }
    return (originalIndex.get(a) ?? 0) - (originalIndex.get(b) ?? 0);
  });
}

/**
 * Derive the configured peripheral names eligible for a placement bubble.
 * Reuses the shared configured/unconfigured partition so solver status and
 * selected modes stay authoritative; assigned system peripherals are included
 * because they hold real pin configuration even without assignable signals.
 */
export function configuredPeripheralNames(
  chip: ChipData,
  peripheralStatus: Record<string, PeripheralStatus>,
  peripheralModes: Record<string, string>,
  assignments: Record<string, PinAssignment> | null = null,
): string[] {
  const { configured } = partitionPeripherals(peripheralStatus, peripheralModes);
  const assigned = new Set<string>();
  if (assignments) {
    for (const asgn of Object.values(assignments)) {
      if (asgn.peripheral && asgn.peripheral !== 'GPIO') assigned.add(asgn.peripheral);
    }
  }
  const names = new Set(
    configured.filter(
      (name) => name !== 'GPIO' && (Boolean(chip.peripherals[name]) || assigned.has(name)),
    ),
  );
  // An assigned system peripheral stays eligible even without catalog signals.
  for (const name of assigned) names.add(name);
  return Array.from(names).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
}

/** Axis-aligned rectangle expressed in stage-local CSS pixels. */
export interface MeasuredRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** Stage bounds expressed in the same stage-local coordinate space. */
export interface StageBounds {
  left: number;
  top: number;
  width: number;
  height: number;
}

/**
 * Largest radius centred on the stage that stays inside the stage bounds and
 * clears every measured furniture rectangle. Components measure rectangles in
 * the DOM; this helper only does arithmetic on plain numbers, so it stays
 * host-testable with no Svelte or browser imports. Degenerate input falls back
 * to a finite radius; transient overlays are never passed in as rectangles.
 */
export function measuredSafeRadius(
  centerX: number,
  centerY: number,
  bounds: StageBounds,
  reserved: readonly MeasuredRect[],
  fallback = 40,
): number {
  const safeFallback = Number.isFinite(fallback) && fallback > 0 ? fallback : 40;
  if (
    !Number.isFinite(centerX) ||
    !Number.isFinite(centerY) ||
    !Number.isFinite(bounds.width) ||
    !Number.isFinite(bounds.height) ||
    bounds.width <= 0 ||
    bounds.height <= 0
  ) {
    return safeFallback;
  }
  const left = Number.isFinite(bounds.left) ? bounds.left : 0;
  const top = Number.isFinite(bounds.top) ? bounds.top : 0;
  const margin = 6;
  let radius = Math.min(
    centerX - left,
    left + bounds.width - centerX,
    centerY - top,
    top + bounds.height - centerY,
  );
  for (const rect of reserved) {
    if (!rect) continue;
    const dx = Math.max(rect.left - centerX, 0, centerX - rect.right);
    const dy = Math.max(rect.top - centerY, 0, centerY - rect.bottom);
    radius = Math.min(radius, Math.hypot(dx, dy) - margin);
  }
  return Number.isFinite(radius) && radius >= 1 ? radius : safeFallback;
}
