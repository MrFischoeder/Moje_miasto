// Uproszczenie sieci ulic pod grę (przed całą resztą potoku, zaraz po scaleniu jezdni dwujezdniowych): mapa ma wyglądać
// jak Wrocław, ale ulice mają być czytelne i przejezdne – bez ostrych klinów i ciasnych zwężeń, z których potem robią
// się igły chodnika w jezdni. Trzy kroki, każdy przesuwa wierzchołki najwyżej o SIMPLIFY.maxShift m:
//   1. bliskie skrzyżowania (połączone krótkim łącznikiem) → jedno skrzyżowanie w środku; łącznik znika,
//   2. ostry wlot (kąt między wylotami < SIMPLIFY.acute) → końcówka bocznej ulicy obrócona wokół skrzyżowania,
//      żeby wchodziła pod większym kątem (dalej płynnie wraca na swój przebieg),
//   3. ostre załamania jezdni poza węzłami → ścięte (dwa wierzchołki zamiast jednego).
// Nie ruszamy: ulic z torami tramwajowymi (w osi albo obok), mostów, tuneli, bram, granic kafli (węzły na granicy) ani
// autostrad / dróg ekspresowych (wjazdy pod ostrym kątem są tam prawdziwe). Pozostałe drogi (chodniki, ścieżki) przypięte
// w przesuniętym węźle idą za nim; przejścia, sygnalizacja, przystanki i znaki przy przesuniętej jezdni – na nową oś.
import { LANE_W } from '../../shared/src/tiles/build';
import type { RoadClass, TileData, TileRoad } from '../../shared/src/tiles/types';

type XZ = [number, number];
export const SIMPLIFY = {
  /** największe przesunięcie wierzchołka [m] */
  maxShift: 5,
  /** łącznik krótszy niż tyle [m] (po drodze) i węzły bliżej niż mergeD [m] → jedno skrzyżowanie */
  mergeL: 12, mergeD: 10,
  /** ostry wlot: kąt między sąsiednimi wylotami poniżej acute [rad] rozchylany do target [rad] */
  acute: 35 * Math.PI / 180, target: 55 * Math.PI / 180,
  /** obrót wlotu: pełny do s1 [m] od skrzyżowania, potem płynnie do zera w s2 [m] (nie dalej niż do następnego węzła) */
  s1: 8, s2: 24,
  /** załamanie: kąt wewnętrzny poniżej kink [rad] (poza węzłami) → ścięcie */
  kink: 120 * Math.PI / 180,
  /** jezdnia bliżej toru tramwajowego niż połowa szerokości + tramR [m] → ulica tramwajowa (bez zmian) */
  tramR: 3,
};
/** Ranga klasy drogi (boczna ulica = niższa ranga obraca się przy ostrym wlocie). */
const RANK: Partial<Record<RoadClass, number>> = { motorway: 6, trunk: 5, primary: 4, secondary: 3, tertiary: 2, residential: 1, living: 0, service: 0 };
const NO_TOUCH = new Set<RoadClass>(['motorway', 'trunk']);

interface Piece { t: TileData; r: TileRoad; pts: XZ[]; mv: number[]; veh: boolean; fixed: boolean }
interface Arm { q: Piece; id: number; dir: 1 | -1; ang: number; span: number }
/** indeks wierzchołka węzła wylotu (aktualny – wstawione wierzchołki przesuwają indeksy) */
const armV = (a: Arm) => { const J = a.q.r.j; for (let i = 1; i < J.length; i += 2) if (J[i] === a.id) return J[i - 1]; return -1; };
interface Node { id: number; x: number; z: number; arms: Arm[]; fixed: boolean; border: boolean }

const r1 = (v: number) => Math.round(v * 10) / 10;
const dist = (a: XZ, b: XZ) => Math.hypot(a[0] - b[0], a[1] - b[1]);
/** kąt od a do b przeciwnie do wskazówek zegara, (0, 2π] */
const ccw = (a: number, b: number) => { const d = ((b - a) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI); return d || 2 * Math.PI; };
const wrap = (a: number) => { while (a <= -Math.PI) a += 2 * Math.PI; while (a > Math.PI) a -= 2 * Math.PI; return a; };

export interface StreetStats { merged: number; links: number; inlets: number; kinks: number; moved: number; maxShift: number; nodesMoved: number; tram: number; inletSkip: Record<string, number> }

