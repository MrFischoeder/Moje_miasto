// Nabrzeża i tafla wody (teren z NMT + obrysy wody z OSM):
//  - poziom tafli wody w kaflu (mediana NMT w głębi wody, wygładzona między kaflami): woda płaska, nie „wspina się” na skarpy,
//  - dno pod wodą obniżone (teren nie przebija tafli), przy nabrzeżach głęboko (stroma ściana koryta za murem),
//  - nabrzeża miejskie (zabudowa lub ulice w pobliżu, brzeg co najmniej 0,8 m nad wodą): korona nabrzeża w wierzchołkach
//    obrysu (mediana terenu 6–14 m od brzegu, wygładzona wzdłuż brzegu); teren 1,2–7 m od brzegu wyrównany do korony.
//    Mur i bruk rysuje client/src/world/tiles/tileView.ts po gładkim obrysie z OSM; fizyka: pas bruku jako pomost (world.ts).
// Oryginalny NMT: kopia w .cache/terrain-orig/<miasto> (narzędzie można uruchamiać wielokrotnie).
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import { DemTile, Terrain } from '../../shared/src/world/terrain';
import { LANE_W } from '../../shared/src/tiles/build';
import pc from 'polygon-clipping';
import { QUAY_W, quaySegments, reach, slopeW, slopeY } from '../../shared/src/world/quays';
import { SW_W, TILE_SIZE, type TileData } from '../../shared/src/tiles/types';

type XZ = [number, number];
/** Nabrzeża uproszczone (03.12.2026, wskazanie właściciela projektu): brzeg z prostych odcinków (Douglas–Peucker BANK_DP m,
 *  bez wygładzania w łuki), wszędzie jednolity mur z brukiem (bez skarp), teren za murem równo z koroną do FLAT_D m
 *  i łagodnie do terenu do FLAT_D2 m (bez nierównych brył na wyspach i groblach). */
export const BANKS = { BANK_DP: 5, FLAT_D: 20, FLAT_D2: 32, allWalls: true,
  /** siatka wody [m], kroki domknięcia i otwarcia (komórki), najmniejsza wysepka [m²] */
  G: 4, close: 1, open: 1, minIsland: 400,
  /** brzeg jak z klocków (03.12.2026): wierzchołki na wspólnej siatce świata (co G/2 m), tylko odcinki 0°, 45° i 90°,
   *  bez Douglasa–Peuckera – sąsiednie kafle i odcinki pasują do siebie same */
  lego: true,
  /** schodki siatki scalone w długie proste (Douglas–Peucker po wierzchołkach siatki; wierzchołki zostają na siatce) */
  legoDP: 3,
  /** pas przy moście bez zmian terenu i bez nabrzeża: szerokość pomostu + (8 − bridgeCore) m z każdej strony (było 8 m) */
  bridgeCore: 6,
  /** najwyższa korona nabrzeża nad lustrem wody [m] */
  maxCrown: 5 };
const ring = (f: number[]): XZ[] => { const o: XZ[] = []; for (let i = 0; i < f.length; i += 2) o.push([f[i], f[i + 1]]); return o; };
const pip = (r: XZ[], x: number, z: number) => { let c = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) { const a = r[i], b = r[j]; if ((a[1] > z) !== (b[1] > z) && x < (b[0] - a[0]) * (z - a[1]) / (b[1] - a[1]) + a[0]) c = !c; } return c; };
const median = (a: number[]) => { if (!a.length) return NaN; const s = a.slice().sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };
const r2 = (v: number) => Math.round(v * 100) / 100;

