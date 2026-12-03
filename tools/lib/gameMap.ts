// Mapa gry zamiast wiernej kopii OSM (docs/ZADANIA.md, punkt 31): uproszczona sieć ulic, która ma wyglądać jak
// Wrocław, ale bez drobnicy psującej grę (dojazdy pod każdy blok, setki ścieżek na skróty, chodniki o zmiennej szerokości).
// Kolejność warstw: woda → ulice → budynki (budynki dopasowują się do ulic, nie odwrotnie).
//
//  selectRoads        – zostają ulice dla aut, dojazdy tylko do parkingów (i stacji paliw), ścieżki tylko w parkach,
//                       na cmentarzach, w lasach, na placach i deptakach (+ kładki i nazwane bulwary)
//  mergeCarriageways  – dwie jezdnie jednej ulicy (dwujezdniowa) → jedna droga w osi z pasem środkowym (md)
//  clipBuildings      – budynek wchodzący w chodnik (do SW_W m za krawędzią jezdni) przycięty do korytarza ulicy;
//                       wchodzący głębiej (aż na jezdnię) zostaje, a chodnik tam się zwęża (tools/lib/sidewalks.ts)
import pc from 'polygon-clipping';
import { SW_W, type TileArea, type TileData, type TileRoad } from '../../shared/src/tiles/types';
import { pip, ringOf, type XZ } from './roads';

/** Wybór dróg [m]: dojazd zostaje, gdy dotyka parkingu (do PARK_R) albo stacji paliw (do FUEL_R); ścieżka – gdy co najmniej
 *  GREEN_SHARE jej długości leży w zieleni / na placu; nazwana ścieżka (bulwar, aleja) od NAMED_L m. */
export const SELECT = { PARK_R: 6, FUEL_R: 35, GREEN_SHARE: .5, NAMED_L: 120, STEP: 5 };
const GREEN: TileArea['k'][] = ['park', 'forest', 'cemetery', 'square'];
const PATHS = new Set(['footway', 'path', 'cycleway', 'steps']);

/** Siatka wielokątów terenów (z dziurami) do zapytań punkt-w-terenie. */
class AreaGrid {
  private cells = new Map<string, { o: XZ[]; h: XZ[][]; bb: number[] }[]>();
  constructor(tiles: Map<string, TileData>, kinds: TileArea['k'][], private C = 50) {
    for (const t of tiles.values()) for (const a of t.a) {
      if (!kinds.includes(a.k)) continue;
      const o = ringOf(a.o), bb = [Infinity, Infinity, -Infinity, -Infinity];
      for (const [x, z] of o) { bb[0] = Math.min(bb[0], x); bb[1] = Math.min(bb[1], z); bb[2] = Math.max(bb[2], x); bb[3] = Math.max(bb[3], z); }
      const q = { o, h: (a.i ?? []).map(ringOf), bb };
      for (let cx = Math.floor(bb[0] / C); cx <= Math.floor(bb[2] / C); cx++) for (let cz = Math.floor(bb[1] / C); cz <= Math.floor(bb[3] / C); cz++) {
        const k = cx + ',' + cz; let l = this.cells.get(k); if (!l) this.cells.set(k, l = []); l.push(q);
      }
    }
  }
  /** punkt w terenie albo do r m od jego obrysu */
  near(x: number, z: number, r = 0): boolean {
    const C = this.C;
    for (let cx = Math.floor((x - r) / C); cx <= Math.floor((x + r) / C); cx++) for (let cz = Math.floor((z - r) / C); cz <= Math.floor((z + r) / C); cz++)
      for (const q of this.cells.get(cx + ',' + cz) ?? []) {
        if (x < q.bb[0] - r || x > q.bb[2] + r || z < q.bb[1] - r || z > q.bb[3] + r) continue;
        if (pip(q.o, x, z) && !q.h.some(h => pip(h, x, z))) return true;
        if (r > 0 && edgeDist(q.o, x, z) <= r) return true;
      }
    return false;
  }
}
function edgeDist(o: XZ[], x: number, z: number): number {
  let best = Infinity;
  for (let i = 0; i < o.length; i++) {
    const [ax, az] = o[i], [bx, bz] = o[(i + 1) % o.length], dx = bx - ax, dz = bz - az, L2 = dx * dx + dz * dz || 1e-9;
    const u = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / L2)); best = Math.min(best, Math.hypot(ax + dx * u - x, az + dz * u - z));
  }
  return best;
}
/** Punkty co step m wzdłuż drogi (z końcami). */
export function samples(p: number[], step: number): XZ[] {
  const out: XZ[] = [[p[0], p[1]]];
  for (let i = 2; i < p.length; i += 2) {
    const ax = p[i - 2], az = p[i - 1], bx = p[i], bz = p[i + 1], L = Math.hypot(bx - ax, bz - az);
    for (let s = step; s < L; s += step) out.push([ax + (bx - ax) * s / L, az + (bz - az) * s / L]);
    out.push([bx, bz]);
  }
  return out;
}
export const roadLen = (p: number[]) => { let L = 0; for (let i = 2; i < p.length; i += 2) L += Math.hypot(p[i] - p[i - 2], p[i + 1] - p[i - 1]); return L; };

