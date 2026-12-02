// Kształt nawierzchni skrzyżowań (tools/lib/junctionShapes.ts, punkt 19): wielokąt asfaltu i narożniki z łukiem.
import { describe, expect, it } from 'vitest';
import { buildJunctionShapes, CORNER_R, K_MAX, MIN_TH } from '../../tools/lib/junctionShapes';
import type { TileData, TileJunction, TileRoad } from '../src/tiles/types';

const road = (id: number, p: number[], j: number[], w = 7, sw = 3): TileRoad => ({ id, p, k: 'residential', w, ln: 2, sw, j });
const tile = (r: TileRoad[], J: TileJunction): Map<string, TileData> => new Map([['0_0', { v: 1, city: 'wroclaw', x: 0, y: 0, size: 500, b: [], r, a: [], l: [], n: [], g: [], poi: [], jx: [J] } as unknown as TileData]]);
const J0 = (n: number[], c: [number, number]): TileJunction => ({ id: n[0], c, r: 4, k: 'eq', ax: 0, n, a: [] });

describe('skrzyżowania: nawierzchnia i narożniki', () => {
  it('skrzyżowanie czterech ulic: wielokąt wokół środka, 4 narożniki z chodnikiem', () => {
    const t = tile([road(1, [100, 50, 150, 50, 200, 50], [0, 11, 1, 1, 2, 12]), road(2, [150, 0, 150, 50, 150, 100], [0, 13, 1, 1, 2, 14])], J0([1], [150, 50]));
    const r = buildJunctionShapes(t), J = t.get('0_0')!.jx![0];
    expect(r.shaped).toBe(1); expect(J.sh).toBeDefined(); expect(J.sh!.b).toBeUndefined();
    const P = J.sh!.p; for (let i = 0; i < P.length; i += 2) expect(Math.hypot(P[i] - 150, P[i + 1] - 50)).toBeLessThan(10); // wylot tuż za krawędzią poprzecznej ulicy
    const C = J.sh!.c; expect(C.length / 8).toBe(4);
    for (let i = 0; i < C.length; i += 8) {
      expect(Math.abs(Math.abs(C[i] - 150) - 3.5)).toBeLessThan(.05); expect(Math.abs(Math.abs(C[i + 1] - 50) - 3.5)).toBeLessThan(.05); // przecięcie krawężników
      expect(C[i + 4]).toBe(CORNER_R); expect(Math.abs(C[i + 6])).toBeCloseTo(Math.PI / 2, 2); expect(C[i + 7]).toBeGreaterThan(0); // łuk 90°, chodnik
    }
  });
  it('ulica jednokierunkowa i skrzyżowanie schodkowe (łącznik wewnątrz): narożniki także przy węźle pośrodku', () => {
    // główna x 0..200 na z = 50 z węzłami 1 (x 90) i 2 (x 115); boczne: w górę od 1, w dół od 2
    const main = road(1, [0, 50, 90, 50, 115, 50, 200, 50], [0, 10, 1, 1, 2, 2, 3, 20]); main.ow = 1;
    const t = tile([main, road(2, [90, 50, 90, 0], [0, 1, 1, 30]), road(3, [115, 50, 115, 100], [0, 2, 1, 40])], J0([1, 2], [102.5, 50]));
    buildJunctionShapes(t); const C = t.get('0_0')!.jx![0].sh!.c;
    expect(C.length / 8).toBe(4); // po dwa narożniki przy każdej bocznej ulicy
    const near = (x: number, z: number) => { for (let i = 0; i < C.length; i += 8) if (Math.hypot(C[i] - x, C[i + 1] - z) < .3) return true; return false; };
    expect(near(86.5, 46.5) && near(93.5, 46.5) && near(111.5, 53.5) && near(118.5, 53.5)).toBe(true);
  });
  it('bez chodnika na jednej z ulic – narożnik bez chodnika; most – bez kształtu', () => {
    const t = tile([road(1, [100, 50, 150, 50, 200, 50], [0, 11, 1, 1, 2, 12]), road(2, [150, 50, 150, 100], [0, 1, 1, 14], 7, 0)], J0([1], [150, 50]));
    buildJunctionShapes(t); const C = t.get('0_0')!.jx![0].sh!.c;
    expect(C.length / 8).toBe(2); for (let i = 0; i < C.length; i += 8) expect(C[i + 7]).toBe(0);
    const b = road(2, [150, 50, 150, 100], [0, 1, 1, 14]); b.br = 1;
    const t2 = tile([road(1, [100, 50, 150, 50, 200, 50], [0, 11, 1, 1, 2, 12]), b], J0([1], [150, 50]));
    buildJunctionShapes(t2); expect(t2.get('0_0')!.jx![0].sh).toBeUndefined();
  });
  it('ulica odchodząca pod ostrym kątem (25°): bez narożnika-igły po ostrej stronie, asfalt nie wychodzi poza ulice', () => {
    // główna x 0..300 na z = 100, boczna z węzła (150, 100) pod kątem 20° w prawo-górę
    const a = 25 * Math.PI / 180, bx = 150 + Math.cos(a) * 150, bz = 100 + Math.sin(a) * 150;
    const t = tile([road(1, [0, 100, 150, 100, 300, 100], [0, 11, 1, 1, 2, 12]), road(2, [150, 100, bx, bz], [0, 1, 1, 14])], J0([1], [150, 100]));
    buildJunctionShapes(t); const sh = t.get('0_0')!.jx![0].sh!, C = sh.c;
    expect(MIN_TH).toBeGreaterThan(a);
    // narożniki zostają tylko przy rozwartych kątach (160° po drugiej stronie bocznej ulicy) – żaden nie leży w klinie 25°
    for (let i = 0; i < C.length; i += 8) { const ang = Math.atan2(C[i + 1] - 100, C[i] - 150); expect(ang > .02 && ang < a - .02).toBe(false); }
    // wielokąt asfaltu: każdy wierzchołek w pasie którejś z ulic (z chodnikiem i zapasem)
    const P = sh.p;
    for (let i = 0; i < P.length; i += 2) {
      const x = P[i], z = P[i + 1], d1 = Math.abs(z - 100), d2 = Math.abs(-(x - 150) * Math.sin(a) + (z - 100) * Math.cos(a));
      expect(Math.min(d1, d2)).toBeLessThan(3.5 + 3 + .4);
    }
  });
  it('narożnik pod kątem 45°: mniejszy łuk, zaczyna się najwyżej K_MAX od przecięcia krawężników', () => {
    const a = 45 * Math.PI / 180, bx = 150 + Math.cos(a) * 150, bz = 100 + Math.sin(a) * 150;
    const t = tile([road(1, [0, 100, 150, 100, 300, 100], [0, 11, 1, 1, 2, 12]), road(2, [150, 100, bx, bz], [0, 1, 1, 14])], J0([1], [150, 100]));
    buildJunctionShapes(t); const C = t.get('0_0')!.jx![0].sh!.c;
    let sharp = 0;
    for (let i = 0; i < C.length; i += 8) {
      const R = C[i + 4], th = Math.PI - Math.abs(C[i + 6]), k = R / Math.tan(th / 2);
      expect(k).toBeLessThan(K_MAX + .05); if (th < 1) { sharp++; expect(R).toBeLessThan(CORNER_R); }
    }
    expect(sharp).toBe(1);
  });
});
