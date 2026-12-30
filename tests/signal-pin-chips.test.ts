import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createEmptyWorkspace } from '../src/core/solver-common';
import { assignPinWithSwap } from '../src/core/solver-remap';
import type { ChipData, PinInfo } from '../src/core/types';
import { MAX_INLINE_SIGNAL_PINS, buildSignalPinOptions } from '../src/core/vendor-view';

function makeRemapChip(): ChipData {
  return {
    id: 'CH32V203C8T6_TEST',
    vendor: 'ch32',
    muxModel: 'remap-group',
    family: 'CH32V20x',
    core: 'RISC-V',
    flashKb: 64,
    ramKb: 20,
    package: { name: 'LQFP48', kind: 'perimeter', pinCount: 4, sides: [1, 1, 1, 1] },
    pins: [
      {
        pos: '1',
        name: 'PA2',
        type: 'io',
        signals: [
          { peripheral: 'TIM2', signal: 'CH3', af: null, remapId: 0, funcLabel: 'RM0' },
          { peripheral: 'USART2', signal: 'TX', af: null, remapId: 0, funcLabel: 'RM0' },
        ],
      },
      {
        pos: '2',
        name: 'PA5',
        type: 'io',
        signals: [
          { peripheral: 'TIM2', signal: 'CH3', af: null, remapId: 0, funcLabel: 'RM0' },
          { peripheral: 'TIM2', signal: 'CH3', af: null, remapId: 7, funcLabel: 'RM7' },
        ],
      },
      {
        pos: '3',
        name: 'PB10',
        type: 'io',
        signals: [{ peripheral: 'TIM2', signal: 'CH3', af: null, remapId: 2, funcLabel: 'RM2' }],
      },
      {
        pos: '4',
        name: 'VDD',
        type: 'power',
        signals: [],
      },
    ],
    peripherals: {
      TIM2: {
        kind: 'tim',
        signals: ['CH3'],
        remaps: [
          { id: 0, name: 'Default', signals: { CH3: 'PA2' } },
          { id: 2, name: 'Partial 2', signals: { CH3: 'PB10' } },
          { id: 7, name: 'Full', signals: { CH3: 'PA5' } },
        ],
      },
    },
  };
}

function makeMatrixChip(pinCount: number): ChipData {
  const pins: PinInfo[] = Array.from({ length: pinCount }, (_, i) => ({
    pos: String(i + 1),
    name: `GPIO${i}`,
    type: 'io' as const,
    signals: [{ peripheral: 'UART0', signal: 'TX', af: null, funcLabel: 'M' }],
  }));
  return {
    id: 'ESP32_TEST',
    vendor: 'esp32',
    muxModel: 'gpio-matrix',
    family: 'ESP32',
    core: 'Xtensa',
    flashKb: 4096,
    ramKb: 520,
    package: { name: 'QFN', kind: 'perimeter', pinCount, sides: [pinCount, 0, 0, 0] },
    pins,
    peripherals: {
      UART0: { kind: 'usart', signals: ['TX'] },
    },
  };
}

describe('inline signal pin option chips', () => {
  it('collects candidates across all remap groups, deduplicates pins, and marks state', () => {
    const chip = makeRemapChip();
    const assignments = {
      '1': { peripheral: 'USART2', signal: 'TX', af: null, remapId: 0, funcLabel: 'RM0' },
      '2': { peripheral: 'TIM2', signal: 'CH3', af: null, remapId: 7, funcLabel: 'RM7' },
    };
    const locked = { '3': true };

    const map = buildSignalPinOptions(chip, 'TIM2', assignments, locked, 7);
    const ch3 = map.get('CH3');
    expect(ch3).toBeDefined();
    expect(ch3!.overflowCount).toBe(0);
    // PA5 appears in RM0 and RM7; deduplicated and prefers active RM7.
    expect(ch3!.options.map((o) => o.pinName)).toEqual(['PA2', 'PB10', 'PA5']);

    const pa2 = ch3!.options.find((o) => o.pinName === 'PA2')!;
    expect(pa2.active).toBe(false);
    expect(pa2.occupiedBy).toBe('USART2_TX');
    expect(pa2.locked).toBe(false);

    const pb10 = ch3!.options.find((o) => o.pinName === 'PB10')!;
    expect(pb10.active).toBe(false);
    expect(pb10.locked).toBe(true);

    const pa5 = ch3!.options.find((o) => o.pinName === 'PA5')!;
    expect(pa5.active).toBe(true);
    expect(pa5.remapId).toBe(7);
    expect(pa5.muxLabel).toBe('RM7');
  });

  it('bounds flexible matrix options while always keeping the assigned pin visible', () => {
    const chip = makeMatrixChip(15);
    const assignments = {
      '14': { peripheral: 'UART0', signal: 'TX', af: null, funcLabel: 'M' },
    };

    const map = buildSignalPinOptions(chip, 'UART0', assignments, {});
    const tx = map.get('TX')!;
    expect(tx.options).toHaveLength(MAX_INLINE_SIGNAL_PINS);
    expect(tx.overflowCount).toBe(15 - MAX_INLINE_SIGNAL_PINS);
    expect(tx.options.some((o) => o.pos === '14' && o.active)).toBe(true);
  });

  it('syncs activeRemaps on remap-group MCUs even when assigning a previously unassigned signal', () => {
    const chip = makeRemapChip();
    const state = createEmptyWorkspace(chip.id);
    state.activeRemaps = { TIM2: 0 };

    const result = assignPinWithSwap(chip, state, '3', {
      peripheral: 'TIM2',
      signal: 'CH3',
      af: null,
      remapId: 2,
      funcLabel: 'RM2',
    });
    expect(result.applied).toBe(true);
    expect(result.movedFrom).toEqual([]);
    expect(result.state.assignments['3']?.peripheral).toBe('TIM2');
    expect(result.state.activeRemaps).toEqual({ TIM2: 2 });
  });

  it('renders inline clickable chips without the old remap text summary or raw colors', () => {
    const detail = fs.readFileSync(
      path.join(process.cwd(), 'src/components/workspace/PeripheralDetail.svelte'),
      'utf8',
    );
    expect(detail).toContain('buildSignalPinOptions');
    expect(detail).toContain('data-signal-pin-chip');
    expect(detail).toContain('onAssignPin');
    expect(detail).toContain('onFocusPin');
    expect(detail).toContain('selectedRemap.registerNote');
    expect(detail).not.toContain('summarizeRemapSignals');
    expect(detail).not.toMatch(/#[0-9a-fA-F]{3,8}\b|\brgba?\(/);
    expect(detail).not.toMatch(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}]/u);
  });
});
