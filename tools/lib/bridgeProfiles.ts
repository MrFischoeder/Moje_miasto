// Prześwit pod mostami, wiaduktami i kładkami (docs/ZADANIA.md, punkt 43). Pomost liczony był liniowo między wysokościami
// końców (bw[7], bw[8]), a teren pod mostem (NMT wygładzony oknem ok. 20 m, pod mostem interpolowany) leżał prawie na
// wysokości pomostu: kładka nad ulicą wychodziła jako pasek na jezdni, a droga lub tory pod wiaduktem przechodziły przez pomost.
// Dla każdego ciągu mostu szukane są przecięcia z drogami i torami na gruncie; nad nimi wierzch pomostu ma stać co najmniej
// prześwit + grubość pomostu nad drogą / torami pod spodem. Brakująca wysokość:
//  - kładki: pomost się wznosi (krótka kładka stromo, jak schody),
//  - mosty drogowe i kolejowe: pomost wznosi się tylko łagodnie (rampa w obrębie mostu), resztę daje obniżenie terenu
//    wzdłuż drogi / torów pod spodem (przejazd pod wiaduktem z łagodnym zjazdem), bez ruszania końców mostu.
// Profil zapisany po bw[8] jako pary [s, h] (shared/src/world/bridges.ts deckY), wspólny dla klienta i serwera; teren
// w kaflach NMT. Ponowne uruchomienie niczego nie zmienia (prześwit już jest).
import type { TileData } from '../../shared/src/tiles/types';
import { SW_W, TILE_SIZE } from '../../shared/src/tiles/types';
import { isVehicleRoad } from '../../shared/src/tiles/build';
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import { DemTile, Terrain } from '../../shared/src/world/terrain';

type P = [number, number];
type Kind = 'foot' | 'veh' | 'rail';
/** wierzch pomostu nad gruntem drogi / torów pod spodem [m] (prześwit 4,7 / 5,6 m + pomost 1 m + zapas) */
export const CLEAR = { road: 5.9, rail: 6.8 };
/** spadek rampy pomostu: zwykły i największy dopuszczalny (kładka: schody) */
const SLOPE: Record<Kind, [number, number]> = { foot: [.12, 1.2], veh: [.06, .1], rail: [.02, .035] };
/** spadek zjazdu drogi / torów w obniżenie pod mostem */
const DIP_SLOPE = { road: .07, rail: .025 };
/** przecięcia bliżej końca ciągu niż tyle [m] pomijane (wjazd na most z poziomu gruntu) */
const END = 4;

const pts = (f: number[]): P[] => { const r: P[] = []; for (let i = 0; i < f.length; i += 2) r.push([f[i], f[i + 1]]); return r; };
const r2 = (v: number) => Math.round(v * 100) / 100;

interface Piece { p: P[]; s0: number; dir: number; kind: Kind; hw: number }
/** odcinek drogi / torów na gruncie; key: ten sam ciąg (droga: nazwa albo id, tory: wszystkie) – obniżany jest tylko przecinany ciąg */
interface Obst { a: P; b: P; hw: number; rail: boolean; key: string }
export interface Need { a: number; b: number; r: number }

/** Przecięcie odcinków a1-a2 i b1-b2: [u na a, v na b] albo null. */
function cross(a1: P, a2: P, b1: P, b2: P): [number, number] | null {
  const ex = a2[0] - a1[0], ez = a2[1] - a1[1], fx = b2[0] - b1[0], fz = b2[1] - b1[1], d = ex * fz - ez * fx; if (Math.abs(d) < 1e-9) return null;
  const u = ((b1[0] - a1[0]) * fz - (b1[1] - a1[1]) * fx) / d, v = ((b1[0] - a1[0]) * ez - (b1[1] - a1[1]) * ex) / d;
  return u >= 0 && u <= 1 && v >= 0 && v <= 1 ? [u, v] : null;
}

