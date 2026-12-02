// Ruch uliczny wokół graczy: auta z kierowcami NPC jadą grafem pasów (model IDM: odstęp, hamowanie),
// zatrzymują się na czerwonym, hamują przed graczami. Pojawiają się i znikają poza zasięgiem wzroku;
// liczba aut zależy od pory dnia. Dalej od graczy ruch nie jest symulowany (jest tylko natężeniem).
import { npcVariant, vspec } from '../sim/vehicles';
import { rng } from '../util/rng';
import { TILE_SIZE, tileKey } from '../tiles/types';
import type { Entity } from '../sim/types';
import type { World } from '../world/world';
import { LANE_W, laneOff, RoadGraph, type Edge } from './graph';
import { carBody, impact, massOf, overlap, type Body } from '../sim/collide';

export interface TrafficHost {
  readonly world: World;
  spawn(kind: 'car', x: number, y: number, z: number, yaw: number): Entity;
  despawn(id: number): void;
  /** byty, na które auta mają uważać (gracze, ich pojazdy) */
  obstacles(): Entity[];
  /** pieszy NPC w promieniu r od punktu wsiada do auta (znika); false, gdy nikogo nie ma */
  boardPed?(x: number, z: number, r: number): boolean;
  /** pojazdy komunikacji miejskiej w pobliżu (tramwaje, autobusy): przeszkody dla kierowców NPC */
  bodies?(): Body[];
  /** auto NPC uderzyło w pojazd gracza (siła uderzenia [m/s], kierunek pchnięcia) */
  bumped?(e: Entity, dv: number, px: number, pz: number): void;
}
/** Auto rozbite (wyłączone z ruchu): sunie po zderzeniu, potem stoi; zabierane po czasie. */
interface Wreck { e: Entity; vx: number; vz: number; spin: number; t: number }

/** Auto zaparkowane przy krawężniku (krawędź grafu, odległość) albo na parkingu (bez krawędzi). */
interface Parked { e: Entity; edge: Edge | null; s: number; slot: string | null }
/** Klasy ulic z parkowaniem przy krawężniku. */
const PARK_CLS = new Set(['residential', 'service', 'living', 'tertiary']);
/** Udział zaparkowanych w limicie aut wokół gracza. */
export const PARKED_SHARE = .4;
/** Udział limitu aut wg ożywienia miejsca (shared/src/world/activity.ts): pustkowie 20%, centrum 100%. */
export const carShare = (A: number) => Math.min(1, .2 + .8 * Math.pow(Math.max(0, A), .8));

interface Car {
  e: Entity; edge: Edge; lane: number; s: number; v: number; v0: number; next: Edge | null;
  /** poprzednia krawędź i pas (płynny łuk na skrzyżowaniu, punkt 9) */
  prev?: Edge | null; prevLane?: number; prev2?: Edge | null; prevLane2?: number;
  /** krawędź po następnej (wybrana z wyprzedzeniem: okno wygładzania na krótkich odcinkach skrzyżowań) */
  next2?: Edge | null;
  /** czas reakcji kierowcy [s]; przeszkody na drodze: id -> od kiedy widoczna [s]; postój po stłuczce [s];
   *  czekanie na auto z boku [s] i czas, przez który kierowca rusza mimo niego (wyjście z wzajemnego czekania) */
  react: number; seen: Map<number, number>; stall: number; wait: number; go: number;
  /** co ostatnio ograniczało auto (pomiar korków, tools/traffic-jams.ts) */
  why?: string;
  /** omijanie przeszkody (punkt 39): boczne przesunięcie względem pasa [m] (jak `off` w RoadGraph.pose), cel, przeszkoda,
   *  czas stania przed przeszkodą [s], czas omijania [s] */
  dodge: number; dodgeTo: number; dodgeAt: [number, number] | null; blockT: number; blockBy: number; dodgeT: number;
  /** jak długo auto stoi [s]; po stłuczce: czas na rozjechanie się (bez ponownego zderzenia i czekania na siebie) [s] */
  stillT: number; nohit: number;
}

/** Natężenie ruchu wg godziny (0..1): szczyty 7–9 i 15–18, noc ~10%. */
export const DENSITY = [.12, .08, .06, .06, .08, .2, .5, .9, 1, .8, .65, .6, .62, .65, .7, .85, 1, .95, .8, .6, .45, .35, .25, .18];
/** Strona ruchu: 1 prawostronny, -1 lewostronny. */
const SIDE: Record<string, number> = { wroclaw: 1, warszawa: 1, londyn: -1 };
/** Cykl sygnalizacji [s]: zielone grupy 1, żółte, zielone grupy 2, żółte. */
const CYCLE = 60, GREEN = 27, AMBER = 3;
export const SPAWN_R = [140, 380], DESPAWN_R = 480, MAX_PER_PLAYER = 70, HIDE_R = 200;

export class Traffic {
  readonly graph = new RoadGraph();
  readonly cars = new Map<number, Car>();
  /** auta zaparkowane (wliczane do limitu aut wokół gracza) */
  readonly parked = new Map<number, Parked>();
  private parkByEdge = new Map<number, Parked[]>();
  private slotsUsed = new Set<string>();
  private lots = new Map<string, { k: string; x: number; z: number; yaw: number }[]>(); // kafel -> miejsca na parkingach
  private byEdge = new Map<number, Car[]>();
  private tileCount = -1; private tick = 0;
  /** auta rozbite w zderzeniach (sunące i stojące) */
  readonly wrecks = new Map<number, Wreck>();
  /** liczba zderzeń aut NPC (pomiar, testy) */
  crashes = 0;
  /** punkt 39: ominięte przeszkody, odholowane wraki, auta usunięte z zatoru */
  jamStats = { dodges: 0, towed: 0, gaveUp: 0 };
  private time = 0;
  private R = rng('ruch');
  private side: number;
  /** najwięcej aut wokół gracza w szczycie (ustawienie gry); natężenie wg godziny mnoży ten limit */
  maxPerPlayer = MAX_PER_PLAYER;
  constructor(private host: TrafficHost) { this.side = SIDE[host.world.key] ?? 1; }