/** Czy dojazd (service) zostaje: dotyka parkingu, stacji paliw, jest nazwany (prawdziwa uliczka), most / tunel. */
export function keepService(r: TileRoad, parking: { near(x: number, z: number, r?: number): boolean }, fuel: XZ[]): boolean {
  if (r.n || r.br || r.tu) return true;
  const pts = samples(r.p, SELECT.STEP);
  if (pts.some(([x, z]) => parking.near(x, z, SELECT.PARK_R))) return true;
  return fuel.some(([fx, fz]) => pts.some(([x, z]) => Math.hypot(x - fx, z - fz) < SELECT.FUEL_R));
}
/** Czy ścieżka zostaje: deptak, kładka, w zieleni / na placu (większość długości), nazwany bulwar. Tunele (przejścia podziemne) i schody poza kładkami znikają. */
export function keepPath(r: TileRoad, green: { near(x: number, z: number, r?: number): boolean }): boolean {
  if (r.k === 'pedestrian' || r.br) return true;
  if (r.tu || r.k === 'steps') return false;
  if (r.n && roadLen(r.p) >= SELECT.NAMED_L) return true;
  const pts = samples(r.p, SELECT.STEP); let g = 0; for (const [x, z] of pts) if (green.near(x, z)) g++;
  return g / pts.length >= SELECT.GREEN_SHARE;
}

/**
 * Mapa gry tylko z ulicami (03.12.2026, wskazanie właściciela projektu): drogi główne i osiedlowe (autostrady, główne,
 * drugo- i trzeciorzędne, osiedlowe, strefy zamieszkania) i deptaki. Bez dojazdów (service), ścieżek, chodników-dróg,
 * ścieżek rowerowych i schodów – one dawały najwięcej wykrzywień i zakłóceń; wrócą później osobnym etapem.
 * Wyjątek: kładki i mosty piesze (przejście przez Odrę). false = poprzedni wybór (dojazdy do parkingów, ścieżki w parkach).
 */
export const MAIN_ONLY = true;

