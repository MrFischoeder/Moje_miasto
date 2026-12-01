// Chodniki przy fasadach (docs/ZADANIA.md, punkt 31, krok 3: budynki do ulic): chodnik dodany przez grę (sw) nie może
// wchodzić pod budynek. Dla każdej strony ulicy wolne miejsce od krawędzi jezdni do najbliższej fasady (co 2 m wzdłuż
// ulicy, 15. percentyl – pojedyncze wystające narożniki nie zwężają całej ulicy):
//  - ≥ 2,4 m: chodnik normalny (2,5 m),
//  - 1–2,4 m: chodnik węższy (swW),
//  - < 1 m: bez chodnika po tej stronie (fasada przy samej jezdni, jak w wąskich uliczkach starówki).
import type { TileData } from '../../shared/src/tiles/types';
import { BldGrid, ringOf } from './roads';

export function fitSidewalks(tiles: Map<string, TileData>): { narrowed: number; removed: number; sides: number } {
  const G = new BldGrid(tiles); let narrowed = 0, removed = 0, sides = 0;
  for (const t of tiles.values()) for (const r of t.r) {
    if (!r.sw || r.br || r.tu || r.bp) continue;
    const p = ringOf(r.p), hw = r.w / 2, free: [number[], number[]] = [[], []];
    for (let i = 0; i + 1 < p.length; i++) {
      const a = p[i], b = p[i + 1], L = Math.hypot(b[0] - a[0], b[1] - a[1]); if (L < .5) continue;
      const ux = (b[0] - a[0]) / L, uz = (b[1] - a[1]) / L, nx = -uz, nz = ux;
      for (let s = Math.min(1, L / 2); s < L; s += 2) {
        const x = a[0] + ux * s, z = a[1] + uz * s;
        for (const [k, sd] of [[0, -1], [1, 1]] as const) {
          if (!((r.sw ?? 0) & (k + 1))) continue;
          let d = 0; for (; d < 2.6; d += .2) if (G.at(x + nx * sd * (hw + d), z + nz * sd * (hw + d))) break;
          free[k].push(d);
        }
      }
    }
    const W: [number, number] = [2.5, 2.5];
    for (const k of [0, 1] as const) {
      if (!((r.sw ?? 0) & (k + 1)) || !free[k].length) continue; sides++;
      const v = free[k].slice().sort((x, y) => x - y)[Math.floor(free[k].length * .15)];
      if (v >= 2.4) continue;
      if (v < 1) { r.sw = (r.sw ?? 0) & ~(k + 1); removed++; continue; }
      W[k] = Math.round((v - .1) * 10) / 10; narrowed++;
    }
    if (!r.sw) { delete r.sw; delete r.swW; continue; }
    if (W[0] < 2.5 || W[1] < 2.5) r.swW = W; else delete r.swW;
  }
  return { narrowed, removed, sides };
}