  /** Faza świateł dla wjazdu na węzeł z kierunku heading w chwili t [s]: 0 zielone, 1 żółte, 2 czerwone. */
  light(node: number, heading: number, t: number): number {
    // jedno skrzyżowanie = jedna sygnalizacja: faza wg osi głównej skrzyżowania (wloty wzdłuż osi razem, poprzeczne razem)
    const J = this.graph.junctions.get(node), id = J ? J.id : node;
    const group = J ? (Math.abs(Math.sin(heading + J.ax)) > .7071 ? 0 : 1) : (Math.abs(Math.cos(heading - (this.graph.axis.get(node) ?? 0))) > .7071 ? 0 : 1);
    const ph = ((t + (Math.abs(id) % 97) * 7) % CYCLE + CYCLE) % CYCLE, start = group * (GREEN + AMBER), u = ((ph - start) % CYCLE + CYCLE) % CYCLE;
    return u < GREEN ? 0 : u < GREEN + AMBER ? 1 : 2;
  }

  /** Krok ruchu: dt [s], czas zegara t [s], godzina lokalna, pozycje graczy. */
  step(dt: number, t: number, hour: number, players: { x: number; z: number }[]): void {
    const W = this.host.world;
    if (W.tiles.size !== this.tileCount || this.tick++ % 30 === 0) {
      this.tileCount = W.tiles.size;
      const ch = this.graph.sync(W);
      if (ch.removed.length) { for (const k of ch.removed) this.lots.delete(k); for (const p of [...this.parked.values()]) if (p.edge && !this.graph.has(p.edge)) this.removeParked(p); }
      if (ch.removed.length) for (const c of [...this.cars.values()]) {
        if (c.prev && !this.graph.has(c.prev)) c.prev = null; if (c.prev2 && !this.graph.has(c.prev2)) c.prev2 = null;
        if (!this.graph.has(c.edge) || (c.next && !this.graph.has(c.next)) || (c.next2 && !this.graph.has(c.next2))) { if (this.graph.has(c.edge)) c.next = c.next2 = null; else this.remove(c); }
      }
    }
    if (!this.graph.edges.length) return;
    // znikanie daleko od graczy
    for (const c of [...this.cars.values()]) {
      const q = c.e; if (!players.some(p => Math.hypot(p.x - q.x, p.z - q.z) < DESPAWN_R)) this.remove(c);
    }
    for (const c of [...this.parked.values()]) { const q = c.e; if (!players.some(p => Math.hypot(p.x - q.x, p.z - q.z) < DESPAWN_R)) this.removeParked(c); }
    this.time += dt; this.stepWrecks(dt, players);
    // pojawianie się (najwyżej kilka na krok). Limit wg ożywienia miejsca: centrum pełne, odludzie ok. 20%;
    // część limitu to auta zaparkowane, reszta jedzie (wg natężenia o tej godzinie)
    for (const p of players) {
      const B = this.maxPerPlayer * carShare(W.activity.around(p.x, p.z)), parkT = Math.round(B * PARKED_SHARE), target = Math.round((B - parkT) * DENSITY[Math.floor(hour) % 24]);
      let n = 0, far: Car | null = null, fd = 0;
      for (const c of this.cars.values()) { const d = Math.hypot(c.e.x - p.x, c.e.z - p.z); if (d < DESPAWN_R) { n++; if (d > fd) { fd = d; far = c; } } }
      for (let k = 0; k < 3 && n < target; k++) if (this.trySpawn(p)) n++;
      if (n > target + (target ? 2 : 0) && far && players.length === 1) this.remove(far); // limit zmniejszony: najdalsze auto znika
      let np = 0, farP: Parked | null = null, fdP = 0;
      for (const c of this.parked.values()) { const d = Math.hypot(c.e.x - p.x, c.e.z - p.z); if (d < DESPAWN_R) { np++; if (d > fdP && d > HIDE_R) { fdP = d; farP = c; } } }
      // na początku (teleport, wejście do gry) wypełnienie także bliżej gracza; potem tylko poza zasięgiem wzroku
      for (let k = 0; k < 3 && np < parkT; k++) if (this.trySpawnParked(p, np < parkT / 2 ? 30 : SPAWN_R[0])) np++;
      if (np > parkT + 3 && farP && players.length === 1) this.removeParked(farP);
    }
    // NPC wsiadają do zaparkowanych aut i odjeżdżają (częściej, gdy ruch jest duży)
    if (this.host.boardPed) for (const c of [...this.parked.values()]) {
      if (!c.edge || this.R() > dt * DENSITY[Math.floor(hour) % 24] / 90) continue;
      if (this.host.boardPed(c.e.x, c.e.z, 12)) this.depart(c);
    }
    // ruch (IDM)
    this.index();
    // siatka przeszkód (gracze, ich pojazdy, piesi, auta rozbite, komunikacja miejska) – auta sprawdzają tylko komórki przed sobą
    const grid = new Map<string, Obs[]>(), G = 20, q = { x: 0, z: 0, yaw: 0 };
    const put = (o: Obs) => { const k = Math.floor(o.x / G) + ',' + Math.floor(o.z / G); let l = grid.get(k); if (!l) grid.set(k, l = []); l.push(o); };
    for (const o of this.host.obstacles()) put({ id: o.id, x: o.x, z: o.z, y: o.y, ped: o.kind === 'walker', half: o.kind === 'walker' ? .4 : vspec(o).len / 2, yaw: o.yaw, v: o.speed ?? 0, tr: false });
    for (const w of this.wrecks.values()) put({ id: w.e.id, x: w.e.x, z: w.e.z, y: w.e.y, ped: false, half: vspec(w.e).len / 2, yaw: w.e.yaw, v: 0, tr: false });
    for (const b of this.host.bodies?.() ?? []) put({ id: b.id, x: b.x, z: b.z, y: b.y, ped: false, half: b.hl, yaw: b.yaw, v: Math.hypot(b.vx, b.vz) * Math.sign(-Math.sin(b.yaw) * b.vx - Math.cos(b.yaw) * b.vz || 1), tr: true });
    // auta NPC w siatce (auta z boku na skrzyżowaniach)
    const cg = new Map<string, Car[]>();
    for (const c of this.cars.values()) { const k = Math.floor(c.e.x / G) + ',' + Math.floor(c.e.z / G); let l = cg.get(k); if (!l) cg.set(k, l = []); l.push(c); }
    for (const c of this.cars.values()) {
      let gap = Infinity, vl = c.v, v0 = c.v0;
      c.stall = Math.max(0, c.stall - dt); c.go = Math.max(0, c.go - dt); c.nohit = Math.max(0, c.nohit - dt);
      let why = ''; const ahead = this.leader(c); if (ahead) { gap = ahead.gap; vl = ahead.v; why = 'auto przed'; }
      // czerwone / żółte: linia zatrzymania na końcu krawędzi
      if (c.edge.sig) {
        const L = this.light(c.edge.to, c.edge.endHeading, t), dStop = c.edge.len - 3 - c.s;
        const canStop = dStop > c.v * c.v / (2 * 4); // zdąży zahamować
        if ((L === 2 || (L === 1 && canStop)) && dStop > -1 && dStop < gap) { gap = Math.max(.1, dStop); vl = 0; why = 'światła'; }
      }
      // ostrożność przed skrzyżowaniem: wolniej przed skrętem i na skrzyżowaniu bez świateł
      const toEnd = c.edge.len - c.s;
      if (toEnd < 35 && c.next) {
        const p0 = c.next.pts, turn = Math.abs(angDiff(Math.atan2(p0[1][0] - p0[0][0], p0[1][1] - p0[0][1]), c.edge.endHeading));
        const junction = (this.graph.out.get(c.edge.to)?.length ?? 0) >= 3;
        if (turn > .6) v0 = Math.min(v0, 5 + toEnd * .3);
        else if (junction && !c.edge.sig) v0 = Math.min(v0, 8 + toEnd * .35);
      }
      // przeszkody przed autem: piesi i pojazdy graczy (z czasem reakcji kierowcy), komunikacja miejska, auta rozbite
      const fx = -Math.sin(c.e.yaw), fz = -Math.cos(c.e.yaw), look = Math.max(25, c.v * 3.2);
      const now = this.time; let pedNear = false, blocker: Obs | null = null;
      if (grid.size) for (const d of [0, 20, 40]) {
        if (d > look + 20) break;
        const cx = Math.floor((c.e.x + fx * d) / G), cz = Math.floor((c.e.z + fz * d) / G);
        for (let i = cx - 1; i <= cx + 1; i++) for (let j = cz - 1; j <= cz + 1; j++) for (const o of grid.get(i + ',' + j) || []) {
          if (Math.abs(o.y - c.e.y) > 3) continue;
          const dx = o.x - c.e.x, dz = o.z - c.e.z, along = dx * fx + dz * fz, lat = Math.abs(dx * fz - dz * fx);
          if (along <= 0 || along > 45) continue;
          if (o.ped && along < 25 && lat < 3.2) pedNear = true;
          // komunikacja: jadąca w tę samą stronę obok (osobne torowisko) nie blokuje; poprzecznie i tuż przed autem – tak
          const same = Math.abs(angDiff(o.yaw, c.e.yaw)) < .5;
          if (lat >= (o.tr && same ? 1.2 : o.tr ? 2.6 : 2.2)) continue;
          // czas reakcji: przeszkoda, która nagle pojawiła się blisko, jest zauważona dopiero po chwili
          let first = c.seen.get(o.id); if (first == null) { first = now; c.seen.set(o.id, now); }
          if (now - first < c.react && along < Math.max(8, c.v * c.v / 12)) continue;
          const g = along - (o.ped ? 2.5 : o.half + vspec(c.e).len / 2 + .5), ov = same ? Math.max(0, o.v) : 0;
          if (g < gap) { gap = Math.max(.1, g); vl = ov; why = o.ped ? 'pieszy' : o.tr ? 'komunikacja' : 'przeszkoda'; blocker = o.ped || o.tr || Math.abs(o.v) > .5 ? null : o; }
        }
      }
      if (c.seen.size > 12 || this.tick % 15 === 0) for (const [id, t0] of c.seen) if (now - t0 > 6) c.seen.delete(id);
      if (pedNear) v0 = Math.min(v0, 7);
      // auta z boku (skrzyżowania): ustąpienie autu, które już jest na drodze; po dłuższym czekaniu – ruszenie (bez zakleszczeń)
      let crossBlock = false;
      if (c.go <= 0) for (const d of [0, 20]) {
        const cx = Math.floor((c.e.x + fx * d) / G), cz = Math.floor((c.e.z + fz * d) / G);
        for (let i = cx - 1; i <= cx + 1; i++) for (let j = cz - 1; j <= cz + 1; j++) for (const o of cg.get(i + ',' + j) || []) {
          if (o === c || Math.abs(o.e.y - c.e.y) > 3) continue;
          const dh = Math.abs(angDiff(o.e.yaw, c.e.yaw)); if (dh < .45) continue; // ta sama strona: leader()
          if (c.dodgeTo && dh > 2.4) continue; // omijający ma pierwszeństwo – auta z naprzeciwka czekają
          const dx = o.e.x - c.e.x, dz = o.e.z - c.e.z, along = dx * fx + dz * fz, lat = Math.abs(dx * fz - dz * fx);
          if (along <= 0 || along > Math.min(30, 6 + c.v * 2.2) || lat > 2.4) continue;
          const g = along - (vspec(o.e).len + vspec(c.e).len) / 2 - .8; if (g < gap) { gap = Math.max(.1, g); vl = Math.max(0, o.v * Math.cos(dh)); crossBlock = true; why = 'auto z boku'; }
        }
      }
      if (crossBlock && c.v < .3) { c.wait += dt; if (c.wait > 4 + (c.e.id % 5)) { c.wait = 0; c.go = 3; } } else c.wait = 0;
      if (c.stall > 0) { gap = .1; vl = 0; why = 'stłuczka'; }
      c.why = why;
      this.stepDodge(c, blocker, gap, cg, G, dt);
      const s0 = 2.5, T = 1.5, a = 1.6, b = 2.8, dv = c.v - vl, sStar = s0 + Math.max(0, c.v * T + c.v * dv / (2 * Math.sqrt(a * b)));
      const acc = a * (1 - (c.v / Math.max(.5, v0)) ** 4 - (gap === Infinity ? 0 : (sStar / Math.max(gap, .1)) ** 2));
      c.v = Math.max(0, c.v + Math.max(-9, acc) * dt);
      // zator bez wyjścia: auto stojące bardzo długo (nie na światłach) znika, gdy gracz nie patrzy z bliska
      c.stillT = c.v < .3 && why !== 'światła' ? c.stillT + dt : 0;
      if (c.stillT > JAM.giveUp && !players.some(p => Math.hypot(p.x - c.e.x, p.z - c.e.z) < JAM.towNear)) { this.remove(c); this.jamStats.gaveUp++; continue; }
      c.s += c.v * dt;
      while (c.s > c.edge.len) {
        const nx = c.next ?? this.pickNext(c.edge) ?? this.uTurn(c.edge);
        if (!nx) { // ślepy koniec bez zawracania: auto stoi i znika dopiero poza wzrokiem gracza
          c.s = c.edge.len; c.v = 0;
          if (!players.some(p => Math.hypot(p.x - c.e.x, p.z - c.e.z) < HIDE_R)) this.remove(c);
          break;
        }
        c.prev2 = c.prev; c.prevLane2 = c.prevLane; c.prev = c.edge; c.prevLane = c.lane;
        c.s -= c.edge.len; c.edge = nx; c.lane = Math.min(c.lane, nx.lanes - 1); c.next = c.next === nx ? (c.next2 ?? null) : null; c.next2 = null; c.v0 = Math.min(vspec(c.e).max, nx.speed * (0.9 + (c.e.id % 7) * .03));
      }
      if (!this.cars.has(c.e.id)) continue;
      if (!c.next && c.edge.len - c.s < 60) c.next = this.pickNext(c.edge) ?? this.uTurn(c.edge); // ślepy koniec: zawracanie znane wcześniej (łuk)
      if (c.next && !c.next2 && c.edge.len - c.s + c.next.len < 60) c.next2 = this.pickNext(c.next) ?? this.uTurn(c.next);
      const e = c.e;
      if (players.some(p => Math.abs(p.x - e.x) < SMOOTH_R && Math.abs(p.z - e.z) < SMOOTH_R)) this.smoothPose(c, q); // w zasięgu wzroku: łuki
      else this.graph.pose(c.edge, c.s, this.side * laneOff(c.edge, c.lane) + c.dodge, q); // daleko: po łamanej
      e.x = q.x; e.z = q.z; e.yaw = q.yaw; e.y = W.surfaceAt(q.x, q.z, e.y + 1); e.speed = c.v;
    }
    this.collide(players);
  }

