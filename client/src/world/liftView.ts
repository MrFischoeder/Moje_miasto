// Kabiny wind (docs/ZADANIA.md, punkt 36): kabina jeździ w szybie (stan z serwera: Interiors.lifts, ruch przewidywany
// lokalnie z prędkością LIFT_V), drzwi kabiny i drzwi szybu na piętrze, na którym kabina stoi, rozsuwają się.
import * as THREE from 'three';
import type { World } from '@miasto/shared/world/world';
import { LIFT_D, LIFT_DOOR, type Plan } from '@miasto/shared/interiors/plan';
import { LIFT_V } from '@miasto/shared/interiors/interiors';

const BOX = new THREE.BoxGeometry(1, 1, 1);
// jak wnętrza (interiorView): materiały bez oświetlenia, krawędzie ciemniejszą linią
const EDGES = new THREE.EdgesGeometry(BOX), M_EDGE = new THREE.LineBasicMaterial({ color: 0x404348 });
const M_CAB = new THREE.MeshBasicMaterial({ color: 0xb38a5c }), M_FLOOR = new THREE.MeshBasicMaterial({ color: 0x3c3a38 });
const M_DOOR = new THREE.MeshBasicMaterial({ color: 0xd2d8de }), M_LAMP = new THREE.MeshBasicMaterial({ color: 0xfff4d6 });
const M_WALL = new THREE.MeshBasicMaterial({ color: 0xc4c8c0 }), M_FRAME = new THREE.MeshBasicMaterial({ color: 0x7d858c });
const DOOR_H = 2.1, CAB_H = 2.35;

