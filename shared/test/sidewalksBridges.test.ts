// Chodniki i torowiska jako jedna płyta (tools/lib/sidewalkPolys.ts) oraz prześwit pod mostami (tools/lib/bridgeProfiles.ts, deckY) – punkt 43.
import { describe, expect, it } from 'vitest';
import { SLOT_W, SPIKE_W, sidewalkPolys, smooth, tramBedPolys, TRAM_HW } from '../../tools/lib/sidewalkPolys';
import { buildBridgeProfiles, CLEAR, deckProfile, profileAt } from '../../tools/lib/bridgeProfiles';
import { DemTile } from '../src/world/terrain';
import { deckY } from '../src/world/bridges';
import type { TileData, TileRail, TileRoad } from '../src/tiles/types';

const road = (id: number, p: number[], o: Partial<TileRoad> = {}): TileRoad => ({ id, p, k: 'residential', w: 7, ln: 2, sw: 3, j: [], ...o });
const tile = (r: TileRoad[], l: TileRail[] = []): TileData => ({ v: 1, city: 'wroclaw', x: 0, y: 0, size: 500, b: [], r, a: [], l, n: [], g: [], poi: [] } as unknown as TileData);
const pip = (f: number[], x: number, z: number) => { let c = false; for (let i = 0, j = f.length - 2; i < f.length; j = i, i += 2) if ((f[i + 1] > z) !== (f[j + 1] > z) && x < (f[j] - f[i]) * (z - f[i + 1]) / (f[j + 1] - f[i + 1]) + f[i]) c = !c; return c; };
const inside = (polys: number[][][], x: number, z: number) => polys.some(p => pip(p[0], x, z) && !p.slice(1).some(h => pip(h, x, z)));

describe('chodniki jako jedna płyta', () => {
  it('skrzyżowanie dwóch ulic: chodnik po obu stronach, nie na jezdniach, narożnik jednym kawałkiem', () => {
    const t = tile([road(1, [100, 200, 300, 200]), road(2, [200, 100, 200, 300])]), P = sidewalkPolys(t, [t]);
    expect(P.length).toBe(4); // cztery narożne kwartały, każdy jedną płytą (bez nakładających się pasów)
    expect(inside(P, 150, 205)).toBe(true); expect(inside(P, 150, 195)).toBe(true); // chodnik wzdłuż ulicy 1
    expect(inside(P, 150, 200)).toBe(false); expect(inside(P, 200, 150)).toBe(false); // jezdnie
    expect(inside(P, 205, 205)).toBe(true); // narożnik: chodniki obu ulic złączone
    expect(inside(P, 200, 205)).toBe(false); // wylot ulicy 2 przecina chodnik ulicy 1
  });
  it('tory tramwajowe obok ulicy: chodnik nie wchodzi na torowisko, tory w parze bez szpary', () => {
    const tr = (id: number, z: number): TileRail => ({ id, k: 'tram', p: [100, z, 300, z] });
    const t = tile([road(1, [100, 200, 300, 200])], [tr(10, 207), tr(11, 210.2)]);
    const P = sidewalkPolys(t, [t]); expect(inside(P, 150, 204.5)).toBe(true); expect(inside(P, 150, 206.5)).toBe(false);
    const B = tramBedPolys(t, [t]); expect(B.length).toBe(1); // jedna płyta torowiska
    expect(inside(B, 150, 208.6)).toBe(true); // między torami (rozstaw 3,2 m) bez szpary
    expect(inside(B, 150, 210.2 + TRAM_HW + .1)).toBe(false);
  });
});