/** Wybór dróg mapy gry (cała mapa naraz). */
export function selectRoads(tiles: Map<string, TileData>, mainOnly = MAIN_ONLY): { service: [number, number]; paths: [number, number]; km: [number, number] } {
  const parking = new AreaGrid(tiles, ['parking']), green = new AreaGrid(tiles, GREEN);
  const fuel: XZ[] = []; for (const t of tiles.values()) for (const p of t.poi) if (p.t === 'fuel') fuel.push([p.x, p.z]);
  const st = { service: [0, 0] as [number, number], paths: [0, 0] as [number, number], km: [0, 0] as [number, number] };
  for (const t of tiles.values()) t.r = t.r.filter(r => {
    const L = roadLen(r.p); st.km[0] += L;
    let keep = true;
    if (r.bp) keep = true; // bramy przejazdowe ocenia inferPassages (przy zostających drogach)
    else if (r.k === 'service') { st.service[0]++; keep = !mainOnly && keepService(r, parking, fuel); if (keep) st.service[1]++; }
    else if (PATHS.has(r.k)) { st.paths[0]++; keep = mainOnly ? !!r.br : keepPath(r, green); if (keep) st.paths[1]++; }
    else if (r.k === 'pedestrian') { st.paths[0]++; keep = mainOnly || keepPath(r, green); if (keep) st.paths[1]++; }
    else keep = r.k !== 'track';
    if (keep) st.km[1] += L;
    return keep;
  });
  // osierocone kawałki: dojazdy i ścieżki, które po wyborze z niczym się nie łączą (oba końce bez innej drogi)
  const deg = new Map<number, number>();
  for (const t of tiles.values()) for (const r of t.r) for (let i = 1; i < r.j.length; i += 2) deg.set(r.j[i], (deg.get(r.j[i]) ?? 0) + 1);
  for (const t of tiles.values()) t.r = t.r.filter(r => {
    if (!(r.k === 'service' || PATHS.has(r.k)) || r.br || r.n) return true;
    const ids: number[] = []; for (let i = 1; i < r.j.length; i += 2) ids.push(r.j[i]);
    const linked = ids.some(id => (deg.get(id) ?? 0) >= 2);
    if (!linked && roadLen(r.p) < 80) { st.km[1] -= roadLen(r.p); return false; }
    return true;
  });
  st.km = [Math.round(st.km[0] / 1000), Math.round(st.km[1] / 1000)];
  return st;
}

// ---------------------------------------------------------------------------------------------------------------
/**
 * Jezdnie dwujezdniowe jako jedna ulica: dwie jednokierunkowe jezdnie tej samej ulicy (ta sama nazwa, przeciwne kierunki,
 * odstęp osi DUAL.gap[0]–DUAL.gap[1] m) zastępuje jedna dwukierunkowa droga w osi między nimi, z pasem środkowym md
 * (trawa / torowisko) i sumą pasów. Zostaje jezdnia skierowana „w prawo” (x rośnie; pionowa – z rośnie), przesunięta do osi;
 * węzły drugiej przechodzą na nią (najbliższy węzeł do DUAL.snap m wzdłuż osi albo nowy wierzchołek), więc ulica poprzeczna
 * ma jedno skrzyżowanie. Bez autostrad i dróg ekspresowych, mostów i tuneli; ronda i krótkie łuki odpadają (prosty odcinek
 * co najmniej DUAL.minL m, zmiana kierunku najwyżej DUAL.maxTurn rad).
 */
export const DUAL = { gap: [4, 32] as const, share: .7, snap: 9, minL: 40, maxTurn: .8, cls: new Set(['primary', 'secondary', 'tertiary', 'residential', 'living']) };
interface Piece { t: TileData; r: TileRoad; pts: XZ[]; sign: number; keep: boolean; drop: boolean; partner: ({ q: Piece; x: number; z: number; gap: number } | null)[] }

