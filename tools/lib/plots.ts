// Posesje domów jednorodzinnych i płoty (04.12.2026, przebudowa wg wskazania właściciela projektu).
// Wzór z polskich osiedli i wsi: kwartał między ulicami dzielony na działki bez nakładania – front działki (ogrodzenie
// z bramą i furtką) na granicy pasa drogowego, czyli za zewnętrzną krawędzią chodnika; granica z sąsiadem to jedna wspólna
// linia (jeden płot, nie dwa równoległe z korytarzem); tyły działek z dwóch ulic stykają się płot w płot. Działka jest
// prostokątem ułożonym względem ulicy frontowej (kąty proste), ograniczonym przez ulice, sąsiednie działki i budynki.
//
// Algorytm (na kafel, z marginesem z sąsiednich kafli): siatka G m wspólna dla świata. Komórki: ulica z chodnikiem albo
// woda (zablokowane), budynek (właściciel = budynek), reszta wolna. Każda wolna komórka dostaje najbliższy budynek
// (odległość po siatce, nie przez ulicę) – podział planarny, więc granice dwóch działek są wspólne. Komórka zostaje
// w działce domu tylko w jego prostokącie (bok PLOT.side m od domu, tył PLOT.back m za domem, przód do ulicy).
// Płot = krawędzie siatki między działką domu a czymś innym (ulica, sąsiad, wolny teren), łańcuchy między węzłami
// uproszczone do prostych odcinków (węzły wspólne – sąsiedzi pasują do siebie). Każdy odcinek zapisany raz.
// Wynik: TileFence w kaflu (shared/src/tiles/types.ts); rysowanie client/src/world/tiles/props.ts, kolizje world.ts.
import { LANE_W } from '../../shared/src/tiles/build';
import { SW_W, TILE_SIZE, type TileBuilding, type TileData, type TileFence, type TileRoad } from '../../shared/src/tiles/types';

type XZ = [number, number];
/** siatka [m], margines z sąsiednich kafli [m], zasięg działki w bok i do tyłu od domu [m], uproszczenie łańcuchów [m],
 *  najkrótszy front z bramą [m], szerokość bramy wjazdowej i furtki [m] */
export const PLOT = { G: .5, margin: 45, side: 20, back: 25, frontMax: 30, dp: .9, minFront: 5.5, drive: 3.4, wicket: 1 };
const ring = (f: number[]): XZ[] => { const o: XZ[] = []; for (let i = 0; i < f.length; i += 2) o.push([f[i], f[i + 1]]); return o; };
const area = (r: XZ[]) => { let s = 0; for (let i = 0; i < r.length; i++) { const a = r[i], b = r[(i + 1) % r.length]; s += a[0] * b[1] - b[0] * a[1]; } return s / 2; };
const r1 = (v: number) => Math.round(v * 10) / 10;
const hash = (n: number) => { let h = n | 0; h = Math.imul(h ^ (h >>> 16), 0x45d9f3b); h = Math.imul(h ^ (h >>> 16), 0x45d9f3b); return (h ^ (h >>> 16)) >>> 0; };
const HOUSE_T = new Set(['house', 'detached', 'semidetached_house', 'bungalow', 'villa', 'farm', 'residential', 'yes']);

interface B { b: TileBuilding; o: XZ[]; c: XZ; A: number; house: boolean;
  /** układ działki: Q punkt na osi ulicy, t wzdłuż ulicy, n od ulicy w stronę domu; zakres domu u0..u1, v0..v1; vf krawędź ulicy */
  fr?: { Q: XZ; t: XZ; n: XZ; u0: number; u1: number; v0: number; v1: number; vf: number } }

const dp = (p: XZ[], eps: number): XZ[] => { if (p.length < 3) return p.slice(); const keep = new Uint8Array(p.length); keep[0] = keep[p.length - 1] = 1; const st: [number, number][] = [[0, p.length - 1]];
  while (st.length) { const [i0, i1] = st.pop()!; const a = p[i0], b = p[i1], dx = b[0] - a[0], dz = b[1] - a[1], L = Math.hypot(dx, dz); let md = 0, mi = -1;
    for (let i = i0 + 1; i < i1; i++) { const d = L > 1e-6 ? Math.abs((p[i][0] - a[0]) * dz - (p[i][1] - a[1]) * dx) / L : Math.hypot(p[i][0] - a[0], p[i][1] - a[1]); if (d > md) { md = d; mi = i; } }
    if (md > eps && mi > 0) { keep[mi] = 1; st.push([i0, mi], [mi, i1]); } }
  return p.filter((_, i) => keep[i]); };
