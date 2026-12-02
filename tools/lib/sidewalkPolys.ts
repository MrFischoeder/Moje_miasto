// Chodniki jako jedna płyta na kafel (docs/ZADANIA.md, punkt 43): zamiast osobnych pasów wzdłuż każdej ulicy
// (nakładały się na siebie, wchodziły na jezdnie i torowiska, zostawiały kliny na końcach) liczony jest wielokąt:
//   suma (pasy chodnika po obu stronach ulic + chodniki w łukach narożników skrzyżowań)
//   minus suma (jezdnie, nawierzchnie skrzyżowań z zaokrąglonymi narożnikami, torowiska).
// Wynik przycięty do kafla, bez okruchów; klient rysuje go jako jedną bryłę z krawężnikiem (tileView.ts).
// Mosty i tunele bez zmian (chodnik na pomoście rysowany wzdłuż jezdni).
import pc from 'polygon-clipping';
import { SW_W, type Flat, type TileData, type TileRoad } from '../../shared/src/tiles/types';
import { isVehicleRoad } from '../../shared/src/tiles/build';

type P = [number, number];
type Ring = P[];
const DEF = SW_W;
/** półszerokość torowiska tramwajowego jako płyty [m]: tory w parze (rozstaw ok. 3–3,2 m) bez szpary między podsypkami */
export const TRAM_HW = 1.6;
const isTram = (k: string) => k === 'tram' || k === 'light_rail';
/** okruchy: najmniejsza powierzchnia [m²] i najmniejsza średnia szerokość (2·pole / obwód) [m] */
const MIN_AREA = 1.5, MIN_WIDTH = .45;

const pts = (f: Flat): P[] => { const r: P[] = []; for (let i = 0; i < f.length; i += 2) { const q: P = [f[i], f[i + 1]]; const l = r[r.length - 1]; if (!l || Math.hypot(l[0] - q[0], l[1] - q[1]) > 1e-3) r.push(q); } return r; };
const close = (r: Ring): Ring => [...r, r[0]];
const ringArea = (r: Ring) => { let a = 0; for (let i = 0; i + 1 < r.length; i++) a += r[i][0] * r[i + 1][1] - r[i + 1][0] * r[i][1]; return a / 2; };
/** Przyciąga pierścień do siatki 1/q m, bez powtórzonych punktów (zamknięty). */
const snap = (q: number) => (r: Ring): Ring => {
  const o: Ring = []; for (const p of r) { const s: P = [Math.round(p[0] * q) / q, Math.round(p[1] * q) / q], l = o[o.length - 1]; if (!l || l[0] !== s[0] || l[1] !== s[1]) o.push(s); }
  if (o.length > 1 && o[0][0] === o[o.length - 1][0] && o[0][1] === o[o.length - 1][1]) o.pop();
  return o.length >= 3 && Math.abs(ringArea([...o, o[0]])) > 1e-4 ? [...o, o[0]] : [];
};

/** Pas wzdłuż łamanej między przesunięciami s0 i s1 (w wierzchołkach, w lewo dodatnie), z wycinkami na załamaniach (bez szpar). */
export function band(p: P[], s0: number[], s1: number[]): Ring[] {
  const out: Ring[] = [], nr: P[] = [];
  for (let i = 0; i + 1 < p.length; i++) { const dx = p[i + 1][0] - p[i][0], dz = p[i + 1][1] - p[i][1], L = Math.hypot(dx, dz) || 1; nr.push([-dz / L, dx / L]); }
  const at = (q: P, n: P, s: number): P => [q[0] + n[0] * s, q[1] + n[1] * s];
  for (let i = 0; i + 1 < p.length; i++) {
    if (Math.abs(s1[i] - s0[i]) < .05 && Math.abs(s1[i + 1] - s0[i + 1]) < .05) continue;
    out.push(close([at(p[i], nr[i], s0[i]), at(p[i + 1], nr[i], s0[i + 1]), at(p[i + 1], nr[i], s1[i + 1]), at(p[i], nr[i], s1[i])]));
  }
  // załamania: wycinek pierścienia między normalnymi sąsiednich odcinków (krótszą drogą)
  for (let i = 1; i + 1 < p.length; i++) {
    if (Math.abs(s1[i] - s0[i]) < .05) continue;
    const a0 = Math.atan2(nr[i - 1][1], nr[i - 1][0]); let da = Math.atan2(nr[i][1], nr[i][0]) - a0;
    while (da > Math.PI) da -= 2 * Math.PI; while (da < -Math.PI) da += 2 * Math.PI; if (Math.abs(da) < .02) continue;
    const N = Math.max(1, Math.ceil(Math.abs(da) / .3)), A: P[] = [], B: P[] = [];
    for (let k = 0; k <= N; k++) { const an = a0 + da * k / N, n: P = [Math.cos(an), Math.sin(an)]; A.push(at(p[i], n, s0[i])); B.push(at(p[i], n, s1[i])); }
    out.push(close([...A, ...B.reverse()]));
  }
  return out;
}