  /** Omijanie (punkt 39): auto stoi przed nieruchomą przeszkodą (wrak, auto gracza w poprzek) – po JAM.dodgeAfter s zjeżdża
   *  bokiem o tyle, by minąć przeszkodę z zapasem (najpierw w stronę osi jezdni: sąsiedni pas, w razie potrzeby pas przeciwny,
   *  gdy z naprzeciwka nic nie jedzie), po minięciu wraca na swój pas. Auta z naprzeciwka ustępują omijającemu. */
  private stepDodge(c: Car, o: Obs | null, gap: number, cg: Map<string, Car[]>, G: number, dt: number): void {
    const fx = -Math.sin(c.e.yaw), fz = -Math.cos(c.e.yaw);
    if (o && c.v < 1 && gap < 9) { if (c.blockBy !== o.id) { c.blockBy = o.id; c.blockT = 0; } c.blockT += dt; }
    else if (!o) c.blockT = Math.max(0, c.blockT - dt);
    if (c.dodgeTo === 0 && o && c.blockT > JAM.dodgeAfter) {
      const ox = o.x - c.e.x, oz = o.z - c.e.z, uo = -(ox * fz - oz * fx); // przesunięcie przeszkody w układzie `off` (oś: (-dz, dx))
      const rel = Math.abs(angDiff(o.yaw, c.e.yaw)), need = o.half * Math.abs(Math.sin(rel)) + .95 * Math.abs(Math.cos(rel)) + .95 + JAM.margin;
      const home = this.side * laneOff(c.edge, c.lane), inner = home + c.dodge; // obecne położenie auta (od osi drogi)
      const maxIn = c.edge.md > 0 ? Math.max(0, Math.abs(home) - c.edge.md / 2 - 1.1) : Math.abs(home) + LANE_W * 1.5, /* pas środkowy: bez wjazdu na trawę / torowisko */ maxOut = Math.max(0, c.edge.w / 2 - Math.abs(home) - 1.1);
      const cand = [c.dodge + uo - need, c.dodge + uo + need].filter(d => { const pos = home + d; const toward = Math.sign(d) === -Math.sign(home); return toward ? Math.abs(d) <= maxIn : Math.abs(pos) <= Math.abs(home) + maxOut; })
        .sort((a, b) => Math.abs(a) - Math.abs(b));
      void inner;
      for (const d of cand) if (this.laneFree(c, d, cg, G)) { c.dodgeTo = d; c.dodgeAt = [o.x, o.z]; c.dodgeT = 0; c.blockT = 0; this.jamStats.dodges++; break; }
    }
    if (c.dodgeTo !== 0 || c.dodge !== 0) {
      c.dodgeT += dt;
      if (c.dodgeAt) { const along = (c.dodgeAt[0] - c.e.x) * fx + (c.dodgeAt[1] - c.e.z) * fz; if (along < -(vspec(c.e).len / 2 + 4) || c.dodgeT > JAM.maxT) { c.dodgeTo = 0; c.dodgeAt = null; } }
      else c.dodgeTo = 0;
      const step = JAM.sideV * dt; c.dodge += Math.max(-step, Math.min(step, c.dodgeTo - c.dodge));
      if (!c.dodgeAt && Math.abs(c.dodge) < 1e-3) c.dodge = 0;
    }
  }
  /** Czy pas po przesunięciu o d jest wolny: brak aut z naprzeciwka i z tego samego kierunku w tym miejscu. */
  private laneFree(c: Car, d: number, cg: Map<string, Car[]>, G: number): boolean {
    const fx = -Math.sin(c.e.yaw), fz = -Math.cos(c.e.yaw);
    for (const dd of [0, 20, 40]) {
      const cx = Math.floor((c.e.x + fx * dd) / G), cz = Math.floor((c.e.z + fz * dd) / G);
      for (let i = cx - 1; i <= cx + 1; i++) for (let j = cz - 1; j <= cz + 1; j++) for (const o of cg.get(i + ',' + j) || []) {
        if (o === c || Math.abs(o.e.y - c.e.y) > 3) continue;
        const ox = o.e.x - c.e.x, oz = o.e.z - c.e.z, along = ox * fx + oz * fz, u = -(ox * fz - oz * fx) - d;
        if (Math.abs(u) > 2.6) continue;
        const opp = Math.abs(angDiff(o.e.yaw, c.e.yaw)) > 2.4;
        if (opp ? along > -6 && along < JAM.clear : along > -10 && along < 12) return false;
      }
    }
    return true;
  }

