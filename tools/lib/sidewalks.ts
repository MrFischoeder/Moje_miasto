// Chodniki przy fasadach (docs/ZADANIA.md, punkt 31, krok 3: budynki do ulic): chodnik dodany przez grę (sw) nie może
// wchodzić pod budynek. Wolne miejsce od krawędzi jezdni do fasady mierzone co 1 m wzdłuż ulicy, po każdej stronie:
//  - ≥ 2,9 m: chodnik normalny (SW_W = 3 m); 1–2,9 m: węższy; < 1 m: zerowa szerokość (fasada przy samej jezdni),
//  - przejścia płynne (najwyżej 0,5 m zmiany szerokości na 1 m drogi),
//  - szerokość stała na całej ulicy → swW; zmienna → swV (szerokość w wierzchołkach, dodane wierzchołki w miejscach zmian),
//  - strona bez miejsca na całej długości → bez chodnika (bit sw usunięty).
import { SW_W, type TileData } from '../../shared/src/tiles/types';
import { BldGrid, ringOf, type XZ } from './roads';

const FULL = SW_W;
export function fitSidewalks(tiles: Map<string, TileData>): { narrowed: number; variable: number; removed: number; sides: number; addedVerts: number } {
  const G = new BldGrid(tiles); let narrowed = 0, variable = 0, removed = 0, sides = 0, addedVerts = 0;
  for (const t of tiles.values()) for (const r of t.r) {
    if (!r.sw || r.br || r.tu || r.bp) continue;
    const P = ringOf(r.p), n = P.length; if (n < 2) continue;
    const cum = [0]; for (let i = 1; i < n; i++) cum.push(cum[i - 1] + Math.hypot(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1]));
    const Lt = cum[n - 1]; if (Lt < 1) continue;
    const posAt = (s: number): { p: XZ; nrm: XZ; seg: number } => { let i = 0; while (i < n - 2 && cum[i + 1] < s) i++; const L = cum[i + 1] - cum[i] || 1e-9, u = Math.max(0, Math.min(1, (s - cum[i]) / L)), a = P[i], b = P[i + 1], ux = (b[0] - a[0]) / L, uz = (b[1] - a[1]) / L; return { p: [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u], nrm: [-uz, ux], seg: i }; };
    const N = Math.max(2, Math.ceil(Lt) + 1), S = Array.from({ length: N }, (_, i) => Math.min(Lt, i * Lt / (N - 1))), ds = Lt / (N - 1), hw = r.w / 2;
    const widths: (number[] | null)[] = [null, null];
    for (const k of [0, 1] as const) {
      if (!((r.sw ?? 0) & (k + 1))) continue; sides++;
      const sd = k ? 1 : -1;
      let w = S.map(s => { const q = posAt(s); let d = 0; for (; d < FULL + .1; d += .2) if (G.at(q.p[0] + q.nrm[0] * sd * (hw + d), q.p[1] + q.nrm[1] * sd * (hw + d))) break; return d >= FULL - .1 ? FULL : d < 1 ? 0 : Math.round((d - .1) * 10) / 10; });
      // minimum w oknie ±2 m (narożnik fasady zwęża też chodnik tuż obok), potem płynne przejścia
      const win = Math.max(1, Math.round(2 / ds)); w = w.map((_, i) => { let m = FULL; for (let d = -win; d <= win; d++) { const q = w[i + d]; if (q != null && q < m) m = q; } return m; });
      for (let i = 1; i < N; i++) w[i] = Math.min(w[i], w[i - 1] + .5 * ds); for (let i = N - 2; i >= 0; i--) w[i] = Math.min(w[i], w[i + 1] + .5 * ds);
      if (w.every(v => v >= FULL - .01)) continue;
      if (w.every(v => v < .05)) { r.sw = (r.sw ?? 0) & ~(k + 1); removed++; continue; }
      widths[k] = w;
    }
    if (!r.sw) { delete r.sw; delete r.swW; delete r.swV; continue; }
    if (!widths[0] && !widths[1]) { delete r.swW; delete r.swV; continue; }
    // stała szerokość na całej ulicy: swW (jak dotąd)
    const flat = widths.map(w => w && Math.max(...w) - Math.min(...w) < .15 ? Math.min(...w) : null);
    if (widths.every((w, k) => !w || flat[k] != null)) { r.swW = [flat[0] ?? FULL, flat[1] ?? FULL]; delete r.swV; narrowed++; continue; }
    // zmienna: punkty załamania krzywej szerokości (Douglas–Peucker 0,15 m) jako nowe wierzchołki drogi
    const keep = new Set<number>([0, N - 1]);
    for (const w of widths) if (w) { const st: [number, number][] = [[0, N - 1]]; while (st.length) { const [a, b] = st.pop()!; let md = 0, mi = -1; for (let i = a + 1; i < b; i++) { const v = w[a] + (w[b] - w[a]) * (S[i] - S[a]) / (S[b] - S[a] || 1); const d = Math.abs(w[i] - v); if (d > md) { md = d; mi = i; } } if (md > .15 && mi > 0) { keep.add(mi); st.push([a, mi], [mi, b]); } } }
    const sNew = [...new Set([...cum, ...[...keep].map(i => S[i])])].sort((a, b) => a - b).filter((s, i, A) => i === 0 || s - A[i - 1] > .3 || cum.includes(s));
    const wAt = (w: number[] | null, s: number) => { if (!w) return FULL; const f = s / ds, i = Math.min(N - 2, Math.floor(f)), u = f - i; return Math.round((w[i] + (w[i + 1] - w[i]) * u) * 10) / 10; };
    const newP: number[] = [], map = new Map<number, number>();
    for (const s of sNew) { const oi = cum.indexOf(s); const q = oi >= 0 ? { p: P[oi] } : posAt(s); if (oi >= 0) { for (let k2 = 0; k2 < n; k2++) if (cum[k2] === s) map.set(k2, newP.length / 2); } else addedVerts++; newP.push(Math.round(q.p[0] * 10) / 10, Math.round(q.p[1] * 10) / 10); }
    const j: number[] = []; for (let i = 0; i < r.j.length; i += 2) j.push(map.get(r.j[i]) ?? 0, r.j[i + 1]);
    r.p = newP; r.j = j; r.swV = [widths[0] ? sNew.map(s => wAt(widths[0], s)) : null, widths[1] ? sNew.map(s => wAt(widths[1], s)) : null]; delete r.swW; variable++;
  }
  return { narrowed, variable, removed, sides, addedVerts };
}
