// Graf pasów ruchu z kafli OSM: krawędź = odcinek jezdni między węzłami grafu (skrzyżowania, końce),
// w jednym kierunku, z liczbą pasów, prędkością dopuszczalną i informacją o sygnalizacji na końcu.
import { isVehicleRoad } from '../tiles/build';
import type { RoadClass, TileJunction } from '../tiles/types';
import type { XZ } from '../world/collision';
import { toXZ, type World } from '../world/world';

export interface Edge {
  id: number; from: number; to: number;
  pts: XZ[]; cum: number[]; len: number;
  lanes: number; speed: number; cls: RoadClass;
  /** szerokość jezdni [m]; most */
  w: number; br: boolean;
  /** pas środkowy [m] (scalone jezdnie dwujezdniowe): pasy zaczynają się md/2 od osi */
  md: number;
  /** sygnalizacja na końcu krawędzi (wlot do skrzyżowania ze światłami; nie łączniki wewnątrz skrzyżowania) */
  sig: boolean;
  /** skrzyżowanie na końcu krawędzi (gdy krawędź do niego wjeżdża z zewnątrz) */
  jn: TileJunction | null;
  /** kierunek przy wjeździe do węzła końcowego [rad] */
  endHeading: number;
  /** pułapka (punkt 39): z końca tej krawędzi nie da się wyjechać (ślepy koniec jednokierunkowej) – auta tu nie wjeżdżają */
  trap?: boolean;
}

/** Prędkość [m/s] wg klasy drogi (typowe limity w mieście). */
const SPEED: Partial<Record<RoadClass, number>> = { motorway: 27.8, trunk: 22.2, primary: 16.7, secondary: 13.9, tertiary: 13.9, residential: 8.3, service: 5.5, living: 4.2 };
export const LANE_W = 3.1;
/** Odsunięcie środka pasu lane od osi drogi (bez znaku strony ruchu): pas środkowy + pasy. */
export const laneOff = (e: { md: number }, lane: number) => e.md / 2 + (lane + .5) * LANE_W;

export class RoadGraph {
  edges: Edge[] = [];
  out = new Map<number, Edge[]>();
  /** węzeł -> kierunek osi głównej (do faz sygnalizacji) */
  axis = new Map<number, number>();
  private byTile = new Map<string, Edge[]>();
  private sigNodes = new Set<number>();
  /** węzeł -> skrzyżowanie (tools/lib/intersections.ts) */
  readonly junctions = new Map<number, TileJunction>();
  private nextId = 0;

  /** Dołożenie / usunięcie kafli tak, by graf odpowiadał kaflom świata (przyrostowo). */
  sync(world: World): { added: number; removed: string[] } {
    const removed: string[] = []; let added = 0;
    for (const k of [...this.byTile.keys()]) if (!world.tiles.has(k)) { this.removeTile(k); removed.push(k); }
    for (const [k, t] of world.tiles) if (!this.byTile.has(k)) {
      for (const g of t.g) if (g.sig) this.sigNodes.add(g.id);
      for (const J of t.jx ?? []) for (const n of J.n) this.junctions.set(n, J);
      const list: Edge[] = [];
      const add = (from: number, to: number, pts: XZ[], lanes: number, cls: RoadClass, w: number, br: boolean, md = 0) => {
        if (pts.length < 2 || from === to) return;
        const cum = [0]; for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
        const len = cum[cum.length - 1]; if (len < 1) return;
        const a = pts[pts.length - 2], b = pts[pts.length - 1];
        const e: Edge = { id: this.nextId++, from, to, pts, cum, len, lanes: Math.max(1, lanes), speed: SPEED[cls] ?? 8.3, cls, w, br, md, sig: false, jn: null, endHeading: Math.atan2(b[0] - a[0], b[1] - a[1]) };
        list.push(e); let l = this.out.get(from); if (!l) this.out.set(from, l = []); l.push(e);
        if (!this.axis.has(to)) this.axis.set(to, e.endHeading);
      };
      for (const r of t.r) {
        if (!isVehicleRoad(r.k) || r.tu || r.j.length < 4) continue;
        const P = toXZ(r.p), fwd = r.ow ? r.ln : Math.max(1, r.lf ?? Math.ceil(r.ln / 2)), back = r.ow ? r.ln : Math.max(1, r.ln - fwd);
        for (let i = 0; i + 3 < r.j.length; i += 2) {
          const ia = r.j[i], na = r.j[i + 1], ib = r.j[i + 2], nb = r.j[i + 3], seg = P.slice(ia, ib + 1);
          if (r.ow !== -1) add(na, nb, seg, fwd, r.k, r.w, !!r.br, r.md ?? 0);
          if (r.ow !== 1) add(nb, na, seg.slice().reverse(), back, r.k, r.w, !!r.br, r.md ?? 0);
        }
      }
      this.byTile.set(k, list); added += list.length;
    }
    if (added || removed.length) {
      this.repair();
      this.edges = [...this.byTile.values()].flat().concat(this.extra);
      for (const e of this.edges) {
        // skrzyżowanie: tylko wjazd z zewnątrz (łączniki wewnątrz skrzyżowania bez ponownego zatrzymania)
        const J = this.junctions.get(e.to), inner = !!J && J === this.junctions.get(e.from);
        e.jn = J && !inner ? J : null;
        e.sig = J ? !inner && (J.k === 'sig' || J.k === 'cross') : this.sigNodes.has(e.to);
      }
    }
    return { added, removed };
  }