export function mergeCarriageways(tiles: Map<string, TileData>): { pairs: number; km: number; nodes: number; links: number } {
  const all: Piece[] = [];
  for (const t of tiles.values()) for (const r of t.r) {
    if (!r.ow || !r.n || !DUAL.cls.has(r.k) || r.br || r.tu || r.bp) continue;
    const pts = ringOf(r.p); if (pts.length < 2) continue;
    let mx = 0, mz = 0; for (let i = 1; i < pts.length; i++) { mx += (pts[i][0] - pts[i - 1][0]) * r.ow; mz += (pts[i][1] - pts[i - 1][1]) * r.ow; }
    all.push({ t, r, pts, sign: Math.abs(mx) > Math.abs(mz) * .2 ? Math.sign(mx) : Math.sign(mz) || 1, keep: false, drop: false, partner: [] });
  }
  // siatka odcinków
  const C = 40, grid = new Map<string, { q: Piece; i: number }[]>();
  for (const q of all) for (let i = 0; i + 1 < q.pts.length; i++) {
    const [a, b] = [q.pts[i], q.pts[i + 1]];
    for (let cx = Math.floor(Math.min(a[0], b[0]) / C); cx <= Math.floor(Math.max(a[0], b[0]) / C); cx++) for (let cz = Math.floor(Math.min(a[1], b[1]) / C); cz <= Math.floor(Math.max(a[1], b[1]) / C); cz++) {
      const k = cx + ',' + cz; let l = grid.get(k); if (!l) grid.set(k, l = []); l.push({ q, i });
    }
  }
  const dirAt = (q: Piece, i: number): XZ => {
    const a = q.pts[Math.max(0, i - 1)], b = q.pts[Math.min(q.pts.length - 1, i + 1)], L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    return [(b[0] - a[0]) / L * q.r.ow!, (b[1] - a[1]) / L * q.r.ow!];
  };
  /** druga jezdnia naprzeciw wierzchołka i odcinka q (rzut prostopadły, przeciwny kierunek) */
  const partnerOf = (q: Piece, i: number, only?: (p: Piece) => boolean) => {
    const [x, z] = q.pts[i], d = dirAt(q, i), R = DUAL.gap[1]; let best: Piece['partner'][0] = null;
    for (let cx = Math.floor((x - R) / C); cx <= Math.floor((x + R) / C); cx++) for (let cz = Math.floor((z - R) / C); cz <= Math.floor((z + R) / C); cz++)
      for (const { q: o, i: k } of grid.get(cx + ',' + cz) ?? []) {
        if (o === q || o.r.id === q.r.id || o.r.n !== q.r.n || (only && !only(o))) continue;
        const [a, b] = [o.pts[k], o.pts[k + 1]], dx = b[0] - a[0], dz = b[1] - a[1], L = Math.hypot(dx, dz); if (L < .5) continue;
        if ((dx * d[0] + dz * d[1]) / L * o.r.ow! > -.85) continue;
        const u = ((x - a[0]) * dx + (z - a[1]) * dz) / (L * L); if (u < -.02 || u > 1.02) continue;
        const px = a[0] + dx * Math.max(0, Math.min(1, u)), pz = a[1] + dz * Math.max(0, Math.min(1, u)), g = Math.hypot(px - x, pz - z);
        if (g < DUAL.gap[0] || g > DUAL.gap[1] || Math.abs(((px - x) * d[0] + (pz - z) * d[1]) / g) > .35) continue;
        if (!best || g < best.gap) best = { q: o, x: px, z: pz, gap: g };
      }
    return best;
  };
  /** udział długości z drugą jezdnią naprzeciw, długość i zmiana kierunku sparowanego odcinka */
  const pairedShare = (q: Piece) => {
    let tot = 0, on = 0, run = 0, best = 0, turn = 0, h0: number | null = null;
    for (let i = 0; i + 1 < q.pts.length; i++) {
      const L = Math.hypot(q.pts[i + 1][0] - q.pts[i][0], q.pts[i + 1][1] - q.pts[i][1]); tot += L;
      const ok = !!q.partner[i] && !!q.partner[i + 1];
      if (ok) { on += L; run += L; best = Math.max(best, run); const h = Math.atan2(q.pts[i + 1][1] - q.pts[i][1], q.pts[i + 1][0] - q.pts[i][0]); if (h0 == null) h0 = h; else { let dh = Math.abs(h - h0); if (dh > Math.PI) dh = 2 * Math.PI - dh; turn = Math.max(turn, dh); } }
      else run = 0;
    }
    return { share: tot ? on / tot : 0, run: best, turn };
  };
  for (const q of all) q.partner = q.pts.map((_, i) => partnerOf(q, i));
  // jezdnie zostające (w prawo) i usuwane (w lewo, naprzeciw zostającej) – ciągi tej samej ulicy liczone razem po nazwie
  const okPair = (q: Piece) => { const s = pairedShare(q); return s.share >= DUAL.share && (s.run >= DUAL.minL || roadLen(q.r.p) < DUAL.minL) && s.turn <= DUAL.maxTurn; };
  for (const q of all) if (q.sign > 0 && okPair(q)) q.keep = true;
  for (const q of all) if (q.sign < 0) { q.partner = q.pts.map((_, i) => partnerOf(q, i, o => o.keep)); if (okPair(q)) q.drop = true; }
  for (const q of all) if (q.keep) q.partner = q.pts.map((_, i) => partnerOf(q, i, o => o.drop));
  for (const q of all) if (q.keep && !q.partner.some(Boolean)) q.keep = false;

  // nowe położenia węzłów: zostająca jezdnia w osi (środek między jezdniami)
  const nodePos = new Map<number, { id: number; x: number; z: number }>();
  let km = 0, pairs = 0;
  for (const q of all) if (q.keep) {
    pairs++; km += roadLen(q.r.p);
    const gaps: number[] = [], lnB: number[] = [], wB: number[] = [];
    q.pts = q.pts.map((p, i) => { const m = q.partner[i]; if (!m) return p; gaps.push(m.gap); lnB.push(m.q.r.ln); wB.push(m.q.r.w); return [(p[0] + m.x) / 2, (p[1] + m.z) / 2]; });
    const med = (a: number[]) => a.slice().sort((x, y) => x - y)[a.length >> 1];
    const r = q.r, g = med(gaps), wb = med(wB), wa = r.w, lb = med(lnB);
    r.md = Math.max(0, Math.round((g - wa / 2 - wb / 2) * 10) / 10);
    r.w = Math.round((wa + wb + r.md) * 10) / 10;
    // pasy: do przodu – zostająca jezdnia, wstecz – usunięta (kierunek rysowania jak ruch zostającej)
    if (r.ow === -1) { q.pts.reverse(); const n = q.pts.length - 1, j: number[] = []; for (let i = r.j.length - 2; i >= 0; i -= 2) j.push(n - r.j[i], r.j[i + 1]); r.j = j; q.partner.reverse(); }
    r.ln = r.ln + lb; r.lf = r.ln - lb; delete r.ow;
    r.p = q.pts.flatMap(([x, z]) => [Math.round(x * 10) / 10, Math.round(z * 10) / 10]);
    for (let i = 0; i < r.j.length; i += 2) { const [x, z] = q.pts[r.j[i]]; nodePos.set(r.j[i + 1], { id: r.j[i + 1], x, z }); }
  }
  // węzły usuwanych jezdni: na zostającą jezdnię (najbliższy węzeł wzdłuż osi albo nowy wierzchołek)
  const keepGrid = new Map<string, { q: Piece; i: number }[]>();
  for (const q of all) if (q.keep) for (let i = 0; i + 1 < q.pts.length; i++) {
    const k = Math.floor((q.pts[i][0] + q.pts[i + 1][0]) / 2 / C) + ',' + Math.floor((q.pts[i][1] + q.pts[i + 1][1]) / 2 / C); let l = keepGrid.get(k); if (!l) keepGrid.set(k, l = []); l.push({ q, i });
  }
  let nodes = 0; const ins = new Map<Piece, { i: number; u: number; px: number; pz: number; id: number }[]>();
  for (const q of all) if (q.drop) for (let i = 0; i < q.r.j.length; i += 2) {
    const id = q.r.j[i + 1]; if (nodePos.has(id)) continue;
    const [x, z] = q.pts[q.r.j[i]]; let best: { q: Piece; i: number; u: number; d: number; px: number; pz: number } | null = null;
    for (let a = -2; a <= 2; a++) for (let b = -2; b <= 2; b++) for (const s of keepGrid.get((Math.floor(x / C) + a) + ',' + (Math.floor(z / C) + b)) ?? []) {
      const [A, B] = [s.q.pts[s.i], s.q.pts[s.i + 1]], dx = B[0] - A[0], dz = B[1] - A[1], L2 = dx * dx + dz * dz || 1e-9, u = Math.max(0, Math.min(1, ((x - A[0]) * dx + (z - A[1]) * dz) / L2));
      const px = A[0] + dx * u, pz = A[1] + dz * u, d = Math.hypot(px - x, pz - z); if (d > DUAL.gap[1]) continue;
      if (!best || d < best.d) best = { q: s.q, i: s.i, u, d, px, pz };
    }
    if (!best) continue;
    // najbliższy węzeł zostającej jezdni wzdłuż osi (także już zaplanowany nowy wierzchołek)
    const kq = best.q; let snap: { id: number; x: number; z: number } | null = null, sd = DUAL.snap;
    for (let k = 0; k < kq.r.j.length; k += 2) { const p = kq.pts[kq.r.j[k]], d = Math.hypot(p[0] - best.px, p[1] - best.pz); if (d < sd) { sd = d; snap = { id: kq.r.j[k + 1], x: p[0], z: p[1] }; } }
    for (const n of ins.get(kq) ?? []) { const d = Math.hypot(n.px - best.px, n.pz - best.pz); if (d < sd) { sd = d; snap = { id: n.id, x: n.px, z: n.pz }; } }
    if (snap) nodePos.set(id, snap);
    else { let l = ins.get(kq); if (!l) ins.set(kq, l = []); l.push({ i: best.i, u: best.u, px: best.px, pz: best.pz, id }); nodePos.set(id, { id, x: best.px, z: best.pz }); }
    nodes++;
  }
  // nowe wierzchołki z węzłami (to samo id) na zostających jezdniach – od końca, żeby indeksy się nie przesuwały
  for (const [kq, l] of ins) {
    l.sort((p, q) => q.i - p.i || q.u - p.u);
    for (const n of l) {
      const at = n.i + 1; kq.pts.splice(at, 0, [n.px, n.pz]);
      const j: number[] = []; let put = false;
      for (let k = 0; k < kq.r.j.length; k += 2) { const v = kq.r.j[k]; if (!put && v >= at) { j.push(at, n.id); put = true; } j.push(v >= at ? v + 1 : v, kq.r.j[k + 1]); }
      if (!put) j.push(at, n.id); kq.r.j = j;
    }
    kq.r.p = kq.pts.flatMap(([px, pz]) => [Math.round(px * 10) / 10, Math.round(pz * 10) / 10]);
  }
  // usunięcie jezdni, przepięcie pozostałych dróg na nowe węzły, łączniki między jezdniami znikają
  let links = 0;
  const dropped = new Set(all.filter(q => q.drop).map(q => q.r));
  for (const t of tiles.values()) {
    t.r = t.r.filter(r => !dropped.has(r));
    for (const r of t.r) {
      if (!r.j.length) continue;
      const P = ringOf(r.p); let changed = false;
      for (let i = 0; i < r.j.length; i += 2) { const m = nodePos.get(r.j[i + 1]); if (!m) continue; P[r.j[i]] = [m.x, m.z]; if (m.id !== r.j[i + 1]) r.j[i + 1] = m.id; changed = true; }
      if (!changed) continue;
      // kolejne węzły o tym samym id (droga przecinała obie jezdnie): fragment między nimi znika
      const keepV: boolean[] = P.map(() => true);
      for (let i = 0; i + 2 < r.j.length; i += 2) if (r.j[i + 1] === r.j[i + 3]) for (let v = r.j[i] + 1; v <= r.j[i + 2]; v++) keepV[v] = false;
      const idx: number[] = []; let n = 0; for (let v = 0; v < P.length; v++) { idx.push(n); if (keepV[v]) n++; }
      const j: number[] = []; for (let i = 0; i < r.j.length; i += 2) { const v = r.j[i]; if (!keepV[v]) continue; j.push(idx[v], r.j[i + 1]); }
      r.j = j; r.p = P.filter((_, v) => keepV[v]).flatMap(([x, z]) => [Math.round(x * 10) / 10, Math.round(z * 10) / 10]);
    }
    const before = t.r.length;
    t.r = t.r.filter(r => r.p.length >= 4 && (r.j.length < 4 || r.j[1] !== r.j[r.j.length - 1] || roadLen(r.p) > 30) && roadLen(r.p) > 1);
    links += before - t.r.length;
    // węzły grafu w kaflu
    const g = new Map<number, (typeof t.g)[0]>();
    for (const q of t.g) { const m = nodePos.get(q.id); const id = m?.id ?? q.id, x = m ? Math.round(m.x * 10) / 10 : q.x, z = m ? Math.round(m.z * 10) / 10 : q.z; const o = g.get(id); g.set(id, { ...(o ?? {}), ...q, ...(o?.sig ? { sig: 1 } : {}), ...(o?.jn ? { jn: 1 } : {}), id, x, z }); }
    t.g = [...g.values()];
    // znaki i przejścia w węzłach drugiej jezdni: przeniesione do węzła scalonej drogi (bez dubli)
    const seen = new Set<string>();
    t.n = t.n.filter(nd => { const m = nodePos.get(nd.id); if (m) { nd.id = m.id; nd.x = Math.round(m.x * 10) / 10; nd.z = Math.round(m.z * 10) / 10; }
      const k = nd.id + nd.k; if (m && seen.has(k)) return false; seen.add(k); return true; });
  }
  return { pairs, km: Math.round(km / 100) / 10, nodes, links };
}