export function bakeWaterBanks(root: string, city: string, tiles: Map<string, TileData>): { tiles: number; quayVerts: number; demTiles: number } | null {
  const dir = join(root, 'client/public/terrain', city), orig = join(root, '.cache/terrain-orig', city), tf = join(root, 'client/public/terrain', `${city}.bin.gz`);
  if (!existsSync(dir) || !existsSync(tf)) return null;
  const marker = join(dir, '.nabrzeza');
  if (!existsSync(orig)) {
    if (existsSync(marker)) { console.warn(`nabrzeża: brak kopii oryginalnego NMT w ${orig} (teren już przetworzony) — pomijam`); return null; }
    mkdirSync(join(root, '.cache/terrain-orig'), { recursive: true }); cpSync(dir, orig, { recursive: true });
  }
  const tb = gunzipSync(readFileSync(tf)), coarse = Terrain.parse(tb.buffer.slice(tb.byteOffset, tb.byteOffset + tb.byteLength));
  const dem = new Map<string, DemTile>();
  for (const f of readdirSync(orig)) if (f.endsWith('.bin.gz')) { const b = gunzipSync(readFileSync(join(orig, f))); const t = DemTile.parse(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)); dem.set(t.tx + '_' + t.ty, t); }
  /** wysokość w układzie gry z oryginalnego NMT */
  // LiDAR jako ogólny wzór: teren wygładzony (średnia 5×5 punktów siatki 4 m, dwa razy ≈ okno 20 m), z sąsiednimi kaflami na brzegach
  {
    const raw = (x: number, z: number) => { const t = dem.get(Math.floor(x / TILE_SIZE) + '_' + Math.floor(z / TILE_SIZE)); if (t) { const v = t.sample(x, z); if (!Number.isNaN(v)) return v + t.ref - coarse.ref; } return coarse.coarse(x, z); };
    const R = 2, sm = new Map<string, Float32Array>();
    for (const [k, t] of dem) {
      const n = t.n, s = t.step, N = n + 2 * R, off = t.ref - coarse.ref, A = new Float32Array(N * N);
      for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { const ii = i - R, jj = j - R; A[j * N + i] = ii >= 0 && jj >= 0 && ii < n && jj < n && !Number.isNaN(t.h[jj * n + ii]) ? t.h[jj * n + ii] + off : raw(t.x0 + ii * s, t.z0 + jj * s); }
      const B = new Float32Array(N * N);
      for (let pass = 0; pass < 2; pass++) {
        for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { let a = 0, c = 0; for (let d = -R; d <= R; d++) { const q = i + d; if (q >= 0 && q < N) { a += A[j * N + q]; c++; } } B[j * N + i] = a / c; }
        for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { let a = 0, c = 0; for (let d = -R; d <= R; d++) { const q = j + d; if (q >= 0 && q < N) { a += B[q * N + i]; c++; } } A[j * N + i] = a / c; }
      }
      const h = new Float32Array(n * n); for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) h[j * n + i] = A[(j + R) * N + i + R] - off;
      sm.set(k, h);
    }
    for (const [k, h] of sm) { const t = dem.get(k)!; dem.set(k, new DemTile(t.tx, t.ty, t.step, t.n, t.ref, h)); }
  }
  const H = (x: number, z: number) => { const t = dem.get(Math.floor(x / TILE_SIZE) + '_' + Math.floor(z / TILE_SIZE)); if (t) { const v = t.sample(x, z); if (!Number.isNaN(v)) return v + t.ref - coarse.ref; } return coarse.coarse(x, z); };

  // --- rzeki i kanały bez obrysu wody w OSM (tylko oś): pas wody o szerokości cieku jako obszar wody (punkt 16).
  //     Wcześniej gra rysowała tam wstęgę po nieprzekształconym terenie, a nabrzeże sąsiedniej wody przebijało przez nią
  //     ukośnymi płatami. Pas dostaje taflę, obniżone dno i brzegi jak reszta rzeki; oś w obrysie wody nie jest rysowana. ---
  {
    const pipF = (r: number[], x: number, z: number) => { let c = false; for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) if ((r[i + 1] > z) !== (r[j + 1] > z) && x < (r[j] - r[i]) * (z - r[i + 1]) / (r[j + 1] - r[i + 1]) + r[i]) c = !c; return c; };
    let strips = 0, nid = -1;
    for (const t of tiles.values()) {
      const water = t.a.filter(a => a.k === 'water');
      const wet = (x: number, z: number) => water.some(a => pipF(a.o, x, z) && !(a.i ?? []).some(h => pipF(h, x, z)));
      const add: typeof t.a = [];
      for (const q of t.w ?? []) {
        if ((q.k !== 'river' && q.k !== 'canal') || q.wd < 5) continue;
        const P = ring(q.p), hw = q.wd / 2; if (P.length < 2) continue;
        const nrm = P.map((p, i) => { const a = P[Math.max(0, i - 1)], b = P[Math.min(P.length - 1, i + 1)], dx = b[0] - a[0], dz = b[1] - a[1], L = Math.hypot(dx, dz) || 1; return [-dz / L, dx / L] as XZ; });
        // przebiegi odcinków poza obrysami wody (środek odcinka na lądzie)
        let run: number[] = [];
        const flush = () => {
          if (run.length >= 2) {
            const L: number[] = [], R: number[] = [];
            for (const i of run) { L.push(r2(P[i][0] + nrm[i][0] * hw), r2(P[i][1] + nrm[i][1] * hw)); R.unshift(r2(P[i][0] - nrm[i][0] * hw), r2(P[i][1] - nrm[i][1] * hw)); }
            for (let k = 0; k < R.length; k += 2) L.push(R[k], R[k + 1]);
            add.push({ id: nid--, k: 'water', o: L }); strips++;
          }
          run = [];
        };
        for (let i = 0; i + 1 < P.length; i++) {
          const out = !wet((P[i][0] + P[i + 1][0]) / 2, (P[i][1] + P[i + 1][1]) / 2);
          if (out) { if (!run.length) run.push(i); run.push(i + 1); } else flush();
        }
        flush();
      }
      t.a.push(...add);
    }
    console.log(`nabrzeża: pasy wody z osi rzek i kanałów bez obrysu: ${strips}`);
  }


  // --- woda: wielokąty w kaflach, krawędzie brzegu (bez krawędzi cięcia kafli) ---
  interface Edge { a: XZ; b: XZ; tile: string; area: number; ring: number; i: number }
  const C = 16, eg = new Map<string, Edge[]>(), isBox = (t: TileData, p: XZ, q: XZ) => {
    const x0 = t.x * TILE_SIZE, z0 = t.y * TILE_SIZE, x1 = x0 + TILE_SIZE, z1 = z0 + TILE_SIZE, e = .05;
    return (Math.abs(p[0] - q[0]) < e && (Math.abs(p[0] - x0) < e || Math.abs(p[0] - x1) < e)) || (Math.abs(p[1] - q[1]) < e && (Math.abs(p[1] - z0) < e || Math.abs(p[1] - z1) < e));
  };
  /** małe zbiorniki (fontanny, oczka wodne): bez obróbki terenu i poziomu wody – rysowane jako niecki fontann */
  const areaOf = (f: number[]) => { let s = 0; for (let i = 0; i < f.length; i += 2) { const j = (i + 2) % f.length; s += f[i] * f[j + 1] - f[j] * f[i + 1]; } return Math.abs(s) / 2; };
  // mały obszar wody stykający się z dużym (kawałek rzeki przy śluzie, grobli, kanale): część rzeki, nie fontanna (punkt 16)
  const attached = new Set<object>();
  {
    const segD = (r: number[], x: number, z: number) => { let d = Infinity; for (let i = 0; i < r.length; i += 2) { const j = (i + 2) % r.length, ax = r[i], az = r[i + 1], dx = r[j] - ax, dz = r[j + 1] - az, L2 = dx * dx + dz * dz || 1e-9, u = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / L2)); d = Math.min(d, Math.hypot(ax + dx * u - x, az + dz * u - z)); } return d; };
    for (const t of tiles.values()) {
      const big = t.a.filter(a => a.k === 'water' && areaOf(a.o) >= 1500);
      for (const a of t.a) if (a.k === 'water' && areaOf(a.o) < 1500 && big.some(b => { for (let i = 0; i < a.o.length; i += 2) if (pip(ring(b.o), a.o[i], a.o[i + 1]) || segD(b.o, a.o[i], a.o[i + 1]) < 6) return true; return false; })) attached.add(a);
    }
  }
  const small = (a: { o: number[] }) => areaOf(a.o) < 1500 && !attached.has(a);
  const inWater = (x: number, z: number) => { const t = tiles.get(Math.floor(x / TILE_SIZE) + '_' + Math.floor(z / TILE_SIZE)); if (!t) return false; for (const a of t.a) if (a.k === 'water' && !small(a) && pip(ring(a.o), x, z) && !(a.i ?? []).some(h => pip(ring(h), x, z))) return true; return false; };
  // --- woda jako jedna całość (03.12.2026, wskazanie właściciela projektu): obrysy rzeki z OSM to wiele nakładających się
  //     kawałków (fragmenty multipoligonu, pasy z osi cieków), których wewnętrzne krawędzie rysowały się jak nabrzeża na wodzie.
  //     Wszystkie duże wody kafla (z marginesem z sąsiednich kafli) idą na siatkę BANKS.G m: domknięcie (szczeliny lądu do ok.
  //     2·G m między wodami → woda), otwarcie (drzazgi wody węższe niż ok. 2·G m → ląd), małe wysepki (< BANKS.minIsland m²) → woda.
  //     Z siatki jeden obrys (krawędzie komórek), uproszczony do prostych odcinków (Douglas–Peucker BANKS.BANK_DP m, także przy
  //     mostach); wierzchołki na granicy kafla na siatce wspólnej dla sąsiadów, więc kafle do siebie pasują. ---
  {
    const G = BANKS.G, N = Math.round(TILE_SIZE / G), M = 6, W = N + 2 * M;
    const areaF = (f: number[]) => { let s2 = 0; for (let i = 0; i < f.length; i += 2) { const j = (i + 2) % f.length; s2 += f[i] * f[j + 1] - f[j] * f[i + 1]; } return s2 / 2; };
    const dp = (p: XZ[], eps: number): XZ[] => { if (p.length < 3) return p.slice(); const keep = new Uint8Array(p.length); keep[0] = keep[p.length - 1] = 1; const st: [number, number][] = [[0, p.length - 1]];
      while (st.length) { const [i0, i1] = st.pop()!; const a = p[i0], b = p[i1], dx = b[0] - a[0], dz = b[1] - a[1], L = Math.hypot(dx, dz) || 1e-9; let md = 0, mi = -1;
        for (let i = i0 + 1; i < i1; i++) { const d = L > 1e-6 ? Math.abs((p[i][0] - a[0]) * dz - (p[i][1] - a[1]) * dx) / L : Math.hypot(p[i][0] - a[0], p[i][1] - a[1]); if (d > md) { md = d; mi = i; } }
        if (md > eps && mi > 0) { keep[mi] = 1; st.push([i0, mi], [mi, i1]); } }
      return p.filter((_, i) => keep[i]); };
    const isBig = (a: TileData['a'][number]) => a.k === 'water' && !small(a);
    const masks = new Map<string, Uint8Array>();
    let rings0 = 0, rings1 = 0, filled = 0, nudged = 0;
    for (const [k, t] of tiles) {
      if (!t.a.some(isBig)) continue;
      const x0 = t.x * TILE_SIZE - M * G, z0 = t.y * TILE_SIZE - M * G, A = new Uint8Array(W * W);
      // rasteryzacja: środek komórki w wielokącie (parzystość przecięć wierszami, dziury zdejmuje XOR)
      for (let di = -1; di <= 1; di++) for (let dj = -1; dj <= 1; dj++) {
        const u = tiles.get((t.x + di) + '_' + (t.y + dj)); if (!u) continue;
        for (const a of u.a) { if (!isBig(a)) continue; if (u === t) rings0 += 1 + (a.i?.length ?? 0);
          const m = new Uint8Array(W * W);
          for (const f of [a.o, ...(a.i ?? [])]) { const n = f.length / 2;
            for (let r = 0; r < W; r++) { const z = z0 + (r + .5) * G, xs: number[] = [];
              for (let i = 0; i < n; i++) { const ax = f[2 * i], az = f[2 * i + 1], bx = f[2 * ((i + 1) % n)], bz = f[2 * ((i + 1) % n) + 1]; if ((az > z) !== (bz > z)) xs.push(ax + (z - az) * (bx - ax) / (bz - az)); }
              xs.sort((p, q) => p - q);
              for (let q = 0; q + 1 < xs.length; q += 2) { const c0 = Math.max(0, Math.ceil((xs[q] - x0) / G - .5)), c1 = Math.min(W - 1, Math.floor((xs[q + 1] - x0) / G - .5)); for (let c = c0; c <= c1; c++) m[r * W + c] ^= 1; }
            } }
          for (let q = 0; q < m.length; q++) A[q] |= m[q];
        }
      }
      // morfologia (sąsiedztwo 4): domknięcie, potem otwarcie
      const step = (S: Uint8Array, grow: boolean) => { const O = new Uint8Array(W * W); for (let r = 0; r < W; r++) for (let c = 0; c < W; c++) { const v = (rr: number, cc: number) => rr < 0 || cc < 0 || rr >= W || cc >= W ? S[r * W + c] : S[rr * W + cc]; const n4 = [v(r, c), v(r - 1, c), v(r + 1, c), v(r, c - 1), v(r, c + 1)]; O[r * W + c] = grow ? (n4.some(x => x) ? 1 : 0) : (n4.every(x => x) ? 1 : 0); } return O; };
      let B = A; for (let s = 0; s < BANKS.close; s++) B = step(B, true); for (let s = 0; s < BANKS.close; s++) B = step(B, false);
      for (let s = 0; s < BANKS.open; s++) B = step(B, false); for (let s = 0; s < BANKS.open; s++) B = step(B, true);
      masks.set(k, B);
    }
    // małe wysepki (składowe lądu w całości wewnątrz kafla, mniejsze niż minIsland) → woda
    for (const [k, B] of masks) {
      const seen = new Uint8Array(W * W), lim = BANKS.minIsland / (G * G);
      for (let r = M; r < M + N; r++) for (let c = M; c < M + N; c++) { const s0 = r * W + c; if (B[s0] || seen[s0]) continue;
        const comp: number[] = [s0]; seen[s0] = 1; let edge = false;
        for (let q = 0; q < comp.length; q++) { const p = comp[q], rr = Math.floor(p / W), cc = p % W; if (rr <= M || cc <= M || rr >= M + N - 1 || cc >= M + N - 1) edge = true;
          for (const [dr, dc] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const r2_ = rr + dr, c2 = cc + dc; if (r2_ < M || c2 < M || r2_ >= M + N || c2 >= M + N) continue; const qq = r2_ * W + c2; if (!B[qq] && !seen[qq]) { seen[qq] = 1; comp.push(qq); } } }
        if (!edge && comp.length < lim) { for (const p of comp) B[p] = 1; filled += comp.length; } }
      masks.set(k, B);
    }
    for (const [k, B] of masks) {
      const t = tiles.get(k)!, X0 = t.x * TILE_SIZE, Z0 = t.y * TILE_SIZE;
      const wet = (c: number, r: number) => c >= 0 && r >= 0 && c < N && r < N && B[(r + M) * W + c + M] === 1;
      // krawędzie komórek: woda po prawej stronie kierunku (w układzie siatki)
      const out = new Map<number, number[]>(), key = (c: number, r: number) => r * (N + 1) + c, used = new Set<string>();
      const add = (c0: number, r0: number, c1: number, r1: number) => { const k0 = key(c0, r0); (out.get(k0) ?? out.set(k0, []).get(k0)!).push(key(c1, r1)); };
      for (let r = 0; r < N; r++) for (let c = 0; c < N; c++) { if (!wet(c, r)) continue;
        if (!wet(c, r - 1)) add(c, r, c + 1, r); if (!wet(c + 1, r)) add(c + 1, r, c + 1, r + 1);
        if (!wet(c, r + 1)) add(c + 1, r + 1, c, r + 1); if (!wet(c - 1, r)) add(c, r + 1, c, r); }
      const rings: XZ[][] = [];
      for (const [s, ends] of out) for (const e0 of ends) {
        if (used.has(s + '>' + e0)) continue;
        const pts: number[] = [s]; let a = s, b = e0;
        while (true) {
          used.add(a + '>' + b); pts.push(b); if (b === s) break;
          const cand = (out.get(b) ?? []).filter(n => !used.has(b + '>' + n)); if (!cand.length) break;
          let nb = cand[0];
          if (cand.length > 1) { // siodło: skręt w prawo (woda po przekątnej rozdzielona)
            const ac = a % (N + 1), ar = Math.floor(a / (N + 1)), bc = b % (N + 1), br = Math.floor(b / (N + 1)), dx = bc - ac, dz = br - ar;
            nb = cand.find(n => { const nc = n % (N + 1), nr = Math.floor(n / (N + 1)); return (dx * (nr - br) - dz * (nc - bc)) > 0; }) ?? cand[0];
          }
          a = b; b = nb;
        }
        pts.pop();
        let R: XZ[] = pts.map(p => [X0 + (p % (N + 1)) * G, Z0 + Math.floor(p / (N + 1)) * G]);
        const onB0 = (p: XZ) => p[0] === X0 || p[0] === X0 + TILE_SIZE || p[1] === Z0 || p[1] === Z0 + TILE_SIZE;
        // klocki: środki krawędzi komórek zamiast narożników – schodki stają się odcinkami 45°, proste zostają proste;
        // wierzchołki na granicy kafla zostają (tam styk z sąsiadem)
        if (BANKS.lego) R = R.flatMap((p, i): XZ[] => { const q = R[(i + 1) % R.length], m: XZ = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2]; return onB0(p) ? [p, m] : [m]; });
        R = R.filter((p, i) => { const q = R[(i - 1 + R.length) % R.length], n = R[(i + 1) % R.length]; return onB0(p) || Math.abs((p[0] - q[0]) * (n[1] - p[1]) - (p[1] - q[1]) * (n[0] - p[0])) > 1e-6; }); // bez wierzchołków współliniowych (na granicy kafla zostają: tam brzeg bywa zmienny)
        if (R.length >= 3) rings.push(R);
      }
      // uproszczenie: odcinki między wierzchołkami na granicy kafla osobno (te zostają), bez wierzchołków na granicy – pierścień zamknięty
      const e = .01, onB = (p: XZ) => Math.abs(p[0] - X0) < e || Math.abs(p[0] - X0 - TILE_SIZE) < e || Math.abs(p[1] - Z0) < e || Math.abs(p[1] - Z0 - TILE_SIZE) < e;
      const simp = (R: XZ[], eps: number): XZ[] => {
        const n = R.length, fi = R.map(onB), s0 = fi.indexOf(true);
        if (s0 < 0) { let far = 0, fd = -1; for (let i = 1; i < n; i++) { const d = Math.hypot(R[i][0] - R[0][0], R[i][1] - R[0][1]); if (d > fd) { fd = d; far = i; } }
          return [...dp(R.slice(0, far + 1), eps).slice(0, -1), ...dp([...R.slice(far), R[0]], eps).slice(0, -1)]; }
        const Q = [...R.slice(s0), ...R.slice(0, s0)], F = [...fi.slice(s0), ...fi.slice(0, s0)], o: XZ[] = [];
        let a0 = 0; for (let i = 1; i <= n; i++) if (i === n || F[i]) { const seg = dp([...Q.slice(a0, i === n ? n : i + 1), ...(i === n ? [Q[0]] : [])], eps); o.push(...seg.slice(0, -1)); a0 = i; }
        return o;
      };
      const flat = (R: XZ[]) => R.flatMap(([x, z]) => [Math.round(x * 10) / 10, Math.round(z * 10) / 10]);
      const fin = rings.map(R => { const A0 = areaF(flat(R)); let S = simp(R, BANKS.lego ? BANKS.legoDP : BANKS.BANK_DP); if (S.length < 3 || Math.abs(areaF(flat(S)) - A0) > .08 * Math.abs(A0) || Math.sign(areaF(flat(S))) !== Math.sign(A0)) S = simp(R, G * 1.25); if (S.length < 3) S = R; return S; });
      // zewnętrzne (woda po prawej w siatce → pole dodatnie) i dziury (wyspy) przypisane do najmniejszego zawierającego
      const outers = fin.filter(R => areaF(flat(R)) > 0), holes = fin.filter(R => areaF(flat(R)) < 0);
      const polys = outers.map(o => ({ o, h: [] as XZ[][], A: areaF(flat(o)) }));
      for (const h of holes) { const p = h[0], m = [p[0] + .01, p[1] + .01]; let best: typeof polys[number] | null = null;
        for (const P of polys) if ((pip(P.o, m[0], m[1]) || pip(P.o, h[1][0], h[1][1])) && (!best || P.A < best.A)) best = P;
        if (best) best.h.push(h); }
      // zagęszczenie: wierzchołki co najwyżej co 8 m (korona nabrzeża liczona w wierzchołkach), bez krawędzi na granicy kafla
      const dens = (R: XZ[]): number[] => { const o: number[] = []; for (let i = 0; i < R.length; i++) { const a = R[i], b = R[(i + 1) % R.length]; o.push(Math.round(a[0] * 10) / 10, Math.round(a[1] * 10) / 10);
        if (onB(a) && onB(b) && (Math.abs(a[0] - b[0]) < e || Math.abs(a[1] - b[1]) < e)) continue;
        const L = Math.hypot(b[0] - a[0], b[1] - a[1]), kq = Math.ceil(L / 8); for (let q = 1; q < kq; q++) o.push(Math.round((a[0] + (b[0] - a[0]) * q / kq) * 10) / 10, Math.round((a[1] + (b[1] - a[1]) * q / kq) * 10) / 10); }
        return o; };
      // prawdziwy brzeg dokładnie na granicy kafla (za granicą ląd, nie woda sąsiedniego kafla): odsunięty o 0,12 m w głąb kafla,
      // inaczej brał się za linię cięcia kafla i żaden kafel nie rysował tam muru
      const dryBeyond = (a: XZ, b: XZ) => { const mx = (a[0] + b[0]) / 2, mz = (a[1] + b[1]) / 2; let ox = 0, oz = 0;
        if (Math.abs(a[0] - b[0]) < e) ox = Math.abs(a[0] - X0) < e ? -1 : 1; else oz = Math.abs(a[1] - Z0) < e ? -1 : 1;
        const c = Math.floor((mx - X0) / G + ox * .5) + M, r = Math.floor((mz - Z0) / G + oz * .5) + M; return { dry: c >= 0 && r >= 0 && c < W && r < W && !B[r * W + c], ox, oz }; };
      const nudge = (R: XZ[]): XZ[] => { const o: XZ[] = [];
        for (let i = 0; i < R.length; i++) { const a = R[i], b = R[(i + 1) % R.length]; o.push(a);
          if (!(onB(a) && onB(b) && (Math.abs(a[0] - b[0]) < e || Math.abs(a[1] - b[1]) < e))) continue;
          const q = dryBeyond(a, b); if (!q.dry) continue; const d = .12;
          o.push([a[0] - q.ox * d, a[1] - q.oz * d], [b[0] - q.ox * d, b[1] - q.oz * d]); nudged++; }
        // scalenie: X', X, X' (powrót na granicę między dwoma odsuniętymi odcinkami) → X'; bez powtórzeń
        const eq = (p: XZ, q: XZ) => Math.abs(p[0] - q[0]) < 1e-6 && Math.abs(p[1] - q[1]) < 1e-6;
        let ch = true; let r = o; while (ch) { ch = false; const n: XZ[] = []; for (let i = 0; i < r.length; i++) { const pv = r[(i - 1 + r.length) % r.length], nx = r[(i + 1) % r.length]; if (r.length > 3 && eq(pv, nx)) { ch = true; continue; } if (n.length && eq(n[n.length - 1], r[i])) { ch = true; continue; } n.push(r[i]); } r = n; }
        // współliniowe po odsunięciu
        return r.filter((p, i) => { const q = r[(i - 1 + r.length) % r.length], n = r[(i + 1) % r.length]; return Math.abs((p[0] - q[0]) * (n[1] - p[1]) - (p[1] - q[1]) * (n[0] - p[0])) > 1e-6 || (onB(p) && !(onB(q) && onB(n))); }); };
      for (const P of polys) { P.o = nudge(P.o); P.h = P.h.map(nudge); }
      let nid = -200000 - t.x * 1000 - t.y;
      t.a = t.a.filter(a => !isBig(a));
      for (const P of polys) { const na = { id: nid--, k: 'water' as const, o: dens(P.o), ...(P.h.length ? { i: P.h.map(dens) } : {}) }; t.a.push(na); attached.add(na); rings1 += 1 + P.h.length; }
    }
    console.log(`nabrzeża: woda jako jedna całość – pierścienie ${rings0} → ${rings1}, wysepki wypełnione wodą ${Math.round(filled * G * G)} m², brzegi na granicy kafla odsunięte ${nudged}`);
  }
  for (const [k, t] of tiles) t.a.forEach((a, ai) => {
    if (a.k !== 'water' || small(a)) return;
    [a.o, ...(a.i ?? [])].forEach((f, ri) => { const R = ring(f); for (let i = 0; i < R.length; i++) {
      const p = R[i], q = R[(i + 1) % R.length]; if (isBox(t, p, q)) continue;
      const e: Edge = { a: p, b: q, tile: k, area: ai, ring: ri, i };
      for (let gx = Math.floor(Math.min(p[0], q[0]) / C) - 2; gx <= Math.floor(Math.max(p[0], q[0]) / C) + 2; gx++) for (let gz = Math.floor(Math.min(p[1], q[1]) / C) - 2; gz <= Math.floor(Math.max(p[1], q[1]) / C) + 2; gz++) { const kk = gx + ',' + gz; let l = eg.get(kk); if (!l) eg.set(kk, l = []); l.push(e); }
    } });
  });
  /** najbliższa krawędź brzegu do 12 m: odległość, krawędź i parametr t */
  const nearEdge = (x: number, z: number) => {
    let best: { d: number; e: Edge; u: number } | null = null;
    for (const e of eg.get(Math.floor(x / C) + ',' + Math.floor(z / C)) ?? []) {
      const dx = e.b[0] - e.a[0], dz = e.b[1] - e.a[1], L2 = dx * dx + dz * dz || 1e-9, u = Math.max(0, Math.min(1, ((x - e.a[0]) * dx + (z - e.a[1]) * dz) / L2)), d = Math.hypot(e.a[0] + dx * u - x, e.a[1] + dz * u - z);
      if (d < BANKS.FLAT_D2 && (!best || d < best.d)) best = { d, e, u };
    }
    return best;
  };
  // --- poziom wody w kaflu: mediana NMT w głębi wody (> 8 m od brzegu), potem mediana z sąsiadów ---
  const raw = new Map<string, number>();
  for (const [k, t] of tiles) {
    if (!t.a.some(a => a.k === 'water')) continue; const v: number[] = [], all: number[] = [];
    const x0 = t.x * TILE_SIZE, z0 = t.y * TILE_SIZE;
    for (let x = x0 + 2; x < x0 + TILE_SIZE; x += 6) for (let z = z0 + 2; z < z0 + TILE_SIZE; z += 6) {
      if (!inWater(x, z)) continue; const h = H(x, z); all.push(h); const ne = nearEdge(x, z); if (!ne || ne.d > 8) v.push(h);
    }
    const m = v.length >= 12 ? median(v) : all.length ? Math.min(...all) : NaN; if (!Number.isNaN(m)) raw.set(k, m);
  }
  const level = new Map<string, number>();
  for (const [k] of raw) { const [x, y] = k.split('_').map(Number), n: number[] = []; for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) { const v = raw.get((x + i) + '_' + (y + j)); if (v != null) n.push(v); } level.set(k, median(n)); }

  // --- miejskość brzegu: budynki i jezdnie w pobliżu (siatka 32 m) ---
  const urban = new Set<string>(); const U = 32, mark = (x: number, z: number) => { for (let i = -3; i <= 3; i++) for (let j = -3; j <= 3; j++) urban.add((Math.floor(x / U) + i) + ',' + (Math.floor(z / U) + j)); };
  for (const t of tiles.values()) { for (const b of t.b) mark(b.o[0], b.o[1]); for (const r of t.r) if (LANE_W[r.k]) for (let i = 0; i < r.p.length; i += 2) mark(r.p[i], r.p[i + 1]); }
  const isUrban = (x: number, z: number) => urban.has(Math.floor(x / U) + ',' + Math.floor(z / U));

  // --- korona nabrzeża w wierzchołkach obrysu ---
  let quayVerts = 0;
  for (const [k, t] of tiles) {
    const wl = level.get(k);
    for (const a of t.a) {
      if (a.k !== 'water') continue;
      if (wl == null || small(a)) { delete a.wl; delete a.qt; delete a.qk; delete a.qw; continue; }
      a.wl = r2(wl);
      const rings = [a.o, ...(a.i ?? [])].map(ring);
      const inThis = (x: number, z: number) => pip(rings[0], x, z) && !rings.slice(1).some(h => pip(h, x, z));
      const kinds: number[][] = [], widths: number[][] = [];
      a.qt = rings.map(R => {
        const raw = R.map((p, i): [number, boolean] | null => {
          const pr = R[(i - 1 + R.length) % R.length], nx_ = R[(i + 1) % R.length];
          let nx = -(nx_[1] - pr[1]), nz = nx_[0] - pr[0]; const L = Math.hypot(nx, nz) || 1; nx /= L; nz /= L;
          if (inThis(p[0] + nx * 1.5, p[1] + nz * 1.5)) { nx = -nx; nz = -nz; } // normalna w stronę lądu
          if (inWater(p[0] + nx * 3, p[1] + nz * 3)) return null;
          const hs: number[] = []; for (let d = 6; d <= 14; d += 2) hs.push(H(p[0] + nx * d, p[1] + nz * d));
          const top = Math.min(Math.max(median(hs), wl + .6), wl + BANKS.maxCrown); // najwyżej maxCrown nad wodą (przy nasypach mostów korona brała wysokość nasypu) // niski brzeg: też gładki (skarpa albo mur), nie po siatce terenu
          return [top, isUrban(p[0] + nx * 8, p[1] + nz * 8)]; // miasto: mur z brukiem; poza miastem: skarpa
        });
        // wyrównanie wzdłuż brzegu: rodzaj (mur / skarpa) większością w oknie ±6 wierzchołków, bez krótkich odcinków
        // (< 5 wierzchołków) innego rodzaju; korona: mediana w oknie ±4, potem średnia w oknie ±8 – równa linia brzegu
        const N = raw.length, at = <T>(a: T[], i: number) => a[(i % N + N) % N];
        const kk: number[] = raw.map((v, i) => {
          let n = 0, walls = 0; for (let d = -6; d <= 6; d++) { const q = at(raw, i + d); if (q) { n++; if (q[1]) walls++; } }
          if (!v) return 0; // za wierzchołkiem woda (granica dwóch obszarów wody, wąska grobla): bez muru i skarpy (punkt 16)
          return BANKS.allWalls || walls * 2 >= n ? 1 : 2;
        });
        for (let pass = 0; pass < 2; pass++) for (let i = 0; i < N; i++) {
          if (!kk[i]) continue; let s = i; while (s - i > -N && at(kk, s - 1) === kk[i]) s--; let e2 = i; while (e2 - s < N - 1 && at(kk, e2 + 1) === kk[i]) e2++;
          const len = e2 - s + 1, prev = at(kk, s - 1), next = at(kk, e2 + 1);
          if (len < 5 && len < N && prev && next && prev === next && prev !== kk[i]) for (let q = s; q <= e2; q++) kk[(q % N + N) % N] = prev;
        }
        const med = raw.map((v, i) => { if (!kk[i]) return NaN; const n: number[] = []; for (let d = -4; d <= 4; d++) { const q = at(raw, i + d); if (q) n.push(q[0]); } return n.length ? median(n) : NaN; });
        const out = med.map((v, i) => {
          if (!kk[i]) return 0; let s = 0, c = 0; for (let d = -16; d <= 16; d++) { const q = at(med, i + d); if (!Number.isNaN(q) && at(kk, i + d)) { s += q; c++; } }
          quayVerts++; return r2(c ? s / c : (Number.isNaN(v) ? wl + .6 : v));
        });
        kinds.push(kk);
        // szerokość lądu za brzegiem (do najbliższej wody wzdłuż normalnej, co 0,5 m, najwyżej 12 m)
        widths.push(R.map((p, i) => {
          if (!kk[i]) return 0;
          const pr = R[(i - 1 + R.length) % R.length], nx_ = R[(i + 1) % R.length];
          let nx = -(nx_[1] - pr[1]), nz = nx_[0] - pr[0]; const L = Math.hypot(nx, nz) || 1; nx /= L; nz /= L;
          if (inThis(p[0] + nx * 1.5, p[1] + nz * 1.5)) { nx = -nx; nz = -nz; }
          let d = 1; for (; d < 12; d += .5) if (inWater(p[0] + nx * d, p[1] + nz * d)) break;
          // odcinek do następnego wierzchołka z wodą za środkiem (styk dwóch obszarów wody): wartość ujemna = odcinek bez brzegu
          const q = R[(i + 1) % R.length], dx = q[0] - p[0], dz = q[1] - p[1], L2 = Math.hypot(dx, dz) || 1, m: XZ = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
          let mx = -dz / L2, mz = dx / L2; if (inThis(m[0] + mx * .5, m[1] + mz * .5)) { mx = -mx; mz = -mz; }
          const off = inWater(m[0] + mx * 1.5, m[1] + mz * 1.5) || inWater(m[0] + mx * 3, m[1] + mz * 3);
          return (off ? -1 : 1) * Math.round(d * 10) / 10;
        }));
        return out;
      });
      a.qk = kinds; a.qw = widths;
      if (!a.qk.some(r => r.some(v => v))) { delete a.qt; delete a.qk; delete a.qw; }
    }
  }
  // korona na krawędzi (interpolacja między wierzchołkami)
  /** czy krawędź to mur (miasto), a nie skarpa */
  const isWall = (e: Edge) => { const q = tiles.get(e.tile)!.a[e.area].qk?.[e.ring]; return !!q && (q[e.i] === 1 || q[(e.i + 1) % q.length] === 1); };
  const crown = (e: Edge, u: number): number | null => { const a = tiles.get(e.tile)!.a[e.area], q = a.qt?.[e.ring], k = a.qk?.[e.ring]; if (!q || !k) return null; const j = (e.i + 1) % q.length; return k[e.i] && k[j] ? q[e.i] + (q[j] - q[e.i]) * u : null; };

  // --- mosty: ląd pod pomostem i przy końcach mostów zostaje bez zmian (wysokość pomostu liczy się z gruntu
  //     na końcach mostu: obniżenie terenu przy murze robiło dziurę przed wjazdem) ---
  const BG = 16, bgrid = new Map<string, { a: XZ; b: XZ; r: number; end?: boolean }[]>();
  const addB = (a: XZ, b: XZ, r: number, end = false) => { const s = { a, b, r, end }; for (let gx = Math.floor((Math.min(a[0], b[0]) - r) / BG); gx <= Math.floor((Math.max(a[0], b[0]) + r) / BG); gx++) for (let gz = Math.floor((Math.min(a[1], b[1]) - r) / BG); gz <= Math.floor((Math.max(a[1], b[1]) + r) / BG); gz++) { const k = gx + ',' + gz; let l = bgrid.get(k); if (!l) bgrid.set(k, l = []); l.push(s); } };
  for (const t of tiles.values()) {
    for (const r of t.r) if (r.br) { const p = ring(r.p); for (let i = 0; i + 1 < p.length; i++) addB(p[i], p[i + 1], r.w / 2 + 8); if (r.bw) { addB([r.bw[0], r.bw[1]], [r.bw[0], r.bw[1]], 18, true); addB([r.bw[2], r.bw[3]], [r.bw[2], r.bw[3]], 18, true); } }
    for (const l of t.l) if (l.br) { const p = ring(l.p); for (let i = 0; i + 1 < p.length; i++) addB(p[i], p[i + 1], 9); if (l.bw) { addB([l.bw[0], l.bw[1]], [l.bw[0], l.bw[1]], 18, true); addB([l.bw[2], l.bw[3]], [l.bw[2], l.bw[3]], 18, true); } }
  }
  /** endR: tylko końce mostów, w promieniu endR (w wodzie: 12 m – dalej dno obniżone, bez wysepek terenu nad taflą) */
  const nearBridge = (x: number, z: number, endOnly = false, endR = 99, shrink = 0) => (bgrid.get(Math.floor(x / BG) + ',' + Math.floor(z / BG)) ?? []).some(s => { if (endOnly && !s.end) return false; const dx = s.b[0] - s.a[0], dz = s.b[1] - s.a[1], L2 = dx * dx + dz * dz, u = L2 ? Math.max(0, Math.min(1, ((x - s.a[0]) * dx + (z - s.a[1]) * dz) / L2)) : 0; return Math.hypot(s.a[0] + dx * u - x, s.a[1] + dz * u - z) < (endOnly ? Math.min(s.r, endR) : s.r) - shrink; });

  // --- nasypy przy końcach mostów: koniec mostu na wysokości drogi dojazdowej (15 m dalej), łagodny wjazd ---
  interface Emb { E: XZ; u: XZ; hw: number; hEnd: number; hApp: number }
  const embs: Emb[] = [], embSeen = new Set<string>();
  for (const t of tiles.values()) for (const q of [...t.r.map(r => ({ bw: r.bw, hw: r.w / 2 + (r.sw ? SW_W : 0) + 1.5 })), ...t.l.map(l => ({ bw: l.bw, hw: 3.5 }))]) {
    const bw = q.bw; if (!bw) continue;
    for (const [ex, ez, ox, oz] of [[bw[0], bw[1], bw[2], bw[3]], [bw[2], bw[3], bw[0], bw[1]]]) {
      const key = Math.round(ex) + ',' + Math.round(ez) + ',' + Math.round(q.hw); if (embSeen.has(key)) continue; embSeen.add(key);
      const L = Math.hypot(ex - ox, ez - oz); if (L < 8) continue; const u: XZ = [(ex - ox) / L, (ez - oz) / L];
      const hApp = H(ex + u[0] * 15, ez + u[1] * 15), hEnd = Math.max(H(ex, ez), hApp);
      embs.push({ E: [ex, ez], u, hw: q.hw, hEnd, hApp });
    }
  }
  /** wysokość nasypu w punkcie (NaN poza nasypem): od końca mostu (−6 m w głąb mostu) do 15 m na zewnątrz */
  const embAt = (x: number, z: number) => { let best = NaN; for (const e of embs) { if (Math.abs(x - e.E[0]) > 30 || Math.abs(z - e.E[1]) > 30) continue;
    const dx = x - e.E[0], dz = z - e.E[1], tt = dx * e.u[0] + dz * e.u[1], lat = Math.abs(dx * e.u[1] - dz * e.u[0]); if (tt < -6 || tt > 15 || lat > e.hw) continue;
    const h = tt <= 0 ? e.hEnd : e.hEnd + (e.hApp - e.hEnd) * tt / 15; if (!(h <= best)) best = h; } return best; };

  // --- klocki: pas mostu przy jego końcach (jezdnia z chodnikami; tory, kładki) od 25 m w głąb mostu do 10 m na ląd. Bruk i mur
  //     nabrzeża urwane równo na krawędzi pasa (punkty obrysu wstawione na tej krawędzi), teren w pasie równo z koroną – most
  //     wchodzi na ląd bez murka w poprzek jezdni, bez dołka pod brukiem i bez skośnie uciętego bruku (04.12.2026); pas = sama
  //     jezdnia (bruk dochodzi do krawężnika i przedłuża chodniki mostu) ---
  const corr: { E: XZ; u: XZ; hw: number }[] = [];
  for (const t of tiles.values()) for (const q of [...t.r.map(r => ({ bw: r.bw, hw: r.w / 2 + .3 })), ...t.l.map(l => ({ bw: l.bw, hw: 2.5 }))]) { // sama jezdnia: bruk nabrzeża przedłuża chodniki mostu na ląd
    const bw = q.bw; if (!bw) continue;
    for (const [ex, ez, ox, oz] of [[bw[0], bw[1], bw[2], bw[3]], [bw[2], bw[3], bw[0], bw[1]]]) { const L = Math.hypot(ex - ox, ez - oz); if (L < 4) continue; corr.push({ E: [ex, ez], u: [(ex - ox) / L, (ez - oz) / L], hw: q.hw }); }
  }
  const CORR_IN = 25, CORR_OUT = 10;
  const corrAt = (c: { E: XZ; u: XZ }, x: number, z: number) => { const dx = x - c.E[0], dz = z - c.E[1]; return { tt: dx * c.u[0] + dz * c.u[1], lat: dx * c.u[1] - dz * c.u[0] }; };
  const inCorr = (x: number, z: number, m = 0, tMin = -CORR_IN) => corr.some(c => { if (Math.abs(x - c.E[0]) > 50 || Math.abs(z - c.E[1]) > 50) return false; const { tt, lat } = corrAt(c, x, z); return tt > tMin && tt < CORR_OUT && Math.abs(lat) < c.hw + m; });

  // --- przetworzenie NMT ---
  let demTiles = 0, nan = 0; const done = new Map<string, DemTile>(); // teren po obróbce (wysokości końców mostów)
  for (const [k, t] of dem) {
    const [tx, ty] = k.split('_').map(Number); let touched = false;
    const has = [-1, 0, 1].some(i => [-1, 0, 1].some(j => level.has((tx + i) + '_' + (ty + j))));
    if (!has) { writeFileSync(join(dir, `${k}.bin.gz`), gzipSync(Buffer.from(t.encode()))); done.set(k, t); continue; } // bez wody: wygładzony teren
    const h = t.h.slice(), n = t.n, s = t.step, off = t.ref - coarse.ref;
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const x = t.x0 + i * s, z = t.z0 + j * s, idx = j * n + i;
      const ne = nearEdge(x, z), wet = inWater(x, z);
      if (Number.isNaN(h[idx])) { if (!wet && !ne) continue; h[idx] = coarse.coarse(x, z) - off; nan++; } // brak danych NMT (często nad wodą): bez tego gra bierze teren zgrubny, wyższy od tafli
      const wl = level.get(Math.floor(x / TILE_SIZE) + '_' + Math.floor(z / TILE_SIZE)) ?? (ne ? level.get(ne.e.tile) : undefined); if (wl == null) continue;
      const top = ne ? crown(ne.e, ne.u) : null, cur = h[idx] + off;
      let v = cur;
      const wall = top != null && isWall(ne!.e);
      const emb = embAt(x, z);
      // klocki (03.12.2026): przy mostach bez wyjątków – nabrzeże, równy pas za murem i dno jak wszędzie (wcześniej surowy teren
      // przy końcach mostu dawał górki na lądzie i w wodzie); nasyp wjazdu tylko na lądzie poza pasem nabrzeża
      const legoB = BANKS.lego;
      const endNear = !legoB && wet && nearBridge(x, z, true, 12);
      if (!Number.isNaN(emb) && (legoB ? !wet && !(top != null && ne!.d < BANKS.FLAT_D) : (!wet || endNear))) { if (emb > cur) { h[idx] = emb - off; touched = true; } continue; } // nasyp wjazdu na most
      if (!legoB && (wet ? endNear : nearBridge(x, z, true, 14) || nearBridge(x, z, false, 99, BANKS.bridgeCore))) continue;
      // przyczółek: w pasie mostu na całej jego szerokości (z chodnikami i zapasem) teren równo z koroną – na lądzie i pod samym
      // końcem pomostu nad wodą (bez skośnych trójkątów siatki terenu od korony do dna przy styku mostu z lądem)
      if (legoB && wall && (wet ? ne!.d < 5 && inCorr(x, z, SW_W - .8, -8) : ne!.d < BANKS.FLAT_D && inCorr(x, z, SW_W + 2))) { if (top! !== cur) { h[idx] = top! - off; touched = true; } continue; }
      if (wet) v = Math.min(cur, wall && ne!.d < 7 ? wl - 12 : ne && ne.d < 6 ? wl - .4 - Math.min(3.6, ne.d) : wl - 1.6); // dno: pod murem głęboko, pod skarpą dalszy równy spadek
      else if (wall && ne!.d < 1.2) v = Math.min(cur, BANKS.lego ? wl - .5 : wl - 12); // tuż przy murze (pod brukiem, który ma własną fizykę): bez skosu nad wodę; klocki: płytko, spadek terenu (do ok. 6,9 m) mieści się pod pasem bruku QUAY_W
      else if (top != null && !wall && ne!.d < slopeW(top, wl)) v = slopeY(top, wl, ne!.d); // skarpa: równy spadek ≤ 45° (shared/src/world/quays.ts)
      else if (top != null && ne!.d < (wall ? BANKS.FLAT_D : Math.min(12, slopeW(top, wl) + 2))) v = top; // pas nabrzeża / korona skarpy: równo z koroną
      else if (top != null && wall && ne!.d < BANKS.FLAT_D2) { const k = (ne!.d - BANKS.FLAT_D) / (BANKS.FLAT_D2 - BANKS.FLAT_D); v = top + (cur - top) * k * k * (3 - 2 * k); } // łagodnie do terenu
      else if (ne && ne.d < 4) v = Math.max(cur, wl + .15);        // brzeg naturalny: ląd przy wodzie nie niżej niż tafla (bez „dziur”)
      if (v !== cur) { h[idx] = v - off; touched = true; }
    }
    if (touched || nan) { const nt = new DemTile(t.tx, t.ty, t.step, t.n, t.ref, h); writeFileSync(join(dir, `${k}.bin.gz`), gzipSync(Buffer.from(nt.encode()))); done.set(k, nt); demTiles++; }
    else { writeFileSync(join(dir, `${k}.bin.gz`), gzipSync(Buffer.from(t.encode()))); done.set(k, t); } // wygładzony teren
  }
  // wysokości końców mostów zapisane w danych (bw[7], bw[8]): pomost liczony tak samo u klienta i na serwerze,
  // niezależnie od kolejności wczytywania kafli (koniec mostu bywa w sąsiednim kaflu)
  const HF = (x: number, z: number) => { const t = done.get(Math.floor(x / TILE_SIZE) + '_' + Math.floor(z / TILE_SIZE)); if (t) { const v = t.sample(x, z); if (!Number.isNaN(v)) return v + t.ref - coarse.ref; } return coarse.coarse(x, z); };
  // klocki: koniec mostu nad wodą albo tuż przy murze (teren pod brukiem obniżony) – wysokość korony nabrzeża, most wchodzi równo na bruk
  const endH = (x: number, z: number) => { if (BANKS.lego) { const ne = nearEdge(x, z); const top = ne ? crown(ne.e, ne.u) : null; if (ne && top != null && (inWater(x, z) || ne.d < BANKS.FLAT_D)) return top; } return HF(x, z); };
  for (const t of tiles.values()) for (const q of [...t.r, ...t.l]) if (q.bw && q.bw.length >= 7) { q.bw.length = 7; q.bw.push(r2(endH(q.bw[0], q.bw[1])), r2(endH(q.bw[2], q.bw[3]))); }
  // teren pod pomostem nie wyżej niż pomost: pomost liczony liniowo między końcami (bw[7], bw[8]); gdzie teren po drodze
  // się wznosi (nasyp, wyspa, brzeg), obniżony do 1,5 m pod pomost – bez spadku z mostu na teren nad pomostem.
  // 6 m przy końcach bez zmian (wysokość końców i wjazd liczone z terenu).
  let carved = 0; const changed = new Set<string>();
  for (const t of tiles.values()) for (const q of [...t.r.map(r => ({ p: r.p, bw: r.bw, hw: r.w / 2 + (r.sw ? SW_W : .6) })), ...t.l.map(l => ({ p: l.p, bw: l.bw, hw: 3 }))]) {
    const bw = q.bw; if (!bw || bw.length < 9) continue;
    const A: XZ = [bw[0], bw[1]], B: XZ = [bw[2], bw[3]], L = Math.hypot(B[0] - A[0], B[1] - A[1]); if (L < 14) continue;
    const ux = (B[0] - A[0]) / L, uz = (B[1] - A[1]) / L, P = ring(q.p);
    for (let i = 0; i + 1 < P.length; i++) {
      const a = P[i], c = P[i + 1], x0 = Math.min(a[0], c[0]) - q.hw, x1 = Math.max(a[0], c[0]) + q.hw, z0 = Math.min(a[1], c[1]) - q.hw, z1 = Math.max(a[1], c[1]) + q.hw;
      for (const [k, d] of done) {
        const [tx, ty] = k.split('_').map(Number); if ((tx + 1) * TILE_SIZE < x0 || tx * TILE_SIZE > x1 || (ty + 1) * TILE_SIZE < z0 || ty * TILE_SIZE > z1) continue;
        const off = d.ref - coarse.ref, n = d.n, st = d.step;
        for (let j = Math.max(0, Math.floor((z0 - d.z0) / st)); j <= Math.min(n - 1, Math.ceil((z1 - d.z0) / st)); j++) for (let ii = Math.max(0, Math.floor((x0 - d.x0) / st)); ii <= Math.min(n - 1, Math.ceil((x1 - d.x0) / st)); ii++) {
          const x = d.x0 + ii * st, z = d.z0 + j * st, dx = c[0] - a[0], dz = c[1] - a[1], L2 = dx * dx + dz * dz || 1e-9, u = Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / L2));
          if (Math.hypot(a[0] + dx * u - x, a[1] + dz * u - z) > q.hw + 1) continue;
          const sAB = (x - A[0]) * ux + (z - A[1]) * uz; if (sAB < 6 || sAB > L - 6) continue;
          const deck = bw[7] + (bw[8] - bw[7]) * sAB / L, idx = j * n + ii, g = d.h[idx] + off;
          if (!Number.isNaN(g) && g > deck - .3) { d.h[idx] = deck - 1.5 - off; carved++; changed.add(k); }
        }
      }
    }
  }
  for (const k of changed) writeFileSync(join(dir, `${k}.bin.gz`), gzipSync(Buffer.from(done.get(k)!.encode())));
  console.log(`mosty: teren obniżony pod pomostem w ${carved} punktach`);
  // nabrzeża (mur, bruk) nie wchodzą pod most i na jego wjazd
  // klocki: pod mostem i na wjeździe mur z opaską zostaje, bez pasa bruku (bruk jest blokiem nad koroną – nie robi progu w poprzek jezdni)
  if (BANKS.lego) {
    let ins = 0, off = 0;
    for (const t of tiles.values()) for (const a of t.a) {
      if (!a.qk || !a.qw || !a.qt) continue;
      const rings = [a.o, ...(a.i ?? [])];
      const near = corr.filter(c => rings.some(f => { for (let i = 0; i < f.length; i += 2) if (Math.abs(f[i] - c.E[0]) < 60 && Math.abs(f[i + 1] - c.E[1]) < 60) return true; return false; }));
      rings.forEach((f, ri) => {
        const R = ring(f), qt = a.qt![ri], qk = a.qk![ri], qw = a.qw![ri]; if (!qk || !qt || !qw) return;
        const nR: XZ[] = [], nt: number[] = [], nk: number[] = [], nw: number[] = [];
        for (let i = 0; i < R.length; i++) {
          const j = (i + 1) % R.length, p = R[i], q = R[j];
          nR.push(p); nt.push(qt[i]); nk.push(qk[i]); nw.push(qw[i]);
          if (!qk[i] && !qk[j]) continue;
          // punkty przecięcia odcinka z bokami pasów mostów
          const ts: number[] = [];
          for (const c of near) { const A = corrAt(c, p[0], p[1]), B = corrAt(c, q[0], q[1]);
            for (const side of [-c.hw, c.hw]) { if ((A.lat - side) * (B.lat - side) >= 0) continue; const s_ = (side - A.lat) / (B.lat - A.lat), tt = A.tt + (B.tt - A.tt) * s_;
              if (tt > -CORR_IN && tt < CORR_OUT && s_ > .01 && s_ < .99) ts.push(s_); } }
          ts.sort((x, y) => x - y);
          let last = 0; for (const s_ of ts) { if (s_ - last < .02) continue; last = s_; nR.push([r2(p[0] + (q[0] - p[0]) * s_), r2(p[1] + (q[1] - p[1]) * s_)]); nt.push(r2(qt[i] + (qt[j] - qt[i]) * s_)); nk.push(qk[i] || qk[j]);
            nw.push(Math.sign(qw[i] || 1) * r2(Math.abs(qw[i] || 12) + (Math.abs(qw[j] || 12) - Math.abs(qw[i] || 12)) * s_)); ins++; }
        }
        // odcinki w pasie mostu: bez muru i bruku (ujemna szerokość); pod środkiem długiego mostu (wyspa) jak dotąd tylko mur z opaską
        for (let i = 0; i < nR.length; i++) {
          const p = nR[i], q = nR[(i + 1) % nR.length], m: XZ = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
          if (nk[i] && inCorr(m[0], m[1], -.05)) { nw[i] = -Math.abs(nw[i] || 12); off++; }
          else if (nw[i] > 0 && nk[i] && nearBridge(p[0], p[1], false, 99, BANKS.bridgeCore) && !inCorr(p[0], p[1], 6)) nw[i] = .9;
        }
        const fl = nR.flatMap(v => v); if (ri) a.i![ri - 1] = fl; else a.o = fl;
        a.qt![ri] = nt; a.qk![ri] = nk; a.qw![ri] = nw;
      });
    }
    console.log(`nabrzeża przy mostach: wstawione punkty na krawędziach pasów mostów ${ins}, odcinki bez muru i bruku ${off}`);
  }
  if (!BANKS.lego) for (const t of tiles.values()) for (const a of t.a) if (a.qk) a.qk = a.qk.map((K, ri) => { const f = ri ? a.i![ri - 1] : a.o; return K.map((k, i) => k && nearBridge(f[2 * i], f[2 * i + 1], false, 99, BANKS.bridgeCore) ? 0 : k); });
  // trawniki, parki i inne pola z OSM sięgały starej linii rzeki i wchodziły na bruk nabrzeża ząbkami trójkątów (rysowane 15 cm nad
  // terenem): z każdego pola wycięty pas bruku (z zapasem 0,3 m) i woda – krawędź bruku zostaje równą linią
  if (BANKS.lego) {
    let cut = 0, nid = -300000;
    for (const t of tiles.values()) {
      const quads: { p: [number, number][]; bb: number[] }[] = [];
      for (const q of quaySegments(t)) { if (!q.wall) continue; const wa = reach(QUAY_W, q.wa) + .3, wb = reach(QUAY_W, q.wb) + .3, ex = (q.b[0] - q.a[0]) * .02, ez = (q.b[1] - q.a[1]) * .02;
        const p: [number, number][] = [[q.a[0] - ex - q.n[0], q.a[1] - ez - q.n[1]], [q.b[0] + ex - q.n[0], q.b[1] + ez - q.n[1]], [q.b[0] + ex + q.mb[0] * wb, q.b[1] + ez + q.mb[1] * wb], [q.a[0] - ex + q.ma[0] * wa, q.a[1] - ez + q.ma[1] * wa]];
        quads.push({ p, bb: [Math.min(...p.map(v => v[0])), Math.min(...p.map(v => v[1])), Math.max(...p.map(v => v[0])), Math.max(...p.map(v => v[1]))] }); }
      if (!quads.length) continue;
      const add: typeof t.a = [];
      t.a = t.a.filter(a => {
        if (a.k === 'water') return true;
        const xs = a.o.filter((_, i) => i % 2 === 0), zs = a.o.filter((_, i) => i % 2 === 1), bx = [Math.min(...xs), Math.min(...zs), Math.max(...xs), Math.max(...zs)];
        const near = quads.filter(q => q.bb[0] <= bx[2] && q.bb[2] >= bx[0] && q.bb[1] <= bx[3] && q.bb[3] >= bx[1]); if (!near.length) return true;
        const poly = [ring(a.o), ...(a.i ?? []).map(ring)].map(r => [...r, r[0]]) as [number, number][][];
        let res: ReturnType<typeof pc.difference>;
        try { res = pc.difference(poly, ...near.map(q => [[...q.p, q.p[0]]] as [number, number][][])); } catch { return true; }
        const A0 = Math.abs(areaOf(a.o)); let A1 = 0; for (const P of res) A1 += Math.abs(areaOf(P[0].flat()));
        if (Math.abs(A1 - A0) < .5) return true;
        cut++;
        res.forEach((P, k) => { const fl = (r: [number, number][]) => r.slice(0, -1).flatMap(v => [Math.round(v[0] * 10) / 10, Math.round(v[1] * 10) / 10]);
          const o = fl(P[0] as [number, number][]); if (Math.abs(areaOf(o)) < 2) return;
          add.push({ ...a, id: k ? nid-- : a.id, o, ...(P.length > 1 ? { i: P.slice(1).map(r => fl(r as [number, number][])) } : { i: undefined }) }); });
        return false;
      });
      for (const a of add) { if (!a.i) delete a.i; t.a.push(a); }
    }
    console.log(`nabrzeża: pola (trawniki, parki) przycięte do pasa bruku: ${cut}`);
  }
  console.log(`nabrzeża: uzupełnione punkty bez danych NMT przy wodzie: ${nan}`);
  writeFileSync(marker, 'teren przetworzony przez tools/lib/waterBanks.ts; oryginał w .cache/terrain-orig\n');
  rmSync(join(dir, '.mosty'), { force: true }); // teren odtworzony z oryginału: obniżenia pod mostami do przeliczenia (tools/lib/bridgeProfiles.ts)
  return { tiles: level.size, quayVerts, demTiles };
}