  /** Zderzenia aut NPC: między sobą (z boku, na skrzyżowaniach), z pojazdami graczy, z komunikacją i z autami rozbitymi. */
  private collide(players: { x: number; z: number }[]): void {
    const G = 10, cg = new Map<string, Body[]>(), car = new Map<number, Car>();
    const add = (b: Body) => { const k = Math.floor(b.x / G) + ',' + Math.floor(b.z / G); let l = cg.get(k); if (!l) cg.set(k, l = []); l.push(b); };
    for (const c of this.cars.values()) { if (!players.some(p => Math.abs(p.x - c.e.x) < HIDE_R && Math.abs(p.z - c.e.z) < HIDE_R)) continue; const b = carBody(c.e); car.set(b.id, c); add(b); }
    const others: { b: Body; ent: Entity | null }[] = [];
    for (const o of this.host.obstacles()) if (o.kind === 'car') others.push({ b: carBody(o), ent: o });
    for (const w of this.wrecks.values()) others.push({ b: carBody(w.e), ent: null });
    for (const b of this.host.bodies?.() ?? []) others.push({ b, ent: null });
    for (const b of others.map(o => o.b)) add(b);
    const done = new Set<number>();
    for (const l of cg.values()) for (const a of l) {
      const ca = car.get(a.id); if (!ca || done.has(a.id)) continue;
      const gx = Math.floor(a.x / G), gz = Math.floor(a.z / G);
      for (let i = gx - 1; i <= gx + 1 && !done.has(a.id); i++) for (let j = gz - 1; j <= gz + 1 && !done.has(a.id); j++) for (const b of cg.get(i + ',' + j) || []) {
        if (b === a || done.has(b.id) || Math.abs(a.y - b.y) > 2.5 || !overlap(a, b)) continue;
        const cb = car.get(b.id), dv = impact(a, b);
        if (cb && (ca.nohit > 0 || cb.nohit > 0)) continue;
        if (dv < 1) continue; // stykające się stojące auta: to nie zderzenie (inaczej wzajemne zatrzymywanie bez końca)
        if (cb) { // dwa auta NPC: tylko zderzenie pod kątem (ten sam kierunek: zjazd pasów, nie wypadek)
          if (Math.abs(angDiff(a.yaw, b.yaw)) < .45) continue;
          if (dv > JAM.wreckDv) { this.crashPair(ca, a, b); this.crashPair(cb, b, a); this.crashes++; } // punkt 39: stłuczki przy małej prędkości bez wraków
          else { ca.stall = Math.max(ca.stall, 2.5); cb.stall = Math.max(cb.stall, 1.5); ca.v = cb.v = 0; ca.nohit = cb.nohit = 8; ca.go = 6; cb.go = 4; } // stłuczka: postój, potem rozjeżdżają się
          done.add(a.id); done.add(b.id); break;
        }
        // auto NPC w pojazd gracza, komunikację albo wrak
        const o = others.find(q => q.b === b)!;
        if (dv > 4) { this.crashPair(ca, a, b); this.crashes++; } else { ca.stall = Math.max(ca.stall, 3); ca.v = 0; }
        if (o.ent && this.host.bumped) { const k = massOf(a) / (massOf(a) + massOf(b)); this.host.bumped(o.ent, dv, a.vx * k, a.vz * k); }
        done.add(a.id); break;
      }
    }
  }