/** Kroki 2 i 3 (obracanie ostrych wlotów, ścinanie załamań) przesuwają ulice względem mapy – od 03.12.2026 domyślnie
 *  wyłączone (ulice według mapy); zostaje tylko scalanie bliskich skrzyżowań. */
export const STREET_STEPS = { inlets: false, kinks: false };
export function simplifyStreets(tiles: Map<string, TileData>, steps = STREET_STEPS): StreetStats {
  const st: StreetStats = { merged: 0, links: 0, inlets: 0, kinks: 0, moved: 0, maxShift: 0, nodesMoved: 0, tram: 0, inletSkip: {} };
  // --- tory tramwajowe: siatka odcinków ---
  const C = 40, rail = new Map<string, [XZ, XZ][]>();
  for (const t of tiles.values()) for (const l of t.l) {
    if (l.k !== 'tram' && l.k !== 'light_rail') continue;
    for (let i = 0; i + 3 < l.p.length; i += 2) {
      const a: XZ = [l.p[i], l.p[i + 1]], b: XZ = [l.p[i + 2], l.p[i + 3]];
      for (let cx = Math.floor(Math.min(a[0], b[0]) / C); cx <= Math.floor(Math.max(a[0], b[0]) / C); cx++) for (let cz = Math.floor(Math.min(a[1], b[1]) / C); cz <= Math.floor(Math.max(a[1], b[1]) / C); cz++) {
        const k = cx + ',' + cz; let q = rail.get(k); if (!q) rail.set(k, q = []); q.push([a, b]);
      }
    }
  }
  /** tor bliżej niż R od punktu p i równoległy do kierunku (ux, uz) */
  const alongRail = (p: XZ, R: number, ux: number, uz: number) => {
    for (let cx = Math.floor((p[0] - R) / C); cx <= Math.floor((p[0] + R) / C); cx++) for (let cz = Math.floor((p[1] - R) / C); cz <= Math.floor((p[1] + R) / C); cz++)
      for (const [a, b] of rail.get(cx + ',' + cz) ?? []) {
        if (segDist(p, a, b) >= R) continue;
        const L = dist(a, b); if (L > .1 && Math.abs(((b[0] - a[0]) * ux + (b[1] - a[1]) * uz) / L) > .85) return true;
      }
    return false;
  };
  // --- kawałki dróg; ulice tramwajowe (całe id) nieruchome ---
  const pieces: Piece[] = [], tramIds = new Set<number>();
  for (const t of tiles.values()) for (const r of t.r) {
    const pts: XZ[] = []; for (let i = 0; i < r.p.length; i += 2) pts.push([r.p[i], r.p[i + 1]]);
    const veh = !!LANE_W[r.k];
    pieces.push({ t, r, pts, mv: pts.map(() => 0), veh, fixed: !!(r.br || r.tu || r.bp) || (veh && NO_TOUCH.has(r.k)) });
    if (veh && !tramIds.has(r.id)) {
      // tory wzdłuż ulicy (nie tylko przecinające ją): co najmniej 25 m albo połowa długości kawałka
      const R = r.w / 2 + SIMPLIFY.tramR; let on = 0, tot = 0;
      for (let i = 0; i + 1 < pts.length; i++) { const L = dist(pts[i], pts[i + 1]), n = Math.max(1, Math.ceil(L / 5)); if (L < .1) continue;
        const ux = (pts[i + 1][0] - pts[i][0]) / L, uz = (pts[i + 1][1] - pts[i][1]) / L;
        for (let s = 0; s < n; s++) { const u = (s + .5) / n; tot += L / n; if (alongRail([pts[i][0] + (pts[i + 1][0] - pts[i][0]) * u, pts[i][1] + (pts[i + 1][1] - pts[i][1]) * u], R, ux, uz)) on += L / n; } }
      if (on >= Math.min(25, tot * .5)) tramIds.add(r.id);
    }
  }
  for (const q of pieces) if (tramIds.has(q.r.id)) q.fixed = true;
  st.tram = tramIds.size;

  // --- węzły i wyloty (z aktualnej geometrii) ---
  const buildNodes = () => {
    const nodes = new Map<number, Node>(), seenIn = new Map<number, Set<TileData>>();
    for (const q of pieces) {
      const J = q.r.j;
      for (let i = 0; i < J.length; i += 2) {
        const v = J[i], id = J[i + 1], p = q.pts[v]; if (!p) continue;
        let N = nodes.get(id); if (!N) nodes.set(id, N = { id, x: p[0], z: p[1], arms: [], fixed: false, border: false });
        let ts = seenIn.get(id); if (!ts) seenIn.set(id, ts = new Set()); ts.add(q.t);
        if (q.fixed) N.fixed = true;
        if (!q.veh) continue;
        for (const dir of [-1, 1] as const) {
          const w = v + dir; if (w < 0 || w >= q.pts.length) continue;
          // długość wylotu do następnego węzła
          const nj = dir > 0 ? J[i + 2] : J[i - 2]; let span = 0;
          for (let k = v; k !== (nj ?? (dir > 0 ? q.pts.length - 1 : 0)); k += dir) span += dist(q.pts[k], q.pts[k + dir]);
          q.pts[w] && N.arms.push({ q, id, dir, ang: Math.atan2(q.pts[w][1] - p[1], q.pts[w][0] - p[0]), span });
        }
      }
    }
    // węzeł na granicy kafli (w więcej niż jednym kaflu) – nieruchomy
    for (const [id, ts] of seenIn) if (ts.size > 1) { const N = nodes.get(id)!; N.border = true; N.fixed = true; }
    return nodes;
  };

  // --- 1. bliskie skrzyżowania ---
  {
    const nodes = buildNodes();
    const isJn = (N: Node) => N.arms.length >= 3;
    const par = new Map<number, number>(), find = (x: number): number => { while (par.has(x) && par.get(x) !== x) x = par.get(x)!; return x; };
    for (const q of pieces) {
      if (!q.veh || q.fixed) continue;
      const J = q.r.j;
      for (let i = 0; i + 3 < J.length; i += 2) {
        const a = nodes.get(J[i + 1])!, b = nodes.get(J[i + 3])!; if (!a || !b || a === b || !isJn(a) || !isJn(b)) continue;
        let L = 0; for (let k = J[i]; k < J[i + 2]; k++) L += dist(q.pts[k], q.pts[k + 1]);
        if (L >= SIMPLIFY.mergeL || Math.hypot(a.x - b.x, a.z - b.z) >= SIMPLIFY.mergeD) continue;
        if (!par.has(a.id)) par.set(a.id, a.id); if (!par.has(b.id)) par.set(b.id, b.id);
        const ra = find(a.id), rb = find(b.id); if (ra !== rb) par.set(ra, rb);
      }
    }
    const groups = new Map<number, Node[]>(); for (const id of par.keys()) { const r = find(id); let l = groups.get(r); if (!l) groups.set(r, l = []); l.push(nodes.get(id)!); }
    const move = new Map<number, { id: number; x: number; z: number }>();
    for (const g of groups.values()) {
      if (g.length < 2) continue;
      const fx = g.filter(n => n.fixed); if (fx.length > 1) continue;
      const tx = fx.length ? fx[0].x : g.reduce((s, n) => s + n.x, 0) / g.length, tz = fx.length ? fx[0].z : g.reduce((s, n) => s + n.z, 0) / g.length;
      if (g.some(n => Math.hypot(n.x - tx, n.z - tz) > SIMPLIFY.maxShift)) continue;
      const rep = fx[0] ?? g.slice().sort((p, q) => q.arms.length - p.arms.length || p.id - q.id)[0];
      for (const n of g) move.set(n.id, { id: rep.id, x: r1(tx), z: r1(tz) });
      st.merged++; st.nodesMoved += g.length;
    }
    // zastosowanie: węzły na nowe miejsce (i wspólne id), wierzchołki między węzłami – płynnie; łącznik (dwa razy to samo id) znika
    for (const q of pieces) {
      const J = q.r.j; if (!J.some((_, i) => i % 2 === 1 && move.has(J[i]))) continue;
      const nd: XZ[] = []; for (let i = 0; i < J.length; i += 2) { const m = move.get(J[i + 1]), p = q.pts[J[i]]; nd.push(m ? [m.x - p[0], m.z - p[1]] : [0, 0]); }
      shiftBetweenNodes(q, nd);
      for (let i = 0; i < J.length; i += 2) { const m = move.get(J[i + 1]); if (m) { q.pts[J[i]] = [m.x, m.z]; J[i + 1] = m.id; } }
      const before = q.pts.length; collapseSameId(q); if (q.pts.length < before) st.links++;
    }
    // węzły grafu, znaki i przejścia w scalonych węzłach
    for (const t of tiles.values()) {
      const g = new Map<number, (typeof t.g)[0]>();
      for (const n of t.g) { const m = move.get(n.id); const id = m?.id ?? n.id, o = g.get(id); g.set(id, { ...(o ?? {}), ...n, ...(o?.sig ? { sig: 1 } : {}), ...(o?.jn ? { jn: 1 } : {}), ...(o?.cr ? { cr: 1 } : {}), id, x: m ? m.x : n.x, z: m ? m.z : n.z }); }
      t.g = [...g.values()];
      const seen = new Set<string>();
      t.n = t.n.filter(n => { const m = move.get(n.id); if (m) { n.id = m.id; n.x = m.x; n.z = m.z; } const k = n.id + n.k; if (m && seen.has(k)) return false; seen.add(k); return true; });
    }
  }

  // --- 2. ostre wloty ---
  {
    const nodes = buildNodes(), { s1: S1, s2: S2, maxShift } = SIMPLIFY;
    for (const N of nodes.values()) {
      if (N.arms.length < 3) continue;
      const arms = N.arms.slice().sort((a, b) => a.ang - b.ang);
      for (let pass = 0; pass < 2; pass++) for (let i = 0; i < arms.length; i++) {
        const A = arms[i], B = arms[(i + 1) % arms.length], gap = ccw(A.ang, B.ang);
        if (!steps.inlets || gap >= SIMPLIFY.acute) continue;
        // obracany wylot: niższa ranga, przy remisie krótszy wylot; nie ten nieruchomy
        const can = (x: Arm) => !x.q.fixed && x.q.r.md == null && x.span > 6 && armV(x) >= 0 && x.q.mv[armV(x)] < .5;
        const ra = RANK[A.q.r.k] ?? 0, rb = RANK[B.q.r.k] ?? 0;
        let rot: Arm | null = ra < rb ? A : rb < ra ? B : A.span <= B.span ? A : B;
        if (!can(rot)) rot = rot === A ? B : A;
        if (!can(rot)) { if (pass === 0) { const w = (x: Arm) => x.q.fixed ? (tramIds.has(x.q.r.id) ? 'tramwaj' : 'most/autostrada') : x.q.r.md != null ? 'dwujezdniowa' : x.span <= 6 ? 'krótki wylot' : 'już przesunięty';
          const k = w(A) === w(B) ? w(A) : [w(A), w(B)].sort().join('+'); st.inletSkip[k] = (st.inletSkip[k] ?? 0) + 1; } continue; }
        // kierunek: od sąsiada; ograniczenie: drugi sąsiad (nie bliżej niż po obrocie z tym) i przesunięcie końcówki
        const k = arms.indexOf(rot), other = rot === A ? arms[(k - 1 + arms.length) % arms.length] : arms[(k + 1) % arms.length];
        const sign = rot === A ? -1 : 1, og = rot === A ? ccw(other.ang, A.ang) : ccw(B.ang, other.ang);
        const s2 = Math.min(S2, rot.span * .8), s1 = Math.min(S1, s2 * .45); if (s2 - s1 < 3) { if (pass === 0) st.inletSkip['krótki wylot'] = (st.inletSkip['krótki wylot'] ?? 0) + 1; continue; }
        const phi = Math.min(SIMPLIFY.target - gap, (og - gap) / 2, 2 * Math.asin(Math.min(1, (maxShift - .3) / (2 * s1))));
        if (phi < 5 * Math.PI / 180) { if (pass === 0) st.inletSkip['brak miejsca'] = (st.inletSkip['brak miejsca'] ?? 0) + 1; continue; }
        rotateArm(rot, [N.x, N.z], sign * phi, s1, s2);
        rot.ang = wrap(rot.ang + sign * phi); arms.sort((a, b) => a.ang - b.ang); st.inlets++;
      }
    }
  }

  // --- 3. ostre załamania poza węzłami ---
  for (const q of pieces) {
    if (!q.veh || q.fixed) continue;
    const jv = new Set<number>(); for (let i = 0; i < q.r.j.length; i += 2) jv.add(q.r.j[i]);
    for (let v = q.pts.length - 2; v >= 1; v--) {
      if (jv.has(v) || q.mv[v] > .5) continue;
      const P = q.pts[v], A = q.pts[v - 1], B = q.pts[v + 1], la = dist(P, A), lb = dist(P, B); if (la < .5 || lb < .5) continue;
      const cosI = ((A[0] - P[0]) * (B[0] - P[0]) + (A[1] - P[1]) * (B[1] - P[1])) / la / lb, inner = Math.acos(Math.max(-1, Math.min(1, cosI)));
      if (!steps.kinks || inner >= SIMPLIFY.kink) continue;
      // ścięcie w odległości c od wierzchołka (środek ścięcia przesunięty o c·cos(inner/2) ≤ 3 m)
      const c = Math.min(la * .45, lb * .45, 3 / Math.max(.2, Math.cos(inner / 2)), 10); if (c < .8) continue;
      const pa: XZ = [P[0] + (A[0] - P[0]) * c / la, P[1] + (A[1] - P[1]) * c / la], pb: XZ = [P[0] + (B[0] - P[0]) * c / lb, P[1] + (B[1] - P[1]) * c / lb];
      const sh = c * Math.cos(inner / 2);
      q.pts.splice(v, 1, pa, pb); q.mv.splice(v, 1, sh, sh);
      for (let i = 0; i < q.r.j.length; i += 2) if (q.r.j[i] > v) q.r.j[i]++;
      for (const x of [...jv]) if (x > v) { jv.delete(x); jv.add(x + 1); }
      st.kinks++;
    }
  }

  // --- zapis; znaki, przejścia i przystanki przy przesuniętej jezdni na nową oś ---
  const movedPieces: { old: XZ[]; q: Piece }[] = [];
  for (const q of pieces) {
    const m = Math.max(0, ...q.mv); if (m > .05) { st.moved++; st.maxShift = Math.max(st.maxShift, m); }
    if (q.pts.length * 2 !== q.r.p.length || q.pts.some(([x, z], i) => x !== q.r.p[2 * i] || z !== q.r.p[2 * i + 1])) {
      const np = q.pts.flatMap(([x, z]) => [r1(x), r1(z)]);
      if (q.veh) { const old: XZ[] = []; for (let i = 0; i < q.r.p.length; i += 2) old.push([q.r.p[i], q.r.p[i + 1]]); movedPieces.push({ old, q }); }
      q.r.p = np;
    }
  }
  const KN = new Set(['crossing', 'signals', 'tram_stop', 'give_way', 'stop', 'bus_stop']);
  const byTile = new Map<TileData, { old: XZ[]; q: Piece }[]>(); for (const m of movedPieces) { let l = byTile.get(m.q.t); if (!l) byTile.set(m.q.t, l = []); l.push(m); }
  for (const [t, ms] of byTile) for (const n of t.n) {
    if (!KN.has(n.k)) continue;
    let best: { d: number; q: Piece } | null = null;
    for (const m of ms) for (let i = 0; i + 1 < m.old.length; i++) { const d = segDist([n.x, n.z], m.old[i], m.old[i + 1]); if (d < 1.5 && (!best || d < best.d)) best = { d, q: m.q }; }
    if (!best) continue;
    let bp: XZ | null = null, bd = 1e9;
    for (let i = 0; i + 1 < best.q.pts.length; i++) { const p = proj([n.x, n.z], best.q.pts[i], best.q.pts[i + 1]), d = dist(p, [n.x, n.z]); if (d < bd) { bd = d; bp = p; } }
    if (bp && bd <= SIMPLIFY.maxShift + 1.5) { n.x = r1(bp[0]); n.z = r1(bp[1]); }
  }
  // drogi zredukowane do punktu (łącznik między scalonymi węzłami w całości) – usunięte
  for (const t of tiles.values()) t.r = t.r.filter(r => r.p.length >= 4 && (r.p.length > 4 || r.p[0] !== r.p[2] || r.p[1] !== r.p[3]));
  st.maxShift = Math.round(st.maxShift * 100) / 100;
  return st;
}

