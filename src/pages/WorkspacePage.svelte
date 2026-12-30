<script lang="ts">
  import AltArrowDown from '@solar-icons/svelte/bold/alt-arrow-down';
  import AltArrowUp from '@solar-icons/svelte/bold/alt-arrow-up';
  import AlertCircle from '@solar-icons/svelte/bold/danger-circle';
  import PanelLeft from '@solar-icons/svelte/bold/panel-left';
  import PanelRight from '@solar-icons/svelte/bold/panel-right';
  import X from '@solar-icons/svelte/bold/close';
  import { onMount } from 'svelte';
  import CombinedSidebar from '../components/workspace/CombinedSidebar.svelte';
  import CompatibleMcuFinder from '../components/workspace/CompatibleMcuFinder.svelte';
  import ExportModal from '../components/workspace/ExportModal.svelte';
  import McuSwitcherModal from '../components/workspace/McuSwitcherModal.svelte';
  import PackageCanvas from '../components/workspace/PackageCanvas.svelte';
  import SummaryDrawer from '../components/workspace/SummaryDrawer.svelte';
  import { DOCK_TABS, type DockTab, type SummaryTab, type WorkspaceState } from '../core/types';
  import { catalogStore } from '../state/catalog.svelte';
  import { router } from '../state/router.svelte';
  import { topBarUI } from '../state/top-bar-ui.svelte';
  import { viewPreferences } from '../state/workspace-preferences.svelte';
  import { workspaceStore } from '../state/workspace.svelte';

  interface Props {
    mcuId?: string;
    sharedPayload?: string;
  }

  type DrawerSide = 'none' | 'left' | 'right';
  type SheetSnap = 'collapsed' | 'half' | 'full';

  let { mcuId, sharedPayload }: Props = $props();

  const DOCK_TAB_LABELS: Record<DockTab, string> = {
    peripherals: 'Peripherals',
    pins: 'Pins',
    diagnostics: 'Diagnostics',
    dma: 'DMA',
    pio: 'PIO',
    placement: 'Placement',
    audit: 'Audit',
  };

  /** Combined tree and detail column; 160 + 280 with a 260px detail minimum. */
  let leftWidth = $state(440);
  let rightWidth = $state(330);
  let rightCollapsed = $state(false);

  /** Transient responsive view state (never persisted in share links or project JSON). */
  let activeDrawer = $state<DrawerSide>('none');
  let sheetSnap = $state<SheetSnap>('half');
  let sheetDragHeightPx = $state<number | null>(null);
  let workspaceRootEl = $state<HTMLDivElement | null>(null);

  let canvasRef = $state<{ fitView: () => void } | null>(null);
  let summaryTab = $state<SummaryTab>(viewPreferences.summaryTab);

  /** Count errors and warnings for the compact Inspector drawer badge. */
  const diagnosticCount = $derived.by(() => {
    const report = workspaceStore.report;
    if (!report) return 0;
    return (report.errorCount ?? 0) + (report.warningCount ?? 0);
  });

  const hasDiagnosticErrors = $derived((workspaceStore.report?.errorCount ?? 0) > 0);

  /** Select a bottom-sheet dock tab; tapping the active tab collapses, tapping any tab while collapsed opens to half. */
  function selectDockTab(tab: DockTab): void {
    sheetDragHeightPx = null;
    if (sheetSnap === 'collapsed') {
      sheetSnap = 'half';
      workspaceStore.setDockTab(tab);
      if (tab !== 'peripherals') summaryTab = tab;
      return;
    }
    if (workspaceStore.dockTab === tab) {
      sheetSnap = 'collapsed';
      return;
    }
    workspaceStore.setDockTab(tab);
    if (tab !== 'peripherals') summaryTab = tab;
  }

  /** Cycle bottom sheet between half/collapsed and full-height expansion. */
  function toggleSheetExpand(): void {
    sheetDragHeightPx = null;
    if (sheetSnap === 'full') {
      sheetSnap = 'half';
    } else if (sheetSnap === 'half') {
      sheetSnap = 'full';
    } else {
      sheetSnap = 'half';
    }
  }

  /** Pointer drag on the bottom sheet grabber bar with release snapping. */
  function startSheetDrag(e: PointerEvent): void {
    if (e.button !== 0) return;
    e.preventDefault();
    const rootHeight = workspaceRootEl?.clientHeight ?? window.innerHeight;
    const startY = e.clientY;
    const initialHeight =
      sheetDragHeightPx ??
      (sheetSnap === 'collapsed' ? 0 : sheetSnap === 'full' ? rootHeight * 0.76 : rootHeight * 0.44);
    const maxHeight = Math.max(220, Math.round(rootHeight * 0.84));
    let currentHeight = initialHeight;

    const onMove = (ev: PointerEvent) => {
      const dy = startY - ev.clientY;
      currentHeight = Math.max(0, Math.min(maxHeight, Math.round(initialHeight + dy)));
      sheetDragHeightPx = currentHeight;
    };

    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      const ratio = rootHeight > 0 ? currentHeight / rootHeight : 0.44;
      sheetDragHeightPx = null;
      if (ratio < 0.16) {
        sheetSnap = 'collapsed';
      } else if (ratio > 0.6) {
        sheetSnap = 'full';
      } else {
        sheetSnap = 'half';
      }
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  }

  function toggleDrawer(side: 'left' | 'right'): void {
    activeDrawer = activeDrawer === side ? 'none' : side;
  }

  function closeDrawer(): void {
    activeDrawer = 'none';
  }

  /**
   * A tree row selects the peripheral for editing. Selection is local UI state
   * and stays out of share URLs and project files; the detail column no longer
   * has a section switcher.
   */
  function selectPeripheral(name: string): void {
    viewPreferences.selectedPeripheral = name;
  }

  /** Keep the drawer's own tab clicks in localStorage view preferences. */
  $effect(() => {
    const tab = summaryTab;
    if (viewPreferences.summaryTab !== tab) viewPreferences.summaryTab = tab;
  });

  /** Collapse or show the summary drawer; placement rings follow bubbles, not the drawer. */
  function toggleRightDrawer(): void {
    rightCollapsed = !rightCollapsed;
  }

  // Hydrate MCU or shared payload when props change
  let lastLoadedKey = '';
  $effect(() => {
    const key = sharedPayload ? `s:${sharedPayload}` : `m:${mcuId ?? ''}`;
    if (!key || key === lastLoadedKey) return;
    lastLoadedKey = key;
    activeDrawer = 'none';

    catalogStore.ensureLoaded();
    if (sharedPayload) {
      workspaceStore.openSharedPayload(sharedPayload);
    } else if (mcuId) {
      workspaceStore.openMcu(mcuId);
    }
  });

  // Combine search highlights and remap/alternate highlights
  const activeHighlights = $derived.by(() => {
    const set = new Set<string>(workspaceStore.highlightedPins);
    for (const pos of workspaceStore.searchMatchingPins) {
      set.add(pos);
    }
    return Array.from(set);
  });

  const rootInlineStyle = $derived.by(() => {
    const parts = [`--left-pane-width: ${leftWidth}px`, `--right-pane-width: ${rightWidth}px`];
    if (sheetDragHeightPx !== null) {
      parts.push(`--sheet-height: ${sheetDragHeightPx}px`);
    }
    return parts.join('; ');
  });

  function startResize(side: 'left' | 'right', e: PointerEvent): void {
    e.preventDefault();
    const startX = e.clientX;
    const startWidth = side === 'left' ? leftWidth : rightWidth;

    const onMove = (ev: PointerEvent) => {
      const dx = ev.clientX - startX;
      if (side === 'left') {
        // Combined minimum: 120px tree + 260px detail + resize gutters.
        leftWidth = Math.max(400, Math.min(680, startWidth + dx));
      } else {
        rightWidth = Math.max(260, Math.min(480, startWidth - dx));
      }
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  }

  function handleImportState(imported: WorkspaceState): void {
    workspaceStore.setPendingHandoff(imported);
    if (workspaceStore.chip && imported.mcuId.toUpperCase() === workspaceStore.chip.id.toUpperCase()) {
      workspaceStore.openMcu(imported.mcuId, imported);
    } else {
      router.navigateMcu(imported.mcuId);
    }
    workspaceStore.showToast(`Imported pinout for ${imported.mcuId}.`, 'success');
  }

  onMount(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (document.querySelector('dialog[open]')) return;
      const target = e.target as HTMLElement | null;
      const inInput =
        target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT');

      // Inline editors own Escape; global shortcuts never fire while typing.
      if (e.key === 'Escape' && inInput) return;

      if (e.key === 'Escape' && activeDrawer !== 'none') {
        e.preventDefault();
        activeDrawer = 'none';
        return;
      }

      if ((e.ctrlKey || e.metaKey) && !inInput && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        topBarUI.focusSearch?.();
      } else if ((e.ctrlKey || e.metaKey) && !inInput && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        topBarUI.switcherOpen = true;
      } else if ((e.ctrlKey || e.metaKey) && !inInput && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) {
          workspaceStore.redo();
        } else {
          workspaceStore.undo();
        }
      } else if ((e.ctrlKey || e.metaKey) && !inInput && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        workspaceStore.redo();
      } else if (e.key === '?' && !inInput) {
        e.preventDefault();
        topBarUI.shortcutHelpOpen = true;
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      topBarUI.reset();
    };
  });