describe('wygładzanie płyty chodnika (igły i szczeliny)', () => {
  const area = (mp: number[][][][]) => mp.reduce((s, poly) => s + poly.reduce((t, r, k) => { let a = 0; for (let i = 0; i + 1 < r.length; i++) a += r[i][0] * r[i + 1][1] - r[i + 1][0] * r[i][1]; return t + (k ? -1 : 1) * Math.abs(a / 2); }, 0), 0);
  const box: [number, number][] = [[0, 0], [500, 0], [500, 500], [0, 500], [0, 0]];
  it('igła węższa niż SPIKE_W znika, szczelina węższa niż SLOT_W zalepiona, reszta bez zmian', () => {
    // kwadrat 20 × 20 m z igłą (klin 15 m, u nasady 0,6 m) i szczeliną 0,5 m wciętą na 6 m
    const ring: [number, number][] = [[100, 100], [120, 100], [120, 109.7], [135, 110], [120, 110.3], [120, 120], [110.25, 120], [110.25, 114], [109.75, 114], [109.75, 120], [100, 120], [100, 100]];
    const out = smooth([[ring]], box), xs = out.flatMap(p => p[0].map(q => q[0])), a = area(out as unknown as number[][][][]);
    expect(Math.max(...xs)).toBeLessThan(120.3); // bez igły (do 135 m), przy nasadzie najwyżej kilkucentymetrowy garbek
    expect(a).toBeGreaterThan(400 - 2 - 1); // szczelina (3 m²) zalepiona, narożniki zaokrąglone tylko lekko
    expect(a).toBeLessThan(400 + .1);
    expect(SPIKE_W).toBeGreaterThan(.6); expect(SLOT_W).toBeGreaterThan(.5);
  });
  it('krawędź na granicy kafla zostaje (płyta ciągnie się w sąsiednim kaflu)', () => {
    const ring: [number, number][] = [[490, 100], [500, 100], [500, 103], [490, 103], [490, 100]];
    const out = smooth([[ring]], box), xs = out.flatMap(p => p[0].map(q => q[0]));
    expect(Math.max(...xs)).toBe(500);
  });
});

describe('prześwit pod mostami', () => {
  it('kładka nad ulicą: pomost wznosi się nad jezdnię i schodzi do końców', () => {
    const L = 60, prof = deckProfile(L, 0, 0, [{ a: 25, b: 35, r: CLEAR.road }], .12, 1.2);
    expect(profileAt(L, 0, 0, prof, 30)).toBeGreaterThanOrEqual(CLEAR.road - .05);
    expect(profileAt(L, 0, 0, prof, 25)).toBeGreaterThanOrEqual(CLEAR.road - .05);
    expect(profileAt(L, 0, 0, prof, 0)).toBe(0); expect(profileAt(L, 0, 0, prof, L)).toBe(0);
    const bw = [0, 0, L, 0, 0, 1, L, 0, 0, ...prof.flat()];
    expect(deckY(bw, 30, () => 0)).toBeCloseTo(profileAt(L, 0, 0, prof, 30), 5); // ten sam pomost u klienta i na serwerze
    expect(deckY([0, 0, L, 0, 0, 1, L, 1, 3], 30, () => 0)).toBeCloseTo(2); // bez profilu: liniowo między końcami
  });
  it('krótki wiadukt drogowy: pomost wznosi się łagodnie, resztę daje obniżenie drogi pod spodem', () => {
    const L = 30, prof = deckProfile(L, 0, 0, [{ a: 11, b: 19, r: CLEAR.road }], .06, .1);
    const top = profileAt(L, 0, 0, prof, 15); expect(top).toBeGreaterThan(.5); expect(top).toBeLessThan(CLEAR.road - 2); // spadek najwyżej 10 %
    // cały przypadek: most 30 m nad ulicą (teren płaski 0): pomost w górę, ulica w dół, razem pełny prześwit
    const br = road(1, [100, 200, 130, 200], { k: 'primary', br: 1, bw: [100, 200, 130, 200, 0, 1, 30, 0, 0] });
    const under = road(2, [115, 100, 115, 300], { n: 'Dolna', sw: 0 }), t = tile([br, under]);
    const n = 126, dem = new DemTile(0, 0, 4, n, 0, new Float32Array(n * n)), ground = (x: number, z: number) => dem.sample(x, z);
    const s = buildBridgeProfiles(new Map([['0_0', t]]), { ground, dem: new Map([['0_0', dem]]), off: () => 0 });
    expect(s.raised).toBe(1); expect(s.dips).toBe(1); expect(s.demChanged.has('0_0')).toBe(true);
    const deck = deckY(br.bw, 15, ground), g = ground(115, 200);
    expect(deck - g).toBeGreaterThanOrEqual(CLEAR.road - .4); // prześwit (siatka terenu 4 m)
    expect(deckY(br.bw, 0, ground)).toBe(0); expect(Math.abs(ground(100, 200))).toBeLessThan(.01); // koniec mostu i wjazd bez zmian
    expect(Math.abs(ground(115, 290))).toBeLessThan(.01); // dalej ulica na swojej wysokości (koniec zjazdu)
    expect(ground(140, 140)).toBe(0); // obok ulicy teren bez zmian
  });
});
