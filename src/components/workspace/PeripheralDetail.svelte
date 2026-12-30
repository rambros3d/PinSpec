<script lang="ts">
  /** Configuration surface for the peripheral selected in the compact tree. */
  import { getModesForPeripheral } from '../../core/solver';
  import { PERIPHERAL_STATUS_VIEW } from '../../core/pin-view';
  import {
    formatMuxLabel,
    getChipMuxModel,
    type ChipData,
    type PeripheralStatus,
    type PinAssignment,
    type PinTag,
  } from '../../core/types';
  import {
    buildSignalPinOptions,
    peripheralCategoryForKind,
    type SignalPinOption,
  } from '../../core/vendor-view';
  import PinTagPills from './PinTagPills.svelte';

  interface Props {
    chip: ChipData;
    peripheralName: string | null;
    assignments: Record<string, PinAssignment>;
    locked?: Record<string, boolean>;
    peripheralModes: Record<string, string>;
    peripheralStatus: Record<string, PeripheralStatus>;
    activeRemaps: Record<string, number>;
    onModeChange: (peripheralName: string, modeId: string) => void;
    onRemapChange: (peripheralName: string, remapId: number) => void;
    onToggleSignal: (peripheralName: string, signal: string) => void;
    onAssignPin?: (pos: string, assignment: PinAssignment) => void;
    onFocusPin: (pos: string) => void;
  }

  let {
    chip,
    peripheralName,
    assignments,
    locked = {},
    peripheralModes,
    peripheralStatus,
    activeRemaps,
    onModeChange,
    onRemapChange,
    onToggleSignal,
    onAssignPin,
    onFocusPin,
  }: Props = $props();

  const muxModel = $derived(getChipMuxModel(chip));

  const pInfo = $derived(peripheralName ? chip.peripherals[peripheralName] ?? null : null);
  const pStatus = $derived(
    peripheralName ? peripheralStatus[peripheralName] ?? 'none' : 'none',
  );
  const activeMode = $derived(
    peripheralName ? peripheralModes[peripheralName] ?? 'disabled' : 'disabled',
  );
  const modes = $derived(peripheralName ? getModesForPeripheral(chip, peripheralName) : []);
  const categoryLabel = $derived(pInfo ? peripheralCategoryForKind(pInfo.kind).label : '');

  // Map signal -> assigned pin for checkbox state on the selected peripheral.
  const assignedLookup = $derived.by(() => {
    const pinMap = new Map(chip.pins.map((pin) => [pin.pos, pin.name]));
    const map = new Map<string, { pos: string; pinName: string; muxLabel: string }>();
    for (const [pos, asgn] of Object.entries(assignments)) {
      if (!peripheralName || asgn.peripheral !== peripheralName) continue;
      map.set(asgn.signal, {
        pos,
        pinName: pinMap.get(pos) ?? pos,
        muxLabel: formatMuxLabel(asgn, muxModel),
      });
    }
    return map;
  });

  // Available physical pins across all remap groups for every signal row.
  const signalPinOptions = $derived.by(() => {
    if (!peripheralName) return new Map();
    return buildSignalPinOptions(
      chip,
      peripheralName,
      assignments,
      locked,
      activeRemaps[peripheralName],
    );
  });

  function chipTitle(option: SignalPinOption): string {
    const parts = [`${option.pinName} (${option.muxLabel})`];
    if (option.active) {
      parts.push('assigned — click to locate');
    } else if (option.locked) {
      parts.push('locked');
    } else if (option.occupiedBy) {
      parts.push(`used by ${option.occupiedBy}`);
    } else {
      parts.push('click to assign');
    }
    return parts.join(' · ');
  }

  function chipClass(option: SignalPinOption): string {
    const base =
      'inline-flex items-center rounded border px-1.5 py-0.5 font-mono-tabular text-[10px] leading-tight whitespace-nowrap cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-primary';
    if (option.active) {
      return `${base} bg-primary text-primary-content border-primary font-semibold`;
    }
    if (option.locked) {
      return `${base} bg-warning/10 text-warning border-warning/60 hover:bg-warning/20`;
    }
    if (option.occupiedBy) {
      return `${base} bg-base-200 text-base-content/55 border-base-300 hover:border-base-content/40 hover:text-foreground`;
    }
    return `${base} bg-base-100 text-foreground border-base-300 hover:border-primary/60 hover:bg-primary/10`;
  }

  function handlePinChipClick(option: SignalPinOption): void {
    if (option.active || !onAssignPin) {
      onFocusPin(option.pos);
      return;
    }
    onAssignPin(option.pos, option.assignment);
  }

  /** Tags of pins that host or are assigned to the selected peripheral. */
  const peripheralTags = $derived.by(() => {
    const tags: PinTag[] = [];
    if (!peripheralName) return tags;
    const add = (candidates: PinTag[] | undefined) => {
      for (const tag of candidates ?? []) if (!tags.includes(tag)) tags.push(tag);
    };
    for (const pin of chip.pins) {
      if (pin.signals.some((sig) => sig.peripheral === peripheralName)) add(pin.tags);
    }
    for (const [pos, asgn] of Object.entries(assignments)) {
      if (asgn.peripheral === peripheralName) add(chip.pins.find((pin) => pin.pos === pos)?.tags);
    }
    return tags;
  });

  function statusLabel(status: PeripheralStatus): string {
    return PERIPHERAL_STATUS_VIEW[status ?? 'none'].label;
  }

  function statusBadge(status: PeripheralStatus): string {
    return PERIPHERAL_STATUS_VIEW[status ?? 'none'].badge;
  }
