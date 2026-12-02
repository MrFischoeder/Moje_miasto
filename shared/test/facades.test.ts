// Fasady ze zdjęć (punkt 29): dane z facades.json, front / tył, okna w classify, budynki zachowane w kaflach.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { classify } from '../src/interiors/facade';
import type { TileBuilding } from '../src/tiles/types';
import { backColor, frontFromHeadings, isFront, PHOTO, photoHeight, tilePhoto } from '../src/world/facades';

const ROOT = join(__dirname, '../..');
const sq = (x: number, z: number, w: number, d: number) => [x, z, x + w, z, x + w, z + d, x, z + d];

describe('fasady ze zdjęć', () => {
  it('dane: źródło, kierunek frontu (wektor jednostkowy), kolory hex', () => {
    const e = Object.entries(PHOTO); expect(e.length).toBeGreaterThan(0);
    for (const [id, f] of e) {
      expect(Number(id)).toBeGreaterThan(0); expect(f.src.length).toBeGreaterThan(0);
      expect(Math.hypot(f.fn[0], f.fn[1])).toBeCloseTo(1, 2);
      for (const c of [f.bc, f.rc, f.bk]) if (c) expect(c).toMatch(/^#[0-9a-f]{6}$/i);
    }
  });
  it('kamera patrzy na północ → front na południe (+z); na wschód → front na zachód', () => {
    const n = frontFromHeadings([0]), e = frontFromHeadings([90]);
    expect(n[0]).toBeCloseTo(0, 3); expect(n[1]).toBeCloseTo(1, 3); expect(e[0]).toBeCloseTo(-1, 3); expect(e[1]).toBeCloseTo(0, 3);
    const f = frontFromHeadings([80, 100]); expect(f[0]).toBeCloseTo(-1, 3);
  });
  it('front tylko ściany zwrócone w stronę frontu; tył przybrudzony i ciemniejszy', () => {
    expect(isFront(0, 1, [0, 1])).toBe(true); expect(isFront(.6, .8, [0, 1])).toBe(true);
    expect(isFront(1, 0, [0, 1])).toBe(false); expect(isFront(0, -1, [0, 1])).toBe(false);
    const k = backColor([.95, .7, .7]);
    expect(k[0] + k[1] + k[2]).toBeLessThan(.95 + .7 + .7);
    expect(Math.max(...k) - Math.min(...k)).toBeLessThan(.25); // mniej nasycony niż front
  });
  it('wysokość z kondygnacji ze zdjęcia, gdy OSM podaje wyraźnie inną', () => {
    expect(photoHeight({ src: [], fn: [0, 1], lv: 5, st: 'kam' }, 0, 9)).toBe(21); // OSM 9 m przy 5 piętrach kamienicy
    expect(photoHeight({ src: [], fn: [0, 1], lv: 5, st: 'kam' }, 0, 19)).toBe(19); // zgodna – zostaje
    expect(photoHeight({ src: [], fn: [0, 1], lv: 5 }, 0, 15)).toBe(15);
    expect(photoHeight({ src: [], fn: [0, 1], h: 30, lv: 5 }, 0, 9)).toBe(30);
  });
  it('okna ze zdjęcia trafiają do siatki fasady (classify)', () => {
    const b: TileBuilding = { id: 987654321, o: sq(0, 0, 14, 12), h: 18, mh: 0, t: 'apartments', lv: 5, ph: tilePhoto({ src: ['x'], fn: [0, 1], sp: 2.1, ww: .95, wh: 1.7, bc: '#ffffff' }) };
    expect(b.ph).toEqual({ fn: [0, 1], sp: 2.1, ww: .95, wh: 1.7 });
    const c = classify(b, 'wroclaw'); expect(c.spacing).toBe(2.1); expect(c.ww).toBe(.95); expect(c.wh).toBe(1.7);
  });
  const D = join(ROOT, 'client/public/tiles/wroclaw');
  it.skipIf(!existsSync(D))('potok kafli: każdy budynek ze zdjęcia osobno, z kolorem i danymi frontu', () => {
    const found = new Map<number, TileBuilding>();
    for (const f of readdirSync(D)) { if (!f.endsWith('.json.gz')) continue; const [x, y] = f.split('.')[0].split('_').map(Number); if (Math.abs(x) > 8 || Math.abs(y) > 8) continue;
      for (const b of JSON.parse(gunzipSync(readFileSync(join(D, f))).toString()).b as TileBuilding[]) if (b.ph) found.set(b.id, b); }
    for (const [id, f] of Object.entries(PHOTO)) {
      const b = found.get(+id); expect(b, 'budynek ' + id).toBeDefined();
      expect(b!.ph!.fn).toEqual(f.fn); if (f.bc) expect(b!.bc).toBe(f.bc); if (f.lv) expect(b!.lv).toBe(f.lv); if (f.lv && f.st === 'kam') expect(b!.h).toBeGreaterThan(f.lv * 3);
    }
  });
});
