<script lang="ts">
  /**
   * Canvas-only placement rings and draggable indicators. Per-peripheral
   * bubble enable/disable is edited in the right-drawer Placement tab; only
   * interaction with the rings and indicators happens here.
   */
  import {
    PLACEMENT_RINGS,
    PLACEMENT_RING_LABELS,
    type PackageRotation,
    type PinPlacementPreference,
    type PlacementRing,
  } from '../../core/types';
  import {
    displayAngleForPlacement,
    placementLabelAnchor,
    storedAngleFromDisplay,
    type PlacementIndicator,
  } from '../../core/placement';
  import type { PlacementRingRadii } from '../../core/placement-rings';

  interface Props {
    stageEl: HTMLElement | null;
    centerX: number;
    centerY: number;
    /** Measured radii shared by drawing, pointer selection and keyboard changes. */
    radii: PlacementRingRadii;
    indicators: PlacementIndicator[];
    selected: string | null;
    packageRotation?: PackageRotation;
    overlayRotation: number;
    onSelect: (name: string) => void;
    onAngle: (name: string, angle: number, ring: PlacementRing, commit: boolean) => void;
  }

  let {
    stageEl,
    centerX,
    centerY,
    radii,
    indicators,
    selected,
    packageRotation = 0,
    overlayRotation,
    onSelect,
    onAngle,
  }: Props = $props();

  interface TetherLine {
    key: string;
    name: string;
    x1: number;
    y1: number;
    x2: number;
    y2: number;
  }

  let dragTarget: Element | null = null;
  let dragPointerId = 0;
  let draggingName = $state<string | null>(null);
  let tethers = $state<TetherLine[]>([]);

  /** Draw at the canonical package angle aligned with displayed package and overlay rotations. */
  function pointFor(preference: PinPlacementPreference): { x: number; y: number } {
    const displayAngle = displayAngleForPlacement(
      preference.angle,
      packageRotation,
      overlayRotation,
    );
    const radians = (displayAngle * Math.PI) / 180;
    const ringRadius = radii[preference.ring];
    return {
      x: centerX + Math.cos(radians) * ringRadius,
      y: centerY - Math.sin(radians) * ringRadius,
    };
  }

  function measureTethers(): TetherLine[] {
    if (!stageEl) return [];
    const stageRect = stageEl.getBoundingClientRect();
    const lines: TetherLine[] = [];
    for (const indicator of indicators) {
      if (!indicator.preference?.enabled || indicator.claimed.length === 0) continue;
      const bubble = pointFor(indicator.preference);
      for (const pos of indicator.claimed) {
        const pinEl = stageEl.querySelector(`[data-pin-pos="${CSS.escape(pos)}"]`);
        if (!pinEl) continue;
        const targetEl = pinEl.querySelector('[data-pin-bounds]') ?? pinEl;
        const rect = targetEl.getBoundingClientRect();
        if (rect.width === 0 && rect.height === 0) continue;
        lines.push({
          key: `${indicator.name}:${pos}`,
          name: indicator.name,
          x1: bubble.x,
          y1: bubble.y,
          x2: rect.left + rect.width / 2 - stageRect.left,
          y2: rect.top + rect.height / 2 - stageRect.top,
        });
      }
    }
    return lines;
  }

  $effect(() => {
    // Track layout, rotation, and assignment changes before measuring DOM centers.
    void stageEl;
    void indicators;
    void centerX;
    void centerY;
    void radii;
    void packageRotation;
    void overlayRotation;
    let cancelled = false;
    queueMicrotask(() => {
      if (!cancelled) tethers = measureTethers();
    });
    return () => {
      cancelled = true;
    };
  });

  /** Convert a pointer position back to a canonical package-coordinate angle. */
  function angleFromEvent(event: PointerEvent): number {
    const rect = stageEl?.getBoundingClientRect();
    const x = event.clientX - (rect?.left ?? 0) - centerX;
    const y = centerY - (event.clientY - (rect?.top ?? 0));
    const degrees = (Math.atan2(y, x) * 180) / Math.PI;
    return storedAngleFromDisplay(degrees, packageRotation, overlayRotation);
  }

  /** Nearest ring to the pointer radius; rotation does not affect this choice. */
  function ringFromEvent(event: PointerEvent): PlacementRing {
    const rect = stageEl?.getBoundingClientRect();
    const x = event.clientX - (rect?.left ?? 0) - centerX;
    const y = centerY - (event.clientY - (rect?.top ?? 0));
    const distance = Math.hypot(x, y);
    let nearest: PlacementRing = 'low';
    let bestDelta = Number.POSITIVE_INFINITY;
    for (const ring of PLACEMENT_RINGS) {
      const delta = Math.abs(distance - radii[ring]);
      if (delta < bestDelta) {
        bestDelta = delta;
        nearest = ring;
      }
    }
    return nearest;
  }

  function startDrag(event: PointerEvent, name: string): void {
    event.preventDefault();
    event.stopPropagation();
    onSelect(name);
    draggingName = name;
    dragPointerId = event.pointerId;
    dragTarget = event.currentTarget as Element;
    dragTarget.setPointerCapture(event.pointerId);
  }

  function releaseDragCapture(): void {
    try {
      dragTarget?.releasePointerCapture(dragPointerId);
    } catch {
      // ignore when the pointer was not captured
    }
    dragTarget = null;
  }

  /** End a drag without committing a further angle or ring change. */
  function cancelActiveDrag(): void {
    draggingName = null;
    releaseDragCapture();
  }

  function moveDrag(event: PointerEvent): void {
    if (!draggingName) return;
    onAngle(draggingName, angleFromEvent(event), ringFromEvent(event), false);
  }

  function endDrag(event: PointerEvent): void {
    if (!draggingName) return;
    const name = draggingName;
    onAngle(name, angleFromEvent(event), ringFromEvent(event), true);
    cancelActiveDrag();
  }

  function cancelDrag(): void {
    cancelActiveDrag();
  }

  function handleIndicatorKey(event: KeyboardEvent, indicator: PlacementIndicator): void {
    if (event.key === 'Escape' && draggingName) {
      event.preventDefault();
      cancelActiveDrag();
      return;
    }
    const preference = indicator.preference;
    if (!preference) return;
    if (event.shiftKey && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
      event.preventDefault();
      const current = PLACEMENT_RINGS.indexOf(preference.ring);
      const step = event.key === 'ArrowUp' ? -1 : 1;
      const next = Math.max(0, Math.min(PLACEMENT_RINGS.length - 1, current + step));
      onAngle(indicator.name, preference.angle, PLACEMENT_RINGS[next], true);
      return;
    }
    const delta = event.key === 'ArrowRight' ? 5 : event.key === 'ArrowLeft' ? -5 : 0;
    if (delta === 0) return;
    event.preventDefault();
    onAngle(indicator.name, preference.angle + delta, preference.ring, true);
  }
