// Kształt nawierzchni skrzyżowań (docs/ZADANIA.md, punkt 19): po wszystkich zmianach dróg (dojazdy, ślepe końce,
// chodniki) dla każdego skrzyżowania z tools/lib/intersections.ts liczymy:
//  - pełną listę wlotów: każda jezdnia wychodząca z grupy węzłów skrzyżowania (także wyloty ulic jednokierunkowych
//    i obie jezdnie ulic dwujezdniowych – w J.a są tylko wjazdy), z szerokością i chodnikami po obu stronach;
//  - „wylot” każdego wlotu: odległość od węzła, za którą krawędzie jezdni nie leżą już na innych wlotach;
//  - wielokąt asfaltu: otoczka wypukła krawędzi wszystkich wylotów (jedna nawierzchnia, gra przycina do niej jezdnie);
//  - narożniki między sąsiednimi wlotami: zaokrąglony krawężnik (łuk), asfalt dociągnięty do łuku i chodnik wzdłuż łuku.
// Wynik w TileJunction.sh (shared/src/tiles/types.ts), rysuje client/src/world/tiles/tileView.ts.
import { LANE_W } from '../../shared/src/tiles/build';
import { SW_W, type TileData, type TileJunction, type TileRoad } from '../../shared/src/tiles/types';

type XZ = [number, number];
/** promień łuku krawężnika w narożniku [m], największa odległość wylotu od środka [m] */
export const CORNER_R = 4.5; const MAX_R = 32, BIG_R = 26;

interface Leg { m: XZ; u: XZ; hw: number; swL: number; swR: number; road: number; a?: XZ }
/** łącznik wewnątrz skrzyżowania (między jego węzłami): odcinek a + u*t, t w [0, L] */
interface Link { a: XZ; u: XZ; L: number; hw: number; swL: number; swR: number }

const r2 = (v: number) => Math.round(v * 100) / 100;
const cross = (o: XZ, a: XZ, b: XZ) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
function hull(pts: XZ[]): XZ[] {
  const p = pts.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]); if (p.length < 3) return p;
  const lo: XZ[] = [], up: XZ[] = [];
  for (const q of p) { while (lo.length >= 2 && cross(lo[lo.length - 2], lo[lo.length - 1], q) <= 0) lo.pop(); lo.push(q); }
  for (const q of p.slice().reverse()) { while (up.length >= 2 && cross(up[up.length - 2], up[up.length - 1], q) <= 0) up.pop(); up.push(q); }
  return lo.slice(0, -1).concat(up.slice(0, -1));
}

