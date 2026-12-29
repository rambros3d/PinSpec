<script module lang="ts">
  // Module-scoped counter: unique SVG defs ids per instance without reading
  // reactive props during initialization.
  let surfaceCounter = 0;

  function nextSurfaceId(): string {
    surfaceCounter += 1;
    return `ic-grid-${surfaceCounter}`;
  }
</script>

<script lang="ts">
  import { pinKeyboardClick } from '../../state/pin-keyboard';
  import { isQuarterTurn, localLabelAngle } from '../../core/package-rotation';
  import { gridBallTokens } from '../../core/pin-view';
  import {
    formatMuxLabel,
    type ChipData,
    type MuxModel,
    type PackageRotation,
    type PinAssignment,
    type PinInfo,
    type PinVisualStatus,
  } from '../../core/types';

  interface Props {
    chip: ChipData;
    assignments: Record<string, PinAssignment>;
    labels: Record<string, string>;
    locked: Record<string, boolean>;
    pinStatus: Record<string, PinVisualStatus>;
    zoom?: number;
    rotation?: PackageRotation;
    muxModel?: MuxModel;
    highlightedPins?: Set<string>;
    highlightFading?: boolean;
    remapSourcePos?: string | null;
    selectedPinPos?: string | null;
    onPinClick?: (pin: PinInfo, event: MouseEvent) => void;
    onPinContextMenu?: (pin: PinInfo, event: MouseEvent) => void;
    onPinHover?: (pin: PinInfo | null, event?: MouseEvent) => void;
  }

  let {
    chip,
    assignments,
    labels,
    locked,
    pinStatus,
    zoom = 1,
    rotation = 0,
    muxModel = 'af',
    highlightedPins = new Set<string>(),
    highlightFading = false,
    remapSourcePos = null,
    selectedPinPos = null,
    onPinClick,
    onPinContextMenu,
    onPinHover,
  }: Props = $props();

  const surfaceId = nextSurfaceId();

  /** Transient hover/focus crosshair state; never persisted to workspace or storage. */
  let hoveredBall = $state<{ ri: number; ci: number; pos: string } | null>(null);

  const layout = $derived.by(() => {
    const rows = chip.package.rows ?? [];
    const cols = chip.package.cols ?? [];
    const cellSize = 52;
    const headerPad = 48;
    const outerPad = 26;

    const gridWidth = cols.length * cellSize;
    const gridHeight = rows.length * cellSize;
    const totalWidth = headerPad + gridWidth + outerPad * 2;
    const totalHeight = headerPad + gridHeight + outerPad * 2 + 28;

    const rowIndex = new Map<string, number>(rows.map((r, i) => [r, i]));
    const colIndex = new Map<number, number>(cols.map((c, i) => [c, i]));

    const balls: Array<{
      pin: PinInfo;
      cx: number;
      cy: number;
      row: string;
      col: number;
      ri: number;
      ci: number;
    }> = [];
    for (const pin of chip.pins) {
      const m = pin.pos.match(/^([A-Z]{1,2})(\d+)$/);
      if (!m) continue;
      const ri = rowIndex.get(m[1]);
      const ci = colIndex.get(Number.parseInt(m[2], 10));
      if (ri === undefined || ci === undefined) continue;
      balls.push({
        pin,
        row: m[1],
        col: Number.parseInt(m[2], 10),
        ri,
        ci,
        cx: outerPad + headerPad + ci * cellSize + cellSize / 2,
        cy: outerPad + headerPad + ri * cellSize + cellSize / 2,
      });
    }

    return {
      rows,
      cols,
      cellSize,
      headerPad,
      outerPad,
      gridWidth,
      gridHeight,
      totalWidth,
      totalHeight,
      balls,
    };
  });

  // The ball matrix rotates as geometry; headers, ball labels and the footer
  // apply the resolver's local angle at their own anchors so they stay readable.
  // Quarter turns swap the viewBox extents and recentre the rotating group.
  const viewCenterX = $derived(layout.totalWidth / 2);
  const viewCenterY = $derived(layout.totalHeight / 2);
  const quarterTurn = $derived(isQuarterTurn(rotation));
  const svgWidth = $derived(quarterTurn ? layout.totalHeight : layout.totalWidth);
  const svgHeight = $derived(quarterTurn ? layout.totalWidth : layout.totalHeight);
  const geometryTransform = $derived(
    rotation === 0
      ? undefined
      : `${quarterTurn ? `translate(${(svgWidth - layout.totalWidth) / 2} ${(svgHeight - layout.totalHeight) / 2}) ` : ''}rotate(${rotation} ${viewCenterX} ${viewCenterY})`,
  );
  // Grid text has no single pin edge; treat it as left-edge text so it renders
  // horizontally in the default orientation and never upside down.
  const gridLabelAngle = $derived(localLabelAngle('left', rotation));

  function getBallColors(pos: string): { fill: string; stroke: string; text: string } {
    return gridBallTokens(pinStatus[pos] ?? 'unused', {
      selected: selectedPinPos === pos,
      remapSource: remapSourcePos === pos,
      highlighted: highlightedPins.has(pos) && !highlightFading,
    });
  }

  function compactLabel(text: string, maxLen: number): string {
    return text.length > maxLen ? text.slice(0, maxLen) : text;
  }

  /** Keyboard activation follows the same ball-click path as pointer input. */
  function activateBallWithKeyboard(pin: PinInfo, e: KeyboardEvent): void {
    if (pin.type !== 'io') return;
    if (e.key !== 'Enter' && e.key !== ' ') return;
    e.preventDefault();
    onPinClick?.(pin, pinKeyboardClick(e.currentTarget as Element | null));
  }
