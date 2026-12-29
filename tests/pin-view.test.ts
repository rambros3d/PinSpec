import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  EXTERNAL_TAG_CONNECTOR,
  PERIPHERAL_STATUS_VIEW,
  basePinStatus,
  buildExternalTagPill,
  externalTagPillX,
  gridBallTokens,
  isPowerPin,
  pinStatusTokens,
  resolveExternalTags,
} from '../src/core/pin-view';
import type { ChipData, PinInfo } from '../src/core/types';

function pin(pos: string, type: PinInfo['type']): PinInfo {
  return { pos, name: `P${pos}`, type, signals: [] };
}

function chip(pins: PinInfo[]): ChipData {
  return {
    id: 'TEST',
    family: 'TEST',
    core: 'Cortex-M4',
    flashKb: 64,
    ramKb: 16,
    package: { name: 'TEST', kind: 'perimeter', pinCount: pins.length },
    pins,
    peripherals: {},
  };
}

describe('pure pin view helpers', () => {
  it('detects power, reset, and boot pins only', () => {
    expect(isPowerPin(pin('1', 'power'))).toBe(true);
    expect(isPowerPin(pin('2', 'reset'))).toBe(true);
    expect(isPowerPin(pin('3', 'boot'))).toBe(true);
    for (const type of ['io', 'nc', 'mono'] as const) {
      expect(isPowerPin(pin('4', type))).toBe(false);
    }
  });

  it('maps baseline status from assignments and fixed pin types', () => {
    const data = chip([
      pin('1', 'io'),
      pin('2', 'io'),
      pin('3', 'power'),
      pin('4', 'reset'),
      pin('5', 'boot'),
      pin('6', 'nc'),
    ]);
    expect(basePinStatus(data, { '1': { peripheral: 'GPIO', signal: 'Output', af: null } })).toEqual({
      '1': 'assigned',
      '2': 'unused',
      '3': 'power',
      '4': 'power',
      '5': 'power',
      '6': 'unused',
    });
  });

  it('returns the exact CSS-variable tokens for every status', () => {
    expect(pinStatusTokens('power')).toEqual({
      fill: 'var(--pin-power-fill)',
      stroke: 'var(--pin-power)',
      text: 'var(--pin-text)',
      tagBg: 'var(--pin-power-tag)',
    });
    expect(pinStatusTokens('assigned')).toEqual({
      fill: 'var(--pin-assigned-fill)',
      stroke: 'var(--pin-assigned)',
      text: 'var(--pin-text)',
      tagBg: 'var(--pin-assigned-tag)',
    });
    expect(pinStatusTokens('partial')).toEqual({
      fill: 'var(--pin-partial-fill)',
      stroke: 'var(--pin-partial)',
      text: 'var(--pin-text)',
      tagBg: 'var(--pin-partial-tag)',
    });
    expect(pinStatusTokens('conflict')).toEqual({
      fill: 'var(--pin-conflict-fill)',
      stroke: 'var(--pin-conflict)',
      text: 'var(--pin-text)',
      tagBg: 'var(--pin-conflict-tag)',
    });
    expect(pinStatusTokens('unused')).toEqual({
      fill: 'var(--pin-unused-fill)',
      stroke: 'var(--pin-unused)',
      text: 'currentColor',
      tagBg: 'transparent',
    });
  });

  it('lets remap source outrank highlight and highlight outrank status', () => {
    expect(pinStatusTokens('conflict', { selected: true, highlighted: true, remapSource: true })).toEqual({
      fill: 'var(--pin-selected-fill)',
      stroke: 'var(--pin-remap)',
      text: 'var(--pin-selected-text)',
      tagBg: 'var(--pin-remap-tag)',
    });
    expect(pinStatusTokens('conflict', { highlighted: true })).toEqual({
      fill: 'var(--pin-remap-fill)',
      stroke: 'var(--pin-remap)',
      text: 'var(--pin-text)',
      tagBg: 'var(--pin-remap-tag)',
    });
    for (const status of ['assigned', 'partial', 'unused'] as const) {
      expect(pinStatusTokens(status, { selected: true }).stroke).toBe('var(--pin-remap)');
    }
    expect(pinStatusTokens('power', { selected: true }).stroke).toBe('var(--pin-power)');
    expect(pinStatusTokens('conflict', { selected: true }).stroke).toBe('var(--pin-conflict)');
  });

  it('maps BGA balls to opaque light-backed tokens across statuses and interaction flags', () => {
    expect(gridBallTokens('power')).toEqual({
      fill: 'var(--bga-power-fill)',
      stroke: 'var(--pin-power)',
      text: 'var(--pin-text)',
    });
    expect(gridBallTokens('assigned')).toEqual({
      fill: 'var(--bga-assigned-fill)',
      stroke: 'var(--pin-assigned)',
      text: 'var(--pin-text)',
    });
    expect(gridBallTokens('partial')).toEqual({
      fill: 'var(--bga-partial-fill)',
      stroke: 'var(--pin-partial)',
      text: 'var(--pin-text)',
    });
    expect(gridBallTokens('conflict')).toEqual({
      fill: 'var(--bga-conflict-fill)',
      stroke: 'var(--pin-conflict)',
      text: 'var(--pin-text)',
    });
    expect(gridBallTokens('unused')).toEqual({
      fill: 'var(--bga-unused-fill)',
      stroke: 'var(--bga-unused-stroke)',
      text: 'var(--pin-text)',
    });
    expect(gridBallTokens('conflict', { selected: true, highlighted: true, remapSource: true })).toEqual({
      fill: 'var(--pin-selected-fill)',
      stroke: 'var(--pin-remap)',
      text: 'var(--pin-selected-text)',
    });
    expect(gridBallTokens('conflict', { highlighted: true })).toEqual({
      fill: 'var(--bga-remap-fill)',
      stroke: 'var(--pin-remap)',
      text: 'var(--pin-text)',
    });
    for (const status of ['assigned', 'partial', 'unused'] as const) {
      expect(gridBallTokens(status, { selected: true }).stroke).toBe('var(--pin-remap)');
    }
    expect(gridBallTokens('power', { selected: true }).stroke).toBe('var(--pin-power)');
    expect(gridBallTokens('conflict', { selected: true }).stroke).toBe('var(--pin-conflict)');
  });

  it('defines opaque base-100-backed BGA ball fills and crosshair tokens in app.css', () => {
    const css = fs.readFileSync(path.join(process.cwd(), 'src/app.css'), 'utf8');
    for (const token of [
      '--bga-unused-fill',
      '--bga-power-fill',
      '--bga-assigned-fill',
      '--bga-partial-fill',
      '--bga-conflict-fill',
      '--bga-remap-fill',
    ]) {
      const match = css.match(new RegExp(`${token}:\\s*([^;]+);`));
      expect(match?.[1], token).toBeDefined();
      expect(match?.[1], token).toContain('var(--color-base-100)');
      expect(match?.[1], token).not.toContain('transparent');
    }
    expect(css).toContain('--bga-unused-stroke:');
    expect(css).toContain('--bga-crosshair-fill:');
    expect(css).toContain('--bga-crosshair-stroke:');
  });

  it('renders BGA balls with opaque tokens, always-visible assigned signals, and a hover/focus crosshair', () => {
    const grid = fs.readFileSync(
      path.join(process.cwd(), 'src/components/workspace/GridPackage.svelte'),
      'utf8',
    );
    expect(grid).toContain('gridBallTokens');
    expect(grid).not.toContain('pinStatusTokens');
    expect(grid).not.toContain('zoom < 1.05');
    expect(grid).toContain('data-bga-crosshair');
    expect(grid).toContain('hoveredBall');
    expect(grid).toContain('onfocus=');
    expect(grid).toContain('onblur=');
    expect(grid).toContain('fill={colors.text}');
  });

  it('keeps the peripheral status tokens keyed by solver status', () => {
    expect(PERIPHERAL_STATUS_VIEW).toEqual({
      none: { color: 'bg-base-300', border: 'border-base-content/50', badge: 'badge-ghost', label: 'Unused' },
      partial: { color: 'bg-warning', border: 'border-warning', badge: 'badge-warning', label: 'Partial' },
      active: { color: 'bg-success', border: 'border-success', badge: 'badge-success', label: 'Active' },
      error: { color: 'bg-error', border: 'border-error', badge: 'badge-error', label: 'Conflict' },
    });
  });

  it('stays pure with no Svelte or DOM import', () => {
    const source = fs.readFileSync(path.join(process.cwd(), 'src/core/pin-view.ts'), 'utf8');
    expect(source).not.toMatch(/from 'svelte'|from 'node:|document\.|window\./);
  });
});

describe('separate external signal and net label pills', () => {
  it('splits signal and trimmed net label into independent pills', () => {
    const both = resolveExternalTags(
      { peripheral: 'SPI1', signal: 'SCK', af: 5 },
      '  FLASH_CLK  ',
      false,
    );
    expect(both.signal?.text).toBe('SPI1_SCK');
    expect(both.label?.text).toBe('FLASH_CLK');

    const gpio = resolveExternalTags(
      { peripheral: 'GPIO', signal: 'Output', af: null },
      '   ',
      false,
    );
    expect(gpio.signal?.text).toBe('GPIO_Output');
    expect(gpio.label).toBeNull();

    const labelOnly = resolveExternalTags(undefined, 'STATUS_LED', false);
    expect(labelOnly.signal).toBeNull();
    expect(labelOnly.label?.text).toBe('STATUS_LED');

    const empty = resolveExternalTags(undefined, '', false);
    expect(empty).toEqual({ signal: null, label: null });
  });

  it('truncates long signal and label pills independently for compact and normal views', () => {
    const longSignal = { peripheral: 'USART1', signal: 'VERY_LONG_SIGNAL_NAME_HERE', af: 7 };
    const longLabel = 'EXTREMELY_LONG_USER_NET_LABEL_NAME';
    const normal = resolveExternalTags(longSignal, longLabel, false);
    expect(normal.signal?.text.length).toBe(24); // 21 chars + '...'
    expect(normal.signal?.text.endsWith('...')).toBe(true);
    expect(normal.label?.text.length).toBe(24);
    expect(normal.label?.text.endsWith('...')).toBe(true);

    const compact = resolveExternalTags(longSignal, longLabel, true);
    expect(compact.signal?.text.length).toBe(18); // 15 chars + '...'
    expect(compact.label?.text.length).toBe(18);
    expect(buildExternalTagPill('OK', false, 36).width).toBe(36);
  });

  it('positions outer net label pills outward in both directions without overlap', () => {
    const sigW = 68;
    const lblW = 54;
    const offset = sigW + EXTERNAL_TAG_CONNECTOR;

    // Outward right/up (+1)
    expect(externalTagPillX(1, 0, sigW)).toBe(0);
    expect(externalTagPillX(1, offset, lblW)).toBe(74);

    // Outward left/down (-1)
    expect(externalTagPillX(-1, 0, sigW)).toBe(-68);
    expect(externalTagPillX(-1, offset, lblW)).toBe(-128);
  });

  it('renders separate accent-tinted net label pills and dash connector in PerimeterPackage', () => {
    const perimeter = fs.readFileSync(
      path.join(process.cwd(), 'src/components/workspace/PerimeterPackage.svelte'),
      'utf8',
    );
    expect(perimeter).toContain('resolveExternalTags(');
    expect(perimeter).toContain('data-signal-pill');
    expect(perimeter).toContain('data-tag-connector');
    expect(perimeter).toContain('data-net-label-pill');
    expect(perimeter).toContain('fill="var(--pin-label-tag)"');
    expect(perimeter).toContain('stroke="var(--pin-label)"');
    expect(perimeter).not.toContain('formatExternalTag');
    expect(perimeter).not.toMatch(/#[0-9a-fA-F]{3,8}\b|\brgba?\(/);

    const css = fs.readFileSync(path.join(process.cwd(), 'src/app.css'), 'utf8');
    expect(css).toContain('--pin-label: var(--color-accent);');
    expect(css).toContain('--pin-label-tag: color-mix(in oklab, var(--color-accent)');
    expect(css).toContain('.animate-pin-fade-out');
    expect(css).toContain('.pin-pad-transition');
  });
});