</script>

<div
  bind:this={workspaceRootEl}
  class="workspace-root h-full w-full overflow-hidden overscroll-none bg-base-200 text-foreground"
  data-dock-tab={workspaceStore.dockTab}
  data-right-collapsed={rightCollapsed}
  data-drawer={activeDrawer}
  data-sheet-snap={sheetSnap}
  style={rootInlineStyle}
>
  <!-- Dismissible Error Banner (e.g. malformed #/s/... link) -->
  {#if workspaceStore.bannerError}
    <div role="alert" class="workspace-banner alert alert-error flex items-center justify-between gap-3 px-4 py-2 border-b text-xs shrink-0">
      <div class="flex items-center gap-2">
        <AlertCircle class="size-4 shrink-0" />
        <span>{workspaceStore.bannerError}</span>
      </div>
      <div class="flex items-center gap-2">
        <button
          type="button"
          onclick={() => router.navigateCatalog()}
          class="btn btn-link btn-sm font-medium"
        >
          Browse Catalog
        </button>
        <button
          type="button"
          onclick={() => workspaceStore.dismissBanner()}
          class="btn btn-ghost btn-xs btn-square"
        >
          <X class="size-3.5" />
        </button>
      </div>
    </div>
  {/if}

  <!-- Three-Pane / Slide-Over / Bottom-Sheet Workspace Body -->
  {#if workspaceStore.loading}
    <div class="workspace-canvas flex items-center justify-center">
      <div class="text-center space-y-2">
        <div><span class="loading loading-spinner loading-lg text-info"></span></div>
        <p class="text-xs font-mono text-base-content/60">
          Loading {mcuId ?? 'shared pinout'}...
        </p>
      </div>
    </div>
  {:else if workspaceStore.loadError || !workspaceStore.chip || !workspaceStore.report}
    <div class="workspace-canvas flex items-center justify-center p-6">
      <div class="card card-border max-w-md w-full bg-base-100 p-6 text-center space-y-3">
        <AlertCircle class="w-8 h-8 text-error mx-auto" />
        <h2 class="text-base font-semibold">Unable to Open MCU</h2>
        <p class="text-xs text-base-content/60">
          {workspaceStore.loadError ?? 'The requested part could not be loaded.'}
        </p>
        <div class="flex justify-center gap-2 pt-2">
          <button
            type="button"
            onclick={() => router.navigateHome()}
            class="btn btn-sm btn-outline text-xs font-medium"
          >
            Back to Home
          </button>
          <button
            type="button"
            onclick={() => (topBarUI.switcherOpen = true)}
            class="btn btn-sm btn-primary text-xs font-semibold"
          >
            Choose Another MCU
          </button>
        </div>
      </div>
    </div>
  {:else}
      <!-- Slide-over drawer backdrop (Tier 2: 700px - 1199px) -->
      <button
        type="button"
        class="workspace-drawer-backdrop"
        onclick={closeDrawer}
        aria-label="Close open panel"
        tabindex={activeDrawer === 'none' ? -1 : 0}
      ></button>

      <!-- Left Pane: Combined peripheral tree and detail sidebar -->
      <div class="workspace-peripherals h-full">
        <div class="workspace-drawer-header shrink-0 items-center justify-between gap-2 border-b border-base-300 bg-base-100 px-3 py-1.5">
          <span class="text-xs font-semibold uppercase tracking-wide text-base-content/70">Peripherals</span>
          <button
            type="button"
            onclick={closeDrawer}
            aria-label="Close peripherals panel"
            class="btn btn-ghost btn-xs btn-square min-h-8 min-w-8"
          >
            <X class="size-3.5" />
          </button>
        </div>
        <div class="flex-1 min-h-0 overflow-hidden">
          <CombinedSidebar
            chip={workspaceStore.chip}
            assignments={workspaceStore.state.assignments}
            locked={workspaceStore.state.locked}
            peripheralModes={workspaceStore.state.peripheralModes}
            peripheralStatus={workspaceStore.report.peripheralStatus}
            activeRemaps={workspaceStore.state.activeRemaps ?? {}}
            onSelectPeripheral={selectPeripheral}
            onModeChange={(p, m) => workspaceStore.setPeripheralMode(p, m)}
            onRemapChange={(p, id) => workspaceStore.setActiveRemap(p, id)}
            onToggleSignal={(p, s) => workspaceStore.toggleSignal(p, s)}
            onAssignPin={(pos, a) => workspaceStore.assignPin(pos, a)}
            onFocusPin={(pos) => workspaceStore.focusPin(pos)}
          />
        </div>
      </div>

      <!-- Left Drag Resizer (wide desktop only) -->
      <div
        class="workspace-resizer-left w-1 cursor-col-resize hover:bg-primary/60 transition-colors"
        onpointerdown={(e) => startResize('left', e)}
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize peripherals pane"
      ></div>

      <!-- Center Pane: Interactive Package Canvas -->
      <div class="workspace-canvas h-full">
        <!-- Wide Desktop Summary Collapse Toggle -->
        <button
          type="button"
          onclick={toggleRightDrawer}
          title={rightCollapsed ? 'Show Summary Drawer' : 'Hide Summary Drawer'}
          aria-label={rightCollapsed ? 'Show Summary Drawer' : 'Hide Summary Drawer'}
          data-placement-furniture
          data-theme="fantasy"
          class="btn btn-sm btn-square workspace-landscape-only hidden lg:flex absolute bottom-3 right-3 z-20 bg-base-100/95 border border-base-300 text-foreground hover:bg-base-200 shadow-xs"
        >
          <PanelRight class="size-3.5" />
        </button>

        <!-- Tier 2 (700px - 1199px) Slide-Over Drawer Triggers -->
        <div
          data-placement-furniture
          data-theme="fantasy"
          class="workspace-drawer-triggers absolute bottom-3 right-3 z-20 items-center gap-1.5"
        >
          <button
            type="button"
            onclick={() => toggleDrawer('left')}
            aria-expanded={activeDrawer === 'left'}
            class={`btn btn-sm min-h-10 gap-1.5 text-xs font-medium shadow-xs ${
              activeDrawer === 'left'
                ? 'btn-primary'
                : 'bg-base-100/95 border border-base-300 text-foreground hover:bg-base-200'
            }`}
          >
            <PanelLeft class="size-3.5 shrink-0" />
            <span>Peripherals</span>
          </button>
          <button
            type="button"
            onclick={() => toggleDrawer('right')}
            aria-expanded={activeDrawer === 'right'}
            class={`btn btn-sm min-h-10 gap-1.5 text-xs font-medium shadow-xs ${
              activeDrawer === 'right'
                ? 'btn-primary'
                : 'bg-base-100/95 border border-base-300 text-foreground hover:bg-base-200'
            }`}
          >
            <PanelRight class="size-3.5 shrink-0" />
            <span>Inspector</span>
            {#if diagnosticCount > 0}
              <span
                class={`badge badge-xs font-mono-tabular ${
                  hasDiagnosticErrors ? 'badge-error' : 'badge-warning'
                }`}
              >
                {diagnosticCount}
              </span>
            {/if}
          </button>
        </div>

        <PackageCanvas
          bind:this={canvasRef}
          chip={workspaceStore.chip}
          assignments={workspaceStore.state.assignments}
          labels={workspaceStore.state.labels}
          locked={workspaceStore.state.locked}
          pinStatus={workspaceStore.report.pinStatus}
          rotation={workspaceStore.rotation}
          highlightedPins={activeHighlights}
          highlightFading={workspaceStore.highlightFading}
          remapSourcePos={workspaceStore.remapSourcePos}
          focusPinRequest={workspaceStore.focusPinRequest}
          onAssign={(pos, a) => workspaceStore.assignPin(pos, a)}
          onClear={(pos) => workspaceStore.clearPin(pos)}
          onSetLabel={(pos, lbl) => workspaceStore.setLabel(pos, lbl)}
          onToggleLock={(pos) => workspaceStore.toggleLock(pos)}
          onHighlightAlternates={(pos) => workspaceStore.highlightAlternates(pos)}
          onEnterRemap={(pos) => workspaceStore.enterRemapMode(pos)}
          onCompleteRemap={(targetPos) => workspaceStore.completeRemap(targetPos)}
          onCancelRemap={() => workspaceStore.cancelRemapMode()}
          onRotate={() => workspaceStore.toggleRotation()}
        />
      </div>

      <!-- Right Drag Resizer (wide desktop only) -->
      <div
        class="workspace-resizer-right w-1 cursor-col-resize hover:bg-primary/60 transition-colors"
        onpointerdown={(e) => startResize('right', e)}
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize summary pane"
      ></div>

      <!-- Right Pane: Summary Drawer (always mounted; hidden via CSS when collapsed on wide screens) -->
      <div class="workspace-summary h-full">
        <div class="workspace-drawer-header shrink-0 items-center justify-between gap-2 border-b border-base-300 bg-base-100 px-3 py-1.5">
          <span class="text-xs font-semibold uppercase tracking-wide text-base-content/70">Inspector</span>
          <button
            type="button"
            onclick={closeDrawer}
            aria-label="Close inspector panel"
            class="btn btn-ghost btn-xs btn-square min-h-8 min-w-8"
          >
            <X class="size-3.5" />
          </button>
        </div>
        <div class="flex-1 min-h-0 overflow-hidden flex flex-col">
          <SummaryDrawer
            chip={workspaceStore.chip}
            assignments={workspaceStore.state.assignments}
            peripheralModes={workspaceStore.state.peripheralModes}
            peripheralStatus={workspaceStore.report.peripheralStatus}
            labels={workspaceStore.state.labels}
            locked={workspaceStore.state.locked}
            pioAssignments={workspaceStore.state.pioAssignments ?? {}}
            report={workspaceStore.report}
            bind:activeTab={summaryTab}
            onFocusPin={(pos) => workspaceStore.focusPin(pos)}
            onSetLabel={(pos, lbl) => workspaceStore.setLabel(pos, lbl)}
            onToggleLock={(pos) => workspaceStore.toggleLock(pos)}
            onClearPin={(pos) => workspaceStore.clearPin(pos)}
            onApplyFix={(fix) => workspaceStore.applyFix(fix)}
            onSetPioAssignment={(pos, binding) => workspaceStore.setPioAssignment(pos, binding)}
          />
        </div>
      </div>

      <!-- Narrow bottom-sheet drag handle and expand/collapse toggle (< 700px) -->
      <div
        class="workspace-dock-handle shrink-0 items-center justify-between gap-2 border-t border-base-300 bg-base-100 px-3 py-1 select-none"
      >
        <div
          role="separator"
          aria-orientation="horizontal"
          aria-label="Resize panel height"
          onpointerdown={startSheetDrag}
          class="flex-1 flex items-center justify-center min-h-8 cursor-row-resize"
        >
          <span class="h-1 w-10 rounded-full bg-base-content/25"></span>
        </div>
        <button
          type="button"
          onclick={toggleSheetExpand}
          aria-label={sheetSnap === 'full' ? 'Restore split height' : 'Expand panel to full height'}
          class="btn btn-ghost btn-xs min-h-8 gap-1 text-[11px] font-medium text-base-content/70 shrink-0"
        >
          {#if sheetSnap === 'full'}
            <AltArrowDown class="size-3.5" />
            <span>Split</span>
          {:else}
            <AltArrowUp class="size-3.5" />
            <span>Expand</span>
          {/if}
        </button>
      </div>

      <!-- Narrow dock tab strip; the panes above occupy the dock area. -->
      <div
        role="tablist"
        class="dock workspace-dock-tabs shrink-0 items-center gap-1 border-b border-base-300 bg-base-200 px-2 py-1 text-xs"
        aria-label="Workspace panels"
      >
        {#each DOCK_TABS as tab (tab)}
          <button
            type="button"
            role="tab"
            onclick={() => selectDockTab(tab)}
            aria-selected={sheetSnap !== 'collapsed' && workspaceStore.dockTab === tab}
            class={`btn btn-sm min-h-11 whitespace-nowrap shrink-0 ${
              sheetSnap !== 'collapsed' && workspaceStore.dockTab === tab
                ? 'dock-active btn-primary'
                : 'btn-ghost'
            }`}
          >
            {DOCK_TAB_LABELS[tab]}
          </button>
        {/each}
      </div>
  {/if}

  <!-- Toast Notification -->
  {#if workspaceStore.toast}
    <div
      role="status"
      class={`workspace-toast alert fixed bottom-14 left-1/2 -translate-x-1/2 z-[60] flex flex-row items-center gap-2 px-4 py-2 text-xs font-medium shadow-lg ${
        workspaceStore.toast.tone === 'success'
          ? 'alert-success'
          : workspaceStore.toast.tone === 'warning'
            ? 'alert-warning'
            : 'alert-info'
      }`}
    >
      <span>{workspaceStore.toast.text}</span>
      <button
        type="button"
        onclick={() => workspaceStore.dismissToast()}
        aria-label="Dismiss notification"
        class="btn btn-ghost btn-xs btn-square"
      >
        <X class="size-3" />
      </button>
    </div>
  {/if}

  <!-- Modals; dialog flags live in transient top-bar UI state. -->
  {#if topBarUI.finderOpen}
    <CompatibleMcuFinder
      chip={workspaceStore.chip}
      workspaceState={workspaceStore.state}
      onClose={() => (topBarUI.finderOpen = false)}
    />
  {/if}

  {#if topBarUI.switcherOpen}
    <McuSwitcherModal
      activeMcuId={workspaceStore.chip?.id ?? ''}
      onSelect={(id) => router.navigateMcu(id)}
      onClose={() => (topBarUI.switcherOpen = false)}
    />
  {/if}

  {#if topBarUI.exportOpen && workspaceStore.chip}
    <ExportModal
      chip={workspaceStore.chip}
      state={workspaceStore.state}
      shareUrl={workspaceStore.buildShareUrl()}
      onImportState={handleImportState}
      onClose={() => (topBarUI.exportOpen = false)}
    />
  {/if}
</div>
