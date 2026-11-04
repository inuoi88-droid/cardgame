// 公式カードのセットのサムネイル（決定事項 #151）：絵の文字がセットの名前と合っている・共有用の画像（OGP）が 1280×720 である
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { OFFICIAL_SET } from '../src/official/index.ts';
import { SET_ART_TITLE } from '../src/ui/components/OfficialSetArt.tsx';

const ROOT = join(__dirname, '..');

describe('セットのサムネイル', () => {
  it('絵の題はセットの名前', () => {
    expect(SET_ART_TITLE).toBe(OFFICIAL_SET.name);
  });
  it('index.html の og:image と twitter:image は public/og の 1280×720 の PNG', () => {
    const html = readFileSync(join(ROOT, 'index.html'), 'utf8');
    const og = /<meta property="og:image" content="https:\/\/[^/]+(\/og\/[^"]+\.png)"/.exec(html)?.[1];
    const tw = /<meta name="twitter:image" content="https:\/\/[^/]+(\/og\/[^"]+\.png)"/.exec(html)?.[1];
    expect(og).toBeDefined();
    expect(tw).toBe(og);
    expect(html).toContain('<meta name="twitter:card" content="summary_large_image" />');
    const png = readFileSync(join(ROOT, 'public', og!));
    expect(png.subarray(1, 4).toString('latin1')).toBe('PNG');
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1280, 720]);
  });
});
