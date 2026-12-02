// Taksówka na wezwanie (aplikacja w telefonie): podjeżdża ulicami z okolicy (graf pasów ruchu), czeka na gracza,
// wiezie do wybranego celu całą drogę ulicami (bez przewijania / teleportacji). Trasa: A* po wczytanym grafie dróg
// do węzła najbliżej celu, przeliczana co kilka sekund – graf rośnie razem z kaflami wczytywanymi wokół jadącego gracza.
// Opłata: trzaskowe + stawka za km (wg odległości), pobierana po kursie albo przy wcześniejszym wysiadaniu.
import type { Entity, PlayerState } from '../sim/types';
import { laneOff, type Edge, type RoadGraph } from '../traffic/graph';
import type { World } from '../world/world';

type XZ = [number, number];
export type TaxiStage = 'coming' | 'waiting' | 'riding';
/** Stan taksówki dla klienta (telefon): etap, byt auta, szacowany czas [s], opłata. */
export interface TaxiInfo { st: TaxiStage; id: number; eta: number; fare: number; dest: XZ }

/** Cennik [waluta miasta]: trzaskowe, za km; czasy [s]: najdłuższy dojazd, czekanie, pokazana jazda. */
export const TAXI = { base: 8, perKm: 3.2, comeMax: 45, waitMax: 120, taxiVariant: 6, vMax: 16, replan: 4, stuck: 120 };

export interface TaxiHost {
  readonly world: World;
  graph(): RoadGraph | null;
  spawnCar(x: number, y: number, z: number, yaw: number): Entity;
  despawn(id: number): void;
  walker(p: PlayerState): Entity;
  /** gracz wsiada jako pasażer */
  seat(p: PlayerState, e: Entity): void;
  /** gracz wysiada; at: miejsce docelowe (przewinięty kurs) albo obok auta */
  unseat(p: PlayerState, at: XZ | null): void;
  notify(p: PlayerState, text: string): void;
  /** pobiera opłatę (do posiadanej kwoty); zwraca pobraną */
  charge(p: PlayerState, amount: number): number;
  readonly cur: string;
  /** 1 prawostronny, -1 lewostronny */
  readonly side: number;
}

interface Taxi {
  p: PlayerState; e: Entity; st: TaxiStage; edge: Edge | null; s: number; v: number; t: number; dest: XZ; from: XZ; scale: number;
  /** trasa: kolejne krawędzie po bieżącej; czas do przeliczenia; postęp (najmniejsza odległość do celu i kiedy) */
  route: Edge[]; plan: number; best: number; bestT: number;
  /** miejsce podjazdu: najbliższy punkt jezdni przy graczu */
  pick: XZ; pickE: Edge | null; pickS: number;
}

const d2 = (a: XZ, b: XZ) => Math.hypot(a[0] - b[0], a[1] - b[1]);