/** Półszerokość jezdni w wierzchołkach (płynne zwężenie wa / wb na ok. 30 m od końców, jak u klienta). */
export function halfWidths(r: TileRoad, p: P[]): number[] {
  const arc = [0]; for (let i = 1; i < p.length; i++) arc.push(arc[i - 1] + Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]));
  if (r.wa == null && r.wb == null) return p.map(() => r.w / 2);
  const L = arc[arc.length - 1], T = Math.min(30, L / 2.2), sm = (x: number) => x * x * (3 - 2 * x);
  return arc.map(s => { let w = r.w; if (r.wa != null && s < T) w = r.wa + (r.w - r.wa) * sm(s / T); if (r.wb != null && s > L - T) w = r.wb + (w - r.wb) * sm((L - s) / T); return w / 2; });
}

/** Kształty dodawane (chodniki) i odejmowane (jezdnie, skrzyżowania, torowiska) wokół kafla. */
function shapes(near: TileData[]): { add: Ring[]; sub: Ring[] } {
  const add: Ring[] = [], sub: Ring[] = [], seenR = new Set<string>(), seenL = new Set<string>(), seenJ = new Set<number>();
  for (const t of near) {
    for (const r of t.r) {
      if (!isVehicleRoad(r.k) || r.br || r.tu) continue;
      const key = r.id + ':' + r.p.slice(0, 4).join(','); if (seenR.has(key)) continue; seenR.add(key);
      const p = pts(r.p); if (p.length < 2) continue;
      const H = halfWidths(r, p);
      // jezdnia (z lekkim zapasem pod krawężnik)
      sub.push(...band(p, H.map(h => -h - .05), H.map(h => h + .05)));
      if (!r.sw || r.bp) continue;
      for (const sd of [-1, 1]) {
        const k = sd < 0 ? 0 : 1; if (!(r.sw & (k + 1))) continue;
        const sv = r.swV?.[k], W = sv && sv.length === p.length ? sv : p.map(() => r.swW?.[k] ?? DEF);
        add.push(...band(p, H.map(h => sd * h), H.map((h, i) => sd * (h + W[i]))));
      }
    }
    for (const J of t.jx ?? []) {
      if (!J.sh || seenJ.has(J.id)) continue; seenJ.add(J.id);
      const poly = pts(J.sh.p); if (poly.length >= 3) sub.push(close(poly));
      const c = J.sh.c;
      for (let i = 0; i + 7 < c.length; i += 8) {
        const P0: P = [c[i], c[i + 1]], O: P = [c[i + 2], c[i + 3]], R = c[i + 4], a0 = c[i + 5], da = c[i + 6], sw = c[i + 7], N = 8, arc: P[] = [], inn: P[] = [];
        for (let k = 0; k <= N; k++) { const an = a0 + da * k / N; arc.push([O[0] + Math.cos(an) * R, O[1] + Math.sin(an) * R]); inn.push([O[0] + Math.cos(an) * Math.max(0, R - sw), O[1] + Math.sin(an) * Math.max(0, R - sw)]); }
        sub.push(close([P0, ...arc])); // zaokrąglony narożnik jezdni
        if (sw > 0) add.push(close([...arc, ...inn.reverse()])); // chodnik wzdłuż łuku krawężnika
      }
    }
    for (const l of t.l) {
      if (l.br) continue;
      const key = l.id + ':' + l.p.slice(0, 4).join(','); if (seenL.has(key)) continue; seenL.add(key);
      const p = pts(l.p); if (p.length < 2) continue;
      const bw = (isTram(l.k) ? TRAM_HW : 1.6) + .1;
      sub.push(...band(p, p.map(() => -bw), p.map(() => bw)));
    }
  }
  return { add, sub };
}

const ringLen = (r: Ring) => { let s = 0; for (let i = 0; i + 1 < r.length; i++) s += Math.hypot(r[i + 1][0] - r[i][0], r[i + 1][1] - r[i][1]); return s; };
const flat = (r: Ring): Flat => { const f: number[] = []; for (let i = 0; i + 1 < r.length; i++) f.push(Math.round(r[i][0] * 100) / 100, Math.round(r[i][1] * 100) / 100); return f; };

