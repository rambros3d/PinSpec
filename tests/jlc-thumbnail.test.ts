import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  buildLcscPhotoUrl,
  extractLcscPhotoFilename,
  extractLcscProductPhotoUrl,
  formatLcscCode,
  normalizeLcscProductPhotoUrl,
  pickMatchingJlcComponent,
} from '../src/core/jlc-thumbnail';

const ROOT = process.cwd();
const read = (rel: string): string => fs.readFileSync(path.join(ROOT, rel), 'utf8');

describe('LCSC physical IC photo matching and URL validation', () => {
  it('formats numeric and C-prefixed LCSC codes and rejects invalid inputs', () => {
    expect(formatLcscCode(529356)).toBe('C529356');
    expect(formatLcscCode('c8734')).toBe('C8734');
    expect(formatLcscCode('2040')).toBe('C2040');
    expect(formatLcscCode(0)).toBeNull();
    expect(formatLcscCode(-12)).toBeNull();
    expect(formatLcscCode('C0')).toBeNull();
    expect(formatLcscCode('not-a-code')).toBeNull();
  });

  it('matches exact MPNs, reel suffixes, and rejects development boards', () => {
    expect(
      pickMatchingJlcComponent('RP2040', [
        { lcsc: 5350143, mfr: 'RP2040-Zero', description: 'Development Boards & Kits ROHS', stock: 1000 },
        { lcsc: 2040, mfr: 'RP2040', description: 'LQFN-56(7x7) Microcontrollers ROHS', stock: 75256 },
      ]),
    ).toBe('C2040');

    expect(
      pickMatchingJlcComponent('RP2040', [
        { lcsc: 5350143, mfr: 'RP2040-Zero', description: 'Development Boards & Kits ROHS', stock: 1000 },
      ]),
    ).toBeNull();

    expect(
      pickMatchingJlcComponent('STM32G431CBU6', [
        { lcsc: 529356, mfr: 'STM32G431CBU6TR', description: 'UFQFPN-48 Microcontrollers', stock: 120 },
      ]),
    ).toBe('C529356');

    expect(
      pickMatchingJlcComponent('STM32G431CBU6', [
        { lcsc: 1001, mfr: 'STM32G431CBU6', description: 'Microcontrollers', stock: 50 },
        { lcsc: 2002, mfr: 'STM32G431CBU6', description: 'Microcontrollers', stock: 5000 },
      ]),
    ).toBe('C2002');
  });

  it('normalizes real LCSC product photo URLs to 96x96 and rejects EasyEDA symbol hosts', () => {
    expect(
      normalizeLcscProductPhotoUrl(
        'https://assets.lcsc.com/images/lcsc/900x900/20230217_STMicroelectronics-STM32G431CBU6_C529356_front.jpg',
      ),
    ).toBe(
      'https://assets.lcsc.com/images/lcsc/96x96/20230217_STMicroelectronics-STM32G431CBU6_C529356_front.jpg',
    );
    expect(
      buildLcscPhotoUrl('20230217_Raspberry-Pi-RP2040_C2040_front.jpg'),
    ).toBe(
      'https://assets.lcsc.com/images/lcsc/96x96/20230217_Raspberry-Pi-RP2040_C2040_front.jpg',
    );
    expect(
      extractLcscPhotoFilename(
        'https://assets.lcsc.com/images/lcsc/900x900/20230217_Raspberry-Pi-RP2040_C2040_front.jpg',
      ),
    ).toBe('20230217_Raspberry-Pi-RP2040_C2040_front.jpg');

    // EasyEDA schematic symbol preview hosts must always be rejected.
    expect(
      normalizeLcscProductPhotoUrl('//image.lceda.cn/components/bd53d9225fb74888be3f29ea0cacb799.png'),
    ).toBeNull();
    expect(
      normalizeLcscProductPhotoUrl('//image.easyeda.com/components/7347be22b5856eba3ffccb74c7404572.png'),
    ).toBeNull();
    expect(normalizeLcscProductPhotoUrl('http://assets.lcsc.com/images/lcsc/96x96/a.jpg')).toBeNull();
    expect(normalizeLcscProductPhotoUrl('https://example.com/evil.jpg')).toBeNull();
    expect(buildLcscPhotoUrl('../secret.jpg')).toBeNull();
  });

  it('extracts front-view physical photos from LCSC product detail payloads', () => {
    expect(
      extractLcscProductPhotoUrl({
        code: 200,
        result: {
          productImages: [
            'https://assets.lcsc.com/images/lcsc/900x900/20230217_STMicroelectronics-STM32G431CBU6_C529356_back.jpg',
            'https://assets.lcsc.com/images/lcsc/900x900/20230217_STMicroelectronics-STM32G431CBU6_C529356_front.jpg',
            'https://assets.lcsc.com/images/lcsc/900x900/20230217_STMicroelectronics-STM32G431CBU6_C529356_blank.jpg',
          ],
        },
      }),
    ).toBe(
      'https://assets.lcsc.com/images/lcsc/96x96/20230217_STMicroelectronics-STM32G431CBU6_C529356_front.jpg',
    );
  });

  it('keeps the core module pure, avoids EasyEDA symbols, and preserves SVG fallback', () => {
    const core = read('src/core/jlc-thumbnail.ts');
    expect(core).not.toMatch(/from ['"]svelte|window\.|document\.|fetch\(/);

    const wrapper = read('src/components/catalog/CatalogIcThumbnail.svelte');
    expect(wrapper).toContain('<PackageThumbnail');
    expect(wrapper).toContain('referrerpolicy="no-referrer"');
    expect(wrapper).toContain('loading="lazy"');
    expect(wrapper).toContain('onerror={handleImageError}');
    expect(wrapper).toContain('markJlcThumbnailFailed');
    expect(wrapper).not.toMatch(/#[0-9a-fA-F]{3,8}\b|\brgba?\(|\bhsla?\(|\boklch\(/);

    const state = read('src/state/jlc-thumbnails.ts');
    expect(state).not.toContain('easyeda_components');
    expect(state).toContain("dataUrl(import.meta.env.BASE_URL || '/', 'ic-photos.json')");
    expect(state).not.toMatch(/\blocalStorage\s*\./);
    expect(read('src/core/url-state.ts')).not.toContain('jlc');
    expect(read('src/core/exporters/json.ts')).not.toContain('jlc');
  });
});
