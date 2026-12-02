// Ściany i wejścia (zgłoszenie 02.12.2026): zamknięte drzwi witryny i szyba blokują pieszego także w biegu,
// otwarte drzwi wpuszczają do sklepu, przejście pod Sukiennicami (brama) jest przechodnie na wylot.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { World } from '../src/world/world';
import { walkStep } from '../src/sim/vehicles';
import { shopDoorId, shopDoorPos, type Front } from '../src/game/shopfronts';
import { DOOR_OPEN } from '../src/interiors/interiors';
import type { Entity, InputCmd } from '../src/sim/types';

const ROOT = join(__dirname, '../..');
const tiles = []; for (let i = -1; i <= 0; i++) for (let j = -1; j <= 0; j++) { const f = join(ROOT, `client/public/tiles/wroclaw/${i}_${j}.json.gz`); if (existsSync(f)) tiles.push(JSON.parse(gunzipSync(readFileSync(f)).toString())); }
const world = new World('wroclaw', { tiles });
const walker = (x: number, z: number, yaw: number) => ({ id: 1, kind: 'walker', x, z, y: world.surfaceAt(x, z, 1e6), yaw, pitch: 0, jy: 0 } as unknown as Entity);
const go = (e: Entity, n: number, run: boolean) => { for (let k = 0; k < n; k++) walkStep(e, { f: 1, s: 0, yaw: e.yaw, pitch: 0, run } as unknown as InputCmd, 1 / 30, world); };
/** głębokość za licem witryny [m] */
const depth = (f: Front, e: Entity) => (e.x - f.c[0]) * -f.n[0] + (e.z - f.c[1]) * -f.n[1];

describe('ściany i wejścia', () => {
  const f = [...world.fronts.values()].flat().find(q => q.p.n === 'Niewinni Czarodzieje 2.0')!;
  it('witryna: zamknięte drzwi i szyba blokują (chód i bieg), otwarte drzwi wpuszczają do sklepu', () => {
    expect(f).toBeTruthy();
    const yaw = Math.atan2(f.n[0], f.n[1]), [dx, dz] = shopDoorPos(f);
    for (const run of [false, true]) {
      const glass = walker(f.c[0] + f.n[0] * 2, f.c[1] + f.n[1] * 2, yaw); go(glass, 40, run); expect(depth(f, glass)).toBeLessThan(.3);
      const door = walker(dx + f.n[0] * 2, dz + f.n[1] * 2, yaw); go(door, 40, run); expect(depth(f, door)).toBeLessThan(.7);
    }
    world.interiors.setDoor(shopDoorId(f.p.id), DOOR_OPEN);
    const door = walker(dx + f.n[0] * 2, dz + f.n[1] * 2, yaw); go(door, 40, false); expect(depth(f, door)).toBeGreaterThan(2);
    world.interiors.setDoor(shopDoorId(f.p.id), 0);
  });
  it('przejście pod Sukiennicami: na wylot', () => {
    const e = walker(-36, -8.8, 1.22); go(e, 150, false);
    expect(e.x).toBeLessThan(-54);
  });
});