/** Wysokość pomostu w s z profilu (jak deckY). */
export function profileAt(L: number, ha: number, hb: number, prof: [number, number][], s: number): number {
  let s1 = 0, h1 = ha;
  for (const [s2, h2] of prof) { if (s <= s2) return h1 + (h2 - h1) * (s - s1) / (s2 - s1 || 1); s1 = s2; h1 = h2; }
  return h1 + (hb - h1) * (s - s1) / (L - s1 || 1);
}

/**
 * Profil pomostu ciągu długości L z końcami ha, hb i wymaganiami (przedział [a, b] wzdłuż ciągu, wysokość r):
 * rampa o spadku k0, stromiej gdy krótko do końca, najwyżej kMax (wtedy pomost niżej niż r – resztę daje obniżenie terenu).
 */
export function deckProfile(L: number, ha: number, hb: number, need: Need[], k0: number, kMax: number): [number, number][] {
  const base = (s: number) => ha + (hb - ha) * s / L;
  const reqs: { a: number; b: number; r: number; k: number }[] = [];
  for (const q of need) {
    if (q.a < END || q.b > L - END) continue;
    let r = q.r, k = Math.max(k0, (r - ha) / q.a, (r - hb) / (L - q.b));
    if (k > kMax) { k = kMax; r = Math.min(r, ha + kMax * q.a, hb + kMax * (L - q.b)); }
    if (r <= Math.max(base(q.a), base(q.b)) + .1) continue;
    reqs.push({ a: q.a, b: q.b, r, k });
  }
  if (!reqs.length) return [];
  const h = (s: number) => { let v = base(s); for (const q of reqs) v = Math.max(v, q.r - q.k * (s < q.a ? q.a - s : s > q.b ? s - q.b : 0)); return v; };
  // punkty: gęsto co 2 m i na krańcach przedziałów, potem uproszczenie (Douglas–Peucker 3 cm)
  const S = new Set<number>(); for (let s = 0; s <= L; s += 2) S.add(r2(s)); S.add(L);
  for (const q of reqs) for (const s of [q.a, q.b, q.a - (q.r - base(q.a)) / q.k, q.b + (q.r - base(q.b)) / q.k]) if (s > 0 && s < L) S.add(r2(s));
  const all = [...S].sort((a, b) => a - b).map(s => [s, h(s)] as [number, number]);
  const keep = new Array(all.length).fill(false); keep[0] = keep[all.length - 1] = true;
  const dp = (i: number, j: number) => { let m = -1, mi = -1; for (let k = i + 1; k < j; k++) { const t = (all[k][0] - all[i][0]) / (all[j][0] - all[i][0] || 1), y = all[i][1] + (all[j][1] - all[i][1]) * t, e = Math.abs(all[k][1] - y); if (e > m) { m = e; mi = k; } } if (m > .03) { keep[mi] = true; dp(i, mi); dp(mi, j); } };
  dp(0, all.length - 1);
  return all.filter((_, i) => keep[i] && i > 0 && i < all.length - 1).map(([s, v]) => [r2(s), r2(v)]);
}

/** Teren w układzie gry: odczyt i zapis kafli NMT (offset = ref kafla − ref terenu zgrubnego). */
export interface DemAccess { ground: (x: number, z: number) => number; dem: Map<string, DemTile>; off: (t: DemTile) => number }

/**
 * Dopisuje profile pomostów (bw[9..]) ciągom mostów za nisko nad drogami lub torami i obniża teren pod nimi.
 * Zwraca klucze zmienionych kafli NMT.
 */
