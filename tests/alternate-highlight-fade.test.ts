import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createEmptyWorkspace } from '../src/core/solver-common';
import type { ChipData } from '../src/core/types';
import {
  ALTERNATE_HIGHLIGHT_DURATION_MS,
  ALTERNATE_HIGHLIGHT_FADE_MS,
  workspaceStore,
} from '../src/state/workspace.svelte';

function makeChip(): ChipData {
  return {
    id: 'TEST_ALT',
    family: 'TEST',
    core: 'Cortex-M4',
    flashKb: 64,
    ramKb: 16,
    package: { name: 'LQFP4', kind: 'perimeter', pinCount: 4, sides: [1, 1, 1, 1] },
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
        name: 'PC10',
        type: 'io',
        signals: [{ peripheral: 'SPI1', signal: 'SCK', af: 6 }],
      },
      {
        pos: '4',
        name: 'VDD',
        type: 'power',
        signals: [],
      },
    ],
    peripherals: {
      SPI1: { kind: 'spi', signals: ['SCK'] },
    },
  };
}

describe('alternate pin highlight auto-fade', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    const state = createEmptyWorkspace('TEST_ALT');
    state.assignments['1'] = { peripheral: 'SPI1', signal: 'SCK', af: 5 };
    workspaceStore.chip = makeChip();
    workspaceStore.state = state;
    workspaceStore.remapSourcePos = null;
    workspaceStore.cancelRemapMode();
  });

  afterEach(() => {
    workspaceStore.cancelRemapMode();
    vi.useRealTimers();
  });

  it('starts fading after 4.2s and clears completely at 5s', () => {
    workspaceStore.highlightAlternates('1');
    expect(workspaceStore.highlightedPins).toEqual(['2', '3']);
    expect(workspaceStore.highlightFading).toBe(false);

    vi.advanceTimersByTime(ALTERNATE_HIGHLIGHT_DURATION_MS - ALTERNATE_HIGHLIGHT_FADE_MS - 1);
    expect(workspaceStore.highlightedPins).toEqual(['2', '3']);
    expect(workspaceStore.highlightFading).toBe(false);

    vi.advanceTimersByTime(1);
    expect(workspaceStore.highlightedPins).toEqual(['2', '3']);
    expect(workspaceStore.highlightFading).toBe(true);

    vi.advanceTimersByTime(ALTERNATE_HIGHLIGHT_FADE_MS - 1);
    expect(workspaceStore.highlightedPins).toEqual(['2', '3']);
    expect(workspaceStore.highlightFading).toBe(true);

    vi.advanceTimersByTime(1);
    expect(workspaceStore.highlightedPins).toEqual([]);
    expect(workspaceStore.highlightFading).toBe(false);
  });

  it('resets the full 5s timer when triggered again', () => {
    workspaceStore.highlightAlternates('1');
    vi.advanceTimersByTime(4500);
    expect(workspaceStore.highlightFading).toBe(true);

    workspaceStore.highlightAlternates('1');
    expect(workspaceStore.highlightedPins).toEqual(['2', '3']);
    expect(workspaceStore.highlightFading).toBe(false);

    vi.advanceTimersByTime(4199);
    expect(workspaceStore.highlightedPins).toEqual(['2', '3']);
    expect(workspaceStore.highlightFading).toBe(false);

    vi.advanceTimersByTime(801);
    expect(workspaceStore.highlightedPins).toEqual([]);
    expect(workspaceStore.highlightFading).toBe(false);
  });

  it('does not fade or clear highlights after entering remap mode', () => {
    workspaceStore.highlightAlternates('1');
    vi.advanceTimersByTime(3000);

    workspaceStore.enterRemapMode('1');
    expect(workspaceStore.remapSourcePos).toBe('1');
    expect(workspaceStore.highlightedPins).toEqual(['2', '3']);
    expect(workspaceStore.highlightFading).toBe(false);

    vi.advanceTimersByTime(ALTERNATE_HIGHLIGHT_DURATION_MS + 1000);
    expect(workspaceStore.remapSourcePos).toBe('1');
    expect(workspaceStore.highlightedPins).toEqual(['2', '3']);
    expect(workspaceStore.highlightFading).toBe(false);
  });

  it('cancels stale highlight timers when focusing a pin or clearing all', () => {
    workspaceStore.highlightAlternates('1');
    vi.advanceTimersByTime(2500);

    workspaceStore.focusPin('2');
    vi.advanceTimersByTime(ALTERNATE_HIGHLIGHT_DURATION_MS + 1000);
    expect(workspaceStore.highlightedPins).toEqual(['2']);
    expect(workspaceStore.highlightFading).toBe(false);

    workspaceStore.highlightAlternates('1');
    workspaceStore.clearAll();
    vi.advanceTimersByTime(ALTERNATE_HIGHLIGHT_DURATION_MS + 1000);
    expect(workspaceStore.highlightedPins).toEqual([]);
    expect(workspaceStore.highlightFading).toBe(false);
  });

  it('wires highlightFading through canvas to both package renderers', () => {
    const page = fs.readFileSync(path.join(process.cwd(), 'src/pages/WorkspacePage.svelte'), 'utf8');
    const canvas = fs.readFileSync(
      path.join(process.cwd(), 'src/components/workspace/PackageCanvas.svelte'),
      'utf8',
    );
    const perimeter = fs.readFileSync(
      path.join(process.cwd(), 'src/components/workspace/PerimeterPackage.svelte'),
      'utf8',
    );
    const grid = fs.readFileSync(
      path.join(process.cwd(), 'src/components/workspace/GridPackage.svelte'),
      'utf8',
    );

    expect(page).toContain('highlightFading={workspaceStore.highlightFading}');
    expect(canvas.match(/\{highlightFading\}/g)).toHaveLength(2);
    expect(perimeter).toContain('highlightFading = false');
    expect(perimeter).toContain('pin-pad-transition');
    expect(grid).toContain('highlightFading = false');
    expect(grid).toContain('animate-pin-fade-out');
    expect(grid).toContain('pin-pad-transition');
  });
});