  /** łączniki dodane przez repair() (odbudowywane przy każdej zmianie kafli) */
  private extra: Edge[] = [];
  /** Ślepe końce bez wyjazdu (punkt 39): krawędź kończy się w węźle, z którego nic nie wychodzi – zwykle rozjechane węzły
   *  (dalsza jezdnia zaczyna się metr obok) albo koniec jednokierunkowej. Auta stawały tam na zawsze i blokowały ulicę.
   *  Łącznik do najbliższego węzła (do 25 m) z wyjazdem w podobnym kierunku; gdy takiego nie ma – krawędzie prowadzące tylko
   *  w ślepy koniec są oznaczane jako pułapki (Edge.trap), w które auta nie skręcają. */
  private repair(): void {
    for (const e of this.extra) { const l = this.out.get(e.from); if (l) { const f = l.filter(x => x !== e); if (f.length) this.out.set(e.from, f); else this.out.delete(e.from); } }
    this.extra = [];
    const all = [...this.byTile.values()].flat(), pos = new Map<number, XZ>();
    for (const e of all) { pos.set(e.from, e.pts[0]); }
    const cell = 25, grid = new Map<string, number[]>();
    for (const [n, p] of pos) { const k = Math.floor(p[0] / cell) + ',' + Math.floor(p[1] / cell); let l = grid.get(k); if (!l) grid.set(k, l = []); l.push(n); }
    const mk = (from: number, to: number, pts: XZ[], src: Edge) => {
      const cum = [0]; for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
      const a = pts[pts.length - 2], b = pts[pts.length - 1];
      const e: Edge = { id: this.nextId++, from, to, pts, cum, len: Math.max(.5, cum[cum.length - 1]), lanes: src.lanes, speed: Math.min(src.speed, 8.3), cls: src.cls, w: src.w, br: src.br, md: 0, sig: false, jn: null, endHeading: Math.atan2(b[0] - a[0], b[1] - a[1]) };
      this.extra.push(e); let l = this.out.get(from); if (!l) this.out.set(from, l = []); l.push(e);
    };
    const done = new Set<number>();
    for (const e of all) {
      if (this.out.has(e.to) || done.has(e.to)) continue; done.add(e.to);
      const [x, z] = e.pts[e.pts.length - 1], gx = Math.floor(x / cell), gz = Math.floor(z / cell);
      let best: number | null = null, bd = Infinity;
      for (let i = gx - 1; i <= gx + 1; i++) for (let j = gz - 1; j <= gz + 1; j++) for (const n of grid.get(i + ',' + j) ?? []) {
        if (n === e.to || n === e.from) continue;
        const p = pos.get(n)!, d = Math.hypot(p[0] - x, p[1] - z); if (d > 25) continue;
        // dalsza jazda w podobnym kierunku (nie zawrócenie) i łącznik nie pod prąd względem końca krawędzi
        const ok = (this.out.get(n) ?? []).some(o => { const q = o.pts[1]; return Math.cos(Math.atan2(q[0] - o.pts[0][0], q[1] - o.pts[0][1]) - e.endHeading) > -.2; });
        const ahead = d < 2 || Math.cos(Math.atan2(p[0] - x, p[1] - z) - e.endHeading) > .3;
        const score = d + (ok ? 0 : 1e3) + (ahead ? 0 : 1e3); if (score < bd) { bd = score; best = n; }
      }
      if (best != null && bd < 25) mk(e.to, best, [[x, z], pos.get(best)!], e);
    }
    // pułapki: krawędź, z której końca każda dalsza droga (także zawrócenie) prowadzi tylko w pułapki
    const edges = all.concat(this.extra);
    for (const e of edges) e.trap = !this.out.has(e.to);
    for (let it = 0, ch = true; ch && it < 50; it++) {
      ch = false;
      for (const e of edges) if (!e.trap && (this.out.get(e.to) ?? []).every(o => o.trap)) { e.trap = true; ch = true; }
    }
  }

  private removeTile(k: string): void {
    const list = this.byTile.get(k) || []; this.byTile.delete(k);
    const gone = new Set(list);
    for (const e of list) { const l = this.out.get(e.from); if (l) { const f = l.filter(x => !gone.has(x)); if (f.length) this.out.set(e.from, f); else this.out.delete(e.from); } }
  }

  /** Czy krawędź nadal istnieje (po usunięciu kafla). */
  has(e: Edge): boolean { const l = this.out.get(e.from); return !!l && l.includes(e); }

  /** Punkt na krawędzi w odległości s z przesunięciem w bok (dodatnie = w prawo). */
  pose(e: Edge, s: number, off: number, out: { x: number; z: number; yaw: number }): void {
    const c = e.cum, P = e.pts; s = Math.max(0, Math.min(e.len, s));
    let i = 0; while (i < c.length - 2 && c[i + 1] < s) i++;
    const L = c[i + 1] - c[i] || 1e-9, t = (s - c[i]) / L, dx = (P[i + 1][0] - P[i][0]) / L, dz = (P[i + 1][1] - P[i][1]) / L;
    out.x = P[i][0] + (P[i + 1][0] - P[i][0]) * t - dz * off; out.z = P[i][1] + (P[i + 1][1] - P[i][1]) * t + dx * off;
    out.yaw = Math.atan2(-dx, -dz);
  }
}
