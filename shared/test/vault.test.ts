// Przeskok przez płot: skok przy płocie, na który pieszy patrzy (World.fenceAhead, vehicles.ts vaultStep).
import { describe, expect, it } from 'vitest';
import { World } from '../src/world/world';
import { walkStep, VAULT_T } from '../src/sim/vehicles';
import { NO_INPUT, type Entity } from '../src/sim/types';
import { applyQ, emptyEntity, quantize } from '../src/net/protocol';
import type { TileData } from '../src/tiles/types';

// płot (mur, k = 3, 1,55 m) wzdłuż osi x na z = 0, od x = 0 do x = 10
const tile = { v: 1, city: 'warszawa', x: 0, y: 0, size: 500, b: [], r: [], a: [], l: [], n: [], g: [], poi: [], fe: [{ s: [0, 0, 10, 0], g: [], k: 3 }] } as unknown as TileData;
const world = new World('warszawa', { tiles: [tile] });
const walker = (z: number): Entity => ({ ...emptyEntity(1), x: 5, z, y: 0 });
const run = (e: Entity, sec: number, cmd = NO_INPUT) => { for (let i = 0; i < sec * 30; i++) walkStep(e, cmd, 1 / 30, world); };

describe('przeskok przez płot', () => {
  it('płot zatrzymuje marsz, skok przy płocie przenosi na drugą stronę ponad nim', () => {
    const e = walker(2);
    run(e, 2, { ...NO_INPUT, f: 1, yaw: 0 }); // marsz na płot (yaw 0 = w stronę -z)
    expect(e.z).toBeGreaterThan(.25); expect(e.z).toBeLessThan(.6);
    let maxY = 0; const start = e.z;
    walkStep(e, { ...NO_INPUT, brake: true, yaw: 0 }, 1 / 30, world); expect(e.vault).toBeGreaterThan(0);
    for (let i = 0; i < 40; i++) { walkStep(e, { ...NO_INPUT, yaw: 0 }, 1 / 30, world); maxY = Math.max(maxY, e.y); if (Math.abs(e.z) < .15) expect(e.y).toBeGreaterThan(1.55); } // nad murem (grubość ok. 0,22 m) – ponad nim
    expect(start).toBeGreaterThan(0); expect(e.z).toBeLessThan(-.6); expect(e.vault).toBe(0); expect(e.y).toBeCloseTo(0, 5);
    expect(maxY).toBeGreaterThan(1.8); expect(VAULT_T[2]).toBeLessThan(1);
  });
  it('bez płotu przed sobą (odwrócony, za daleko) – zwykły skok, bez przeskoku', () => {
    const e = walker(.5);
    walkStep(e, { ...NO_INPUT, brake: true, yaw: Math.PI }, 1 / 30, world); expect(e.vault ?? 0).toBe(0); run(e, 1); expect(e.z).toBeCloseTo(.5, 3);
    const f = walker(3); walkStep(f, { ...NO_INPUT, brake: true, yaw: 0 }, 1 / 30, world); expect(f.vault ?? 0).toBe(0);
    expect(world.fenceAhead(5, .5, 0, 0)).not.toBeNull(); expect(world.fenceAhead(5, .5, Math.PI / 2, 0)).toBeNull(); // bokiem do płotu
  });
  it('migawka przenosi stan przeskoku pieszego (przewidywanie na kliencie liczy ten sam tor)', () => {
    const e = walker(.4); walkStep(e, { ...NO_INPUT, brake: true, yaw: 0 }, 1 / 30, world); run(e, .2);
    const c = emptyEntity(1); applyQ(c, quantize(e));
    expect(c.vault).toBeCloseTo(e.vault!, 2); expect(c.jy).toBeCloseTo(e.jy!, 3); expect(c.vy).toBeCloseTo(e.vy, 2);
    run(e, 1); run(c, 1); expect(Math.hypot(c.x - e.x, c.z - e.z)).toBeLessThan(.05); expect(c.vault).toBe(0);
  });
});
