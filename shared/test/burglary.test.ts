// Punkt 25: włamania, narzędzia i hałas – policja tylko wtedy, gdy hałas usłyszy świadek; łom i wytrych.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { World } from '../src/world/world';
import type { TileData } from '../src/tiles/types';
import { toWorld } from '../src/interiors/geom';
import { Simulation } from '../src/sim/sim';
import { NO_INPUT } from '../src/sim/types';
import { DOOR_BROKEN, DOOR_LOCKED, DOOR_OPEN } from '../src/interiors/interiors';
import { BREAKIN, noiseRange, witnesses, TOOLS } from '../src/game/burglary';
import { shopKind } from '../src/game/shops';
import { SIM_DT } from '../src/sim/loop';
import { PURSUIT } from '../src/game/pursuit';

const ROOT = join(__dirname, '../..');
const tile = (x: number, y: number): TileData => JSON.parse(gunzipSync(readFileSync(join(ROOT, `client/public/tiles/warszawa/${x}_${y}.json.gz`))).toString());
let W: World | null = null;
function world(): World {
  if (W) return W;
  const tiles: TileData[] = []; for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) { try { tiles.push(tile(-3 + dx, 1 + dy)); } catch { /* brak */ } }
  return W = new World('warszawa', { tiles });
}
const center = (o: number[]) => { let x = 0, z = 0; for (let i = 0; i < o.length; i += 2) { x += o[i]; z += o[i + 1]; } return [x / (o.length / 2), z / (o.length / 2)]; };

/** Gracz przed zamkniętymi na klucz drzwiami wejściowymi budynku; bez przechodniów w okolicy. */
function atLockedDoor() {
  const w = world(), b = [...w.tiles.values()].flatMap(t => t.b).find(q => q.id === 238177212)!, [cx, cz] = center(b.o);
  const sim = new Simulation(w); sim.enableTraffic(); const p = sim.addPlayer('a'), wk = sim.entity(p.walker);
  Object.assign(wk, { x: cx, z: cz, y: -99 }); for (let i = 0; i < 5; i++) sim.syncInteriors();
  const lv = w.interiors.live.get(b.id)!, e = [...w.interiors.liveDoors()].find(q => q.plan === lv.plan && q.d.ext)!;
  const m = (e.d.a + e.d.b) / 2, [x, z] = toWorld(lv.plan.frame, m, e.d.at - .5); Object.assign(wk, { x, z, y: e.d.y0, reg: -1 });
  w.interiors.setDoor(e.d.id, DOOR_LOCKED);
  (sim as unknown as { peds: { peds: Map<number, unknown> } | null }).peds?.peds.clear();
  const ev = () => sim.rules!.events.splice(0).map(q => q.text);
  /** drugi gracz (świadek) w odległości d od drzwi */
  const witness = (d: number) => { const q = sim.addPlayer('swiadek'), qe = sim.entity(q.walker); Object.assign(qe, { x: x + d, z, y: e.d.y0, hide: false }); return q; };
  return { w, sim, p, wk, id: e.d.id, ev, witness };
}

describe('hałas i świadkowie (punkt 25)', () => {
  it('słuchacze w zasięgu i na podobnej wysokości; wnętrze tłumi', () => {
    const L = [{ kind: 'ped' as const, id: 1, x: 10, y: 0, z: 0 }, { kind: 'ped' as const, id: 2, x: 40, y: 0, z: 0 }, { kind: 'player' as const, id: 3, x: 5, y: 20, z: 0 }];
    expect(witnesses(0, 0, 0, 30, L).map(q => q.id)).toEqual([1]);
    expect(noiseRange('kick', true)).toBe(BREAKIN.noise.kick * BREAKIN.indoorMul);
    expect(noiseRange('pick', false)).toBeLessThan(noiseRange('crowbar', false));
    expect(noiseRange('crowbar', false)).toBeLessThan(noiseRange('kick', false));
  });

  it('wyważenie bez świadków: drzwi puszczają, policja nie przyjeżdża', () => {
    const { w, sim, p, id, ev } = atLockedDoor();
    for (let k = 0; k < BREAKIN.kicks; k++) sim.command(p.id, { type: 'kick' });
    expect(w.interiors.doorCode(id)).toBe(DOOR_OPEN | DOOR_BROKEN);
    expect(p.wanted).toBe(0);
    expect(ev().some(t => t.includes('nikt nie słyszał'))).toBe(true);
  });

  it('świadek w zasięgu hałasu wzywa policję (raz na włamanie), świadek za daleko – nie', () => {
    const near = atLockedDoor(); near.witness(BREAKIN.noise.kick - 5);
    for (let k = 0; k < BREAKIN.kicks; k++) near.sim.command(near.p.id, { type: 'kick' });
    expect(near.p.wanted).toBe(0); // punkt 26: świadek dzwoni, policja z opóźnieniem
    near.sim.rules!.step(.01, near.sim.rules!.t + PURSUIT.call); expect(near.p.wanted).toBe(BREAKIN.stars);
    expect(near.ev().some(t => t.includes('inny gracz usłyszał hałas'))).toBe(true);
    const far = atLockedDoor(); far.witness(BREAKIN.noise.kick + 5);
    for (let k = 0; k < BREAKIN.kicks; k++) far.sim.command(far.p.id, { type: 'kick' });
    expect(far.p.wanted).toBe(0);
  });

  it('łom: jedno podważenie, ciszej niż kopanie', () => {
    const { w, sim, p, id, witness } = atLockedDoor();
    p.inv = { [TOOLS.crowbar]: 1 };
    witness((BREAKIN.noise.crowbar + BREAKIN.noise.kick) / 2); // usłyszałby kopniaki, łomu nie
    sim.command(p.id, { type: 'kick' });
    expect(w.interiors.doorCode(id)).toBe(DOOR_OPEN | DOOR_BROKEN);
    expect(p.wanted).toBe(0);
  });

  it('wytrych: trzeba go mieć, trwa, odejście przerywa; zamek zostaje cały', () => {
    const { w, sim, p, wk, id, ev } = atLockedDoor();
    expect(sim.command(p.id, { type: 'pick' })).toContain('Nie masz wytrycha');
    p.inv = { [TOOLS.pick]: 5 };
    expect(sim.command(p.id, { type: 'pick' })).toContain('Otwierasz zamek');
    const steps = Math.ceil(BREAKIN.pickTime / SIM_DT);
    for (let i = 0; i < steps / 2; i++) sim.step();
    expect(w.interiors.isOpen(id)).toBe(false);
    const x0 = wk.x; wk.x += 2; sim.step(); wk.x = x0; // odszedł od drzwi
    expect(ev().some(t => t.includes('Przerwano'))).toBe(true);
    let opened = false;
    for (let a = 0; a < 6 && !opened; a++) { // pęka z szansą BREAKIN.pickBreak – kilka prób
      sim.command(p.id, { type: 'pick' });
      for (let i = 0; i <= steps; i++) sim.step();
      opened = w.interiors.isOpen(id);
    }
    expect(opened).toBe(true);
    expect(w.interiors.doorCode(id) & DOOR_BROKEN).toBe(0);
    expect(w.interiors.doorCode(id) & DOOR_LOCKED).toBe(DOOR_LOCKED); // po zamknięciu znów na klucz
    expect(p.wanted).toBe(0);
    void NO_INPUT;
  });

  it('wytrych i łom w sklepach z narzędziami', () => {
    const k = shopKind({ t: 'doityourself' } as never);
    expect(k.items.map(q => q.n)).toEqual(expect.arrayContaining([TOOLS.pick, TOOLS.crowbar]));
  });
});