</script>

<div class="flex-1 min-h-0 overflow-y-auto p-2.5 space-y-2.5">
  {#if !peripheralName || !pInfo}
    <div class="p-6 text-center text-xs text-base-content/60 space-y-1">
      <p class="font-medium text-foreground">No peripheral selected</p>
      <p>Select a peripheral in the tree to edit its mode, remap and signals.</p>
    </div>
  {:else}
    <div class="card card-border bg-base-200 p-2.5 text-xs space-y-1">
      <div class="flex items-center justify-between gap-2">
        <span class="font-mono font-semibold text-foreground">{peripheralName}</span>
        <span class={`badge badge-sm ${statusBadge(pStatus)}`}>{statusLabel(pStatus)}</span>
      </div>
      <div class="text-[11px] text-base-content/60">{categoryLabel}</div>
      {#if peripheralTags.length > 0}
        <div class="flex items-center gap-1.5">
          <span class="text-[11px] text-base-content/60">Pins:</span>
          <PinTagPills tags={peripheralTags} compact={true} />
        </div>
      {/if}
    </div>

    {#if modes.length > 1}
      <div class="space-y-1">
        <label for={`detail-mode-${peripheralName}`} class="block text-[11px] font-medium text-base-content/60">
          Mode
        </label>
        <select
          id={`detail-mode-${peripheralName}`}
          value={activeMode}
          onchange={(e) =>
            onModeChange(peripheralName, (e.currentTarget as HTMLSelectElement).value)}
          class="select select-xs w-full"
        >
          {#each modes as mode (mode.id)}
            <option value={mode.id}>{mode.label}</option>
          {/each}
        </select>
      </div>
    {/if}

    {#if pInfo.remaps && pInfo.remaps.length > 1}
      {@const selectedRemap =
        pInfo.remaps.find((remap) => remap.id === (activeRemaps[peripheralName] ?? 0)) ?? pInfo.remaps[0]}
      <div class="space-y-1">
        <label for={`detail-remap-${peripheralName}`} class="block text-[11px] font-medium text-base-content/60">
          Remap group
        </label>
        <select
          id={`detail-remap-${peripheralName}`}
          value={activeRemaps[peripheralName] ?? 0}
          onchange={(e) =>
            onRemapChange(peripheralName, Number((e.currentTarget as HTMLSelectElement).value))}
          class="select select-xs w-full"
        >
          {#each pInfo.remaps as option (option.id)}
            <option value={option.id}>{option.name}</option>
          {/each}
        </select>
        {#if selectedRemap.registerNote}
          <div class="font-mono text-[11px] text-base-content/60">
            {selectedRemap.registerNote}
          </div>
        {/if}
      </div>
    {/if}

    <div class="space-y-1">
      <div class="text-[11px] font-medium text-base-content/60">Signals</div>
      {#if pInfo.signals.length === 0}
        <p class="text-[11px] text-base-content/60">This peripheral has no named signals in the catalog.</p>
      {/if}
      {#each pInfo.signals as sig (sig)}
        {@const assigned = assignedLookup.get(sig)}
        {@const candidateList = signalPinOptions.get(sig)}
        <div class="flex items-start justify-between gap-2 py-0.5">
          <label class="flex items-center gap-2 shrink-0 min-h-5 cursor-pointer text-[11px] text-foreground">
            <input
              type="checkbox"
              checked={Boolean(assigned)}
              onchange={() => onToggleSignal(peripheralName, sig)}
              class="checkbox checkbox-xs"
            />
            <span class="font-mono">{sig}</span>
          </label>
          {#if candidateList && candidateList.options.length > 0}
            <div class="flex flex-wrap items-center justify-end gap-1 min-w-0">
              {#each candidateList.options as option (option.pos)}
                <button
                  type="button"
                  data-signal-pin-chip
                  data-active={option.active}
                  aria-pressed={option.active}
                  aria-label={chipTitle(option)}
                  title={chipTitle(option)}
                  onclick={() => handlePinChipClick(option)}
                  class={chipClass(option)}
                >
                  {option.pinName}
                </button>
              {/each}
              {#if candidateList.overflowCount > 0}
                <span class="font-mono-tabular text-[10px] text-base-content/50">
                  +{candidateList.overflowCount}
                </span>
              {/if}
            </div>
          {:else if assigned}
            <button
              type="button"
              onclick={() => onFocusPin(assigned.pos)}
              title="Locate pin on package"
              class="btn btn-link btn-xs font-mono-tabular shrink-0"
            >
              {assigned.pinName} / {assigned.muxLabel}
            </button>
          {/if}
        </div>
      {/each}
    </div>
  {/if}
</div>
