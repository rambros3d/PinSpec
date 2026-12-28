import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  assignPinWithSwap,
  createEmptyWorkspace,
  evaluateWorkspace,
} from '../src/core/solver';
import type { ChipData, WorkspaceState } from '../src/core/types';
import { stubCatalogChips } from './helpers/catalog-stub';

const ROOT = process.cwd();

const stm32Chip: ChipData = {
  id: 'STM32SWAP4',
  vendor: 'stm32',
  family: 'STM32G4',
  core: 'Cortex-M4',
  package: { name: 'LQFP4', kind: 'perimeter', pinCount: 4, sides: [1, 1, 1, 1] },
  flashKb: 64,
  ramKb: 16,
  pins: [
    {
      pos: '1',
      name: 'PA5',
      type: 'io',
      signals: [{ peripheral: 'SPI1', signal: 'SCK', af: 5 }],
    },
    {
      pos: '2',
      name: 'PB3',
      type: 'io',
      signals: [{ peripheral: 'SPI1', signal: 'SCK', af: 5 }],
    },
    {
      pos: '3',
      name: 'PA9',
      type: 'io',
      signals: [
        { peripheral: 'SPI1', signal: 'SCK', af: 5 },
        { peripheral: 'USART1', signal: 'TX', af: 7 },
      ],
    },
    { pos: '4', name: 'PA10', type: 'io', signals: [] },
  ],
  peripherals: {
    SPI1: { kind: 'spi', signals: ['SCK'] },
    USART1: { kind: 'usart', signals: ['TX'] },
  },
};

const ch32RemapChip: ChipData = {
  id: 'CH32SWAP',
  vendor: 'ch32',
  muxModel: 'remap-group',
  family: 'CH32V003',
  core: 'RV32EC',
  package: { name: 'TSSOP4', kind: 'perimeter', pinCount: 4, sides: [2, 0, 2, 0] },
  flashKb: 16,
  ramKb: 2,
  pins: [
    {
      pos: '1',
      name: 'PD5',
      type: 'io',
      signals: [{ peripheral: 'USART1', signal: 'TX', af: null, remapId: 0 }],
    },
    {
      pos: '2',
      name: 'PD0',
      type: 'io',
      signals: [{ peripheral: 'USART1', signal: 'TX', af: null, remapId: 1 }],
    },
    { pos: '3', name: 'PC0', type: 'io', signals: [] },
    { pos: '4', name: 'PC1', type: 'io', signals: [] },
  ],
  peripherals: {
    USART1: {
      kind: 'usart',
      signals: ['TX'],
      remaps: [
        { id: 0, name: 'Default (RM0)', signals: { TX: 'PD5' } },
        { id: 1, name: 'Remap 1 (RM1)', signals: { TX: 'PD0' } },
      ],
    },
  },
};

async function freshWorkspace() {
  vi.resetModules();
  const storage = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key),
    clear: () => storage.clear(),
  });
  const { workspaceStore } = await import('../src/state/workspace.svelte');
  const { catalogStore } = await import('../src/state/catalog.svelte');
  return { workspaceStore, catalogStore };
}

