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
import { slopeW, slopeY } from '../../shared/src/world/quays';
import { SW_W, TILE_SIZE, type TileData } from '../../shared/src/tiles/types';

type XZ = [number, number];
/** Nabrzeża uproszczone (03.12.2026, wskazanie właściciela projektu): brzeg z prostych odcinków (Douglas–Peucker BANK_DP m,
 *  bez wygładzania w łuki), wszędzie jednolity mur z brukiem (bez skarp), teren za murem równo z koroną do FLAT_D m
 *  i łagodnie do terenu do FLAT_D2 m (bez nierównych brył na wyspach i groblach). */
export const BANKS = { BANK_DP: 5, FLAT_D: 20, FLAT_D2: 32, allWalls: true };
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

  // --- linia brzegu z prostych odcinków (obrysy z OSM są poszarpane): odcinki między wierzchołkami na granicy kafla
  //     upraszczane (Douglas–Peucker BANKS.BANK_DP m, bez wygładzania w łuki); wierzchołki na granicy
  //     kafla bez zmian, więc kafle dalej do siebie pasują ---
  {
    const areaF = (f: number[]) => { let s2 = 0; for (let i = 0; i < f.length; i += 2) { const j = (i + 2) % f.length; s2 += f[i] * f[j + 1] - f[j] * f[i + 1]; } return Math.abs(s2) / 2; };
    const dp = (p: XZ[], eps: number): XZ[] => { if (p.length < 3) return p.slice(); const keep = new Uint8Array(p.length); keep[0] = keep[p.length - 1] = 1; const st: [number, number][] = [[0, p.length - 1]];
      while (st.length) { const [i0, i1] = st.pop()!; const a = p[i0], b = p[i1], dx = b[0] - a[0], dz = b[1] - a[1], L = Math.hypot(dx, dz) || 1e-9; let md = 0, mi = -1;
        for (let i = i0 + 1; i < i1; i++) { const d = Math.abs((p[i][0] - a[0]) * dz - (p[i][1] - a[1]) * dx) / L; if (d > md) { md = d; mi = i; } }
        if (md > eps && mi > 0) { keep[mi] = 1; st.push([i0, mi], [mi, i1]); } }
      return p.filter((_, i) => keep[i]); };
    // przy mostach (15 m) brzeg bez zmian: pomost i jego końce liczone są z terenu przy oryginalnym obrysie
    const brSegs: [XZ, XZ][] = []; for (const t of tiles.values()) for (const q of [...t.r, ...t.l]) if (q.br) { const p = ring(q.p); for (let i = 0; i + 1 < p.length; i++) brSegs.push([p[i], p[i + 1]]); }
    const BS = 50, bsg = new Map<string, [XZ, XZ][]>(); for (const sg of brSegs) for (let gx = Math.floor((Math.min(sg[0][0], sg[1][0]) - 15) / BS); gx <= Math.floor((Math.max(sg[0][0], sg[1][0]) + 15) / BS); gx++) for (let gz = Math.floor((Math.min(sg[0][1], sg[1][1]) - 15) / BS); gz <= Math.floor((Math.max(sg[0][1], sg[1][1]) + 15) / BS); gz++) { const k = gx + ',' + gz; let l = bsg.get(k); if (!l) bsg.set(k, l = []); l.push(sg); }
    const nearBr = (p: XZ) => (bsg.get(Math.floor(p[0] / BS) + ',' + Math.floor(p[1] / BS)) ?? []).some(([A, B]) => { const dx = B[0] - A[0], dz = B[1] - A[1], L2 = dx * dx + dz * dz || 1e-9, u = Math.max(0, Math.min(1, ((p[0] - A[0]) * dx + (p[1] - A[1]) * dz) / L2)); return Math.hypot(A[0] + dx * u - p[0], A[1] + dz * u - p[1]) < 15; });
    for (const t of tiles.values()) for (const a of t.a) {
      if (a.k !== 'water' || areaF(a.o) < 1500) continue;
      const x0 = t.x * TILE_SIZE, z0 = t.y * TILE_SIZE, x1 = x0 + TILE_SIZE, z1 = z0 + TILE_SIZE, e = .05;
      const fixed = (p: XZ) => Math.abs(p[0] - x0) < e || Math.abs(p[0] - x1) < e || Math.abs(p[1] - z0) < e || Math.abs(p[1] - z1) < e || nearBr(p);
      const fix = (f: number[]): number[] => {
        const R = ring(f), n = R.length; if (n < 6) return f;
        const fi = R.map(fixed); let st0 = fi.indexOf(true);
        let out: XZ[];
        if (st0 < 0) { // pierścień w całości wewnątrz kafla: uproszczenie od wierzchołka 0 (zamknięty)
          out = dp([...R, R[0]], BANKS.BANK_DP).slice(0, -1);
        } else { // obrót tak, by zaczynał się od wierzchołka na granicy; odcinki między granicami osobno
          const Q = [...R.slice(st0), ...R.slice(0, st0)], F = [...fi.slice(st0), ...fi.slice(0, st0)]; out = [];
          let s0 = 0; for (let i = 1; i <= n; i++) { if (i === n || F[i]) { const seg = dp(Q.slice(s0, i === n ? n : i + 1).concat(i === n ? [Q[0]] : []), BANKS.BANK_DP); out.push(...seg.slice(0, -1)); s0 = i; } }
        }
        if (out.length < 4) return f;
        { const A0 = areaF(f), A1 = areaF(out.flat()); if (Math.abs(A1 - A0) > .08 * A0) { out = []; const Q = st0 < 0 ? [...R, R[0]] : null; if (Q) out = dp(Q, 2.5).slice(0, -1); else { const Q2 = [...R.slice(st0), ...R.slice(0, st0)], F2 = [...fi.slice(st0), ...fi.slice(0, st0)]; let s0 = 0; for (let i = 1; i <= n; i++) { if (i === n || F2[i]) { const seg = dp(Q2.slice(s0, i === n ? n : i + 1).concat(i === n ? [Q2[0]] : []), 2.5); out.push(...seg.slice(0, -1)); s0 = i; } } } if (out.length < 4) return f; } }
        // bez wygładzania w łuki: brzeg z prostych odcinków (BANKS); przy zbyt dużej zmianie powierzchni (wąskie cieki) dokładniej
        return out.flatMap(([x, z]) => [Math.round(x * 10) / 10, Math.round(z * 10) / 10]);
      };
      // zagęszczenie: wierzchołki co najwyżej co 8 m (bez krawędzi cięcia kafla). Dane OSM mają miejscami krawędzie po kilkaset
      // metrów: jeden wierzchołek przy moście (bez nabrzeża) wyłączał cały długi odcinek – zostawał „naturalny”, poszarpany brzeg
      const dens = (f: number[]): number[] => {
        const out: number[] = [], n = f.length / 2, onBox = (ax: number, az: number, bx: number, bz: number) => (Math.abs(ax - bx) < e && (Math.abs(ax - x0) < e || Math.abs(ax - x1) < e)) || (Math.abs(az - bz) < e && (Math.abs(az - z0) < e || Math.abs(az - z1) < e));
        for (let i = 0; i < n; i++) {
          const ax = f[2 * i], az = f[2 * i + 1], bx = f[2 * ((i + 1) % n)], bz = f[2 * ((i + 1) % n) + 1], L = Math.hypot(bx - ax, bz - az);
          out.push(ax, az);
          if (onBox(ax, az, bx, bz)) continue;
          const k = Math.ceil(L / 8); for (let q = 1; q < k; q++) out.push(Math.round((ax + (bx - ax) * q / k) * 10) / 10, Math.round((az + (bz - az) * q / k) * 10) / 10);
        }
        return out;
      };
      a.o = dens(fix(a.o)); if (a.i) a.i = a.i.map(h => dens(fix(h)));
    }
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
  // --- wąskie przerwy lądu między wodami (do ok. 6 m, woda po obu stronach – np. styk dwóch obrysów rzeki z OSM, często pod mostem):
  //     wypełnione wodą (pasy 1 m dołączone do rzeki). Wcześniej teren w przerwie zostawał (pod mostem tylko obniżony do 1,5 m
  //     pod pomost) i wystawał z wody jako ukośny grzbiet (punkt 32). Mapa wody kafla jako raster 1 m (wypełnianie liniami). ---
  {
    let gaps = 0, gid = -100000; const N = TILE_SIZE;
    const fillRing = (M: Uint8Array, f: number[], x0: number, z0: number) => { // parzystość przecięć: XOR wierszami (dziury zdejmuje drugi XOR)
      const n = f.length / 2;
      for (let row = 0; row < N; row++) {
        const z = z0 + row + .5, xs: number[] = [];
        for (let i = 0; i < n; i++) { const ax = f[2 * i], az = f[2 * i + 1], bx = f[2 * ((i + 1) % n)], bz = f[2 * ((i + 1) % n) + 1]; if ((az > z) !== (bz > z)) xs.push(ax + (z - az) * (bx - ax) / (bz - az)); }
        xs.sort((a, b) => a - b);
        for (let k = 0; k + 1 < xs.length; k += 2) { const c0 = Math.max(0, Math.ceil(xs[k] - x0 - .5)), c1 = Math.min(N - 1, Math.floor(xs[k + 1] - x0 - .5)); for (let c = c0; c <= c1; c++) M[row * N + c] ^= 1; }
      }
    };
    for (const t of tiles.values()) {
      const W = t.a.filter(a => a.k === 'water' && !small(a)); if (!W.length) continue;
      const x0 = t.x * TILE_SIZE, z0 = t.y * TILE_SIZE, M = new Uint8Array(N * N), B = new Uint8Array(N * N);
      for (const a of W) { const m = new Uint8Array(N * N); for (const f of [a.o, ...(a.i ?? [])]) fillRing(m, f, x0, z0); for (let q = 0; q < m.length; q++) M[q] |= m[q]; }
      for (const b of t.b) if (!b.part) fillRing(B, b.o, x0, z0);
      const wet = (c: number, r: number) => c >= 0 && r >= 0 && c < N && r < N && M[r * N + c] === 1;
      const near = (c: number, r: number, dc: number, dr: number) => { for (let d = 1; d <= 3; d++) if (wet(c + dc * d, r + dr * d)) return true; return false; };
      const add: typeof t.a = [];
      for (let r = 0; r < N; r++) {
        let run = -1;
        const flush = (c: number) => { if (run >= 0) { const e = .75; add.push({ id: gid--, k: 'water', o: [x0 + run - e, z0 + r - e, x0 + c + e, z0 + r - e, x0 + c + e, z0 + r + 1 + e, x0 + run - e, z0 + r + 1 + e] }); /* zakładka 0,75 m: bez szczelin przy ukośnych brzegach (schodki rastra) */ gaps += c - run; run = -1; } };
        for (let c = 0; c < N; c++) {
          let gap = false;
          if (!M[r * N + c] && !B[r * N + c]) for (const [dc, dr] of [[1, 0], [0, 1], [1, 1], [1, -1]]) if (near(c, r, dc, dr) && near(c, r, -dc, -dr)) { gap = true; break; }
          if (gap) { if (run < 0) run = c; } else flush(c);
        }
        flush(N);
      }
      for (const a of add) { t.a.push(a); attached.add(a); }
    }
    console.log(`nabrzeża: wąskie przerwy lądu między wodami wypełnione wodą: ${gaps} m²`);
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
          const top = Math.max(median(hs), wl + .6); // niski brzeg: też gładki (skarpa albo mur), nie po siatce terenu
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
  const nearBridge = (x: number, z: number, endOnly = false, endR = 99) => (bgrid.get(Math.floor(x / BG) + ',' + Math.floor(z / BG)) ?? []).some(s => { if (endOnly && !s.end) return false; const dx = s.b[0] - s.a[0], dz = s.b[1] - s.a[1], L2 = dx * dx + dz * dz, u = L2 ? Math.max(0, Math.min(1, ((x - s.a[0]) * dx + (z - s.a[1]) * dz) / L2)) : 0; return Math.hypot(s.a[0] + dx * u - x, s.a[1] + dz * u - z) < (endOnly ? Math.min(s.r, endR) : s.r); });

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
      const endNear = wet && nearBridge(x, z, true, 12);
      if (!Number.isNaN(emb) && (!wet || endNear)) { if (emb > cur) { h[idx] = emb - off; touched = true; } continue; } // nasyp wjazdu na most (nad wodą tylko tuż przy końcu)
      if (wet ? endNear : nearBridge(x, z)) continue; // przy moście (ląd) i przy jego końcach (także w wodzie): oryginalny teren
      if (wet) v = Math.min(cur, wall && ne!.d < 7 ? wl - 12 : ne && ne.d < 6 ? wl - .4 - Math.min(3.6, ne.d) : wl - 1.6); // dno: pod murem głęboko, pod skarpą dalszy równy spadek
      else if (wall && ne!.d < 1.2) v = Math.min(cur, wl - 12);    // tuż przy murze (pod brukiem, który ma własną fizykę): bez skosu nad wodę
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
  for (const t of tiles.values()) for (const q of [...t.r, ...t.l]) if (q.bw && q.bw.length >= 7) { q.bw.length = 7; q.bw.push(r2(HF(q.bw[0], q.bw[1])), r2(HF(q.bw[2], q.bw[3]))); }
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
  for (const t of tiles.values()) for (const a of t.a) if (a.qk) a.qk = a.qk.map((K, ri) => { const f = ri ? a.i![ri - 1] : a.o; return K.map((k, i) => k && nearBridge(f[2 * i], f[2 * i + 1]) ? 0 : k); });
  console.log(`nabrzeża: uzupełnione punkty bez danych NMT przy wodzie: ${nan}`);
  writeFileSync(marker, 'teren przetworzony przez tools/lib/waterBanks.ts; oryginał w .cache/terrain-orig\n');
  rmSync(join(dir, '.mosty'), { force: true }); // teren odtworzony z oryginału: obniżenia pod mostami do przeliczenia (tools/lib/bridgeProfiles.ts)
  return { tiles: level.size, quayVerts, demTiles };
}