  /** Auto NPC a po zderzeniu z b: wspólna prędkość wg mas (zderzenie niesprężyste), obrót, wypada z ruchu. */
  private crashPair(c: Car, a: Body, b: Body): void {
    const ma = massOf(a), mb = massOf(b), vx = (a.vx * ma + b.vx * mb) / (ma + mb), vz = (a.vz * ma + b.vz * mb) / (ma + mb);
    const side = Math.sign((b.x - a.x) * Math.cos(a.yaw) - (b.z - a.z) * Math.sin(a.yaw)) || 1;
    this.wreck(c, vx, vz, -side * Math.min(2.5, impact(a, b) * .12));
  }

  /** Auto wypada z ruchu jako rozbite (sunie z prędkością vx, vz i obraca się). */
  wreck(c: Car, vx: number, vz: number, spin: number): void {
    this.cars.delete(c.e.id); c.e.parked = true; c.e.speed = 0;
    this.wrecks.set(c.e.id, { e: c.e, vx, vz, spin, t: 0 });
  }
  /** Gracz uderzył w auto NPC (jadące albo zaparkowane): mocno – auto rozbite i pchnięte, lekko – kierowca staje. */
  shove(id: number, dv: number, vx: number, vz: number, spin: number): boolean {
    const c = this.cars.get(id);
    if (c) { if (dv > 4) { this.wreck(c, vx, vz, spin); this.crashes++; } else { c.v = 0; c.stall = Math.max(c.stall, 3); } return true; }
    const pk = this.parked.get(id);
    if (pk && dv > 5) { this.dropParked(pk); this.wrecks.set(id, { e: pk.e, vx, vz, spin, t: 0 }); return true; }
    const w = this.wrecks.get(id); if (w && dv > 3) { w.vx += vx; w.vz += vz; w.spin += spin; w.t = 0; return true; }
    return !!pk;
  }