export class TaxiService {
  readonly taxis = new Map<number, Taxi>();
  /** główna sieć dróg (silnie spójna składowa): taksówka startuje, podjeżdża i jeździ tylko po niej */
  private main: { key: number; nodes: Set<number> } | null = null;
  private mainNodes(G: RoadGraph): Set<number> {
    let ne = 0; for (const l of G.out.values()) ne += l.length;
    if (this.main && this.main.key === ne) return this.main.nodes;
    const back = new Map<number, number[]>(); const nodes: number[] = [];
    for (const [n, l] of G.out) { nodes.push(n); for (const e of l) { let b = back.get(e.to); if (!b) back.set(e.to, b = []); b.push(n); } }
    const bfs = (s0: number, nb: (n: number) => Iterable<number>) => { const seen = new Set([s0]), q = [s0]; while (q.length) { const n = q.pop()!; for (const m of nb(n)) if (!seen.has(m)) { seen.add(m); q.push(m); } } return seen; };
    let best = new Set<number>(), seed = -1;
    for (let k = 0; k < 6 && nodes.length; k++) { const s0 = nodes[Math.floor(Math.random() * nodes.length)], r = bfs(s0, n => (G.out.get(n) ?? []).map(e => e.to)); if (r.size > best.size) { best = r; seed = s0; } if (best.size > nodes.length / 2) break; }
    const B = seed < 0 ? new Set<number>() : bfs(seed, n => back.get(n) ?? []), scc = new Set<number>(); for (const n of best) if (B.has(n)) scc.add(n);
    this.main = { key: ne, nodes: scc }; return scc;
  }
  /** Główna sieć wyznaczona od węzła najbliższego graczowi (gdy losowe ziarna trafiły w mały fragment sieci daleko od gracza). */
  private refocus(G: RoadGraph, p: XZ): void {
    let best = -1, bd = Infinity;
    for (const e of G.edges) { const a = e.pts[0], d = Math.hypot(a[0] - p[0], a[1] - p[1]); if (d < bd) { bd = d; best = e.from; } }
    if (best < 0) return;
    const back = new Map<number, number[]>(); for (const [n, l] of G.out) for (const e of l) { let b = back.get(e.to); if (!b) back.set(e.to, b = []); b.push(n); }
    const bfs = (s0: number, nb: (n: number) => Iterable<number>) => { const seen = new Set([s0]), q = [s0]; while (q.length) { const n = q.pop()!; for (const m of nb(n)) if (!seen.has(m)) { seen.add(m); q.push(m); } } return seen; };
    const F = bfs(best, n => (G.out.get(n) ?? []).map(e => e.to)), B = bfs(best, n => back.get(n) ?? []), scc = new Set<number>(); for (const n of F) if (B.has(n)) scc.add(n);
    let ne = 0; for (const l of G.out.values()) ne += l.length;
    if (scc.size > (this.main?.nodes.size ?? 0) * .2 || !this.main) this.main = { key: ne, nodes: scc };
  }
  constructor(private h: TaxiHost, private scale = 1) {}

  /** Szacowana opłata za kurs z punktu a do b. */
  fare(a: XZ, b: XZ): number { return Math.round((TAXI.base + TAXI.perKm * d2(a, b) * 1.3 / 1000) * this.scale * 10) / 10; }

  order(p: PlayerState, dest: XZ): string {
    if (this.taxis.has(p.id)) return 'Taksówka już jedzie – możesz ją odwołać w telefonie.';
    if (p.vehicle != null || p.ride) return 'Najpierw wysiądź z pojazdu.';
    const G = this.h.graph(); if (!G || !G.edges.length) return 'Brak taksówek w tej okolicy.';
    const w = this.h.walker(p), me: XZ = [w.x, w.z], est = this.fare(me, dest);
    if (p.money < est) return `Za mało pieniędzy na kurs (ok. ${est.toFixed(0)} ${this.h.cur}).`;
    // start: punkt na jezdni 70–160 m od gracza (dojazd widać), inaczej najbliższy
    const q = { x: 0, z: 0, yaw: 0 }; let pick: { e: Edge; s: number } | null = null;
    // główna sieć bez dróg przy graczu (losowe ziarna trafiły w inny fragment): wyznaczona od nowa od węzła przy graczu
    if (!this.nearest(G, me)) this.refocus(G, me);
    const M = this.mainNodes(G);
    for (let k = 0; k < 200 && !pick; k++) { const e = G.edges[Math.floor(Math.random() * G.edges.length)], s = Math.random() * e.len; if (!M.has(e.from) || !M.has(e.to)) continue; G.pose(e, s, 0, q); const d = Math.hypot(q.x - w.x, q.z - w.z); if (d > 70 && d < 160) pick = { e, s }; }
    pick ??= this.nearest(G, me);
    if (!pick) return 'Brak taksówek w tej okolicy.';
    const pk = this.nearest(G, me); if (!pk) return 'Brak taksówek w tej okolicy – podejdź bliżej ulicy.';
    const pq = { x: 0, z: 0, yaw: 0 }; G.pose(pk.e, pk.s, this.h.side * laneOff(pk.e, 0), pq);
    G.pose(pick.e, pick.s, this.h.side * laneOff(pick.e, 0), q);
    const e = this.h.spawnCar(q.x, this.h.world.surfaceAt(q.x, q.z, 1e6), q.z, q.yaw); e.npc = true; e.v = TAXI.taxiVariant;
    this.taxis.set(p.id, { p, e, st: 'coming', edge: pick.e, s: pick.s, v: 0, t: 0, dest, from: me, scale: this.scale, route: [], plan: 0, best: 1e9, bestT: 0, pick: [pq.x, pq.z], pickE: pk.e, pickS: pk.s });
    return `Taksówka zamówiona: przyjedzie za ok. ${Math.max(10, Math.round(d2(me, [q.x, q.z]) / 9))} s. Szacunkowo ${est.toFixed(0)} ${this.h.cur}.`;
  }

