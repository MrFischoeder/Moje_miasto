// Przepisy ruchu drogowego dla gracza (docs/ZADANIA.md, punkt 7). Auta NPC same jeżdżą z prędkością drogi
// i zatrzymują się na czerwonym (shared/src/traffic/traffic.ts); tu: gracz za kierownicą.
//  - ograniczenie prędkości wg klasy drogi (km/h), wysyłane graczowi do prędkościomierza,
//  - fotoradary przy części dróg głównych: wyraźne przekroczenie (> limit +10 km/h i > 120% limitu) przez 1,5 s → mandat,
//  - kamery na części skrzyżowań ze światłami: wjazd za linię zatrzymania na czerwonym → mandat,
//  - auto kradzione (bez papierów gracza): zamiast mandatu gwiazdka – policja namierza auto z nagrania,
//  - bez kamery: tylko ostrzeżenie.
import type { Entity, PlayerState } from '../sim/types';
import type { Edge, RoadGraph } from '../traffic/graph';

/** limit [km/h] dla prędkości projektowej krawędzi [m/s] (graph.ts SPEED): 100, 80, 60, 50, 30, 20, 15 */
export const limitKmh = (e: Edge): number => { const v = e.speed * 3.6; return v >= 95 ? 100 : v >= 75 ? 80 : v >= 55 ? 60 : v >= 45 ? 50 : v >= 25 ? 30 : v >= 18 ? 20 : 15; };
const hash = (n: number) => { let h = n | 0; h = Math.imul(h ^ (h >>> 16), 0x45d9f3b); h = Math.imul(h ^ (h >>> 16), 0x45d9f3b); return (h ^ (h >>> 16)) >>> 0; };
/** fotoradar na krawędzi drogi głównej (co piąta, stała dla krawędzi), kamera na skrzyżowaniu ze światłami (co druga) */
const speedCam = (e: Edge) => ['primary', 'secondary', 'tertiary', 'trunk', 'motorway'].includes(e.cls) && hash(e.from * 31 + e.to) % 5 === 0;
const redCam = (node: number) => hash(node) % 2 === 0;

export interface RulesHost {
  graph(): RoadGraph | null;
  light(node: number, heading: number, t: number): number;
  fine(p: PlayerState, amount: number, text: string): void;
  crime(p: PlayerState, stars: number, text: string): void;
  /** czy auto jest w rejestrze skradzionych (punkt 26) */
  reported?(carId: number): boolean;
  notify(p: PlayerState, text: string): void;
}

interface DriverState { edge: Edge | null; s: number; over: number; cool: number; warnCool: number; lim: number }

export class TrafficRules {
  private st = new Map<number, DriverState>();
  private grid = new Map<string, Edge[]>(); private gKey = -1; private gRef: RoadGraph | null = null;
  constructor(private h: RulesHost) {}

  /** Bieżący limit prędkości gracza [km/h] (0: nie prowadzi / poza drogą). */
  limit(pid: number): number { return this.st.get(pid)?.lim ?? 0; }

