// Budynki wchodzące jeden w drugi (docs/ZADANIA.md, punkt 2): porządki w bryłach przed rysowaniem.
// 1) Część budynku (building:part) bez własnej wysokości (domyślne 9 m) w obrysie budynku głównego: usunięta –
//    budynek główny ją przedstawia (wcześniej obie bryły o różnych wysokościach przenikały się ścianami).
// 2) Budynek w większości (≥ 50 % powierzchni) wewnątrz innego i nie wyższy od niego: usunięty (dubel z OSM);
//    wyższy wewnątrz niższego (wieża na podeście) zostaje. Sklepy i punkty przypisane do usuniętego – do większego.
import pc from 'polygon-clipping';
import type { TileBuilding, TileData } from '../../shared/src/tiles/types';

type Ring = [number, number][];
const ring = (f: number[]): Ring => { const r: Ring = []; for (let i = 0; i < f.length; i += 2) r.push([f[i], f[i + 1]]); r.push(r[0]); return r; };
const areaMP = (mp: pc.MultiPolygon) => { let s = 0; for (const poly of mp) poly.forEach((r, k) => { let a = 0; for (let i = 0; i + 1 < r.length; i++) a += r[i][0] * r[i + 1][1] - r[i + 1][0] * r[i][1]; s += (k ? -1 : 1) * Math.abs(a) / 2; }); return s; };

interface Q { b: TileBuilding; t: TileData; r: Ring; A: number; x0: number; z0: number; x1: number; z1: number }

export function fixOverlaps(tiles: Map<string, TileData>): { parts: number; dupes: number } {
  const C = 60, grid = new Map<string, Q[]>(), all: Q[] = [];
  for (const t of tiles.values()) for (const b of t.b) {
    const r = ring(b.o); let x0 = 1e9, z0 = 1e9, x1 = -1e9, z1 = -1e9; for (const [x, z] of r) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); }
    const q: Q = { b, t, r, A: Math.abs(areaMP([[r]])), x0, z0, x1, z1 }; all.push(q);
    if (!b.part && !(b.mh > 0)) for (let i = Math.floor(x0 / C); i <= Math.floor(x1 / C); i++) for (let j = Math.floor(z0 / C); j <= Math.floor(z1 / C); j++) { const k = i + ',' + j; let l = grid.get(k); if (!l) grid.set(k, l = []); l.push(q); }
  }
  const around = (q: Q) => { const s = new Set<Q>(); for (let i = Math.floor(q.x0 / C); i <= Math.floor(q.x1 / C); i++) for (let j = Math.floor(q.z0 / C); j <= Math.floor(q.z1 / C); j++) for (const o of grid.get(i + ',' + j) ?? []) if (o !== q && !(o.x1 < q.x0 || q.x1 < o.x0 || o.z1 < q.z0 || q.z1 < o.z0)) s.add(o); return s; };
  const inside = (q: Q, o: Q) => { try { return areaMP(pc.intersection([q.r], [o.r])) / (q.A || 1); } catch { return 0; } };
  const drop = new Set<TileBuilding>(), moveTo = new Map<number, number>();
  let parts = 0, dupes = 0;
  for (const q of all) {
    const b = q.b; if (q.A < 1) continue;
    if (b.part) {
      // bez własnej wysokości i wyglądu (kościoły, wieże mają kształt dachu / kolory / materiał – zostają)
      if (!(b.h === 9 && b.lv == null && !(b.mh > 0) && !b.rs && !b.bc && !b.rc && !b.bm)) continue;
      for (const o of around(q)) if (inside(q, o) >= .6) { drop.add(b); parts++; break; }
      continue;
    }
    if (b.mh > 0 || b.wd || b.name) continue;
    for (const o of around(q)) {
      if (drop.has(o.b) || o.A < q.A || (o.A === q.A && o.b.id < b.id)) continue; // tylko w większym (przy równych: jeden z pary)
      if (b.h > o.b.h + 3) continue; // wyższy na niższym podeście: zostaje
      if (inside(q, o) >= .5) { drop.add(b); moveTo.set(b.id, o.b.id); dupes++; break; }
    }
  }
  for (const t of tiles.values()) {
    if (!t.b.some(b => drop.has(b))) continue;
    t.b = t.b.filter(b => !drop.has(b));
    for (const p of t.poi) if (p.b != null && moveTo.has(p.b)) p.b = moveTo.get(p.b);
  }
  // punkty z innych kafli wskazujące usunięte budynki
  if (moveTo.size) for (const t of tiles.values()) for (const p of t.poi) if (p.b != null && moveTo.has(p.b)) p.b = moveTo.get(p.b);
  return { parts, dupes };
}