  cancel(p: PlayerState): string {
    const t = this.taxis.get(p.id); if (!t) return 'Nie masz zamówionej taksówki.';
    if (t.st === 'riding') return this.alight(p) ?? '';
    this.remove(t); return 'Taksówka odwołana.';
  }

  /** Wsiadanie (E): gracz przy swojej czekającej (albo dojeżdżającej) taksówce. */
  tryBoard(p: PlayerState): boolean {
    const t = this.taxis.get(p.id); if (!t || t.st === 'riding' || p.vehicle != null) return false;
    const w = this.h.walker(p); if (Math.hypot(t.e.x - w.x, t.e.z - w.z) > 5) return false;
    t.st = 'riding'; t.t = 0; t.v = 0; t.e.speed = 0; t.from = [t.e.x, t.e.z]; t.route = []; t.plan = 0; t.best = 1e9; t.bestT = 0; this.h.seat(p, t.e);
    this.h.notify(p, 'Jedziemy. Wysiądziesz na miejscu albo wcześniej (E / tryb pieszo).'); return true;
  }

  /** Wysiadanie przed celem: opłata za przejechaną odległość. */
  alight(p: PlayerState): string | undefined {
    const t = this.taxis.get(p.id); if (!t || t.st !== 'riding') return;
    const paid = this.h.charge(p, this.fare(t.from, [t.e.x, t.e.z]));
    this.h.unseat(p, null); this.remove(t);
    return `Wysiadasz wcześniej. Opłata: ${paid.toFixed(2)} ${this.h.cur}.`;
  }

  isTaxi(id: number): boolean { for (const t of this.taxis.values()) if (t.e.id === id) return true; return false; }

  info(pid: number): TaxiInfo | null {
    const t = this.taxis.get(pid); if (!t) return null;
    const w = this.h.walker(t.p), eta = t.st === 'coming' ? Math.round(Math.hypot(t.e.x - w.x, t.e.z - w.z) / 9) : t.st === 'riding' ? Math.round(d2([t.e.x, t.e.z], t.dest) * 1.3 / 10) : 0;
    return { st: t.st, id: t.e.id, eta, fare: this.fare(t.st === 'riding' ? t.from : [w.x, w.z], t.dest), dest: t.dest };
  }