export function buildBridgeProfiles(tiles: Map<string, TileData>, T: DemAccess): { chains: number; raised: number; maxLift: number; dips: number; maxDip: number; demChanged: Set<string> } {
  const chains = new Map<string, Piece[]>(), allBw = new Map<string, number[][]>(), ends = new Map<string, [P, P]>();
  const chainKey = (bw: number[]) => bw.slice(0, 4).map(v => Math.round(v * 10)).join(',') + ':' + Math.round(bw[6]);
  // wszystkie kopie bw (kawałek mostu na granicy jest w obu kaflach): profil trafia do każdej
  for (const t of tiles.values()) for (const q of [...t.r, ...t.l]) if (q.br && q.bw && q.bw.length >= 9) { const k = chainKey(q.bw); let l = allBw.get(k); if (!l) allBw.set(k, l = []); l.push(q.bw); ends.set(k, [[q.bw[0], q.bw[1]], [q.bw[2], q.bw[3]]]); }
  const obst: Obst[] = [], G = 40, grid = new Map<string, Obst[]>(), seen = new Set<string>();
  const addChain = (bw: number[], p: number[], kind: Kind, hw: number) => { const ck = chainKey(bw); let c = chains.get(ck); if (!c) chains.set(ck, c = []); c.push({ p: pts(p), s0: bw[4], dir: bw[5], kind, hw }); };
  for (const t of tiles.values()) {
    for (const r of t.r) {
      const key = 'r' + r.id + ':' + r.p.slice(0, 4).join(','); if (seen.has(key)) continue; seen.add(key);
      if (r.br && r.bw && r.bw.length >= 9) addChain(r.bw, r.p, isVehicleRoad(r.k) ? 'veh' : 'foot', r.w / 2 + (r.sw ? SW_W : .6));
      else if (!r.br && !r.tu && isVehicleRoad(r.k)) { const p = pts(r.p); for (let i = 0; i + 1 < p.length; i++) obst.push({ a: p[i], b: p[i + 1], hw: r.w / 2 + 1, rail: false, key: 'r:' + (r.n || r.id) }); }
    }
    for (const l of t.l) {
      const key = 'l' + l.id + ':' + l.p.slice(0, 4).join(','); if (seen.has(key)) continue; seen.add(key);
      if (l.br && l.bw && l.bw.length >= 9) addChain(l.bw, l.p, 'rail', 2.4);
      else if (!l.br) { const p = pts(l.p); for (let i = 0; i + 1 < p.length; i++) obst.push({ a: p[i], b: p[i + 1], hw: 2.2, rail: true, key: 'rail' }); }
    }
  }
  for (const o of obst) for (let gx = Math.floor((Math.min(o.a[0], o.b[0]) - o.hw) / G); gx <= Math.floor((Math.max(o.a[0], o.b[0]) + o.hw) / G); gx++) for (let gz = Math.floor((Math.min(o.a[1], o.b[1]) - o.hw) / G); gz <= Math.floor((Math.max(o.a[1], o.b[1]) + o.hw) / G); gz++) { const k = gx + ',' + gz; let l = grid.get(k); if (!l) grid.set(k, l = []); l.push(o); }
  const obstNear = (x0: number, z0: number, x1: number, z1: number) => { const s = new Set<Obst>(); for (let gx = Math.floor(x0 / G); gx <= Math.floor(x1 / G); gx++) for (let gz = Math.floor(z0 / G); gz <= Math.floor(z1 / G); gz++) for (const o of grid.get(gx + ',' + gz) ?? []) s.add(o); return s; };

  /** obniżenia: punkt przecięcia, głębokość, zasięg pełnej głębokości i zjazdu, końce mostu (tam bez zmian) */
  const dips: { X: P; d: number; R0: number; k: number; key: string }[] = [];
  let raised = 0, maxLift = 0, maxDip = 0;
  for (const [ck, pieces] of chains) {
    const bws = allBw.get(ck) ?? [], bw0 = bws[0], L = bw0[6], ha = bw0[7], hb = bw0[8];
    const kind: Kind = pieces.some(q => q.kind === 'rail') ? 'rail' : pieces.some(q => q.kind === 'veh') ? 'veh' : 'foot';
    const cr: { s: number; X: P; half: number; rail: boolean; g: number; bhw: number; key: string }[] = [];
    for (const q of pieces) {
      let arc = 0;
      for (let i = 0; i + 1 < q.p.length; i++) {
        const A = q.p[i], B = q.p[i + 1], sl = Math.hypot(B[0] - A[0], B[1] - A[1]); if (sl < 1e-6) continue;
        for (const o of obstNear(Math.min(A[0], B[0]), Math.min(A[1], B[1]), Math.max(A[0], B[0]), Math.max(A[1], B[1]))) {
          const x = cross(A, B, o.a, o.b); if (!x) continue;
          const X: P = [A[0] + (B[0] - A[0]) * x[0], A[1] + (B[1] - A[1]) * x[0]];
          // szerokość przeszkody wzdłuż mostu (skośne przecięcie: dłużej)
          const ux = (B[0] - A[0]) / sl, uz = (B[1] - A[1]) / sl, ol = Math.hypot(o.b[0] - o.a[0], o.b[1] - o.a[1]) || 1, sin = Math.abs(ux * (o.b[1] - o.a[1]) / ol - uz * (o.b[0] - o.a[0]) / ol);
          cr.push({ s: q.s0 + q.dir * (arc + sl * x[0]), X, half: Math.min(30, o.hw / Math.max(.25, sin)), rail: o.rail, g: T.ground(X[0], X[1]), bhw: q.hw / Math.max(.25, sin), key: o.key });
        }
        arc += sl;
      }
    }
    for (const b of bws) b.length = 9;
    if (!cr.length) continue;
    const need: Need[] = cr.map(c => ({ a: c.s - c.half, b: c.s + c.half, r: c.g + (c.rail ? CLEAR.rail : CLEAR.road) }));
    const prof = deckProfile(L, ha, hb, need, SLOPE[kind][0], SLOPE[kind][1]);
    if (prof.length) {
      raised++;
      for (const [s, h] of prof) maxLift = Math.max(maxLift, h - (ha + (hb - ha) * s / L));
      for (const b of bws) b.push(...prof.flat());
    }
    // reszta prześwitu: obniżenie drogi / torów pod mostem (nie pod kładką: tam pomost zawsze się wznosi, chyba że się nie da)
    for (const c of cr) {
      if (c.s - c.half < END || c.s + c.half > L - END) continue;
      const deck = Math.min(profileAt(L, ha, hb, prof, c.s - c.half), profileAt(L, ha, hb, prof, c.s + c.half), profileAt(L, ha, hb, prof, c.s));
      const d = c.g + (c.rail ? CLEAR.rail : CLEAR.road) - deck; if (d < .15) continue;
      if (d > 9) continue; // błąd danych (np. most nad doliną z drogą w terenie)
      dips.push({ X: c.X, d, R0: c.bhw + 4, k: c.rail ? DIP_SLOPE.rail : DIP_SLOPE.road, key: c.key });
      maxDip = Math.max(maxDip, d);
    }
  }

  // obniżenie terenu w pasie dróg i torów na gruncie wokół przecięcia: pełna głębokość pod mostem, dalej równy zjazd;
  // poza pasem drogi (plus pobocze) łagodne przejście na 4 m; przy końcach mostu (8 m) bez zmian
  const depth = new Map<string, Float32Array>(), demChanged = new Set<string>(), allEnds = [...ends.values()].flat();
  for (const dp of dips) {
    const Rm = dp.R0 + dp.d / dp.k, x0 = dp.X[0] - Rm, x1 = dp.X[0] + Rm, z0 = dp.X[1] - Rm, z1 = dp.X[1] + Rm;
    const endsNear = allEnds.filter(e => Math.hypot(e[0] - dp.X[0], e[1] - dp.X[1]) < Rm + 8);
    const near = [...obstNear(x0, z0, x1, z1)].filter(o => o.key === dp.key);
    for (let tx = Math.floor(x0 / TILE_SIZE); tx <= Math.floor(x1 / TILE_SIZE); tx++) for (let ty = Math.floor(z0 / TILE_SIZE); ty <= Math.floor(z1 / TILE_SIZE); ty++) {
      const key = tx + '_' + ty, d = T.dem.get(key); if (!d) continue;
      let D = depth.get(key); if (!D) depth.set(key, D = new Float32Array(d.n * d.n));
      const st = d.step, n = d.n;
      for (let j = Math.max(0, Math.floor((z0 - d.z0) / st)); j <= Math.min(n - 1, Math.ceil((z1 - d.z0) / st)); j++) for (let i = Math.max(0, Math.floor((x0 - d.x0) / st)); i <= Math.min(n - 1, Math.ceil((x1 - d.x0) / st)); i++) {
        const x = d.x0 + i * st, z = d.z0 + j * st, r = Math.hypot(x - dp.X[0], z - dp.X[1]); if (r > Rm) continue;
        if (endsNear.some(e => Math.hypot(x - e[0], z - e[1]) < 8)) continue; // końce mostów (ten i inne): wysokość wjazdu bez zmian
        let lat = 0; // 1 w pasie drogi / torów, dalej do 0 na 4 m
        for (const o of near) {
          const ex = o.b[0] - o.a[0], ez = o.b[1] - o.a[1], L2 = ex * ex + ez * ez || 1e-9, u = Math.max(0, Math.min(1, ((x - o.a[0]) * ex + (z - o.a[1]) * ez) / L2));
          const e = Math.hypot(o.a[0] + ex * u - x, o.a[1] + ez * u - z) - (o.hw + 2.5), f = e <= 0 ? 1 : Math.max(0, 1 - e / 4); if (f > lat) lat = f; if (lat >= 1) break;
        }
        if (lat <= 0) continue;
        const along = r <= dp.R0 ? 1 : 1 - (r - dp.R0) / (Rm - dp.R0), sm = along * along * (3 - 2 * along);
        const v = dp.d * sm * lat, idx = j * n + i; if (v > D[idx]) D[idx] = v;
      }
    }
  }
  for (const [key, D] of depth) { const d = T.dem.get(key)!; let ch = false; for (let i = 0; i < D.length; i++) if (D[i] > .01 && !Number.isNaN(d.h[i])) { d.h[i] -= D[i]; ch = true; } if (ch) demChanged.add(key); }
  return { chains: chains.size, raised, maxLift: r2(maxLift), dips: dips.length, maxDip: r2(maxDip), demChanged };
}