/** Przycinanie budynków: korytarz ulicy = jezdnia + chodnik SW_W po stronie z chodnikiem; minimalny zachowany udział
 *  powierzchni budynku (mniej → budynek zostaje bez zmian, chodnik się zwęża); odstęp od jezdni, przy którym budynek
 *  „stoi na jezdni” i nie jest przycinany [m]. */
export const CLIP = { keep: .6, kerb: .3, min: .05 };
type Side = { a: XZ; b: XZ; n: XZ; hw: number; C: number; bb: number[] };
const sArea = (o: XZ[]) => { let s = 0; for (let i = 0, j = o.length - 1; i < o.length; j = i++) s += (o[j][0] - o[i][0]) * (o[j][1] + o[i][1]); return s / 2; };
export function clipBuildings(tiles: Map<string, TileData>): { clipped: number; deep: number; m2: number } {
  const G = 30, grid = new Map<string, Side[]>();
  for (const t of tiles.values()) for (const r of t.r) {
    if (!r.sw || r.br || r.tu || r.bp) continue;
    const P = ringOf(r.p), hw = r.w / 2, C = hw + SW_W;
    for (let i = 0; i + 1 < P.length; i++) {
      const a = P[i], b = P[i + 1], L = Math.hypot(b[0] - a[0], b[1] - a[1]); if (L < .2) continue;
      const nx = -(b[1] - a[1]) / L, nz = (b[0] - a[0]) / L; // strona -1 = bit 1, +1 = bit 2 (jak offsets w tileView)
      for (const sd of [-1, 1]) {
        if (!(r.sw & (sd < 0 ? 1 : 2))) continue;
        const n: XZ = [nx * sd, nz * sd], q = [a, b, [b[0] + n[0] * C, b[1] + n[1] * C], [a[0] + n[0] * C, a[1] + n[1] * C]];
        const bb = [Math.min(...q.map(v => v[0])), Math.min(...q.map(v => v[1])), Math.max(...q.map(v => v[0])), Math.max(...q.map(v => v[1]))];
        const sg: Side = { a, b, n, hw, C, bb };
        for (let gx = Math.floor(bb[0] / G); gx <= Math.floor(bb[2] / G); gx++) for (let gz = Math.floor(bb[1] / G); gz <= Math.floor(bb[3] / G); gz++) {
          const k = gx + ',' + gz; let l = grid.get(k); if (!l) grid.set(k, l = []); l.push(sg);
        }
      }
    }
  }
  /** głębokość punktu w korytarzu strony: -1 poza, inaczej odległość od osi */
  const off = (s: Side, x: number, z: number) => {
    const dx = s.b[0] - s.a[0], dz = s.b[1] - s.a[1], L2 = dx * dx + dz * dz, u = ((x - s.a[0]) * dx + (z - s.a[1]) * dz) / L2;
    if (u < 0 || u > 1) return -1; const d = (x - s.a[0]) * s.n[0] + (z - s.a[1]) * s.n[1]; return d >= 0 && d < s.C ? d : -1;
  };
  let clipped = 0, deep = 0, m2 = 0;
  for (const t of tiles.values()) for (const b of t.b) {
    if (b.mh >= .5 || b.wd) continue; // podcienia / nadwieszenia i landmarki bez zmian
    const o = ringOf(b.o); let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
    for (const [x, z] of o) { x0 = Math.min(x0, x); z0 = Math.min(z0, z); x1 = Math.max(x1, x); z1 = Math.max(z1, z); }
    const near = new Set<Side>();
    for (let gx = Math.floor(x0 / G); gx <= Math.floor(x1 / G); gx++) for (let gz = Math.floor(z0 / G); gz <= Math.floor(z1 / G); gz++)
      for (const s of grid.get(gx + ',' + gz) ?? []) if (s.bb[0] <= x1 && s.bb[2] >= x0 && s.bb[1] <= z1 && s.bb[3] >= z0) near.add(s);
    if (!near.size) continue;
    let depth = 0, onRoad = false;
    for (const s of near) {
      for (const [x, z] of o) { const d = off(s, x, z); if (d < 0) continue; depth = Math.max(depth, s.C - d); if (d < s.hw + CLIP.kerb) onRoad = true; }
      const m: XZ = [(s.a[0] + s.b[0]) / 2 + s.n[0] * s.hw / 2, (s.a[1] + s.b[1]) / 2 + s.n[1] * s.hw / 2]; if (pip(o, m[0], m[1])) onRoad = true;
    }
    if (depth < CLIP.min) continue;
    if (onRoad) { deep++; continue; }
    const holes = (b.i ?? []).map(ringOf), A0 = Math.abs(sArea(o)) - holes.reduce((s, h) => s + Math.abs(sArea(h)), 0);
    const quads = [...near].map(s => [[s.a, s.b, [s.b[0] + s.n[0] * s.C, s.b[1] + s.n[1] * s.C], [s.a[0] + s.n[0] * s.C, s.a[1] + s.n[1] * s.C]]] as unknown as [number, number][][]);
    let res: [number, number][][][];
    try { res = pc.difference([[o, ...holes]] as unknown as [number, number][][][], ...quads); } catch { continue; }
    let best: [number, number][][] | null = null, bA = 0;
    for (const poly of res) { const A = Math.abs(sArea(poly[0])) - poly.slice(1).reduce((s, h) => s + Math.abs(sArea(h)), 0); if (A > bA) { bA = A; best = poly; } }
    if (!best || bA < A0 * CLIP.keep) { deep++; continue; }
    const fix = (r: [number, number][], ccw: boolean): number[] => {
      const q = r.slice(0, r.length > 1 && r[0][0] === r[r.length - 1][0] && r[0][1] === r[r.length - 1][1] ? -1 : undefined).filter((v, i, A) => i === 0 || Math.hypot(v[0] - A[i - 1][0], v[1] - A[i - 1][1]) > .05);
      if ((sArea(q) > 0) !== ccw) q.reverse(); return q.flatMap(v => [Math.round(v[0] * 100) / 100, Math.round(v[1] * 100) / 100]);
    };
    const ccw = sArea(o) > 0; b.o = fix(best[0], ccw);
    if (best.length > 1) b.i = best.slice(1).map((h, k) => fix(h, holes[k] ? sArea(holes[k]) > 0 : !ccw)); else delete b.i;
    clipped++; m2 += A0 - bA;
  }
  return { clipped, deep, m2: Math.round(m2) };
}