</script>

<div class="absolute inset-0 z-10 pointer-events-none">
  <svg
    class="absolute inset-0 w-full h-full pointer-events-none"
    onpointermove={moveDrag}
    onpointerup={endDrag}
    onpointercancel={cancelDrag}
    role="presentation"
  >
    {#each PLACEMENT_RINGS as ring (ring)}
      <circle
        cx={centerX}
        cy={centerY}
        r={Math.max(1, radii[ring])}
        class="fill-none stroke-current text-info opacity-90"
        stroke-width="1"
        stroke-dasharray="2 3"
      />
      <text
        x={centerX + 5}
        y={centerY - Math.max(1, radii[ring]) - 4}
        class="fill-current text-info text-[11px] font-medium"
      >
        {PLACEMENT_RING_LABELS[ring]}
      </text>
    {/each}

    <g class="pointer-events-none" data-placement-tethers>
      {#each tethers as tether (tether.key)}
        <line
          x1={tether.x1}
          y1={tether.y1}
          x2={tether.x2}
          y2={tether.y2}
          class="stroke-current text-info"
          stroke-dasharray="3 3"
          stroke-width={selected === tether.name ? 1.5 : 1}
          opacity={selected === tether.name ? 0.75 : 0.3}
        />
      {/each}
    </g>

    {#each indicators as indicator (indicator.name)}
      {#if indicator.preference?.enabled}
        {@const point = pointFor(indicator.preference)}
        {@const displayAngle = displayAngleForPlacement(
          indicator.preference.angle,
          packageRotation,
          overlayRotation,
        )}
        {@const labelAnchor = placementLabelAnchor(
          point,
          displayAngle,
          selected === indicator.name ? 11 : 9,
        )}
        <g
          class="pointer-events-auto cursor-grab group"
          role="button"
          tabindex="0"
          aria-label={`Placement indicator for ${indicator.name}`}
          onpointerdown={(event) => startDrag(event, indicator.name)}
          onkeydown={(event) => handleIndicatorKey(event, indicator)}
        >
          <circle
            cx={point.x}
            cy={point.y}
            r="13"
            class="fill-none stroke-current text-info opacity-0 group-focus-visible:opacity-100"
            stroke-width="2"
          />
          <circle
            cx={point.x}
            cy={point.y}
            r={selected === indicator.name ? 11 : 9}
            class="fill-current text-info"
          />
          <text
            x={labelAnchor.x}
            y={labelAnchor.y}
            text-anchor={labelAnchor.textAnchor}
            dominant-baseline="central"
            class="fill-current text-foreground font-mono text-[11px]"
          >
            {indicator.name}
          </text>
        </g>
      {/if}
    {/each}
  </svg>
</div>
