// Nawigacja (GPS): cel wybrany w telefonie (mapa, ogłoszenie z giełdy, zlecenie), trasa ulicami po grafie dróg
// wczytanych kafli. Autem: zgodnie z kierunkami jazdy (jednokierunkowe); pieszo: wzdłuż ulic w obie strony.
// Trasa przeliczana co kilka sekund i po zjechaniu z niej; cel poza wczytanymi kaflami: do najbliższego mu punktu.
import { RoadGraph, type Edge } from '../traffic/graph';
import type { World } from '../world/world';

type XZ = [number, number];
export interface NavTarget { x: number; z: number; label: string }

const d2 = (a: XZ, b: XZ) => Math.hypot(a[0] - b[0], a[1] - b[1]);
/** najbliższy punkt odcinka ab do p */
const onSeg = (a: XZ, b: XZ, p: XZ): { q: XZ; t: number; d: number } => {
  const dx = b[0] - a[0], dz = b[1] - a[1], L2 = dx * dx + dz * dz || 1e-9, t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / L2)), q: XZ = [a[0] + dx * t, a[1] + dz * t];
  return { q, t, d: d2(q, p) };
};

export class Navigator {
  target: NavTarget | null = null;
  /** trasa: od gracza do celu */
  route: XZ[] = [];
  /** pozostała odległość [m] po trasie */
  dist = 0;
  /** ostatnie dotarcie do celu (do komunikatu w grze) */
  arrived: NavTarget | null = null;
  private G = new RoadGraph(); private gWorld: World | null = null; private gTiles = -1;
  private wait = 0; private car = false;

  set(x: number, z: number, label: string): void { this.target = { x, z, label }; this.route = []; this.wait = 0; this.arrived = null; }
  clear(): void { this.target = null; this.route = []; this.dist = 0; }

  /** Co klatkę: dotarcie, zjechanie z trasy, okresowe przeliczenie. */
  update(world: World | null, x: number, z: number, car: boolean, dt: number): void {
    const T = this.target; if (!T || !world) return;
    const me: XZ = [x, z];
    if (d2(me, [T.x, T.z]) < (car ? 30 : 15)) { this.arrived = T; this.clear(); return; }
    this.wait -= dt;
    const off = this.route.length < 2 || this.distTo(me).d > 30;
    if (this.wait <= 0 || off || car !== this.car) { this.car = car; this.plan(world, me); this.wait = 3; }
    // pozostała odległość: od rzutu gracza na trasę do końca
    const { i, q } = this.distTo(me); let L = d2(me, q) + d2(q, this.route[i + 1] ?? q); for (let k = i + 1; k + 1 < this.route.length; k++) L += d2(this.route[k], this.route[k + 1]);
    this.dist = L;
  }

  /** Punkt trasy ok. ahead m przed graczem (kierunek strzałki). */
  aheadPoint(x: number, z: number, ahead = 25): XZ | null {
    if (this.route.length < 2) return this.target ? [this.target.x, this.target.z] : null;
    const me: XZ = [x, z], { i, q } = this.distTo(me); let left = ahead, cur = q;
    for (let k = i + 1; k < this.route.length; k++) { const n = this.route[k], L = d2(cur, n); if (L >= left) { const t = left / (L || 1); return [cur[0] + (n[0] - cur[0]) * t, cur[1] + (n[1] - cur[1]) * t]; } left -= L; cur = n; }
    return this.route[this.route.length - 1];
  }

  private distTo(p: XZ): { i: number; q: XZ; d: number } {
    let best = { i: 0, q: this.route[0] ?? p, d: Infinity };
    for (let i = 0; i + 1 < this.route.length; i++) { const r = onSeg(this.route[i], this.route[i + 1], p); if (r.d < best.d) best = { i, q: r.q, d: r.d }; }
    return best;
  }