  /** Auta rozbite: tarcie (sunie do zatrzymania), zderzenie z budynkiem; zabierane po 40 s (przy graczu po 120 s). */
  private stepWrecks(dt: number, players: { x: number; z: number }[]): void {
    const W = this.host.world;
    // wrak blokujący ruch (punkt 39): auta stoją przed nim dłużej niż JAM.towAfter s – odholowany, gdy gracz nie stoi tuż obok
    const blocking = new Map<number, number>();
    for (const c of this.cars.values()) if (c.blockT > 0 && this.wrecks.has(c.blockBy)) blocking.set(c.blockBy, Math.max(blocking.get(c.blockBy) ?? 0, c.blockT));
    for (const [id, bt] of blocking) { const e = this.wrecks.get(id)!.e; if (bt > JAM.towAfter && !players.some(p => Math.hypot(p.x - e.x, p.z - e.z) < JAM.towNear)) { this.wrecks.delete(id); this.host.despawn(id); this.jamStats.towed++; } }
    for (const [id, w] of this.wrecks) {
      w.t += dt; const e = w.e, v = Math.hypot(w.vx, w.vz);
      if (v > .05 || Math.abs(w.spin) > .02) {
        const k = Math.max(0, v - 7 * dt) / (v || 1); w.vx *= k; w.vz *= k; w.spin *= Math.max(0, 1 - 2.5 * dt);
        const nx = e.x + w.vx * dt, nz = e.z + w.vz * dt, ny = e.yaw + w.spin * dt;
        // przeszkoda (budynek, płot): bez obrotu, potem ślizg wzdłuż jednej osi; dopiero gdy nic nie przechodzi – stop
        if (!W.carHit(nx, nz, ny, e.y)) { e.x = nx; e.z = nz; e.yaw = ny; }
        else if (!W.carHit(nx, nz, e.yaw, e.y)) { e.x = nx; e.z = nz; w.spin = 0; }
        else if (!W.carHit(nx, e.z, e.yaw, e.y)) { e.x = nx; w.vz = 0; w.spin = 0; }
        else if (!W.carHit(e.x, nz, e.yaw, e.y)) { e.z = nz; w.vx = 0; w.spin = 0; }
        else { w.vx = w.vz = 0; w.spin = 0; }
        e.y = W.surfaceAt(e.x, e.z, e.y + 1);
      }
      const near = players.some(p => Math.hypot(p.x - e.x, p.z - e.z) < 60);
      if (w.t > (near ? 120 : 40) || !players.some(p => Math.hypot(p.x - e.x, p.z - e.z) < DESPAWN_R)) { this.wrecks.delete(id); this.host.despawn(id); }
    }
  }

  /** Punkt trasy auta w odległości s od początku bieżącej krawędzi (ujemne: poprzednia, ponad długość: następna). */
  private routePose(c: Car, s: number, q: { x: number; z: number; yaw: number }): void {
    // poza znaną trasą (krótkie odcinki): przedłużenie prosto w kierunku końca / początku znanej części
    const ext = (e: Edge, ss: number, lane: number) => { const L = e.len; this.graph.pose(e, Math.max(0, Math.min(L, ss)), this.side * laneOff(e, lane) + c.dodge, q); const o = ss < 0 ? ss : ss > L ? ss - L : 0; if (o) { q.x += -Math.sin(q.yaw) * o; q.z += -Math.cos(q.yaw) * o; } };
    if (s < 0 && c.prev) { if (s < -c.prev.len && c.prev2) ext(c.prev2, c.prev2.len + s + c.prev.len, c.prevLane2 ?? c.lane); else ext(c.prev, c.prev.len + s, c.prevLane ?? c.lane); }
    else if (s > c.edge.len && c.next) { const s2 = s - c.edge.len; if (s2 > c.next.len && c.next2) ext(c.next2, s2 - c.next.len, Math.min(c.lane, c.next.lanes - 1, c.next2.lanes - 1)); else ext(c.next, s2, Math.min(c.lane, c.next.lanes - 1)); }
    else ext(c.edge, s, c.lane);
  }
  /** Płynna jazda (punkt 9): położenie = średnia punktów trasy w oknie ±SMOOTH_D (zakręty i skrzyżowania jako łuki ścinające róg),
   *  kierunek = styczna (cięciwa okna). Na prostej to dokładnie punkt na pasie. */
  private smoothPose(c: Car, q: { x: number; z: number; yaw: number }): void {
    const t = { x: 0, z: 0, yaw: 0 }, n = 6; let x = 0, z = 0;
    for (let i = 0; i <= n; i++) { this.routePose(c, c.s - SMOOTH_D + 2 * SMOOTH_D * i / n, t); x += t.x; z += t.z; }
    this.routePose(c, c.s + SMOOTH_D, t); const ax = t.x, az = t.z; this.routePose(c, c.s - SMOOTH_D, t);
    const dx = ax - t.x, dz = az - t.z;
    q.x = x / (n + 1); q.z = z / (n + 1);
    let yaw = c.e.yaw;
    if (Math.hypot(dx, dz) > .5) yaw = Math.atan2(-dx, -dz);
    // zwrotność: obrót najwyżej jak na łuku o promieniu ok. 3,5 m przy tej prędkości (bez skoków kierunku)
    let d = yaw - c.e.yaw; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI;
    const lim = Math.max(.06, c.v / 30 / 3.5); q.yaw = c.e.yaw + Math.max(-lim, Math.min(lim, d));
  }

  private index(): void {
    this.byEdge.clear();
    for (const c of this.cars.values()) { let l = this.byEdge.get(c.edge.id); if (!l) this.byEdge.set(c.edge.id, l = []); l.push(c); }
    for (const l of this.byEdge.values()) l.sort((a, b) => a.s - b.s);
  }

  /** Najbliższe auto przed nami na tym samym pasie (także na następnej krawędzi). */
  private leader(c: Car): { gap: number; v: number } | null {
    const l = this.byEdge.get(c.edge.id) || [];
    const half = (o: Car) => (vspec(o.e).len + vspec(c.e).len) / 2; // odstęp liczony od środków pojazdów różnej długości
    for (const o of l) if (o !== c && o.lane === c.lane && o.s > c.s) return { gap: o.s - c.s - half(o), v: o.v };
    if (c.next) { const n = this.byEdge.get(c.next.id) || []; for (const o of n) if (o.lane === Math.min(c.lane, c.next.lanes - 1)) return { gap: c.edge.len - c.s + o.s - half(o), v: o.v }; }
    return null;
  }

  /** Następna krawędź na skrzyżowaniu (losowo, bez zawracania; częściej prosto). */
  private pickNext(e: Edge): Edge | null {
    let outs = (this.graph.out.get(e.to) || []).filter(o => o.to !== e.from);
    if (outs.some(o => !o.trap)) outs = outs.filter(o => !o.trap); // punkt 39: bez wjazdu w ślepe końce
    else if (outs.length && this.uTurn(e)?.trap === false) return null; // dalej same pułapki: lepiej zawrócić
    if (!outs.length) return null;
    const w = outs.map(o => { const h0 = e.endHeading, p = o.pts, h1 = Math.atan2(p[1][0] - p[0][0], p[1][1] - p[0][1]); return 1 + 3 * Math.max(0, Math.cos(h1 - h0)); });
    let r = this.R() * w.reduce((a, b) => a + b, 0); for (let i = 0; i < outs.length; i++) { r -= w[i]; if (r <= 0) return outs[i]; }
    return outs[outs.length - 1];
  }

