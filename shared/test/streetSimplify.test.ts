// Uproszczenie sieci ulic pod grę (tools/lib/streetSimplify.ts): bliskie skrzyżowania scalone, ostre wloty rozchylone,
// załamania ścięte – przesunięcia do 5 m; ulice tramwajowe, mosty i granice kafli bez zmian.
import { describe, expect, it } from 'vitest';
import { SIMPLIFY, simplifyStreets as simplifyAll } from '../../tools/lib/streetSimplify';
import type { TileData, TileRoad } from '../src/tiles/types';

/** wszystkie kroki włączone (w potoku kafli obracanie wlotów i ścinanie załamań są domyślnie wyłączone) */
const simplifyStreets = (t: Map<string, TileData>) => simplifyAll(t, { inlets: true, kinks: true });

const road = (id: number, p: number[], j: number[], k: TileRoad['k'] = 'residential'): TileRoad => ({ id, p, k, w: 7, ln: 2, j });
const tile = (r: TileRoad[], extra: Partial<TileData> = {}, x = 0): [string, TileData] =>
  [x + '_0', { v: 1, city: 'wroclaw', x, y: 0, size: 500, b: [], r, a: [], l: [], n: [], g: [], poi: [], ...extra } as unknown as TileData];
const pts = (r: TileRoad) => { const o: [number, number][] = []; for (let i = 0; i < r.p.length; i += 2) o.push([r.p[i], r.p[i + 1]]); return o; };
/** kąt między wylotami w węźle id (stopnie, najmniejszy) */
function minGap(tiles: Map<string, TileData>, id: number): number {
  const a: number[] = [];
  for (const t of tiles.values()) for (const r of t.r) for (let i = 0; i < r.j.length; i += 2) if (r.j[i + 1] === id) {
    const v = r.j[i], P = pts(r);
    for (const w of [v - 1, v + 1]) if (P[w]) a.push(Math.atan2(P[w][1] - P[v][1], P[w][0] - P[v][0]));
  }
  a.sort((p, q) => p - q); let m = 360;
  for (let i = 0; i < a.length; i++) { const d = ((a[(i + 1) % a.length] - a[i]) * 180 / Math.PI + 360) % 360 || 360; m = Math.min(m, d); }
  return m;
}