  step(dt: number): void {
    const G = this.h.graph();
    for (const t of [...this.taxis.values()]) {
      t.t += dt;
      if (t.p.dead || !G) { if (t.st === 'riding') this.h.unseat(t.p, null); this.remove(t); continue; }
      if (t.edge && !G.has(t.edge)) t.edge = null;
      const w = this.h.walker(t.p);
      if (t.st === 'coming') {
        const me: XZ = t.pick;
        if (Math.hypot(t.e.x - w.x, t.e.z - w.z) < 14 || d2([t.e.x, t.e.z], t.pick) < 12 || (t.edge === t.pickE && t.s >= t.pickS - 6)) { t.st = 'waiting'; t.t = 0; t.v = 0; t.e.speed = 0; this.h.notify(t.p, 'Taksówka czeka – podejdź i wsiądź (E albo przycisk „Wsiądź”).'); continue; }
        if (t.t > TAXI.comeMax * 3 || !t.edge) { const n = this.nearest(G, me); if (n) { t.edge = n.e; t.s = n.s; this.place(G, t); } t.st = 'waiting'; t.t = 0; t.v = 0; t.e.speed = 0; this.h.notify(t.p, 'Taksówka czeka – podejdź i wsiądź (E albo przycisk „Wsiądź”).'); continue; }
        this.drive(G, t, me, dt);
      } else if (t.st === 'waiting') {
        if (t.t > TAXI.waitMax) { this.h.notify(t.p, 'Taksówka odjechała (nikt nie wsiadł).'); this.remove(t); }
      } else {
        if (t.p.vehicle !== t.e.id) { this.remove(t); continue; } // gracz opuścił auto inaczej (teleport, śmierć)
        const here: XZ = [t.e.x, t.e.z], dist = d2(here, t.dest);
        if (dist < t.best - 5) { t.best = dist; t.bestT = t.t; }
        // na miejscu: blisko celu, albo cel z dala od jezdni (park, podwórko) i taksówka stoi w najbliższym punkcie trasy
        const arrived = dist < 40 || (t.v < .5 && !t.route.length && t.plan > 0 && dist < 250 && t.t - t.bestT > 6);
        if (arrived) {
          const paid = this.h.charge(t.p, this.fare(t.from, t.dest));
          this.h.unseat(t.p, null); this.remove(t);
          this.h.notify(t.p, `Jesteś na miejscu. Kurs: ${paid.toFixed(2)} ${this.h.cur}.` + (dist > 40 ? ' Do celu dojdziesz pieszo.' : '')); continue;
        }
        // zabezpieczenie: brak postępu przez długi czas (np. brak drogi do celu) – kurs kończy się w tym miejscu
        if (!t.edge || t.t - t.bestT > TAXI.stuck) {
          const paid = this.h.charge(t.p, this.fare(t.from, here));
          this.h.unseat(t.p, null); this.remove(t);
          this.h.notify(t.p, `Taksówka nie znalazła dalszej drogi. Kurs do tego miejsca: ${paid.toFixed(2)} ${this.h.cur}.`); continue;
        }
        this.drive(G, t, t.dest, dt);
      }
    }
  }

  /** Jazda prawym pasem po wyznaczonej trasie; bez trasy: wylot najbliżej celu (bez zawracania, chyba że ślepa uliczka). */
  private drive(G: RoadGraph, t: Taxi, target: XZ, dt: number): void {
    let e: Edge | null = t.edge; if (!e) return;
    t.plan -= dt;
    if (t.plan <= 0 || (t.route.length && !G.has(t.route[0]))) { t.route = this.path(G, e, target); t.plan = TAXI.replan; }
    // koniec trasy (węzeł najbliżej celu) na bieżącej krawędzi: hamowanie przed końcem
    const last = !t.route.length && t.st === 'riding', stopAt = last ? e.len - 2 : Infinity;
    const max = Math.min(e.speed, TAXI.vMax), brake = (t.st === 'coming' && Math.hypot(t.e.x - target[0], t.e.z - target[1]) < 35) || (last && stopAt - t.s < 25);
    t.v = Math.max(0, Math.min(brake ? 5 : max, t.v + (t.v < max ? 3 : -4) * dt)); t.s += t.v * dt;
    if (t.s >= stopAt) { t.s = stopAt; t.v = 0; }
    const end = (q: Edge): XZ => q.pts[q.pts.length - 1];
    while (t.s > e.len) {
      const cur: Edge = e, outs: Edge[] = G.out.get(cur.to) ?? [];
      let nx: Edge | undefined = t.route.length && outs.includes(t.route[0]) ? t.route.shift() : undefined;
      if (!nx && t.st === 'coming' && t.pickE && outs.includes(t.pickE)) nx = t.pickE; // wjazd na odcinek podjazdu
      if (!nx) {
        const fwd = outs.filter(o => o.to !== cur.from), back = outs.filter(o => o.to === cur.from), cands = fwd.length ? fwd : back;
        if (!cands.length) { t.s = cur.len; t.v = 0; break; }
        nx = cands.reduce((a, b) => d2(end(a), target) <= d2(end(b), target) ? a : b); t.plan = 0;
      }
      t.s -= cur.len; e = nx;
    }
    t.edge = e;
    this.place(G, t); t.e.speed = t.v;
  }