export function buildJunctionShapes(tiles: Map<string, TileData>): { shaped: number; skipped: Record<string, number>; corners: number } {
  // węzły i drogi przy węzłach (drogi pocięte na kafle: ten sam id w kilku kaflach)
  const roadsAt = new Map<number, { r: TileRoad; vi: number; ji: number }[]>(), junctions = new Map<number, TileJunction>();
  for (const t of tiles.values()) {
    for (const J of t.jx ?? []) junctions.set(J.id, J);
    for (const r of t.r) {
      if (!LANE_W[r.k] || r.tu) continue;
      for (let i = 0; i + 1 < r.j.length; i += 2) { const id = r.j[i + 1]; let l = roadsAt.get(id); if (!l) roadsAt.set(id, l = []); l.push({ r, vi: r.j[i], ji: i }); }
    }
  }
  const skipped: Record<string, number> = {}, DBG = new Set((process.env.JDBG ?? '').split(',').filter(Boolean).map(Number));
  let cur = 0; const skip = (why: string) => { skipped[why] = (skipped[why] ?? 0) + 1; if (DBG.has(cur)) console.log('skrzyżowanie', cur, 'pominięte:', why); };
  const shapes = new Map<number, NonNullable<TileJunction['sh']>>(); let corners = 0;
  for (const J of junctions.values()) {
    cur = J.id; const set = new Set(J.n), legs: Leg[] = [], links: Link[] = []; let bridge = false;
    for (const id of J.n) for (const { r, vi, ji } of roadsAt.get(id) ?? []) {
      if (r.br) bridge = true;
      const P = r.p, nv = P.length / 2;
      for (const dir of [1, -1]) {
        if (vi + dir < 0 || vi + dir >= nv) continue;
        // sąsiedni węzeł grafu w tym kierunku: w skrzyżowaniu i blisko = łącznik wewnętrzny
        const nj = ji + dir * 2;
        const hwAt = (vi === 0 && r.wa != null ? r.wa : vi === nv - 1 && r.wb != null ? r.wb : r.w) / 2;
        const sw0 = r.sw ?? 0, wd = (s: 0 | 1) => !(sw0 & (s ? 2 : 1)) ? 0 : r.swV?.[s]?.[vi] ?? r.swW?.[s] ?? SW_W;
        if (nj >= 0 && nj + 1 < r.j.length && set.has(r.j[nj + 1])) { // łącznik między węzłami tego samego skrzyżowania (do narożników)
          const bv = r.j[nj], bx = P[2 * bv] - P[2 * vi], bz = P[2 * bv + 1] - P[2 * vi + 1], L = Math.hypot(bx, bz);
          if (dir === 1 && L > .5) links.push({ a: [P[2 * vi], P[2 * vi + 1]], u: [bx / L, bz / L], L, hw: hwAt, swL: wd(1), swR: wd(0) });
          continue;
        }
        // kierunek: punkt ok. 8 m od węzła wzdłuż jezdni
        const ax = P[2 * vi], az = P[2 * vi + 1]; let v = vi, acc = 0, ex = ax, ez = az;
        while (v + dir >= 0 && v + dir < nv && acc < 8) { const bx = P[2 * (v + dir)], bz = P[2 * (v + dir) + 1], d = Math.hypot(bx - ex, bz - ez); if (acc + d >= 8) { const k = (8 - acc) / d; ex += (bx - ex) * k; ez += (bz - ez) * k; acc = 8; break; } acc += d; ex = bx; ez = bz; v += dir; }
        const L = Math.hypot(ex - ax, ez - az); if (L < .5) continue;
        const u: XZ = [(ex - ax) / L, (ez - az) / L];
        // w głąb dużego skrzyżowania (np. łącznik do węzła spoza grupy po drugiej stronie): to nie wlot
        const dc = Math.hypot(J.c[0] - ax, J.c[1] - az); if (dc > 6 && ((J.c[0] - ax) * u[0] + (J.c[1] - az) * u[1]) / dc > .5) continue;
        const hw = (vi === 0 && r.wa != null ? r.wa : vi === nv - 1 && r.wb != null ? r.wb : r.w) / 2;
        // chodniki: bit 1 po stronie -n kierunku drogi (n = (-dz, dx)); wzdłuż wlotu: lewa = (-u.z, u.x)
        const sw = r.sw ?? 0, width = (s: 0 | 1) => !(sw & (s ? 2 : 1)) ? 0 : r.swV?.[s]?.[vi] ?? r.swW?.[s] ?? SW_W;
        const s1 = width(0), s2 = width(1);
        legs.push({ m: [ax, az], a: [ax, az], u, hw, swL: dir === 1 ? s2 : s1, swR: dir === 1 ? s1 : s2, road: r.id });
      }
    }
    if (DBG.has(cur)) console.log('wloty', J.id, legs.map(l => [l.road, l.m.map(Math.round), Math.round(Math.atan2(l.u[1], l.u[0]) * 57), l.hw]));
    if (DBG.has(cur)) console.log('łączniki', links.map(k => [k.a.map(Math.round), Math.round(Math.atan2(k.u[1], k.u[0]) * 57), Math.round(k.L)]));
    if (bridge) { skip('most'); continue; }
    // ten sam wlot z dwóch kawałków drogi (granica kafli): jeden
    const uniq: Leg[] = []; for (const l of legs) if (!uniq.some(q => Math.hypot(q.m[0] - l.m[0], q.m[1] - l.m[1]) < .3 && q.u[0] * l.u[0] + q.u[1] * l.u[1] > .996)) uniq.push(l);
    if (uniq.length < 3) { skip('mniej niż 3 wloty'); continue; }
    // wylot: najmniejsze t, przy którym obie krawędzie wlotu leżą poza pasami innych wlotów (promień od węzła)
    const onLeg = (q: XZ, o: Leg) => { const dx = q[0] - o.m[0], dz = q[1] - o.m[1], s = dx * o.u[0] + dz * o.u[1]; return s > -.2 && Math.abs(dx * -o.u[1] + dz * o.u[0]) < o.hw + .3; };
    const onLink = (q: XZ, k: Link) => { const dx = q[0] - k.a[0], dz = q[1] - k.a[1], s = dx * k.u[0] + dz * k.u[1]; return s > -.2 && s < k.L + .2 && Math.abs(dx * -k.u[1] + dz * k.u[0]) < k.hw + .3; };
    let bad = false; const ts: number[] = [];
    for (const l of uniq) {
      const nl: XZ = [-l.u[1], l.u[0]]; let t = 0;
      for (; t <= MAX_R; t += .25) {
        const c: XZ = [l.m[0] + l.u[0] * t, l.m[1] + l.u[1] * t], e1: XZ = [c[0] + nl[0] * l.hw, c[1] + nl[1] * l.hw], e2: XZ = [c[0] - nl[0] * l.hw, c[1] - nl[1] * l.hw];
        if (!uniq.some(o => o !== l && (onLeg(e1, o) || onLeg(e2, o))) && !links.some(k => onLink(e1, k) || onLink(e2, k))) break;
      }
      if (t > MAX_R) { bad = true; break; }
      ts.push(t + .3);
    }
    if (!bad) uniq.forEach((l, i) => { l.m = [l.m[0] + l.u[0] * ts[i], l.m[1] + l.u[1] * ts[i]]; }); // przesunięcie po policzeniu wszystkich (pasy liczone od węzłów)
    if (bad) { skip('wylot za daleko'); continue; }
    const edge = (l: Leg, s: number): XZ => [l.m[0] - l.u[1] * l.hw * s, l.m[1] + l.u[0] * l.hw * s]; // s = 1 lewa, -1 prawa
    const H = hull(uniq.flatMap(l => [edge(l, 1), edge(l, -1)]));
    if (H.length < 3) { skip('zdegenerowany'); continue; }
    const cx = H.reduce((s, q) => s + q[0], 0) / H.length, cz = H.reduce((s, q) => s + q[1], 0) / H.length;
    // duży węzeł (wysepki, torowiska w środku): bez wspólnego asfaltu (obrys tylko do usunięcia chodników w środku), narożniki
    const big = H.some(q => Math.hypot(q[0] - cx, q[1] - cz) > BIG_R); if (big) skip('duży – tylko narożniki');
    // narożniki: dla każdej strony wlotu pierwszy krawężnik innej jezdni (wlot albo łącznik wewnątrz skrzyżowania), na który
    // trafia krawężnik wlotu idąc od wylotu w głąb skrzyżowania; w tym miejscu (P) łuk o promieniu CORNER_R
    const C: number[] = [], cand: { a: XZ; u: XZ; hw: number; swL: number; swR: number; t0: number; t1: number; self?: Leg }[] = [
      ...uniq.map(l => ({ a: l.a!, u: l.u, hw: l.hw, swL: l.swL, swR: l.swR, t0: -1, t1: 1e9, self: l })),
      ...links.map(k => ({ a: k.a, u: k.u, hw: k.hw, swL: k.swL, swR: k.swR, t0: -4, t1: k.L + 4 }))];
    for (const A of uniq) for (const sg of [1, -1]) {
      const nA: XZ = [-A.u[1] * sg, A.u[0] * sg], E: XZ = [A.m[0] + nA[0] * A.hw, A.m[1] + nA[1] * A.hw];
      let best: { s: number; P: XZ; r2: XZ; sw: number } | null = null;
      for (const B of cand) for (const sb of [1, -1]) {
        if (B.self === A) continue;
        const nB: XZ = [-B.u[1] * sb, B.u[0] * sb]; if (A.u[0] * nB[0] + A.u[1] * nB[1] < .15) continue; // wlot A wychodzi poza jezdnię B po tej stronie
        const F: XZ = [B.a[0] + nB[0] * B.hw, B.a[1] + nB[1] * B.hw], det = A.u[0] * -B.u[1] - A.u[1] * -B.u[0]; if (Math.abs(det) < .1) continue; // prawie równoległe
        const ox = F[0] - E[0], oz = F[1] - E[1], s = (ox * -B.u[1] - oz * -B.u[0]) / det, t = (A.u[0] * oz - A.u[1] * ox) / det;
        if (s > 1 || s < -25 || t < B.t0 || t > B.t1) continue;
        const d0: XZ = (B.u[0] * nA[0] + B.u[1] * nA[1]) > 0 ? B.u : [-B.u[0], -B.u[1]]; // wzdłuż krawężnika B, od jezdni A
        const swA = sg > 0 ? A.swL : A.swR, swB = sb > 0 ? B.swL : B.swR;
        if (!best || s > best.s) best = { s, P: [E[0] + A.u[0] * s, E[1] + A.u[1] * s], r2: d0, sw: swA > 0 && swB > 0 ? Math.min(swA, swB) : 0 };
      }
      if (!best) continue;
      const P = best.P, r2v = best.r2, cosT = A.u[0] * r2v[0] + A.u[1] * r2v[1], th = Math.acos(Math.max(-1, Math.min(1, cosT)));
      if (DBG.has(cur)) console.log('narożnik', A.road, sg, 's', best.s.toFixed(1), 'kąt', Math.round(th * 57));
      if (th < .35 || th > 2.8) continue;
      if (C.some((_, i) => i % 8 === 0 && Math.hypot(C[i] - P[0], C[i + 1] - P[1]) < .6)) continue; // ten sam narożnik z drugiego wlotu
      const R = CORNER_R, bx = A.u[0] + r2v[0], bz = A.u[1] + r2v[1], bl = Math.hypot(bx, bz); if (bl < 1e-6) continue;
      const O: XZ = [P[0] + bx / bl * R / Math.sin(th / 2), P[1] + bz / bl * R / Math.sin(th / 2)], k = R / Math.tan(th / 2);
      const TA: XZ = [P[0] + A.u[0] * k, P[1] + A.u[1] * k], TB: XZ = [P[0] + r2v[0] * k, P[1] + r2v[1] * k];
      if (Math.hypot(TA[0] - cx, TA[1] - cz) > MAX_R + 14 || Math.hypot(TB[0] - cx, TB[1] - cz) > MAX_R + 14) continue;
      const a0 = Math.atan2(TA[1] - O[1], TA[0] - O[0]); let da = Math.atan2(TB[1] - O[1], TB[0] - O[0]) - a0; while (da > Math.PI) da -= Math.PI * 2; while (da < -Math.PI) da += Math.PI * 2;
      C.push(r2(P[0]), r2(P[1]), r2(O[0]), r2(O[1]), R, Math.round(a0 * 1000) / 1000, Math.round(da * 1000) / 1000, r2(Math.min(best.sw, R - .3))); corners++;
    }
    if (big && !C.length) continue;
    shapes.set(J.id, { p: H.flatMap(q => [r2(q[0]), r2(q[1])]), c: C, ...(big ? { b: 1 as const } : {}) });
  }
  for (const t of tiles.values()) for (const J of t.jx ?? []) { const sh = shapes.get(J.id); if (sh) J.sh = sh; else delete J.sh; }
  return { shaped: shapes.size, skipped, corners };
}