/** odcinek przycięty do prostokąta (Liang–Barsky) */
const clipSeg = (a: XZ, b: XZ, x0: number, z0: number, x1: number, z1: number): [XZ, XZ] | null => {
  let t0 = 0, t1 = 1; const dx = b[0] - a[0], dz = b[1] - a[1];
  for (const [p, q] of [[-dx, a[0] - x0], [dx, x1 - a[0]], [-dz, a[1] - z0], [dz, z1 - a[1]]]) {
    if (Math.abs(p) < 1e-12) { if (q < 0) return null; continue; } const r = q / p; if (p < 0) t0 = Math.max(t0, r); else t1 = Math.min(t1, r); if (t0 > t1) return null; }
  return [[a[0] + dx * t0, a[1] + dz * t0], [a[0] + dx * t1, a[1] + dz * t1]];
};

/** final: po zbudowaniu płyt chodników (swp) – pas drogowy = jezdnia + rzeczywisty chodnik z kafli; wcześniej przybliżenie
 *  (chodnik SW_W po obu stronach) na potrzeby kroków potoku, które omijają płoty */
export function makePlots(tiles: Map<string, TileData>, final = false): { plots: number; skipped: number; segs: number } {
  const P = PLOT, C = 40, bg = new Map<string, B[]>(), rg = new Map<string, { a: XZ; b: XZ; hw: number; hc: number; r: TileRoad }[]>();
  const put = <T>(m: Map<string, T[]>, x0: number, z0: number, x1: number, z1: number, v: T) => { for (let i = Math.floor(x0 / C); i <= Math.floor(x1 / C); i++) for (let j = Math.floor(z0 / C); j <= Math.floor(z1 / C); j++) { const k = i + ',' + j; let l = m.get(k); if (!l) m.set(k, l = []); l.push(v); } };
  const inBox = <T>(m: Map<string, T[]>, x0: number, z0: number, x1: number, z1: number) => { const s = new Set<T>(); for (let i = Math.floor(x0 / C); i <= Math.floor(x1 / C); i++) for (let j = Math.floor(z0 / C); j <= Math.floor(z1 / C); j++) for (const v of m.get(i + ',' + j) ?? []) s.add(v); return s; };
  const water: XZ[][] = [];
  for (const t of tiles.values()) {
    for (const b of t.b) {
      if (b.part || b.mh >= .5) continue;
      const o = ring(b.o), A = Math.abs(area(o)); let cx = 0, cz = 0; for (const p of o) { cx += p[0]; cz += p[1]; }
      const q: B = { b, o, c: [cx / o.length, cz / o.length], A, house: b.st === 'dom' && A >= 45 && A <= 450 && HOUSE_T.has(b.t) };
      if (!q.house && A < 120) continue; // drobne budynki gospodarcze zostają w ogrodzie
      put(bg, Math.min(...o.map(p => p[0])), Math.min(...o.map(p => p[1])), Math.max(...o.map(p => p[0])), Math.max(...o.map(p => p[1])), q);
    }
    for (const r of t.r) {
      if (r.tu || r.bp || ['motorway', 'steps'].includes(r.k)) continue;
      // granica pasa drogowego: jezdnia + chodnik (albo pobocze); płot stoi tuż za nią
      const p = ring(r.p), hw = r.w / 2 + (r.sw ? SW_W : LANE_W[r.k] ? .3 : 0) + .1, hc = Math.max(r.w, r.wa ?? 0, r.wb ?? 0) / 2 + .3;
      for (let i = 0; i + 1 < p.length; i++) { const a = p[i], b = p[i + 1]; put(rg, Math.min(a[0], b[0]) - hw, Math.min(a[1], b[1]) - hw, Math.max(a[0], b[0]) + hw, Math.max(a[1], b[1]) + hw, { a, b, hw, hc, r }); }
    }
    for (const a of t.a) if (a.k === 'water') water.push(ring(a.o));
  }
  const segDist = (s: { a: XZ; b: XZ }, x: number, z: number) => { const dx = s.b[0] - s.a[0], dz = s.b[1] - s.a[1], L2 = dx * dx + dz * dz || 1e-9, t = Math.max(0, Math.min(1, ((x - s.a[0]) * dx + (z - s.a[1]) * dz) / L2)); return { d: Math.hypot(s.a[0] + dx * t - x, s.a[1] + dz * t - z), t, qx: s.a[0] + dx * t, qz: s.a[1] + dz * t }; };
  // układ działki każdego domu: ulica frontowa = najbliższa jezdnia (do 45 m od krawędzi)
  let skipped = 0;
  for (const l of bg.values()) for (const h of l) {
    if (!h.house || h.fr !== undefined) continue;
    let best: { s: { a: XZ; b: XZ; hw: number; hc: number; r: TileRoad }; d: number; qx: number; qz: number } | null = null;
    for (const s of inBox(rg, h.c[0] - 45, h.c[1] - 45, h.c[0] + 45, h.c[1] + 45)) { if (!LANE_W[s.r.k] || s.r.br) continue; const q = segDist(s, h.c[0], h.c[1]); if (q.d - s.hw < 45 && (!best || q.d - s.hw < best.d - best.s.hw)) best = { s, ...q }; }
    if (!best) { h.house = false; skipped++; continue; }
    let nx = h.c[0] - best.qx, nz = h.c[1] - best.qz; const nl = Math.hypot(nx, nz); if (nl < 1) { h.house = false; skipped++; continue; } nx /= nl; nz /= nl;
    // kierunek frontu wyrównany do odcinka ulicy (prostopadle do niej), nie do środka domu
    const sx = best.s.b[0] - best.s.a[0], sz = best.s.b[1] - best.s.a[1], sl = Math.hypot(sx, sz) || 1; let tx = sx / sl, tz = sz / sl; let mx = -tz, mz = tx; if (mx * nx + mz * nz < 0) { mx = -mx; mz = -mz; } nx = mx; nz = mz; tx = nz; tz = -nx;
    const Q: XZ = [best.qx, best.qz], uv = (p: XZ): XZ => [(p[0] - Q[0]) * tx + (p[1] - Q[1]) * tz, (p[0] - Q[0]) * nx + (p[1] - Q[1]) * nz];
    const hv = h.o.map(uv);
    h.fr = { Q, t: [tx, tz], n: [nx, nz], u0: Math.min(...hv.map(p => p[0])), u1: Math.max(...hv.map(p => p[0])), v0: Math.min(...hv.map(p => p[1])), v1: Math.max(...hv.map(p => p[1])), vf: best.s.hw };
    if (h.fr.v0 - h.fr.vf > P.frontMax) { h.house = false; skipped++; } // dom daleko od ulicy (w głębi, przy dojeździe): bez działki
  }

  const G = final ? P.G : 1, M = P.margin, N = Math.round((TILE_SIZE + 2 * M) / G);
  const BLOCK = -2, FREE = -1;
  let plots = 0, segs = 0;
  const pip = (r: XZ[], x: number, z: number) => { let c = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) { const a = r[i], b = r[j]; if ((a[1] > z) !== (b[1] > z) && x < (b[0] - a[0]) * (z - a[1]) / (b[1] - a[1]) + a[0]) c = !c; } return c; };
  for (const tile of tiles.values()) {
    const X0 = tile.x * TILE_SIZE, Z0 = tile.y * TILE_SIZE, x0 = X0 - M, z0 = Z0 - M;
    const builds = [...inBox(bg, x0, z0, x0 + N * G, z0 + N * G)];
    if (!builds.some(b => b.house && b.c[0] >= X0 - 30 && b.c[0] < X0 + TILE_SIZE + 30 && b.c[1] >= Z0 - 30 && b.c[1] < Z0 + TILE_SIZE + 30)) continue;
    const lab = new Int32Array(N * N).fill(FREE), dist = new Float32Array(N * N).fill(1e9);
    const fillPoly = (rs: XZ[][], v: number) => { // komórki ze środkiem w wielokącie (pierścienie: obrys i dziury)
      const zs = rs.flatMap(o => o.map(p => p[1])), r0 = Math.max(0, Math.floor((Math.min(...zs) - z0) / G)), r1_ = Math.min(N - 1, Math.ceil((Math.max(...zs) - z0) / G));
      for (let r = r0; r <= r1_; r++) { const z = z0 + (r + .5) * G, xs: number[] = [];
        for (const o of rs) for (let i = 0; i < o.length; i++) { const a = o[i], b = o[(i + 1) % o.length]; if ((a[1] > z) !== (b[1] > z)) xs.push(a[0] + (z - a[1]) * (b[0] - a[0]) / (b[1] - a[1])); }
        xs.sort((p, q) => p - q);
        for (let q = 0; q + 1 < xs.length; q += 2) for (let c = Math.max(0, Math.ceil((xs[q] - x0) / G - .5)); c <= Math.min(N - 1, Math.floor((xs[q + 1] - x0) / G - .5)); c++) { lab[r * N + c] = v; if (v >= 0) dist[r * N + c] = 0; } }
    };
    // ulice z chodnikami: pasy (kapsuły) zablokowane
    for (const s0 of inBox(rg, x0, z0, x0 + N * G, z0 + N * G)) {
      const s = final ? { ...s0, hw: s0.hc } : s0;
      const c0 = Math.max(0, Math.floor((Math.min(s.a[0], s.b[0]) - s.hw - x0) / G)), c1 = Math.min(N - 1, Math.ceil((Math.max(s.a[0], s.b[0]) + s.hw - x0) / G));
      const rr0 = Math.max(0, Math.floor((Math.min(s.a[1], s.b[1]) - s.hw - z0) / G)), rr1 = Math.min(N - 1, Math.ceil((Math.max(s.a[1], s.b[1]) + s.hw - z0) / G));
      for (let r = rr0; r <= rr1; r++) for (let c = c0; c <= c1; c++) if (segDist(s, x0 + (c + .5) * G, z0 + (r + .5) * G).d < s.hw) lab[r * N + c] = BLOCK;
    }
    for (const w of water) { if (w.every(p => p[0] < x0) || w.every(p => p[0] > x0 + N * G) || w.every(p => p[1] < z0) || w.every(p => p[1] > z0 + N * G)) continue; fillPoly([w], BLOCK); }
    // chodniki z kafli (płyty swp): płot na ich zewnętrznej krawędzi
    if (final) for (let i = Math.floor(x0 / TILE_SIZE); i <= Math.floor((x0 + N * G) / TILE_SIZE); i++) for (let j = Math.floor(z0 / TILE_SIZE); j <= Math.floor((z0 + N * G) / TILE_SIZE); j++)
      for (const pg of tiles.get(i + '_' + j)?.swp ?? []) fillPoly(pg.map(ring), BLOCK);
    builds.forEach((b, i) => fillPoly([b.o], i));
    // najbliższy budynek po siatce (dwa przejścia w przód i w tył, dwa razy – obchodzi ulice)
    const W1 = G, W2 = G * Math.SQRT2;
    const relax = (q: number, p: number, w: number) => { if (lab[p] >= 0) { const d = dist[p] + w; if (d < dist[q]) { dist[q] = d; lab[q] = lab[p]; } } };
    for (let it = 0; it < 2; it++) {
      for (let r = 0; r < N; r++) for (let c = 0; c < N; c++) { const q = r * N + c; if (lab[q] === BLOCK) continue;
        if (c > 0) relax(q, q - 1, W1); if (r > 0) { relax(q, q - N, W1); if (c > 0) relax(q, q - N - 1, W2); if (c + 1 < N) relax(q, q - N + 1, W2); } }
      for (let r = N - 1; r >= 0; r--) for (let c = N - 1; c >= 0; c--) { const q = r * N + c; if (lab[q] === BLOCK) continue;
        if (c + 1 < N) relax(q, q + 1, W1); if (r + 1 < N) { relax(q, q + N, W1); if (c + 1 < N) relax(q, q + N + 1, W2); if (c > 0) relax(q, q + N - 1, W2); } }
    }
    // pas wokół budynków innych niż domy (bez działki); reszta terenu wolna do podziału
    const other = new Uint8Array(N * N);
    for (let q = 0; q < N * N; q++) { const l = lab[q]; if (l < 0 || dist[q] === 0) continue; if (!builds[l].house && dist[q] <= 3) other[q] = 1; lab[q] = FREE; }
    // podział na działki w układzie ulicy: komórka należy do domu, do którego jest najbliżej w bok (u) albo w tył (v) –
    // granice to proste prostopadłe i równoległe do ulicy (pasy działek od ulicy w głąb, tyły płot w płot)
    const score = new Float32Array(N * N).fill(1e9);
    builds.forEach((b, i) => { if (!b.house) return; const f = b.fr!, ua = f.u0 - P.side, ub = f.u1 + P.side, va = f.vf - 1, vb = f.v1 + P.back;
      const W = [[ua, va], [ub, va], [ub, vb], [ua, vb]].map(([u, v]) => [f.Q[0] + f.t[0] * u + f.n[0] * v, f.Q[1] + f.t[1] * u + f.n[1] * v]);
      const c0 = Math.max(0, Math.floor((Math.min(...W.map(p => p[0])) - x0) / G)), c1 = Math.min(N - 1, Math.ceil((Math.max(...W.map(p => p[0])) - x0) / G));
      const r0 = Math.max(0, Math.floor((Math.min(...W.map(p => p[1])) - z0) / G)), r1_ = Math.min(N - 1, Math.ceil((Math.max(...W.map(p => p[1])) - z0) / G));
      for (let r = r0; r <= r1_; r++) for (let c = c0; c <= c1; c++) { const q = r * N + c; if (lab[q] === BLOCK || dist[q] === 0 || other[q]) continue;
        const x = x0 + (c + .5) * G, z = z0 + (r + .5) * G, u = (x - f.Q[0]) * f.t[0] + (z - f.Q[1]) * f.t[1], v = (x - f.Q[0]) * f.n[0] + (z - f.Q[1]) * f.n[1];
        if (u < ua || u > ub || v > vb) continue;
        const du = Math.max(0, f.u0 - u, u - f.u1), dv = Math.max(0, v - f.v1), s = du * 1000 + dv; // najpierw odległość w bok (granice boczne proste aż do tyłu), potem w tył
        if (s < score[q]) { score[q] = s; lab[q] = i; } } });
    // działka spójna z domem (bez kawałków za ulicą albo za cudzym ogrodem)
    { const ok = new Uint8Array(N * N), st: number[] = [];
      for (let q = 0; q < N * N; q++) if (dist[q] === 0 && lab[q] >= 0 && builds[lab[q]].house) { ok[q] = 1; st.push(q); }
      while (st.length) { const q = st.pop()!, c = q % N, l = lab[q];
        for (const p of [c > 0 ? q - 1 : -1, c + 1 < N ? q + 1 : -1, q - N, q + N]) if (p >= 0 && p < N * N && !ok[p] && lab[p] === l) { ok[p] = 1; st.push(p); } }
      for (let q = 0; q < N * N; q++) if (lab[q] >= 0 && !ok[q] && dist[q] > 0) lab[q] = FREE; }
    // krawędzie siatki między działką domu a czymś innym; węzeł = (c, r) w siatce węzłów (N+1)²
    const isH = (l: number) => l >= 0 && builds[l].house;
    const edges = new Map<number, { o: number; a: number; b: number }[]>(); // węzeł -> [inny węzeł, para właścicieli]
    const addE = (n1: number, n2: number, a: number, b: number) => { const lo = Math.min(a, b), hi = Math.max(a, b); for (const [p, q] of [[n1, n2], [n2, n1]]) { let l = edges.get(p); if (!l) edges.set(p, l = []); l.push({ o: q, a: lo, b: hi }); } };
    const node = (c: number, r: number) => r * (N + 1) + c;
    for (let r = 0; r < N; r++) for (let c = 0; c < N; c++) { const a = lab[r * N + c];
      if (c + 1 < N) { const b = lab[r * N + c + 1]; if (a !== b && (isH(a) || isH(b)) && !(dist[r * N + c] === 0 && dist[r * N + c + 1] === 0)) addE(node(c + 1, r), node(c + 1, r + 1), a, b); }
      if (r + 1 < N) { const b = lab[(r + 1) * N + c]; if (a !== b && (isH(a) || isH(b)) && !(dist[r * N + c] === 0 && dist[(r + 1) * N + c] === 0)) addE(node(c, r + 1), node(c + 1, r + 1), a, b); } }
    // łańcuchy: od węzła, w którym zbiega się inna liczba krawędzi niż 2 albo zmienia się para właścicieli
    const used = new Set<string>(), ek = (p: number, q: number) => p < q ? p + '_' + q : q + '_' + p;
    const xz = (n: number): XZ => [x0 + (n % (N + 1)) * G, z0 + Math.floor(n / (N + 1)) * G];
    const junction = (n: number) => { const l = edges.get(n)!; return l.length !== 2 || l[0].a !== l[1].a || l[0].b !== l[1].b; };
    const chains: { p: XZ[]; a: number; b: number }[] = [];
    const walk = (s: number, e0: { o: number; a: number; b: number }) => { const pts = [s]; let cur = s, e = e0;
      while (true) { used.add(ek(cur, e.o)); pts.push(e.o); cur = e.o; if (cur === s || junction(cur)) break;
        const nx = edges.get(cur)!.find(f => !used.has(ek(cur, f.o)) && f.a === e.a && f.b === e.b); if (!nx) break; e = nx; }
      chains.push({ p: pts.map(xz), a: e0.a, b: e0.b }); };
    for (const [n, l] of edges) if (junction(n)) for (const e of l) if (!used.has(ek(n, e.o))) walk(n, e);
    for (const [n, l] of edges) for (const e of l) if (!used.has(ek(n, e.o))) walk(n, e); // pętle bez węzłów (działka otoczona wolnym terenem)
    // odcinki płotu na kafel: uproszczone łańcuchy, przycięte do kafla; przy ścianie domu (dom przy granicy) bez płotu
    const near = (b: B, x: number, z: number) => { let d = 1e9; for (let i = 0; i < b.o.length; i++) d = Math.min(d, segDist({ a: b.o[i], b: b.o[(i + 1) % b.o.length] }, x, z).d); return d; };
    const out = new Map<number, { s: number[]; g: number[] }>();
    const front = new Map<number, [XZ, XZ][]>(); // odcinki frontu (od strony ulicy) na bramy
    for (const ch of chains) {
      const own = isH(ch.a) ? ch.a : ch.b, other = own === ch.a ? ch.b : ch.a, pts = dp(ch.p, P.dp);
      const owners = [ch.a, ch.b].filter(isH);
      for (let i = 0; i + 1 < pts.length; i++) {
        const a = pts[i], b = pts[i + 1], L = Math.hypot(b[0] - a[0], b[1] - a[1]); if (L < .3) continue;
        const m: XZ = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
        if (owners.some(o => near(builds[o], m[0], m[1]) < .8 && near(builds[o], a[0], a[1]) < 1.2 && near(builds[o], b[0], b[1]) < 1.2)) continue;
        if (other === BLOCK) { const f = builds[own].fr!, v = (m[0] - f.Q[0]) * f.n[0] + (m[1] - f.Q[1]) * f.n[1]; if (v < f.v0) { let l = front.get(own); if (!l) front.set(own, l = []); l.push([a, b]); continue; } }
        const cs = clipSeg(a, b, X0, Z0, X0 + TILE_SIZE, Z0 + TILE_SIZE); if (!cs) continue;
        let o = out.get(own); if (!o) out.set(own, o = { s: [], g: [] }); o.s.push(r1(cs[0][0]), r1(cs[0][1]), r1(cs[1][0]), r1(cs[1][1])); segs++;
      }
    }
    // front: brama wjazdowa po stronie szerszego odstępu dom–granica, furtka na wprost domu (na najdłuższym odcinku frontu)
    for (const [own, fs] of front) {
      const h = builds[own], f = h.fr!, U = (p: XZ) => (p[0] - f.Q[0]) * f.t[0] + (p[1] - f.Q[1]) * f.t[1];
      let o = out.get(own); if (!o) out.set(own, o = { s: [], g: [] });
      let bi = -1, bl = 0; fs.forEach(([a, b], i) => { const L = Math.hypot(b[0] - a[0], b[1] - a[1]), par = Math.abs(U(b) - U(a)) / (L || 1); if (par > .9 && L > bl) { bl = L; bi = i; } });
      fs.forEach(([a, b], i) => {
        const pieces: [XZ, XZ][] = [], gates: [XZ, XZ, number][] = [];
        if (i === bi && bl >= P.minFront) {
          const ua = U(a), ub = U(b), lo = Math.min(ua, ub), hi = Math.max(ua, ub), at = (u: number): XZ => { const t = (u - ua) / (ub - ua); return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]; };
          const DW = P.drive, PW = P.wicket, gl = f.u0 - lo, gh = hi - f.u1;
          let dc = Math.max(gl, gh) >= DW + .8 ? (gh >= gl ? hi - .6 - DW / 2 : lo + .6 + DW / 2) : (hash(h.b.id) % 2 ? hi - .6 - DW / 2 : lo + .6 + DW / 2);
          let pc = Math.max(lo + .8, Math.min(hi - .8, (f.u0 + f.u1) / 2));
          if (Math.abs(pc - dc) < DW / 2 + PW / 2 + .6) pc = dc > (lo + hi) / 2 ? dc - DW / 2 - .6 - PW / 2 : dc + DW / 2 + .6 + PW / 2;
          dc = Math.max(lo + .2 + DW / 2, Math.min(hi - .2 - DW / 2, dc));
          const gs = ([[dc - DW / 2, dc + DW / 2, 1], [pc - PW / 2, pc + PW / 2, 0]] as [number, number, number][]).filter(([g0, g1]) => g0 >= lo && g1 <= hi);
          // bez nakładania bram (wąski front: tylko brama wjazdowa)
          const ok = gs.length === 2 && (gs[0][1] <= gs[1][0] || gs[1][1] <= gs[0][0]) ? gs : gs.slice(0, 1);
          const sorted = ok.map(([g0, g1, k]) => (ub > ua ? [g0, g1, k] : [g1, g0, k]) as [number, number, number]).sort((x, y) => (x[0] - ua) * Math.sign(ub - ua) - (y[0] - ua) * Math.sign(ub - ua));
          let cur = a; for (const [g0, g1, k] of sorted) { const p0 = at(g0), p1 = at(g1); pieces.push([cur, p0]); gates.push([p0, p1, k]); cur = p1; } pieces.push([cur, b]);
        } else pieces.push([a, b]);
        for (const [p, q] of pieces) { if (Math.hypot(q[0] - p[0], q[1] - p[1]) < .3) continue; const cs = clipSeg(p, q, X0, Z0, X0 + TILE_SIZE, Z0 + TILE_SIZE); if (!cs) continue; o!.s.push(r1(cs[0][0]), r1(cs[0][1]), r1(cs[1][0]), r1(cs[1][1])); segs++; }
        for (const [p, q, k] of gates) { const m: XZ = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2]; if (m[0] < X0 || m[0] >= X0 + TILE_SIZE || m[1] < Z0 || m[1] >= Z0 + TILE_SIZE) continue; o!.g.push(r1(p[0]), r1(p[1]), r1(q[0]), r1(q[1]), k); }
      });
    }
    const fe: TileFence[] = [];
    for (const [own, o] of out) { if (!o.s.length && !o.g.length) continue; const hs = hash(builds[own].b.id); fe.push({ s: o.s, g: o.g, k: hs % 10 < 4 ? 1 : hs % 10 < 7 ? 0 : hs % 10 < 9 ? 2 : 3 });
      const c = builds[own].c; if (c[0] >= X0 && c[0] < X0 + TILE_SIZE && c[1] >= Z0 && c[1] < Z0 + TILE_SIZE) plots++; }
    if (fe.length) tile.fe = fe; else delete tile.fe;
  }
  return { plots, skipped, segs };
}