describe('uproszczenie sieci ulic', () => {
  it('domyślnie (potok kafli): ostry wlot i załamanie zostają według mapy', () => {
    const main = road(1, [100, 100, 150, 100, 250, 100], [0, 1, 1, 2, 2, 3]);
    const side = road(2, [150, 100, 150 + 60 * Math.cos(.35), 100 - 60 * Math.sin(.35)], [0, 2, 1, 4]);
    const bent = road(3, [0, 300, 50, 300, 20, 330], [0, 5, 2, 6]);
    const tiles = new Map([tile([main, side, bent])]), before = JSON.stringify([...tiles.values()][0].r.map(r => r.p));
    const s = simplifyAll(tiles); expect(s.inlets).toBe(0); expect(s.kinks).toBe(0);
    expect(JSON.stringify([...tiles.values()][0].r.map(r => r.p))).toBe(before);
  });
  it('dwa skrzyżowania 8 m od siebie → jedno w środku, łącznik znika, przejście idzie za ulicą', () => {
    // główna x 0..200 na z = 50 z węzłami 1 (x 96) i 2 (x 104); boczne w górę od 1 i w dół od 2
    const main = road(1, [0, 50, 96, 50, 104, 50, 200, 50], [0, 10, 1, 1, 2, 2, 3, 20]);
    const tiles = new Map([tile([main, road(2, [96, 50, 96, 0], [0, 1, 1, 30]), road(3, [104, 50, 104, 120], [0, 2, 1, 40])],
      { g: [{ id: 1, x: 96, z: 50, jn: 1 }, { id: 2, x: 104, z: 50, jn: 1, sig: 1 }], n: [{ id: 2, k: 'signals', x: 104, z: 50 }] } as Partial<TileData>)]);
    const s = simplifyStreets(tiles), t = tiles.get('0_0')!;
    expect(s.merged).toBe(1);
    const m = t.r.find(r => r.id === 1)!;
    expect(m.p.length / 2).toBe(3); expect(m.j.filter((_, i) => i % 2).sort()).toEqual([1, 10, 20].sort()); // jeden węzeł zamiast dwóch
    const b = t.r.find(r => r.id === 3)!; expect(b.j[1]).toBe(1); expect([b.p[0], b.p[1]]).toEqual([100, 50]);
    expect(t.g.length).toBe(1); expect(t.g[0].sig).toBe(1); expect([t.g[0].x, t.g[0].z]).toEqual([100, 50]);
    expect(t.n[0]).toMatchObject({ id: 1, x: 100, z: 50 });
  });
  it('ostry wlot (20°) bocznej ulicy → kąt rozchylony, przesunięcie do 5 m, główna bez zmian', () => {
    const a = 20 * Math.PI / 180, L = 80;
    const main = road(1, [0, 100, 150, 100, 300, 100], [0, 10, 1, 1, 2, 20], 'primary');
    const side = road(2, [150, 100, 150 + L * Math.cos(a), 100 - L * Math.sin(a)], [0, 1, 1, 30]);
    const before = pts(side);
    const tiles = new Map([tile([main, side])]);
    expect(minGap(tiles, 1)).toBeLessThan(21);
    const s = simplifyStreets(tiles);
    expect(s.inlets).toBe(1);
    expect(minGap(tiles, 1)).toBeGreaterThan(40);
    expect(tiles.get('0_0')!.r[0].p).toEqual([0, 100, 150, 100, 300, 100]);
    const after = pts(tiles.get('0_0')!.r[1]);
    for (const [x, y] of [[after[0], before[0]], [after[after.length - 1], before[1]]]) expect(Math.hypot(x[0] - y[0], x[1] - y[1])).toBeLessThan(.08); // końce na miejscu
    // każdy wierzchołek najwyżej maxShift od pierwotnej osi
    for (const p of after) { const u = Math.max(0, Math.min(1, ((p[0] - 150) * Math.cos(a) - (p[1] - 100) * Math.sin(a)) / L));
      expect(Math.hypot(p[0] - 150 - L * Math.cos(a) * u, p[1] - 100 + L * Math.sin(a) * u)).toBeLessThanOrEqual(SIMPLIFY.maxShift + .1); }
  });
  it('ulica tramwajowa i most – bez zmian; węzeł na granicy kafli nieruchomy', () => {
    const a = 20 * Math.PI / 180;
    const main = road(1, [0, 100, 150, 100, 300, 100], [0, 10, 1, 1, 2, 20], 'tertiary');
    const side = road(2, [150, 100, 150 + 80 * Math.cos(a), 100 - 80 * Math.sin(a)], [0, 1, 1, 30], 'tertiary');
    const p0 = side.p.slice();
    // tor tramwajowy wzdłuż bocznej
    const tiles = new Map([tile([main, side], { l: [{ id: 5, k: 'tram', p: p0.slice() }] } as Partial<TileData>)]);
    expect(simplifyStreets(tiles).inlets).toBe(0); expect(tiles.get('0_0')!.r[1].p).toEqual(p0);
    // most
    const side2 = road(2, p0.slice(), [0, 1, 1, 30], 'tertiary'); side2.br = 1;
    const tiles2 = new Map([tile([road(1, [0, 100, 150, 100, 300, 100], [0, 10, 1, 1, 2, 20], 'tertiary'), side2])]);
    simplifyStreets(tiles2); expect(tiles2.get('0_0')!.r[1].p).toEqual(p0);
    // dwa bliskie węzły, z których jeden leży na granicy kafli (w dwóch kaflach): drugi przesuwa się do niego albo nic
    const m1 = road(1, [400, 50, 496, 50, 500, 50], [0, 10, 1, 1, 2, 2]), m2 = road(1, [500, 50, 600, 50], [0, 2, 1, 20]);
    const tiles3 = new Map([tile([m1, road(3, [496, 50, 496, 0], [0, 1, 1, 30])], {}, 0), tile([m2], {}, 1)]);
    simplifyStreets(tiles3);
    const b = tiles3.get('1_0')!.r[0]; expect([b.p[0], b.p[1]]).toEqual([500, 50]);
  });
  it('ostre załamanie (60°) poza węzłami → ścięte', () => {
    const r = road(1, [0, 0, 50, 0, 25, 43.3], [0, 10, 2, 20]);
    const tiles = new Map([tile([r])]);
    const s = simplifyStreets(tiles); expect(s.kinks).toBe(1);
    const P = pts(tiles.get('0_0')!.r[0]); expect(P.length).toBe(4);
    expect(tiles.get('0_0')!.r[0].j).toEqual([0, 10, 3, 20]);
    for (const p of P.slice(1, 3)) expect(Math.hypot(p[0] - 50, p[1])).toBeGreaterThan(1);
  });
});
