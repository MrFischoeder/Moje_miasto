// Punkt 39: korki – ślepe końce w grafie dróg (łączniki i pułapki), omijanie nieruchomej przeszkody (wrak w poprzek pasa).
import { describe, expect, it } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { CITIES } from '../src/data/cities';
import { parseOsmJson } from '../src/osm/raw';
import { buildTiles } from '../src/tiles/build';
import { World } from '../src/world/world';
import { RoadGraph } from '../src/traffic/graph';
import { Simulation } from '../src/sim/sim';
import { NO_INPUT } from '../src/sim/types';
import { JAM } from '../src/traffic/traffic';

const ROOT = join(__dirname, '../..');

describe('korki (punkt 39)', () => {
  it('graf Wrocławia: z każdej krawędzi jest wyjazd albo jest oznaczona jako pułapka; Rzeźnicza (ślepa jednokierunkowa) – pułapka', () => {
    const tiles = []; for (let i = -1; i <= 0; i++) for (let j = -1; j <= 0; j++) { const f = join(ROOT, `client/public/tiles/wroclaw/${i}_${j}.json.gz`); if (existsSync(f)) tiles.push(JSON.parse(gunzipSync(readFileSync(f)).toString())); }
    const g = new RoadGraph(); g.sync(new World('wroclaw', { tiles }));
    let noExit = 0, trapped = 0;
    for (const e of g.edges) {
      const outs = g.out.get(e.to) ?? [];
      if (!outs.length && !e.trap) noExit++;
      if (!e.trap && outs.length && outs.every(o => o.trap)) trapped++; // nie-pułapka, z której da się jechać tylko w pułapki
      if (e.trap) expect(outs.every(o => o.trap)).toBe(true);
    }
    expect(noExit).toBe(0); expect(trapped).toBe(0);
    const rz = g.edges.filter(e => Math.hypot(e.pts[e.pts.length - 1][0] + 292, e.pts[e.pts.length - 1][1] + 12) < 1);
    expect(rz.length).toBeGreaterThan(0); expect(rz.every(e => e.trap)).toBe(true);
    // pułapki to prawie wyłącznie ulice ucięte krawędzią wczytanego wycinka 2×2 kafle; od punktu 31 (mapa gry bez zbędnych dojazdów) krawędzi jest o połowę mniej
    expect(g.edges.filter(e => e.trap).length / g.edges.length).toBeLessThan(.045);
  });

  it.each(['wrak', 'auto gracza'] as const)('auto NPC omija przeszkodę w poprzek pasa (%s) i jedzie dalej', (kind) => {
    const raw = parseOsmJson(JSON.parse(readFileSync(join(ROOT, 'tests/fixtures/miasto-testowe.json'), 'utf8')));
    const world = new World('warszawa', { tiles: buildTiles(raw, 'warszawa', CITIES.warszawa.o).values() }), o = world.proj(52.2355, 21.0082);
    const sim = new Simulation(world), p = sim.addPlayer('a'), w = sim.entity(p.walker);
    Object.assign(w, { x: o[0] - 75, z: o[1] + 12, y: 0, reg: -1 }); p.dev = { noPolice: true };
    const tr = sim.enableTraffic(); let t = 0;
    const run = (sec: number, each?: () => void) => { for (let i = 0; i < sec * 30; i++) { sim.stepPlayer(p.id, NO_INPUT); sim.endStep(); sim.stepTraffic((t += 1 / 30), 12); each?.(); } };
    const tow = JAM.towAfter; JAM.towAfter = 1e9; // bez odholowania: auto ma ominąć samo
    try {
      run(8);
      // auto A jadące prostym odcinkiem (co najmniej 40 m do końca krawędzi) i auto B ustawione przed nim w poprzek pasa jako wrak
      const cars = [...tr.cars.values()];
      const A = cars.find(c => c.v > 3 && c.edge.len - c.s > 40 && c.edge.w >= 6)!; expect(A).toBeTruthy();
      const fx = -Math.sin(A.e.yaw), fz = -Math.cos(A.e.yaw), at = { x: A.e.x + fx * 22, z: A.e.z + fz * 22, y: A.e.y, yaw: A.e.yaw + Math.PI / 2 };
      if (kind === 'wrak') { const B = cars.find(c => c !== A)!; Object.assign(B.e, at); tr.wreck(B, 0, 0, 0); }
      else { sim.command(p.id, { type: 'mode', mode: 'car' }); const pc = sim.entity(p.vehicle!); Object.assign(pc, at, { speed: 0 }); }
      const wx = at.x, wz = at.z;
      let passed = false, maxStill = 0;
      run(40, () => { maxStill = Math.max(maxStill, A.stillT); if (tr.cars.has(A.e.id) && (A.e.x - wx) * fx + (A.e.z - wz) * fz > 6) passed = true; });
      expect(tr.jamStats.dodges).toBeGreaterThan(0);
      expect(passed).toBe(true);
      expect(maxStill).toBeLessThan(15);
    } finally { JAM.towAfter = tow; }
  });
});