  step(dt: number, t: number, drivers: { p: PlayerState; car: Entity }[]): void {
    const G = this.h.graph(); if (!G) return;
    this.index(G);
    const seen = new Set<number>();
    for (const { p, car } of drivers) {
      seen.add(p.id);
      let s = this.st.get(p.id); if (!s) this.st.set(p.id, s = { edge: null, s: 0, over: 0, cool: 0, warnCool: 0, lim: 0 });
      s.cool = Math.max(0, s.cool - dt); s.warnCool = Math.max(0, s.warnCool - dt);
      const fx = -Math.sin(car.yaw), fz = -Math.cos(car.yaw), on = this.onEdge(car.x, car.z, fx, fz);
      if (!on) { s.edge = null; s.lim = 0; s.over = 0; continue; }
      const prev = s.edge === on.e && on.fwd ? s.s : null; s.edge = on.e; s.s = on.s; s.lim = limitKmh(on.e);
      const kmh = Math.abs(car.speed) * 3.6, stolen = car.legal !== p.id, wanted = stolen && (this.h.reported?.(car.id) ?? true);
      // prędkość
      if (kmh > s.lim + 10 && kmh > s.lim * 1.2) s.over += dt; else s.over = 0;
      if (s.over > 1.5 && s.cool <= 0) {
        s.over = 0;
        if (speedCam(on.e)) { s.cool = 20; this.punish(p, stolen, wanted, 'Fotoradar', Math.min(1500, 100 + Math.round((kmh - s.lim) / 10) * 100), `${Math.round(kmh)} km/h przy ograniczeniu ${s.lim}`); }
        else if (s.warnCool <= 0) { s.warnCool = 30; this.h.notify(p, `Przekraczasz prędkość: ${Math.round(kmh)} km/h, ograniczenie ${s.lim} km/h.`); }
      }
      // czerwone światło: przejazd przez linię zatrzymania (3 m przed końcem krawędzi ze światłami)
      if (on.e.sig && on.fwd && prev != null) {
        const line = on.e.len - 3;
        if (prev < line && on.s >= line && car.speed > 2 && this.h.light(on.e.to, on.e.endHeading, t) === 2 && s.cool <= 0) {
          s.cool = 15;
          if (redCam(on.e.to)) this.punish(p, stolen, wanted, 'Kamera na skrzyżowaniu', 500, 'przejazd na czerwonym świetle');
          else this.h.notify(p, 'Przejazd na czerwonym świetle (tym razem bez kamery).');
        }
      }
    }
    for (const id of [...this.st.keys()]) if (!seen.has(id)) this.st.delete(id);
  }

  private punish(p: PlayerState, stolen: boolean, reported: boolean, who: string, amount: number, what: string): void {
    if (reported) this.h.crime(p, 1, `${who}: ${what} – auto z rejestru skradzionych, policja je namierza`);
    else if (stolen) this.h.notify(p, `${who}: ${what} – mandat przyjdzie do właściciela auta (auto nie jest jeszcze zgłoszone jako skradzione).`);
    else this.h.fine(p, amount, `${who}: ${what}. Mandat`);
  }

  /** Krawędź grafu pod autem (do 5 m od osi pasa ruchu, kierunek zgodny z jazdą). */
  private onEdge(x: number, z: number, fx: number, fz: number): { e: Edge; s: number; fwd: boolean } | null {
    let best: { e: Edge; s: number; d: number; fwd: boolean } | null = null;
    for (const e of this.grid.get(Math.floor(x / 30) + ',' + Math.floor(z / 30)) ?? []) {
      const P = e.pts;
      for (let i = 0; i + 1 < P.length; i++) {
        const a = P[i], b = P[i + 1], dx = b[0] - a[0], dz = b[1] - a[1], L = Math.hypot(dx, dz); if (L < .1) continue;
        // zgodny kierunek ma pierwszeństwo (czerwone światło); limit obowiązuje w obu kierunkach (także jednokierunkowe pod prąd)
        const fwd = (dx * fx + dz * fz) / L > .5;
        const u = Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / (L * L))), r = Math.hypot(a[0] + dx * u - x, a[1] + dz * u - z);
        if (r >= Math.max(5, e.w / 2 + 1) + 3) continue;
        // ranking: kara za przeciwny kierunek i za dojazd/drogę osiedlową obok ulicy (wybierana tylko, gdy auto jest wyraźnie na niej); próg dotyczy rzeczywistej odległości
        const d = r + (fwd ? 0 : 3) + (e.cls === 'service' || e.cls === 'living' ? 2.5 : 0);
        if (!best || d < best.d) best = { e, s: e.cum[i] + L * u, d, fwd };
      }
    }
    return best;
  }
  private index(G: RoadGraph): void {
    let n = 0; for (const l of G.out.values()) n += l.length;
    if (G === this.gRef && n === this.gKey) return;
    this.gRef = G; this.gKey = n; this.grid.clear();
    for (const l of G.out.values()) for (const e of l) {
      let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity; for (const [x, z] of e.pts) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); }
      for (let i = Math.floor((x0 - 6) / 30); i <= Math.floor((x1 + 6) / 30); i++) for (let j = Math.floor((z0 - 6) / 30); j <= Math.floor((z1 + 6) / 30); j++) { const k = i + ',' + j; let q = this.grid.get(k); if (!q) this.grid.set(k, q = []); q.push(e); }
    }
  }
}
