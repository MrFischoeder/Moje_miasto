// Mapa gry (punkt 31): wybór dróg (dojazdy do parkingów, ścieżki w zieleni), scalanie jezdni dwujezdniowych.
import { describe, expect, it } from 'vitest';
import { clipBuildings, mergeCarriageways, selectRoads } from '../../tools/lib/gameMap';
import { SW_W, type TileArea, type TileBuilding, type TileData, type TileRoad } from '../src/tiles/types';

const road = (id: number, p: number[], o: Partial<TileRoad> = {}): TileRoad => {
  const n = p.length / 2; return { id, p, k: 'residential', w: 7, ln: 2, j: [0, id * 100, n - 1, id * 100 + 1], ...o };
};
const tile = (r: TileRoad[], a: TileArea[] = []): TileData => ({ v: 1, city: 'wroclaw', x: 0, y: 0, size: 500, b: [], r, a, l: [], n: [], g: [], poi: [] } as unknown as TileData);
const sq = (x0: number, z0: number, x1: number, z1: number) => [x0, z0, x1, z0, x1, z1, x0, z1];

describe('wybór dróg mapy gry', () => {
  it('dawny wybór: dojazdy tylko do parkingów, ścieżki w zieleni; domyślnie tylko ulice, deptaki i kładki', () => {
    const street = road(1, [0, 100, 400, 100], { j: [0, 1, 1, 2] });
    const toPark = road(2, [200, 100, 200, 140], { k: 'service', w: 4.5, ln: 1, j: [0, 1, 1, 50] }); street.j = [0, 10, 1, 11]; toPark.j = [0, 99, 1, 50];
    street.p = [0, 100, 200, 100, 400, 100]; street.j = [0, 10, 1, 99, 2, 11];
    const toBlock = road(3, [300, 100, 300, 130], { k: 'service', w: 4.5, ln: 1 }); toBlock.j = [0, 98, 1, 51]; street.p = [0, 100, 200, 100, 300, 100, 400, 100]; street.j = [0, 10, 1, 99, 2, 98, 3, 11];
    const parkPath = road(4, [50, 300, 150, 300], { k: 'footway', w: 2, ln: 0 });
    const shortcut = road(5, [250, 300, 350, 300], { k: 'footway', w: 2, ln: 0 });
    const ped = road(6, [50, 400, 150, 400], { k: 'pedestrian', w: 5, ln: 0 });
    const bridge = road(7, [250, 400, 350, 400], { k: 'footway', w: 2, ln: 0, br: 1 });
    const t = tile([street, toPark, toBlock, parkPath, shortcut, ped, bridge], [
      { id: 1, k: 'parking', o: sq(190, 140, 230, 180) }, { id: 2, k: 'park', o: sq(0, 250, 200, 350) },
    ]);
    const t2 = structuredClone(t);
    const s = selectRoads(new Map([['0_0', t]]), false);
    expect(t.r.map(r => r.id).sort()).toEqual([1, 2, 4, 6, 7]);
    expect(s.service).toEqual([2, 1]); expect(s.paths).toEqual([4, 3]);
    // domyślnie (od 03.12.2026): tylko ulice, deptaki i kładki – bez dojazdów i ścieżek
    const s2 = selectRoads(new Map([['0_0', t2]]));
    expect(t2.r.map(r => r.id).sort()).toEqual([1, 6, 7]);
    expect(s2.service).toEqual([2, 0]);
  });
});