/** Przesunięcie wierzchołków kawałka: węzły (kolejne wpisy j) o nd[i], wierzchołki między nimi – płynnie (liniowo po
 *  drodze, najdalej 25 m od węzła). */
function shiftBetweenNodes(q: Piece, nd: XZ[]): void {
  const J = q.r.j, FALL = 25;
  for (let i = 0; i + 1 < nd.length; i++) {
    const va = J[2 * i], vb = J[2 * i + 2], da = nd[i], db = nd[i + 1]; if (!da[0] && !da[1] && !db[0] && !db[1]) continue;
    const s: number[] = [0]; for (let k = va; k < vb; k++) s.push(s[s.length - 1] + dist(q.pts[k], q.pts[k + 1]));
    const L = s[s.length - 1] || 1, F = Math.min(L, FALL);
    for (let k = va + 1; k < vb; k++) {
      const sa = s[k - va], sb = L - sa, wa = Math.max(0, 1 - sa / F), wb = Math.max(0, 1 - sb / F);
      const dx = da[0] * wa + db[0] * wb, dz = da[1] * wa + db[1] * wb;
      q.pts[k] = [q.pts[k][0] + dx, q.pts[k][1] + dz]; q.mv[k] = Math.max(q.mv[k], Math.hypot(dx, dz));
    }
  }
  for (let i = 0; i < nd.length; i++) { const v = J[2 * i]; q.mv[v] = Math.max(q.mv[v], Math.hypot(nd[i][0], nd[i][1])); }
}