  /** Zawrócenie na ślepym końcu drogi (krawędź w przeciwną stronę tej samej ulicy). */
  private uTurn(e: Edge): Edge | null { return (this.graph.out.get(e.to) || []).find(o => o.to === e.from) ?? null; }

  private trySpawn(p: { x: number; z: number }): boolean {
    const E = this.graph.edges;
    for (let tries = 0; tries < 12; tries++) {
      const e = E[Math.floor(this.R() * E.length)], s = this.R() * e.len, q = { x: 0, z: 0, yaw: 0 };
      if (e.trap) continue;
      this.graph.pose(e, s, 0, q); const d = Math.hypot(q.x - p.x, q.z - p.z);
      if (d < SPAWN_R[0] || d > SPAWN_R[1]) continue;
      const lane = Math.floor(this.R() * e.lanes);
      if ((this.byEdge.get(e.id) || []).some(o => o.lane === lane && Math.abs(o.s - s) < 20)) continue;
      this.graph.pose(e, s, this.side * laneOff(e, lane), q);
      const ent = this.host.spawn('car', q.x, this.host.world.surfaceAt(q.x, q.z, 1e6), q.z, q.yaw);
      ent.npc = true; ent.driver = null; ent.v = npcVariant(this.R());
      const c: Car = { e: ent, edge: e, lane, s, v: Math.min(vspec(ent).max, e.speed * .6), v0: Math.min(vspec(ent).max, e.speed * (0.9 + (ent.id % 7) * .03)), next: null, ...driver(this.R()) };
      this.cars.set(ent.id, c); let l = this.byEdge.get(e.id); if (!l) this.byEdge.set(e.id, l = []); l.push(c);
      return true;
    }
    return false;
  }

  private remove(c: Car): void { this.cars.delete(c.e.id); this.host.despawn(c.e.id); }

  /** Odsunięcie zaparkowanego auta od osi drogi: przy krawężniku, poza pasem ruchu (wąskie ulice: częściowo na chodniku). */
  private parkOff(e: Edge): number { return this.side * Math.max(e.w / 2 + .1, e.md / 2 + LANE_W * e.lanes + 1); }

  private trySpawnParked(p: { x: number; z: number }, dMin: number): boolean {
    const W = this.host.world, E = this.graph.edges, q = { x: 0, z: 0, yaw: 0 };
    for (let tries = 0; tries < 16; tries++) {
      // co trzecia próba: miejsce na parkingu (teren parking z OSM)
      if (tries % 3 === 2) { if (this.trySpawnLot(p, dMin)) return true; continue; }
      const e = E[Math.floor(this.R() * E.length)]; if (!PARK_CLS.has(e.cls) || e.br || e.len < 30) continue;
      const s = 10 + this.R() * (e.len - 20);
      this.graph.pose(e, s, this.parkOff(e), q); const d = Math.hypot(q.x - p.x, q.z - p.z);
      if (d < dMin || d > SPAWN_R[1]) continue;
      if (this.R() > Math.max(.1, W.activity.at(q.x, q.z) * 1.5)) continue; // mniej aut na odludziu
      if (W.buildings.hit(q.x, q.z) || W.water.hit(q.x, q.z)) continue;
      if ((this.parkByEdge.get(e.id) || []).some(o => Math.abs(o.s - s) < 6.5)) continue;
      if ((this.byEdge.get(e.id) || []).some(o => Math.abs(o.s - s) < 15)) continue;
      const ent = this.spawnParkedEnt(q.x, q.z, q.yaw);
      const c: Parked = { e: ent, edge: e, s, slot: null }; this.parked.set(ent.id, c);
      let l = this.parkByEdge.get(e.id); if (!l) this.parkByEdge.set(e.id, l = []); l.push(c);
      return true;
    }
    return false;
  }

  private spawnParkedEnt(x: number, z: number, yaw: number): Entity {
    const ent = this.host.spawn('car', x, this.host.world.surfaceAt(x, z, 1e6), z, yaw);
    ent.npc = true; ent.parked = true; ent.driver = null; ent.v = npcVariant(this.R()); ent.speed = 0;
    return ent;
  }