/** Prostopadłościan w układzie planu: x0..x1 (wzdłuż), y0..y1 (wysokość), z0..z1 (w głąb planu). */
function block(m: THREE.Material, x0: number, x1: number, y0: number, y1: number, z0: number, z1: number): THREE.Mesh {
  const b = new THREE.Mesh(BOX, m); b.scale.set(x1 - x0, y1 - y0, z1 - z0); b.position.set((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2); b.add(new THREE.LineSegments(EDGES, M_EDGE)); return b;
}

interface Car { g: THREE.Group; cab: THREE.Group; cd: THREE.Mesh[]; land: Map<number, THREE.Mesh[]>; plan: Plan; core: number; open: number; cxm: number }

export class LiftView {
  readonly group = new THREE.Group();
  private cars = new Map<string, Car>();
  constructor(private world: World) { this.group.name = 'windy'; }

  /** rider: kabina, w której jedzie gracz lokalny, i wysokość jego postaci (kabina rysowana pod nim – bez rozjazdu z interpolacją) */
  private last = 0;
  update(_dt: number, rider: { id: string; y: number } | null = null): void {
    const now = performance.now(), dt = this.last ? Math.min(.5, (now - this.last) / 1000) : 0; this.last = now; // czas rzeczywisty (krok klatki gry jest obcinany do 0,05 s)
    const I = this.world.interiors;
    for (const s of I.lifts.values()) if (s.st === 2) { const d = s.to - s.y, st = LIFT_V * dt; s.y = Math.abs(d) <= st ? s.to : s.y + Math.sign(d) * st; } // ruch między korektami z serwera
    const keep = new Set<string>();
    for (const lv of I.live.values()) {
      if (!lv.levels.size) continue; const p = lv.plan;
      for (let ci = 0; ci < p.cores.length; ci++) {
        const co = p.cores[ci]; if (!co.lift || co.sealed) continue;
        const id = p.id + '/' + ci; keep.add(id);
        let c = this.cars.get(id); if (!c) { c = this.make(p, ci); this.cars.set(id, c); this.group.add(c.g); }
        const s = I.liftState(p, ci), at = Math.round((s.y - p.f0) / p.H);
        c.open += (s.st === 1 ? 1 : -1) * dt * 1.6; c.open = Math.max(0, Math.min(1, c.open));
        c.cab.position.y = rider?.id === id && s.st === 2 ? rider.y : s.y; this.slide(c.cd, c.cxm, c.open);
        for (const k of lv.levels.keys()) if (!c.land.has(k)) { const ms = this.landing(c, k); c.land.set(k, ms); for (const m of ms) c.g.add(m); }
        for (const [k, ms] of c.land) {
          if (!lv.levels.has(k)) { for (const m of ms) c.g.remove(m); c.land.delete(k); continue; }
          this.slide(ms, c.cxm, s.st !== 2 && k === at && Math.abs(s.y - (p.f0 + k * p.H)) < .05 ? c.open : 0);
        }
      }
    }
    for (const [id, c] of this.cars) if (!keep.has(id)) { this.group.remove(c.g); this.cars.delete(id); }
  }

  /** Para skrzydeł drzwi rozsuwanych na boki (open 0..1). */
  private slide(ms: THREE.Mesh[], cxm: number, open: number): void {
    const w = LIFT_DOOR / 2; ms[0].position.x = cxm - w / 2 - open * w * .95; ms[1].position.x = cxm + w / 2 + open * w * .95;
  }

  private make(p: Plan, ci: number): Car {
    const co = p.cores[ci], f = p.frame, g = new THREE.Group();
    g.position.set(f.ox, 0, f.oz); g.rotation.y = Math.atan2(-f.uz, f.ux);
    const x0 = co.r.x0 + .1, x1 = co.r.x1 - .1, z1 = co.r.y1 - .1, z0 = co.r.y1 - LIFT_D + .12, cxm = (co.r.x0 + co.r.x1) / 2, cab = new THREE.Group();
    // kabina: podłoga i strop o widocznej grubości, ściany, front z otworem drzwi, lampa
    cab.add(block(M_FLOOR, x0, x1, -.25, 0, z0, z1), block(M_CAB, x0, x1, CAB_H, CAB_H + .25, z0, z1));
    cab.add(block(M_CAB, x0, x0 + .08, 0, CAB_H, z0, z1), block(M_CAB, x1 - .08, x1, 0, CAB_H, z0, z1), block(M_CAB, x0, x1, 0, CAB_H, z1 - .08, z1));
    cab.add(block(M_CAB, x0, cxm - LIFT_DOOR / 2, 0, CAB_H, z0, z0 + .08), block(M_CAB, cxm + LIFT_DOOR / 2, x1, 0, CAB_H, z0, z0 + .08), block(M_CAB, cxm - LIFT_DOOR / 2, cxm + LIFT_DOOR / 2, DOOR_H, CAB_H, z0, z0 + .08));
    cab.add(block(M_LAMP, cxm - .3, cxm + .3, CAB_H - .04, CAB_H, (z0 + z1) / 2 - .2, (z0 + z1) / 2 + .2));
    const w = LIFT_DOOR / 2, cd = [block(M_DOOR, -w / 2, w / 2, 0, DOOR_H, z0 + .1, z0 + .16), block(M_DOOR, -w / 2, w / 2, 0, DOOR_H, z0 + .1, z0 + .16)];
    for (const m of cd) cab.add(m);
    g.add(cab);
    return { g, cab, cd, land: new Map(), plan: p, core: ci, open: 0, cxm };
  }

  /** Drzwi szybu na piętrze k (w otworze ściany szybu). */
  /** Drzwi szybu na piętrze k i ściana szybu od strony podestu (wnętrza rysują ściany tylko od środka pomieszczeń, więc od podestu szyb byłby otwarty). */
  private landing(c: Car, k: number): THREE.Mesh[] {
    const co = c.plan.cores[c.core], y = c.plan.f0 + k * c.plan.H, zd = co.r.y1 - LIFT_D, w = LIFT_DOOR / 2, x0 = co.r.x0 + .02, x1 = co.r.x1 - .02, top = y + c.plan.H - .02;
    return [block(M_DOOR, -w / 2, w / 2, y, y + DOOR_H, zd - .04, zd + .04), block(M_DOOR, -w / 2, w / 2, y, y + DOOR_H, zd - .04, zd + .04),
      block(M_WALL, x0, c.cxm - w - .08, y, top, zd - .12, zd - .05), block(M_WALL, c.cxm + w + .08, x1, y, top, zd - .12, zd - .05), block(M_WALL, c.cxm - w - .08, c.cxm + w + .08, y + DOOR_H + .1, top, zd - .12, zd - .05),
      block(M_FRAME, c.cxm - w - .08, c.cxm - w, y, y + DOOR_H + .1, zd - .16, zd - .04), block(M_FRAME, c.cxm + w, c.cxm + w + .08, y, y + DOOR_H + .1, zd - .16, zd - .04), block(M_FRAME, c.cxm - w - .08, c.cxm + w + .08, y + DOOR_H, y + DOOR_H + .1, zd - .16, zd - .04)];
  }

  dispose(): void { for (const c of this.cars.values()) this.group.remove(c.g); this.cars.clear(); }
}