/**
 * Wczytuje teren miasta, liczy profile i obniżenia, zapisuje zmienione kafle NMT i znacznik `.mosty`
 * (drugie uruchomienie na tym samym terenie pogłębiłoby obniżenia – tools/lib/waterBanks.ts odtwarza teren z oryginału i znacznik usuwa).
 */
export function runBridgeProfiles(root: string, city: string, tiles: Map<string, TileData>, force = false): ReturnType<typeof buildBridgeProfiles> | null {
  const fd = join(root, 'client/public/terrain', city), marker = join(fd, '.mosty');
  if (existsSync(marker) && !force) { console.warn('mosty: teren już ma obniżenia pod mostami (znacznik .mosty) — pomijam; --force, żeby mimo to przeliczyć'); return null; }
  const buf = (f: string) => { const b = gunzipSync(readFileSync(f)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); };
  const terrain = Terrain.parse(buf(join(root, 'client/public/terrain', city + '.bin.gz'))), dem = new Map<string, DemTile>();
  if (existsSync(fd)) for (const f of readdirSync(fd)) if (f.endsWith('.bin.gz')) { const d = DemTile.parse(buf(join(fd, f))); terrain.addFine(d); dem.set(d.tx + '_' + d.ty, d); }
  const s = buildBridgeProfiles(tiles, { ground: (x, z) => terrain.height(x, z), dem, off: d => d.ref - terrain.ref });
  for (const k of s.demChanged) writeFileSync(join(fd, k + '.bin.gz'), gzipSync(Buffer.from(dem.get(k)!.encode())));
  writeFileSync(marker, 'teren obniżony pod mostami przez tools/lib/bridgeProfiles.ts\n');
  return s;
}