  private place(G: RoadGraph, t: Taxi): void {
    if (!t.edge) return; const q = { x: 0, z: 0, yaw: 0 }; G.pose(t.edge, t.s, this.h.side * laneOff(t.edge, 0), q);
    t.e.x = q.x; t.e.z = q.z; t.e.yaw = q.yaw; t.e.y = this.h.world.surfaceAt(q.x, q.z, t.e.y + 1);
  }

  /**
   * Trasa A* (czas przejazdu) od końca krawędzi e w stronę celu, po wczytanym grafie: do najbliższego celowi węzła,
   * do którego da się dojechać (jednokierunkowe, ślepe uliczki). Pusta: koniec e jest już najbliżej celu.
   */
  private path(G: RoadGraph, e: Edge, target: XZ): Edge[] {
    const end = (q: Edge): XZ => q.pts[q.pts.length - 1], V = TAXI.vMax;
    const posOf = new Map<number, XZ>([[e.to, end(e)]]);
    const g = new Map<number, number>([[e.to, 0]]), via = new Map<number, Edge>(), open: [number, number][] = [], done = new Set<number>();
    const push = (x: [number, number]) => { open.push(x); let i = open.length - 1; while (i > 0) { const pa = (i - 1) >> 1; if (open[pa][0] <= open[i][0]) break; [open[pa], open[i]] = [open[i], open[pa]]; i = pa; } };
    const pop = (): [number, number] => { const top = open[0], last = open.pop()!; if (open.length) { open[0] = last; let i = 0; for (;;) { const l = 2 * i + 1, r = l + 1; let m = i; if (l < open.length && open[l][0] < open[m][0]) m = l; if (r < open.length && open[r][0] < open[m][0]) m = r; if (m === i) break; [open[m], open[i]] = [open[i], open[m]]; i = m; } } return top; };
    let best = e.to, bd = d2(end(e), target), it = 0;
    push([bd / V, e.to]);
    while (open.length && it++ < 60000) {
      const [, n] = pop(); if (done.has(n)) continue; done.add(n);
      const dn = d2(posOf.get(n)!, target); if (dn < bd) { bd = dn; best = n; }
      if (dn < 25) break;
      const gn = g.get(n)!, inE = via.get(n) ?? (n === e.to ? e : undefined), outs = G.out.get(n) ?? [];
      for (const q of outs) {
        if (inE && q.to === inE.from && outs.length > 1) continue; // bez zawracania (chyba że ślepa uliczka)
        const c = gn + q.len / Math.max(5, Math.min(q.speed, V));
        if (c < (g.get(q.to) ?? Infinity)) { g.set(q.to, c); via.set(q.to, q); posOf.set(q.to, end(q)); push([c + d2(end(q), target) / V, q.to]); }
      }
    }
    const out: Edge[] = []; for (let n = best; n !== e.to;) { const q = via.get(n); if (!q) return []; out.push(q); n = q.from; if (out.length > 5000) return []; }
    return out.reverse();
  }

  /** Najbliższy punkt jezdni głównej sieci (do 250 m). */
  private nearest(G: RoadGraph, p: XZ): { e: Edge; s: number } | null {
    let best: { e: Edge; s: number; d: number } | null = null;
    const M = this.mainNodes(G);
    for (const e of G.edges) {
      const P = e.pts, c = e.cum; if (Math.abs(P[0][0] - p[0]) > 400 || Math.abs(P[0][1] - p[1]) > 400) continue;
      if (!M.has(e.from) || !M.has(e.to)) continue;
      for (let i = 0; i + 1 < P.length; i++) {
        const a = P[i], b = P[i + 1], dx = b[0] - a[0], dz = b[1] - a[1], L2 = dx * dx + dz * dz || 1e-9, u = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / L2));
        const d = Math.hypot(a[0] + dx * u - p[0], a[1] + dz * u - p[1]); if (d < 250 && (!best || d < best.d)) best = { e, s: c[i] + (c[i + 1] - c[i]) * u, d };
      }
    }
    return best;
  }

  private remove(t: Taxi): void { this.taxis.delete(t.p.id); this.h.despawn(t.e.id); }
}