</script>

<svg
  viewBox={`0 0 ${svgWidth} ${svgHeight}`}
  width={svgWidth}
  height={svgHeight}
  class="select-none text-foreground overflow-visible"
  role="img"
  aria-label={`${chip.id} ${chip.package.name} BGA matrix diagram`}
  onmouseleave={() => {
    hoveredBall = null;
    onPinHover?.(null);
  }}
>
  <defs>
    <clipPath id={`${surfaceId}-clip`}>
      <rect
        x={layout.outerPad + layout.headerPad - 8}
        y={layout.outerPad + layout.headerPad - 8}
        width={layout.gridWidth + 16}
        height={layout.gridHeight + 16}
        rx="8"
      />
    </clipPath>
    <linearGradient id={`${surfaceId}-depth`} x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="var(--color-ic-top)" />
      <stop offset="100%" stop-color="var(--color-ic-bottom)" />
    </linearGradient>
    <filter id={`${surfaceId}-noise`} x="0" y="0" width="100%" height="100%">
      <feTurbulence type="fractalNoise" baseFrequency="0.85" numOctaves="3" stitchTiles="stitch" />
      <feColorMatrix type="saturate" values="0" />
      <feComponentTransfer><feFuncA type="linear" slope="0.16" /></feComponentTransfer>
    </filter>
  </defs>

  <g transform={geometryTransform}>
  <!-- Substrate Frame -->
  <rect
    data-ic-body
    x={layout.outerPad + layout.headerPad - 8}
    y={layout.outerPad + layout.headerPad - 8}
    width={layout.gridWidth + 16}
    height={layout.gridHeight + 16}
    rx="8"
    class="fill-neutral stroke-base-300"
    stroke-width="2"
    style={`filter: drop-shadow(0 3px 5px color-mix(in oklab, var(--color-neutral) 55%, transparent));`}
  />
  <rect
    x={layout.outerPad + layout.headerPad - 8}
    y={layout.outerPad + layout.headerPad - 8}
    width={layout.gridWidth + 16}
    height={layout.gridHeight + 16}
    rx="8"
    fill={`url(#${surfaceId}-depth)`}
    opacity="0.55"
    pointer-events="none"
  />
  <rect
    x={layout.outerPad + layout.headerPad - 8}
    y={layout.outerPad + layout.headerPad - 8}
    width={layout.gridWidth + 16}
    height={layout.gridHeight + 16}
    rx="8"
    fill="currentColor"
    filter={`url(#${surfaceId}-noise)`}
    clip-path={`url(#${surfaceId}-clip)`}
    style="mix-blend-mode: overlay;"
    opacity="0.7"
    pointer-events="none"
  />

  <!-- Pin A1 Corner Chamfer Indicator -->
  <path
    d={`M ${layout.outerPad + layout.headerPad - 8} ${layout.outerPad + layout.headerPad + 16} L ${layout.outerPad + layout.headerPad + 16} ${layout.outerPad + layout.headerPad - 8}`}
    class="stroke-warning"
    stroke-width="2.5"
  />
  <text
    x={layout.outerPad + layout.headerPad - 12}
    y={layout.outerPad + layout.headerPad - 14}
    transform={`rotate(${gridLabelAngle} ${layout.outerPad + layout.headerPad - 12} ${layout.outerPad + layout.headerPad - 14})`}
    text-anchor="end"
    class="font-mono font-semibold fill-warning"
    font-size="11"
  >
    A1
  </text>

  <!-- Active Row & Column Crosshair Highlight (behind balls) -->
  {#if hoveredBall}
    <g data-bga-crosshair class="pointer-events-none">
      <rect
        x={layout.outerPad + layout.headerPad - 4}
        y={layout.outerPad + layout.headerPad + hoveredBall.ri * layout.cellSize}
        width={layout.gridWidth + 8}
        height={layout.cellSize}
        rx="4"
        fill="var(--bga-crosshair-fill)"
        stroke="var(--bga-crosshair-stroke)"
        stroke-width="1"
      />
      <rect
        x={layout.outerPad + layout.headerPad + hoveredBall.ci * layout.cellSize}
        y={layout.outerPad + layout.headerPad - 4}
        width={layout.cellSize}
        height={layout.gridHeight + 8}
        rx="4"
        fill="var(--bga-crosshair-fill)"
        stroke="var(--bga-crosshair-stroke)"
        stroke-width="1"
      />
    </g>
  {/if}

  <!-- Top Column Labels -->
  {#each layout.cols as col, ci}
    {@const colCx = layout.outerPad + layout.headerPad + ci * layout.cellSize + layout.cellSize / 2}
    {@const colCy = layout.outerPad + layout.headerPad - 20}
    {@const isActiveCol = hoveredBall?.ci === ci}
    {#if isActiveCol}
      <rect
        x={colCx - 13}
        y={colCy - 10}
        width="26"
        height="18"
        rx="4"
        fill="var(--bga-remap-fill)"
        stroke="var(--pin-remap)"
        stroke-width="1.2"
        class="pointer-events-none"
      />
    {/if}
    <text
      x={colCx}
      y={colCy + 3}
      transform={`rotate(${gridLabelAngle} ${colCx} ${colCy + 3})`}
      text-anchor="middle"
      class={`font-mono pointer-events-none ${isActiveCol ? 'fill-base-content font-bold' : 'fill-base-content/75 font-semibold'}`}
      font-size="12"
    >
      {col}
    </text>
  {/each}

  <!-- Left Row Labels -->
  {#each layout.rows as row, ri}
    {@const rowCx = layout.outerPad + layout.headerPad - 22}
    {@const rowCy = layout.outerPad + layout.headerPad + ri * layout.cellSize + layout.cellSize / 2}
    {@const isActiveRow = hoveredBall?.ri === ri}
    {#if isActiveRow}
      <rect
        x={rowCx - 13}
        y={rowCy - 9}
        width="26"
        height="18"
        rx="4"
        fill="var(--bga-remap-fill)"
        stroke="var(--pin-remap)"
        stroke-width="1.2"
        class="pointer-events-none"
      />
    {/if}
    <text
      x={rowCx}
      y={rowCy + 4}
      transform={`rotate(${gridLabelAngle} ${rowCx} ${rowCy + 4})`}
      text-anchor="middle"
      class={`font-mono pointer-events-none ${isActiveRow ? 'fill-base-content font-bold' : 'fill-base-content/75 font-semibold'}`}
      font-size="12"
    >
      {row}
    </text>
  {/each}

  <!-- BGA Balls (Opaque Light Pads on Dark Substrate, Always-Visible Port + Signal) -->
  {#each layout.balls as ball (ball.pin.pos)}
    {@const status = pinStatus[ball.pin.pos] ?? 'unused'}
    {@const colors = getBallColors(ball.pin.pos)}
    {@const asgn = assignments[ball.pin.pos]}
    {@const lbl = labels[ball.pin.pos]?.trim()}
    {@const isHighlighted = highlightedPins.has(ball.pin.pos)}
    {@const isHovered = hoveredBall?.pos === ball.pin.pos}
    {@const isLocked = Boolean(locked[ball.pin.pos])}
    {@const r = layout.cellSize * 0.44}

    {@const isInteractive = ball.pin.type === 'io'}
    <g
      data-pin-pos={ball.pin.pos}
      role="button"
      tabindex={isInteractive ? 0 : -1}
      aria-label={`${ball.pin.name} (pos ${ball.pin.pos})`}
      aria-disabled={!isInteractive}
      class={isInteractive ? 'cursor-pointer' : 'cursor-default'}
      onclick={(e) => {
        e.stopPropagation();
        onPinClick?.(ball.pin, e);
      }}
      onkeydown={(e) => activateBallWithKeyboard(ball.pin, e)}
      oncontextmenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
        onPinContextMenu?.(ball.pin, e);
      }}
      onmouseenter={(e) => {
        hoveredBall = { ri: ball.ri, ci: ball.ci, pos: ball.pin.pos };
        onPinHover?.(ball.pin, e);
      }}
      onmouseleave={() => {
        if (hoveredBall?.pos === ball.pin.pos) hoveredBall = null;
        onPinHover?.(null);
      }}
      onfocus={() => {
        hoveredBall = { ri: ball.ri, ci: ball.ci, pos: ball.pin.pos };
      }}
      onblur={() => {
        if (hoveredBall?.pos === ball.pin.pos) hoveredBall = null;
      }}
    >
      {#if isHighlighted}
        <circle
          cx={ball.cx}
          cy={ball.cy}
          r={r + 3}
          fill="none"
          stroke="var(--pin-remap)"
          stroke-width="2"
          class={highlightFading ? 'animate-pin-fade-out' : 'animate-pin-pulse'}
        />
      {/if}

      <!-- Ball circle and its visible text feed placement ring geometry. -->
      <g data-pin-bounds>
        <circle
          cx={ball.cx}
          cy={ball.cy}
          r={r}
          fill={colors.fill}
          stroke={colors.stroke}
          stroke-width={(isHighlighted && !highlightFading) || selectedPinPos === ball.pin.pos || isHovered
            ? 2.4
            : status !== 'unused'
              ? 2
              : 1.5}
          class="pin-pad-transition"
        />

        {#if zoom < 1.75}
          <!-- Fit & medium zoom: always show port name plus assigned signal -->
          <text
            x={ball.cx}
            y={asgn ? ball.cy - 2.5 : ball.cy + 3.5}
            transform={`rotate(${gridLabelAngle} ${ball.cx} ${asgn ? ball.cy - 2.5 : ball.cy + 3.5})`}
            text-anchor="middle"
            fill={colors.text}
            class="font-mono font-semibold pointer-events-none"
            font-size={asgn ? 9 : 9.5}
          >
            {compactLabel(ball.pin.name, 7)}
          </text>
          {#if asgn}
            <text
              x={ball.cx}
              y={ball.cy + 9}
              transform={`rotate(${gridLabelAngle} ${ball.cx} ${ball.cy + 9})`}
              text-anchor="middle"
              fill={colors.text}
              class="font-mono font-medium pointer-events-none"
              font-size="7.2"
            >
              {compactLabel(`${asgn.peripheral}_${asgn.signal}`, 10)}
            </text>
          {/if}
        {:else}
          <!-- High zoom: coordinate + port name + signal with mux + custom net label -->
          <text
            x={ball.cx}
            y={ball.cy - 10}
            transform={`rotate(${gridLabelAngle} ${ball.cx} ${ball.cy - 10})`}
            text-anchor="middle"
            fill={colors.text}
            opacity="0.72"
            class="font-mono pointer-events-none"
            font-size="6.5"
          >
            {ball.pin.pos}
          </text>
          <text
            x={ball.cx}
            y={ball.cy - 1}
            transform={`rotate(${gridLabelAngle} ${ball.cx} ${ball.cy - 1})`}
            text-anchor="middle"
            fill={colors.text}
            class="font-mono font-semibold pointer-events-none"
            font-size="8.5"
          >
            {compactLabel(ball.pin.name, 7)}
          </text>
          {#if asgn}
            <text
              x={ball.cx}
              y={ball.cy + 8}
              transform={`rotate(${gridLabelAngle} ${ball.cx} ${ball.cy + 8})`}
              text-anchor="middle"
              fill={colors.text}
              class="font-mono font-medium pointer-events-none"
              font-size="6.6"
            >
              {compactLabel(`${asgn.peripheral}_${asgn.signal} ${formatMuxLabel(asgn, muxModel)}`, 13)}
            </text>
          {/if}
          {#if lbl}
            <text
              x={ball.cx}
              y={ball.cy + 15}
              transform={`rotate(${gridLabelAngle} ${ball.cx} ${ball.cy + 15})`}
              text-anchor="middle"
              class="font-mono font-semibold fill-info pointer-events-none"
              font-size="6"
            >
              {compactLabel(lbl, 10)}
            </text>
          {/if}
        {/if}
      </g>

      {#if isLocked}
        <circle
          cx={ball.cx + r - 3}
          cy={ball.cy - r + 3}
          r="3.6"
          fill="var(--pin-power)"
          stroke="var(--color-base-100)"
          stroke-width="1"
          class="pointer-events-none"
        />
      {/if}
    </g>
  {/each}

  <!-- Bottom Package Spec Footer -->
  <text
    x={layout.outerPad + layout.headerPad + layout.gridWidth / 2}
    y={layout.totalHeight - 8}
    transform={`rotate(${gridLabelAngle} ${layout.outerPad + layout.headerPad + layout.gridWidth / 2} ${layout.totalHeight - 8})`}
    text-anchor="middle"
    class="font-mono fill-base-content/70 font-medium"
    font-size="12"
  >
    {chip.id} · {chip.package.name} ({chip.package.pinCount} balls) · {chip.core}
  </text>
  </g>
</svg>