describe('jezdnie dwujezdniowe', () => {
  it('dwie jezdnie jednej ulicy: jedna droga w osi, pas środkowy, suma pasów, ulica poprzeczna z jednym skrzyżowaniem', () => {
    // Legnicka: jezdnia na wschód z = 100 (w prawo – zostaje), na zachód z = 86 (odstęp osi 14 m, jezdnie po 7 m)
    const east = road(1, [0, 100, 200, 100, 400, 100], { n: 'Legnicka', ow: 1, j: [0, 10, 1, 20, 2, 11], k: 'secondary' });
    const west = road(2, [400, 86, 202, 86, 0, 86], { n: 'Legnicka', ow: 1, j: [0, 12, 1, 21, 2, 13], k: 'secondary' });
    const cross = road(3, [200, 200, 200, 100, 202, 86, 200, 0], { n: 'Poprzeczna', j: [0, 30, 1, 20, 2, 21, 3, 31] });
    const t = tile([east, west, cross]); t.g = [{ id: 20, x: 200, z: 100, sig: 1 }, { id: 21, x: 202, z: 86 }];
    const m = mergeCarriageways(new Map([['0_0', t]]));
    expect(m.pairs).toBe(1); expect(t.r.map(r => r.id).sort()).toEqual([1, 3]);
    const L = t.r.find(r => r.id === 1)!;
    expect(L.ow).toBeUndefined(); expect(L.ln).toBe(4); expect(L.lf).toBe(2);
    expect(L.md).toBeCloseTo(7, 1); expect(L.w).toBeCloseTo(21, 1); // 7 + 7 jezdni + 7 m pasa środkowego
    for (let i = 1; i < L.p.length; i += 2) expect(L.p[i]).toBeCloseTo(93, 0); // oś w środku
    const X = t.r.find(r => r.id === 3)!;
    const ids = X.j.filter((_, i) => i % 2); expect(ids).toEqual([30, 20, 31]); // jedno skrzyżowanie (węzeł 20)
    expect(X.p.length / 2).toBe(3);
    expect(t.g.find(g => g.id === 20)?.sig).toBe(1); expect(t.g.some(g => g.id === 21)).toBe(false);
  });

  it('rondo z jedną nazwą i krótkie jednokierunkowe uliczki nie są scalane', () => {
    const ring: number[] = []; for (let k = 0; k <= 16; k++) { const a = k / 16 * Math.PI * 2; ring.push(250 + Math.cos(a) * 12, 250 + Math.sin(a) * 12); }
    const pieces = [0, 4, 8, 12].map((s, i) => road(10 + i, ring.slice(s * 2, (s + 4) * 2 + 2), { n: 'Rondo', ow: 1 }));
    const t = tile(pieces); const m = mergeCarriageways(new Map([['0_0', t]]));
    expect(m.pairs).toBe(0); expect(t.r.length).toBe(4);
  });
});

describe('budynki przy ulicach', () => {
  const bld = (id: number, o: number[], x: Partial<TileBuilding> = {}): TileBuilding => ({ id, o, h: 15, mh: 0, t: 'apartments', ...x });
  it('budynek wchodzący w chodnik przycięty do korytarza ulicy, budynek na jezdni i landmark bez zmian', () => {
    // ulica z = 100, jezdnia 7 m, chodnik po obu stronach: korytarz do z = 103,5 + SW_W
    const street = road(1, [0, 100, 300, 100], { sw: 3 });
    const edge = 100 + 3.5 + SW_W;
    const t = tile([street]); t.b = [
      bld(1, sq(20, edge - 2, 60, edge + 20)), // wchodzi 2 m w chodnik → przycięty
      bld(2, sq(100, 101, 140, 130)), // stoi na jezdni → bez zmian (chodnik się zwęży)
      bld(3, sq(200, edge - 1, 240, edge + 20), { wd: 'Q1' }), // landmark → bez zmian
      bld(4, sq(20, 80, 60, 100 - 3.5 - SW_W - 1)), // po drugiej stronie, poza korytarzem
    ];
    const c = clipBuildings(new Map([['0_0', t]]));
    expect(c.clipped).toBe(1); expect(c.deep).toBe(1);
    const zs = (b: TileBuilding) => b.o.filter((_, i) => i % 2);
    expect(Math.min(...zs(t.b[0]))).toBeCloseTo(edge, 2); expect(Math.max(...zs(t.b[0]))).toBeCloseTo(edge + 20, 2);
    expect(t.b[1].o).toEqual(sq(100, 101, 140, 130)); expect(t.b[2].o).toEqual(sq(200, edge - 1, 240, edge + 20));
    expect(c.m2).toBe(80);
  });
});