  private plan(world: World, me: XZ): void {
    const T = this.target!, goal: XZ = [T.x, T.z];
    if (this.gWorld !== world) { this.G = new RoadGraph(); this.gWorld = world; this.gTiles = -1; }
    if (world.tiles.size !== this.gTiles) { this.G.sync(world); this.gTiles = world.tiles.size; }
    const G = this.G;
    // najbliższy punkt jezdni przy graczu i węzeł grafu najbliżej celu
    let sE: Edge | null = null, sT = 0, sQ: XZ = me, sD = 250;
    const pos = new Map<number, XZ>();
    for (const l of G.out.values()) for (const e of l) {
      pos.set(e.from, e.pts[0]); pos.set(e.to, e.pts[e.pts.length - 1]);
      const P = e.pts; if (Math.abs(P[0][0] - me[0]) > 600 || Math.abs(P[0][1] - me[1]) > 600) continue;
      for (let i = 0; i + 1 < P.length; i++) { const r = onSeg(P[i], P[i + 1], me); if (r.d < sD) { sD = r.d; sE = e; sQ = r.q; sT = e.cum[i] + (e.cum[i + 1] - e.cum[i]) * r.t; } }
    }
    if (!sE || d2(me, goal) < 120) { this.route = [me, goal]; return; } // blisko albo daleko od ulic: prosto do celu
    // A* (długość drogi); pieszo krawędzie w obie strony
    const adj = new Map<number, { to: number; e: Edge; rev: boolean }[]>();
    const link = (a: number, b: number, e: Edge, rev: boolean) => { let l = adj.get(a); if (!l) adj.set(a, l = []); l.push({ to: b, e, rev }); };
    for (const l of G.out.values()) for (const e of l) { link(e.from, e.to, e, false); if (!this.car) link(e.to, e.from, e, true); }
    const starts: [number, number][] = [[sE.to, sE.len - sT]]; if (!this.car) starts.push([sE.from, sT]);
    const g = new Map<number, number>(), via = new Map<number, { from: number; e: Edge; rev: boolean }>(), heap: [number, number][] = [];
    const push = (x: [number, number]) => { heap.push(x); let i = heap.length - 1; while (i > 0) { const pa = (i - 1) >> 1; if (heap[pa][0] <= heap[i][0]) break; [heap[pa], heap[i]] = [heap[i], heap[pa]]; i = pa; } };
    const pop = (): [number, number] => { const top = heap[0], last = heap.pop()!; if (heap.length) { heap[0] = last; let i = 0; for (;;) { const l = 2 * i + 1, r = l + 1; let m = i; if (l < heap.length && heap[l][0] < heap[m][0]) m = l; if (r < heap.length && heap[r][0] < heap[m][0]) m = r; if (m === i) break; [heap[m], heap[i]] = [heap[i], heap[m]]; i = m; } } return top; };
    for (const [n, c] of starts) { g.set(n, c); push([c + d2(pos.get(n)!, goal), n]); }
    let best = starts[0][0], bd = Infinity; const done = new Set<number>(); let it = 0;
    while (heap.length && it++ < 80000) {
      const [, n] = pop(); if (done.has(n)) continue; done.add(n);
      const dn = d2(pos.get(n)!, goal); if (dn < bd) { bd = dn; best = n; } if (dn < 15) break;
      for (const a of adj.get(n) ?? []) { const c = g.get(n)! + a.e.len; if (c < (g.get(a.to) ?? Infinity)) { g.set(a.to, c); via.set(a.to, { from: n, e: a.e, rev: a.rev }); push([c + d2(pos.get(a.to)!, goal), a.to]); } }
    }
    // odtworzenie: punkty krawędzi od startu do najlepszego węzła
    const legs: XZ[][] = []; let n = best, guard = 0;
    while (via.has(n) && guard++ < 10000) { const v = via.get(n)!; legs.push(v.rev ? v.e.pts.slice().reverse() : v.e.pts); n = v.from; }
    legs.reverse();
    const first = n === sE.to ? sE.pts.filter((_, i) => sE!.cum[i] > sT).concat([sE.pts[sE.pts.length - 1]]) : sE.pts.filter((_, i) => sE!.cum[i] < sT).reverse().concat([sE.pts[0]]);
    const pts: XZ[] = [me, sQ, ...first]; for (const l of legs) for (const p of l) if (d2(p, pts[pts.length - 1]) > .5) pts.push(p);
    pts.push(goal); this.route = pts;
  }
}
