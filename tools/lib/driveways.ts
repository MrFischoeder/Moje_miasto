// Dojazdy a budynki (docs/ZADANIA.md, punkt 31, krok 3: budynki do ulic):
//  1) wiaty i zadaszenia (building=roof / carport: stacje benzynowe, myjnie, zadaszone parkingi) to daszki, nie bryły:
//     blok grubości ≥ 1 m na wysokości ≥ 2,4 m, bez kolizji – da się pod nie wjechać (wcześniej droga wjeżdżała w pełną bryłę),
//  2) ślepa końcówka jezdni wewnątrz budynku (wjazd do garażu, hali, podwórka) przycięta do ściany; bez zmian:
//     wjazd przez bramę (odcinek bp przy końcu), parkingi wielopoziomowe (building=parking), wiaty.
import type { TileData, TileRoad } from '../../shared/src/tiles/types';
import { LANE_W } from '../../shared/src/tiles/build';
import { BldGrid, ringOf, type XZ } from './roads';

const CANOPY = new Set(['roof', 'carport']);
export function fitDriveways(tiles: Map<string, TileData>): { canopies: number; trimmed: number; removed: number } {
  let canopies = 0, trimmed = 0, removed = 0;
  for (const t of tiles.values()) for (const b of t.b) if (CANOPY.has(b.t) && !b.part) {
    // daszek jako blok (grubość ≥ 1 m, nigdy cienka płyta), pod nim ≥ 2,4 m wolnego miejsca
    if (b.h - 1 >= 2.4) b.mh = Math.max(b.mh, b.h - 1); else { b.mh = Math.max(b.mh, 2.4); b.h = Math.max(b.h, b.mh + 1); }
    canopies++;
  }
  const G = new BldGrid(tiles); // po zmianie wiat: tylko bryły (mh < 0,5)
  const deg = new Map<number, number>(); for (const t of tiles.values()) for (const r of t.r) for (let i = 1; i < r.j.length; i += 2) deg.set(r.j[i], (deg.get(r.j[i]) ?? 0) + 1);
  const bpEnds: XZ[] = []; for (const t of tiles.values()) for (const r of t.r) if (r.bp) { const p = ringOf(r.p); bpEnds.push(p[0], p[p.length - 1]); }
  const nearBp = (p: XZ) => bpEnds.some(q => Math.abs(q[0] - p[0]) < 4 && Math.abs(q[1] - p[1]) < 4);
  const solid = (x: number, z: number) => { const q = G.at(x, z); return q && q.b.t !== 'parking' ? q : null; };
  for (const t of tiles.values()) {
    const drop = new Set<TileRoad>();
    for (const r of t.r) {
      if (!LANE_W[r.k] || r.br || r.tu || r.bp) continue;
      for (const e of [0, 1] as const) {
        let p = ringOf(r.p); const n = p.length, vi = e ? n - 1 : 0;
        const jid = (() => { for (let k = 0; k < r.j.length; k += 2) if (r.j[k] === vi) return r.j[k + 1]; return null; })();
        if (jid != null && (deg.get(jid) ?? 0) >= 2) continue; // koniec łączy się z inną drogą
        const P = p[vi]; if (!solid(P[0], P[1]) || nearBp(P)) continue;
        // cofanie od końca do pierwszego punktu poza budynkiem (co 0,25 m)
        if (e) p = p.slice().reverse();
        let cut: { i: number; q: XZ } | null = null;
        for (let i = 0; i + 1 < p.length && !cut; i++) { const a = p[i], b = p[i + 1], L = Math.hypot(b[0] - a[0], b[1] - a[1]); for (let s = 0; s <= L; s += .25) { const x = a[0] + (b[0] - a[0]) * s / L, z = a[1] + (b[1] - a[1]) * s / L; if (!solid(x, z)) { const s2 = Math.min(L, s + .3); cut = { i, q: [a[0] + (b[0] - a[0]) * s2 / L, a[1] + (b[1] - a[1]) * s2 / L] }; break; } } }
        if (!cut) { drop.add(r); removed++; break; }
        // nowa łamana: punkt cięcia + reszta od wierzchołka i+1; indeksy węzłów przesunięte
        const rest = p.slice(cut.i + 1), np = [cut.q, ...rest];
        let len = 0; for (let i = 1; i < np.length; i++) len += Math.hypot(np[i][0] - np[i - 1][0], np[i][1] - np[i - 1][1]);
        if (len < 3) { drop.add(r); removed++; break; }
        const shift = cut.i, js: [number, number][] = [];
        for (let k = 0; k < r.j.length; k += 2) { let v = r.j[k]; if (e) v = n - 1 - v; if (v <= shift) continue; js.push([v - shift, r.j[k + 1]]); }
        let out = np; if (e) { out = np.slice().reverse(); for (const q of js) q[0] = out.length - 1 - q[0]; }
        js.sort((a, b) => a[0] - b[0]);
        r.p = out.flatMap(([x, z]) => [Math.round(x * 10) / 10, Math.round(z * 10) / 10]); r.j = js.flat(); trimmed++;
      }
    }
    if (drop.size) t.r = t.r.filter(r => !drop.has(r));
  }
  return { canopies, trimmed, removed };
}