  /** Miejsca na parkingach kafla: rzędy co 2,6 m wzdłuż dłuższego boku, 5,5 m głębokości. */
  private lotSlots(k: string): { k: string; x: number; z: number; yaw: number }[] {
    let l = this.lots.get(k); if (l) return l; l = []; this.lots.set(k, l);
    const t = this.host.world.tiles.get(k); if (!t) return l;
    for (const a of t.a) {
      if (a.k !== 'parking') continue;
      const o = a.o, n = o.length / 2; if (n < 3) continue;
      let bi = 0, bl = 0; for (let i = 0; i < n; i++) { const j = (i + 1) % n, L = Math.hypot(o[2 * j] - o[2 * i], o[2 * j + 1] - o[2 * i + 1]); if (L > bl) { bl = L; bi = i; } }
      const j = (bi + 1) % n, ux = (o[2 * j] - o[2 * bi]) / bl, uz = (o[2 * j + 1] - o[2 * bi + 1]) / bl, vx = -uz, vz = ux;
      let u0 = 1e9, u1 = -1e9, v0 = 1e9, v1 = -1e9; const x0 = o[0], z0 = o[1];
      for (let i = 0; i < n; i++) { const dx = o[2 * i] - x0, dz = o[2 * i + 1] - z0, u = dx * ux + dz * uz, v = dx * vx + dz * vz; u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v); }
      if ((u1 - u0) * (v1 - v0) > 40000) continue; // bardzo duże (całe kompleksy): pomijamy
      const inside = (x: number, z: number) => { let c = false; for (let i = 0, k2 = n - 1; i < n; k2 = i++) { const ax = o[2 * i], az = o[2 * i + 1], bx = o[2 * k2], bz = o[2 * k2 + 1]; if ((az > z) !== (bz > z) && x < (bx - ax) * (z - az) / (bz - az) + ax) c = !c; } return c; };
      // rzędy: dwa rzędy aut (głębokość 5,5 m) na alejkę 6 m
      const yaw = Math.atan2(-vx, -vz);
      for (let v = v0 + 3.2, row = 0; v < v1 - 2.5; v += row % 2 ? 11.5 : 5.5, row++)
        for (let u = u0 + 2; u < u1 - 1.5; u += 2.6) {
          const x = x0 + ux * u + vx * v, z = z0 + uz * u + vz * v;
          if (!inside(x, z) || !inside(x + vx * 2.4, z + vz * 2.4) || !inside(x - vx * 2.4, z - vz * 2.4)) continue;
          if (this.host.world.buildings.hit(x, z)) continue;
          l.push({ k: a.id + ':' + row + ':' + Math.round(u * 10), x, z, yaw: row % 2 ? yaw + Math.PI : yaw });
        }
    }
    return l;
  }

  private trySpawnLot(p: { x: number; z: number }, dMin: number): boolean {
    const W = this.host.world, cx = Math.floor(p.x / TILE_SIZE), cz = Math.floor(p.z / TILE_SIZE);
    const keys: string[] = []; for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) { const k = tileKey(cx + i, cz + j); if (W.tiles.has(k)) keys.push(k); }
    if (!keys.length) return false;
    const L = this.lotSlots(keys[Math.floor(this.R() * keys.length)]); if (!L.length) return false;
    const sl = L[Math.floor(this.R() * L.length)], d = Math.hypot(sl.x - p.x, sl.z - p.z);
    if (d < dMin || d > SPAWN_R[1] || this.slotsUsed.has(sl.k)) return false;
    if (this.R() > Math.max(.25, W.activity.at(sl.x, sl.z) * 1.6)) return false;
    const ent = this.spawnParkedEnt(sl.x, sl.z, sl.yaw + (this.R() < .5 ? 0 : Math.PI));
    this.parked.set(ent.id, { e: ent, edge: null, s: 0, slot: sl.k }); this.slotsUsed.add(sl.k);
    return true;
  }

  private dropParked(c: Parked): void {
    this.parked.delete(c.e.id); if (c.slot) this.slotsUsed.delete(c.slot);
    if (c.edge) { const l = this.parkByEdge.get(c.edge.id); if (l) { const f = l.filter(o => o !== c); if (f.length) this.parkByEdge.set(c.edge.id, f); else this.parkByEdge.delete(c.edge.id); } }
  }
  private removeParked(c: Parked): void { this.dropParked(c); this.host.despawn(c.e.id); }

  /** Kierowca wsiadł: auto włącza się do ruchu z miejsca parkowania (prawy pas). */
  private depart(c: Parked): void {
    const e = c.edge!; if ((this.byEdge.get(e.id) || []).some(o => o.lane === 0 && Math.abs(o.s - c.s) < 15)) return;
    this.dropParked(c); c.e.parked = false;
    const car: Car = { e: c.e, edge: e, lane: 0, s: c.s, v: 0, v0: Math.min(vspec(c.e).max, e.speed * (0.9 + (c.e.id % 7) * .03)), next: null, ...driver(this.R()) };
    this.cars.set(c.e.id, car); let l = this.byEdge.get(e.id); if (!l) this.byEdge.set(e.id, l = []); l.push(car);
  }

  /** Czy auto stoi zaparkowane albo rozbite (kradzież: nikt nie wyskakuje zza kierownicy). */
  isParked(id: number): boolean { return this.parked.has(id) || this.wrecks.has(id); }

  /** Auto przestaje należeć do ruchu ulicznego (przejęte przez gracza); byt zostaje. */
  release(id: number): Entity | null {
    const wr = this.wrecks.get(id); if (wr) { this.wrecks.delete(id); wr.e.npc = false; wr.e.parked = false; return wr.e; }
    const pk = this.parked.get(id); if (pk) { this.dropParked(pk); pk.e.npc = false; pk.e.parked = false; return pk.e; }
    const c = this.cars.get(id); if (!c) return null; this.cars.delete(id); c.e.npc = false; c.e.speed = c.v; return c.e;
  }
}

/** Płynna jazda: promień wokół graczy [m] i połowa okna wygładzania trasy [m]. */
const SMOOTH_R = 260, SMOOTH_D = 6;
/** Przeszkoda w siatce: id, położenie, pieszy, połowa długości, kierunek, prędkość, komunikacja miejska. */
interface Obs { id: number; x: number; z: number; y: number; ped: boolean; half: number; yaw: number; v: number; tr: boolean }
/** Różnica kątów w (-π, π]. */
const angDiff = (a: number, b: number): number => { let d = (a - b) % (Math.PI * 2); if (d > Math.PI) d -= Math.PI * 2; if (d <= -Math.PI) d += Math.PI * 2; return d; };
/** Kierowca NPC: czas reakcji 0,5–1,1 s. */
const driver = (r: number) => ({ react: .5 + r * .6, seen: new Map<number, number>(), stall: 0, wait: 0, go: 0, dodge: 0, dodgeTo: 0, dodgeAt: null, blockT: 0, blockBy: 0, dodgeT: 0, stillT: 0, nohit: 0 });

/** Omijanie przeszkód i rozładowywanie zatorów (punkt 39). */
export const JAM = {
  /** po tylu s stania przed nieruchomą przeszkodą kierowca próbuje ją ominąć */
  dodgeAfter: 2.5,
  /** zapas między bokiem auta a przeszkodą przy omijaniu [m]; boczna prędkość zjazdu [m/s]; najdłuższe omijanie [s] */
  margin: .35, sideV: 1.6, maxT: 25,
  /** wolny pas z naprzeciwka: tyle metrów przed autem */
  clear: 45,
  /** wrak blokujący ruch dłużej niż tyle s znika (odholowany), gdy gracz jest dalej niż wrakNear m */
  towAfter: 30, towNear: 45,
  /** auto stojące w zatorze dłużej niż tyle s znika, gdy gracz jest dalej niż wrakNear m */
  giveUp: 60,
  /** zderzenie dwóch aut NPC: wrak dopiero od tej różnicy prędkości [m/s] (ok. 22 km/h), poniżej – stłuczka i postój */
  wreckDv: 6,
};
