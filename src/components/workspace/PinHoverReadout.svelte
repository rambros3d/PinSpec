<script lang="ts">
  import Check from '@solar-icons/svelte/bold/check';
  import {
    formatMuxLabel,
    type MuxModel,
    type PinAssignment,
    type PinInfo,
  } from '../../core/types';
  import { pinSignalKey } from '../../core/vendor-view';
  import PinTagPills from './PinTagPills.svelte';

  interface Props {
    pin: PinInfo;
    assignment?: PinAssignment;
    label?: string;
    muxModel: MuxModel;
    left: number;
    top: number;
    onMeasure?: (size: { width: number; height: number }) => void;
  }

  let {
    pin,
    assignment,
    label = '',
    muxModel,
    left,
    top,
    onMeasure,
  }: Props = $props();

  let measuredWidth = $state(0);
  let measuredHeight = $state(0);

  $effect(() => {
    onMeasure?.({ width: measuredWidth, height: measuredHeight });
  });

  const hasSignals = $derived(pin.signals.length > 0);
  const useThreeColumns = $derived(pin.signals.length > 24);
  const useCompactRows = $derived(pin.signals.length > 16);
</script>

<div
  bind:clientWidth={measuredWidth}
  bind:clientHeight={measuredHeight}
  data-pin-hover-readout
  class={`card card-border fixed z-30 pointer-events-none bg-base-100/95 shadow-lg text-xs overflow-hidden ${
    hasSignals
      ? useThreeColumns
        ? 'max-w-[min(720px,calc(100vw-24px))]'
        : 'max-w-[min(580px,calc(100vw-24px))]'
      : 'w-[228px] max-w-[calc(100vw-24px)]'
  }`}
  style={`left: ${left}px; top: ${top}px; max-height: 88dvh;`}
>
  <div class={`flex ${hasSignals ? 'flex-col sm:flex-row' : 'flex-col'}`}>
    <!-- Left Summary & Active State Pane -->
    <div
      class={`p-2.5 shrink-0 ${
        hasSignals
          ? 'sm:w-[184px] border-b sm:border-b-0 sm:border-r border-base-300'
          : ''
      }`}
    >
      <div class="flex items-baseline justify-between gap-2 pb-1.5 border-b border-base-300">
        <span class="font-mono font-semibold text-foreground truncate">
          {pin.name}
        </span>
        <span class="font-mono-tabular text-[11px] text-base-content/60 shrink-0">
          Pin {pin.pos}
        </span>
      </div>

      <div class="mt-1.5 space-y-1 text-[11px]">
        <div class="flex items-center justify-between gap-2">
          <span class="text-base-content/60">Type</span>
          <span class="font-mono-tabular text-foreground">{pin.type.toUpperCase()}</span>
        </div>

        {#if pin.bondedNames?.length}
          <div class="font-mono text-info break-words">
            Bonded: {pin.bondedNames.join(' / ')}
          </div>
        {/if}

        {#if pin.tags?.length}
          <div class="pt-0.5"><PinTagPills tags={pin.tags} compact={true} /></div>
        {/if}

        {#if assignment}
          <div class="pt-1 border-t border-base-300">
            <div class="text-[10px] text-base-content/60">Active</div>
            <div class="font-mono-tabular font-medium text-success break-words">
              {assignment.peripheral}_{assignment.signal} ({formatMuxLabel(assignment, muxModel)})
            </div>
          </div>
        {/if}

        {#if label}
          <div class={assignment ? 'pt-0.5' : 'pt-1 border-t border-base-300'}>
            <div class="text-[10px] text-base-content/60">Label</div>
            <div class="font-mono text-info break-words">{label}</div>
          </div>
        {/if}

        {#if !hasSignals}
          <div class="pt-1 text-base-content/60">
            Dedicated {pin.type} pin.
          </div>
        {/if}
      </div>
    </div>

    <!-- Right Full MUX Options Pane (two columns; expands to three above 24 signals) -->
    {#if hasSignals}
      <div class="p-2.5 min-w-0 flex-1">
        <div class="flex items-baseline justify-between gap-2 pb-1.5 mb-1.5 border-b border-base-300">
          <span class="text-[11px] font-medium text-base-content/60">
            Mux options
          </span>
          <span class="font-mono-tabular text-[11px] text-base-content/60">
            {pin.signals.length}
          </span>
        </div>

        <div
          class={`grid grid-cols-1 gap-x-3 ${
            useCompactRows ? 'gap-y-0.5' : 'gap-y-1'
          } ${useThreeColumns ? 'sm:grid-cols-2 lg:grid-cols-3' : 'sm:grid-cols-2'}`}
        >
          {#each pin.signals as sig, i (pinSignalKey(sig, i))}
            {@const isActive =
              assignment?.peripheral === sig.peripheral &&
              assignment?.signal === sig.signal}
            <div
              class={`flex items-center justify-between gap-2 px-1.5 rounded-xs font-mono-tabular ${
                useCompactRows ? 'py-px text-[10.5px] leading-tight' : 'py-0.5 text-[11px]'
              } ${
                isActive
                  ? 'bg-success/15 text-success font-semibold'
                  : 'text-foreground'
              }`}
            >
              <span class="flex items-center gap-1 min-w-0">
                {#if isActive}
                  <Check class="size-2.5 shrink-0 text-success" aria-hidden="true" />
                {/if}
                <span class="truncate">{sig.peripheral}_{sig.signal}</span>
              </span>
              <span
                class={`shrink-0 ${
                  isActive ? 'text-success' : 'text-base-content/60'
                }`}
              >
                {formatMuxLabel(sig, muxModel)}
              </span>
            </div>
          {/each}
        </div>
      </div>
    {/if}
  </div>
</div>