/** Suma A minus suma S, przycięta do kafla, bez okruchów: [obrys, dziury...] jako płaskie [x, z, ...]. */
function clipTile(t: TileData, add: Ring[], sub: Ring[]): Flat[][] {
  if (!add.length) return [];
  const x0 = t.x * t.size, z0 = t.y * t.size, M = 30;
  const inBox = (r: Ring) => r.some(q => q[0] > x0 - M && q[0] < x0 + t.size + M && q[1] > z0 - M && q[1] < z0 + t.size + M);
  const A = add.filter(inBox), S = sub.filter(inBox);
  if (!A.length) return [];
  const box: Ring = [[x0, z0], [x0 + t.size, z0], [x0 + t.size, z0 + t.size], [x0, z0 + t.size], [x0, z0]];
  let mp: pc.MultiPolygon | null = null;
  // przyciąganie do siatki 2^-k m (polygon-clipping gubi się na prawie pokrywających się punktach); przy błędzie siatka grubsza
  for (const q of [128, 32, 8]) {
    const snapP = (poly: pc.Polygon): pc.Polygon => poly.map(snap(q)).filter(r => r.length >= 4);
    const sA = A.map(r => snapP([r])).filter(p => p.length), sS = S.map(r => snapP([r])).filter(p => p.length);
    if (!sA.length) return [];
    try {
      const U = pc.union(sA[0], ...sA.slice(1)).map(snapP).filter(p => p.length);
      const D = sS.length ? pc.difference(U, ...sS).map(snapP).filter(p => p.length) : U;
      mp = pc.intersection(D, [box]); break;
    } catch (e) { if (process.env.SWP_DEBUG) console.error(String(e).slice(0, 200)); }
  }
  if (!mp) return [];
  mp = smooth(mp, box);
  const out: Flat[][] = [];
  for (const poly of mp) {
    const a = Math.abs(ringArea(poly[0])) - poly.slice(1).reduce((s, h) => s + Math.abs(ringArea(h)), 0);
    if (a < MIN_AREA || 2 * a / ringLen(poly[0]) < MIN_WIDTH) continue;
    out.push(poly.filter((h, k) => !k || Math.abs(ringArea(h)) > .3).map(flat));
  }
  return out;
}

/** Usuwanie igieł i wąskich szczelin z płyty chodnika. Pasy chodnika przecinające inną ulicę pod małym kątem zostawiają kliny
 *  wchodzące w jezdnię (i odwrotnie: kliny asfaltu w chodniku), a krótkie odcinki ulic – wąskie paski i szczeliny. Na samym
 *  obrysie (bez dużych operacji na wielokątach, które w polygon-clipping bywają zawodne):
 *  - wierzchołek o kącie między krawędziami < SPIKE_A ścinany tam, gdzie klin ma SPIKE_W szerokości (krótszy klin – cały);
 *  - krawędź krótsza niż SLOT_W z zawróceniem po obu stronach (wąski pasek albo szczelina) – usuwana;
 *  - krawędzie krótsze niż 5 cm scalane. Wierzchołki na granicy kafla zostają (płyta ciągnie się w sąsiednim kaflu).
 *  Na końcu porządek (polygon-clipping, bez samoprzecięć); przy błędzie – kształt pierwotny. */