describe('assignPinWithSwap', () => {
  it('moves an unlocked peripheral signal to the new pin without creating a duplicate conflict', () => {
    const state: WorkspaceState = {
      ...createEmptyWorkspace(stm32Chip.id),
      assignments: {
        '1': { peripheral: 'SPI1', signal: 'SCK', af: 5 },
      },
    };
    const result = assignPinWithSwap(stm32Chip, state, '2', {
      peripheral: 'SPI1',
      signal: 'SCK',
      af: 5,
    });
    expect(result.applied).toBe(true);
    expect(result.movedFrom).toEqual([{ pos: '1', pinName: 'PA5' }]);
    expect(result.state.assignments['1']).toBeUndefined();
    expect(result.state.assignments['2']).toEqual({
      peripheral: 'SPI1',
      signal: 'SCK',
      af: 5,
    });

    const evalResult = evaluateWorkspace(stm32Chip, result.state);
    expect(evalResult.diagnostics.some((d) => d.code === 'DUPLICATE_SIGNAL')).toBe(false);
    expect(evalResult.pinStatus['1']).not.toBe('conflict');
    expect(evalResult.pinStatus['2']).not.toBe('conflict');
  });

  it('blocks the move when the previous pin holding the signal is locked', () => {
    const state: WorkspaceState = {
      ...createEmptyWorkspace(stm32Chip.id),
      assignments: {
        '1': { peripheral: 'SPI1', signal: 'SCK', af: 5 },
      },
      locked: { '1': true },
    };
    const result = assignPinWithSwap(stm32Chip, state, '2', {
      peripheral: 'SPI1',
      signal: 'SCK',
      af: 5,
    });
    expect(result.applied).toBe(false);
    expect(result.blockedBy).toEqual({
      pos: '1',
      pinName: 'PA5',
      reason: 'source-locked',
    });
    expect(result.state).toBe(state);
  });

  it('blocks assignment when the target pin is locked', () => {
    const state: WorkspaceState = {
      ...createEmptyWorkspace(stm32Chip.id),
      assignments: {
        '1': { peripheral: 'SPI1', signal: 'SCK', af: 5 },
      },
      locked: { '2': true },
    };
    const result = assignPinWithSwap(stm32Chip, state, '2', {
      peripheral: 'SPI1',
      signal: 'SCK',
      af: 5,
    });
    expect(result.applied).toBe(false);
    expect(result.blockedBy).toEqual({
      pos: '2',
      pinName: 'PB3',
      reason: 'target-locked',
    });
    expect(result.state).toBe(state);
  });

  it('moves the custom label only when the target pin is unlabeled', () => {
    const unlabeledTarget: WorkspaceState = {
      ...createEmptyWorkspace(stm32Chip.id),
      assignments: {
        '1': { peripheral: 'SPI1', signal: 'SCK', af: 5 },
      },
      labels: { '1': 'SPI_CLK' },
    };
    const moved = assignPinWithSwap(stm32Chip, unlabeledTarget, '2', {
      peripheral: 'SPI1',
      signal: 'SCK',
      af: 5,
    });
    expect(moved.state.labels['1']).toBeUndefined();
    expect(moved.state.labels['2']).toBe('SPI_CLK');

    const labeledTarget: WorkspaceState = {
      ...unlabeledTarget,
      labels: { '1': 'SPI_CLK', '2': 'KEEP_ME' },
    };
    const kept = assignPinWithSwap(stm32Chip, labeledTarget, '2', {
      peripheral: 'SPI1',
      signal: 'SCK',
      af: 5,
    });
    expect(kept.state.labels['1']).toBe('SPI_CLK');
    expect(kept.state.labels['2']).toBe('KEEP_ME');
  });

  it('clears all unlocked stale duplicates and leaves label untouched when ambiguous', () => {
    const state: WorkspaceState = {
      ...createEmptyWorkspace(stm32Chip.id),
      assignments: {
        '1': { peripheral: 'SPI1', signal: 'SCK', af: 5 },
        '2': { peripheral: 'SPI1', signal: 'SCK', af: 5 },
      },
      labels: { '1': 'OLD_A', '2': 'OLD_B' },
    };
    const result = assignPinWithSwap(stm32Chip, state, '3', {
      peripheral: 'SPI1',
      signal: 'SCK',
      af: 5,
    });
    expect(result.applied).toBe(true);
    expect(result.movedFrom.map((s) => s.pos).sort()).toEqual(['1', '2']);
    expect(result.state.assignments['1']).toBeUndefined();
    expect(result.state.assignments['2']).toBeUndefined();
    expect(result.state.assignments['3']?.signal).toBe('SCK');
    expect(result.state.labels).toEqual({ '1': 'OLD_A', '2': 'OLD_B' });

    const oneLocked: WorkspaceState = {
      ...state,
      locked: { '2': true },
    };
    const blocked = assignPinWithSwap(stm32Chip, oneLocked, '3', {
      peripheral: 'SPI1',
      signal: 'SCK',
      af: 5,
    });
    expect(blocked.applied).toBe(false);
    expect(blocked.blockedBy?.pos).toBe('2');
    expect(blocked.blockedBy?.reason).toBe('source-locked');
  });

  it('keeps GPIO assignments independent across pins', () => {
    const state: WorkspaceState = {
      ...createEmptyWorkspace(stm32Chip.id),
      assignments: {
        '1': { peripheral: 'GPIO', signal: 'Output', af: null },
      },
    };
    const result = assignPinWithSwap(stm32Chip, state, '2', {
      peripheral: 'GPIO',
      signal: 'Output',
      af: null,
    });
    expect(result.applied).toBe(true);
    expect(result.movedFrom).toEqual([]);
    expect(result.state.assignments['1']?.peripheral).toBe('GPIO');
    expect(result.state.assignments['2']?.peripheral).toBe('GPIO');
  });

  it('updates activeRemaps on remap-group MCUs when swapping to another remap slot', () => {
    const state: WorkspaceState = {
      ...createEmptyWorkspace(ch32RemapChip.id),
      assignments: {
        '1': { peripheral: 'USART1', signal: 'TX', af: null, remapId: 0 },
      },
      activeRemaps: { USART1: 0 },
    };
    const result = assignPinWithSwap(ch32RemapChip, state, '2', {
      peripheral: 'USART1',
      signal: 'TX',
      af: null,
      remapId: 1,
    });
    expect(result.applied).toBe(true);
    expect(result.state.assignments['1']).toBeUndefined();
    expect(result.state.assignments['2']?.remapId).toBe(1);
    expect(result.state.activeRemaps).toEqual({ USART1: 1 });
  });
});