/** Kolejne węzły o tym samym id (łącznik między scalonymi węzłami): wierzchołki między nimi znikają; powtórzone punkty też. */
function collapseSameId(q: Piece): void {
  const J = q.r.j, keep = q.pts.map(() => true);
  for (let i = 0; i + 2 < J.length; i += 2) if (J[i + 1] === J[i + 3]) for (let v = J[i] + 1; v <= J[i + 2]; v++) keep[v] = false;
  for (let v = 1; v < q.pts.length; v++) if (keep[v] && dist(q.pts[v], q.pts[v - 1]) < .05 && !J.some((x, i) => i % 2 === 0 && x === v)) keep[v] = false;
  const idx: number[] = []; let n = 0; for (let v = 0; v < q.pts.length; v++) { idx.push(n); if (keep[v]) n++; }
  const j: number[] = []; for (let i = 0; i < J.length; i += 2) { const v = J[i]; if (!keep[v]) continue; j.push(idx[v], J[i + 1]); }
  q.r.j = j; q.pts = q.pts.filter((_, v) => keep[v]); q.mv = q.mv.filter((_, v) => keep[v]);
}

/** Obrót końcówki wylotu wokół węzła o: pełny kąt do s1 m po drodze, płynnie do zera w s2 m (dodane wierzchołki w s1 i s2). */
function rotateArm(a: Arm, o: XZ, phi: number, s1: number, s2: number): void {
  const q = a.q, J = q.r.j; let av = armV(a); if (av < 0) return;
  // wierzchołki w odległości s1 i s2 po drodze (wstawiane, gdy ich nie ma)
  const insertAt = (S: number) => {
    let s = 0, v = av;
    while (v + a.dir >= 0 && v + a.dir < q.pts.length) {
      const w = v + a.dir, L = dist(q.pts[v], q.pts[w]);
      if (s + L > S + .3) {
        if (S - s < .3) return; const u = (S - s) / L, p: XZ = [q.pts[v][0] + (q.pts[w][0] - q.pts[v][0]) * u, q.pts[v][1] + (q.pts[w][1] - q.pts[v][1]) * u];
        const at = a.dir > 0 ? w : v; q.pts.splice(at, 0, p); q.mv.splice(at, 0, 0);
        for (let i = 0; i < J.length; i += 2) if (J[i] >= at) J[i]++;
        if (a.dir < 0) av++;
        return;
      }
      s += L; v = w; if (s >= S - .3) return;
    }
  };
  insertAt(s1); insertAt(s2);
  let s = 0, v = av;
  const jv = new Set<number>(); for (let i = 0; i < J.length; i += 2) jv.add(J[i]);
  while (v + a.dir >= 0 && v + a.dir < q.pts.length) {
    const w = v + a.dir; s += dist(q.pts[v], q.pts[w]); v = w;
    if (s >= s2 - .05 || jv.has(v)) break;
    const f = s <= s1 ? phi : phi * (1 - (s - s1) / (s2 - s1)), c = Math.cos(f), sn = Math.sin(f);
    const dx = q.pts[v][0] - o[0], dz = q.pts[v][1] - o[1], p: XZ = [o[0] + dx * c - dz * sn, o[1] + dx * sn + dz * c];
    q.mv[v] = Math.max(q.mv[v], dist(p, q.pts[v])); q.pts[v] = p;
  }
}

function segDist(p: XZ, a: XZ, b: XZ): number { return dist(p, proj(p, a, b)); }
function proj(p: XZ, a: XZ, b: XZ): XZ {
  const dx = b[0] - a[0], dz = b[1] - a[1], L2 = dx * dx + dz * dz; const u = L2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / L2)) : 0;
  return [a[0] + dx * u, a[1] + dz * u];
}