export const SPIKE_A = 35 * Math.PI / 180, SPIKE_W = 1.2, SLOT_W = .8;
export const smoothStat = { cut: 0, slots: 0, fail: 0 };
function deneedle(r: Ring, box: Ring): Ring {
  const [x0, z0] = box[0], [x1, z1] = box[2], onB = (q: P) => Math.abs(q[0] - x0) < .02 || Math.abs(q[0] - x1) < .02 || Math.abs(q[1] - z0) < .02 || Math.abs(q[1] - z1) < .02;
  let p = r.slice(0, -1);
  for (let pass = 0; pass < 6 && p.length >= 3; pass++) {
    let changed = false;
    // krótkie krawędzie
    const m: P[] = []; for (const q of p) { const l = m[m.length - 1]; if (!l || Math.hypot(l[0] - q[0], l[1] - q[1]) > .05) m.push(q); }
    if (m.length > 1 && Math.hypot(m[0][0] - m[m.length - 1][0], m[0][1] - m[m.length - 1][1]) <= .05) m.pop();
    p = m; if (p.length < 3) break;
    // szczeliny i paski: krótka krawędź B→C, przed nią i za nią krawędzie w przeciwnych kierunkach (zawrócenie)
    for (let i = 0; i < p.length && p.length > 4; i++) {
      const A = p[(i - 1 + p.length) % p.length], B = p[i], C = p[(i + 1) % p.length], D = p[(i + 2) % p.length];
      const L = Math.hypot(C[0] - B[0], C[1] - B[1]); if (L >= SLOT_W || onB(B) || onB(C)) continue;
      const u = [B[0] - A[0], B[1] - A[1]], v = [D[0] - C[0], D[1] - C[1]], lu = Math.hypot(u[0], u[1]), lv = Math.hypot(v[0], v[1]);
      if (lu < L || lv < L || (u[0] * v[0] + u[1] * v[1]) / lu / lv > -.9) continue;
      // zostaje krótsza ściana: koniec dłuższej przesunięty na poziom krótszej
      if (lu <= lv) { const k = lu / lv; p[(i + 2) % p.length] = [C[0] + v[0] * k, C[1] + v[1] * k]; } else { const k = lv / lu; p[(i - 1 + p.length) % p.length] = [B[0] - u[0] * k, B[1] - u[1] * k]; }
      p.splice(i, 1); if (i < p.length) p.splice(i, 1); else p.splice(0, 1);
      smoothStat.slots++; changed = true; break;
    }
    // kliny
    const o: P[] = [];
    for (let i = 0; i < p.length; i++) {
      const A = p[(i - 1 + p.length) % p.length], B = p[i], C = p[(i + 1) % p.length];
      const u: P = [A[0] - B[0], A[1] - B[1]], v: P = [C[0] - B[0], C[1] - B[1]], lu = Math.hypot(u[0], u[1]), lv = Math.hypot(v[0], v[1]);
      const ang = Math.acos(Math.max(-1, Math.min(1, (u[0] * v[0] + u[1] * v[1]) / (lu * lv || 1))));
      if (ang >= SPIKE_A || onB(B) || lu < 1e-3 || lv < 1e-3) { o.push(B); continue; }
      const d = SPIKE_W / (2 * Math.sin(Math.max(ang, 1e-4) / 2)); smoothStat.cut++; changed = true;
      if (d >= lu * .95 && d >= lv * .95) continue; // cały klin węższy niż SPIKE_W: wierzchołek usunięty
      const du = Math.min(d, lu * .95), dv = Math.min(d, lv * .95);
      o.push([B[0] + u[0] / lu * du, B[1] + u[1] / lu * du], [B[0] + v[0] / lv * dv, B[1] + v[1] / lv * dv]);
    }
    p = o;
    if (!changed) break;
  }
  return p.length >= 3 ? close(p) : [];
}
export function smooth(mp: pc.MultiPolygon, box: Ring): pc.MultiPolygon {
  const out: pc.MultiPolygon = [];
  for (const poly of mp) {
    const rings = (poly as Ring[]).map(r => deneedle(r, box)), outer = rings[0];
    if (!outer || outer.length < 4) continue;
    const cand: pc.Polygon = [outer, ...rings.slice(1).filter(h => h.length >= 4)];
    let done: pc.MultiPolygon | null = null;
    for (const q of [128, 32, 8]) { try { const sp = cand.map(snap(q)).filter(r => r.length >= 4); if (sp.length && sp[0].length >= 4) { done = pc.union(sp); break; } } catch { /* grubsza siatka */ } }
    if (done) out.push(...done); else { smoothStat.fail++; out.push(poly); }
  }
  return out;
}

/** Wielokąty chodnika jednego kafla. */
export function sidewalkPolys(t: TileData, near: TileData[]): Flat[][] { const { add, sub } = shapes(near); return clipTile(t, add, sub); }

/** Torowiska tramwajowe jednego kafla jako jedna płyta (bez nakładania na rozjazdach, bez szpar między torami w parze); poza mostami. */
export function tramBedPolys(t: TileData, near: TileData[]): Flat[][] {
  const add: Ring[] = [], seen = new Set<string>();
  for (const q of near) for (const l of q.l) {
    if (l.br || !isTram(l.k)) continue;
    const key = l.id + ':' + l.p.slice(0, 4).join(','); if (seen.has(key)) continue; seen.add(key);
    const p = pts(l.p); if (p.length >= 2) add.push(...band(p, p.map(() => -TRAM_HW), p.map(() => TRAM_HW)));
  }
  return clipTile(t, add, []);
}

/** Przelicza t.swp (chodniki) i t.tbp (torowiska tramwajowe) we wszystkich kaflach. */
export function buildSidewalkPolys(tiles: Map<string, TileData>): { tiles: number; polys: number; area: number; tram: number } {
  let n = 0, polys = 0, area = 0, tram = 0;
  for (const t of tiles.values()) {
    const near: TileData[] = []; for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) { const q = tiles.get(`${t.x + i}_${t.y + j}`); if (q) near.push(q); }
    const sp = sidewalkPolys(t, near);
    if (sp.length) { t.swp = sp; n++; polys += sp.length; for (const poly of sp) area += Math.abs(ringArea(close(pts(poly[0])))); } else delete t.swp;
    const tb = tramBedPolys(t, near);
    if (tb.length) { t.tbp = tb; tram += tb.length; } else delete t.tbp;
  }
  return { tiles: n, polys, area: Math.round(area), tram };
}