describe('workspaceStore.assignPin swap integration', () => {
  it('swaps in one undoable step, toasts on move, and blocks without committing when locked', async () => {
    const { workspaceStore, catalogStore } = await freshWorkspace();
    stubCatalogChips(catalogStore, stm32Chip);
    await workspaceStore.openMcu(stm32Chip.id);

    workspaceStore.assignPin('1', { peripheral: 'SPI1', signal: 'SCK', af: 5 });
    workspaceStore.setLabel('1', 'CLK_OUT');

    workspaceStore.assignPin('2', { peripheral: 'SPI1', signal: 'SCK', af: 5 });
    expect(workspaceStore.state.assignments['1']).toBeUndefined();
    expect(workspaceStore.state.assignments['2']?.signal).toBe('SCK');
    expect(workspaceStore.state.labels['2']).toBe('CLK_OUT');
    expect(workspaceStore.toast?.text).toBe('Moved SPI1_SCK from PA5 to PB3.');

    workspaceStore.undo();
    expect(workspaceStore.state.assignments['1']?.signal).toBe('SCK');
    expect(workspaceStore.state.assignments['2']).toBeUndefined();
    expect(workspaceStore.state.labels['1']).toBe('CLK_OUT');

    workspaceStore.redo();
    expect(workspaceStore.state.assignments['2']?.signal).toBe('SCK');
    expect(workspaceStore.state.labels['2']).toBe('CLK_OUT');

    // Lock PB3 and attempt to move SPI1_SCK to PA9
    workspaceStore.toggleLock('2');
    const beforeBlocked = workspaceStore.state;
    workspaceStore.assignPin('3', { peripheral: 'SPI1', signal: 'SCK', af: 5 });
    expect(workspaceStore.state).toEqual(beforeBlocked);
    expect(workspaceStore.toast?.text).toBe(
      'SPI1_SCK is locked on PB3. Unlock it before moving.',
    );
    expect(workspaceStore.toast?.tone).toBe('warning');

    vi.unstubAllGlobals();
  });
});

describe('PinPopover swap hint contract', () => {
  it('shows neutral move-from and warning locked-on hints instead of red error text', () => {
    const popover = fs.readFileSync(
      path.join(ROOT, 'src/components/workspace/PinPopover.svelte'),
      'utf8',
    );
    const canvas = fs.readFileSync(
      path.join(ROOT, 'src/components/workspace/PackageCanvas.svelte'),
      'utf8',
    );
    expect(canvas).toContain('allLocked={locked}');
    expect(popover).toContain('move from {existingPin.pinName}');
    expect(popover).toContain('locked on {existingPin.pinName}');
    expect(popover).toContain('Will move from');
    expect(popover).toContain('text-warning');
    expect(popover).not.toContain('Already assigned on');
    expect(popover).not.toContain('class="text-error"');
  });
});
