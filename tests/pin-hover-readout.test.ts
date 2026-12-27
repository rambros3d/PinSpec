import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = process.cwd();

function readSource(relPath: string): string {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

describe('dual-pane pin hover MUX readout', () => {
  const readout = readSource('src/components/workspace/PinHoverReadout.svelte');
  const canvas = readSource('src/components/workspace/PackageCanvas.svelte');

  it('shows every MUX option without slicing or truncation copy', () => {
    expect(readout).toContain('{#each pin.signals as sig');
    expect(readout).not.toMatch(/\.slice\(\s*0\s*,\s*10\s*\)/);
    expect(readout).not.toContain('more signals');
    expect(canvas).not.toMatch(/\.slice\(\s*0\s*,\s*10\s*\)/);
  });

  it('uses a non-interactive dual-pane layout with two compact signal columns', () => {
    expect(readout).toContain('pointer-events-none');
    expect(readout).toContain('sm:flex-row');
    expect(readout).toContain('sm:border-r border-base-300');
    expect(readout).toContain('sm:grid-cols-2');
    expect(readout).toContain('lg:grid-cols-3');
    expect(readout).toContain('useThreeColumns = $derived(pin.signals.length > 24)');
    expect(readout).toContain('Dedicated {pin.type} pin.');
  });

  it('highlights the active assignment with both theme styling and an icon', () => {
    expect(readout).toContain('formatMuxLabel');
    expect(readout).not.toMatch(/AF\$\{/);
    expect(readout).not.toContain("'AFIO'");
    expect(readout).toContain('bg-success/15 text-success');
    expect(readout).toContain('<Check');
  });

  it('keeps styling strictly on semantic theme tokens with no raw color literals', () => {
    expect(readout).not.toMatch(/#[0-9a-fA-F]{3,8}\b|\brgba?\(|\bhsla?\(|\boklch\(/);
    expect(readout).toContain('font-mono-tabular');
    expect(readout).toContain('max-height: 88dvh;');
  });

  it('mounts inside PackageCanvas with viewport clamping and immediate unhover hide', () => {
    expect(canvas).toContain("import PinHoverReadout from './PinHoverReadout.svelte'");
    expect(canvas).toContain('{#if hoveredPin && !popover && !contextMenu && !dragging}');
    expect(canvas).toContain('<PinHoverReadout');
    expect(canvas).toContain('left={tooltipPos.left}');
    expect(canvas).toContain('top={tooltipPos.top}');
    expect(canvas).toContain('tooltipWidth = size.width');
    expect(canvas).toContain('tooltipHeight = size.height');
  });
});
