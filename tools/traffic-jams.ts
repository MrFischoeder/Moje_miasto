// Pomiar korków (docs/ZADANIA.md, punkt 39): ruch NPC wokół punktu przez N minut gry.
// Liczy auta stojące (v < 0,3 m/s) dłużej niż 45 s (dłużej niż czerwone światło), najdłuższy postój, zderzenia i przejazdy.
// Scenariusz „wrak”: co minutę na ulicy przed jadącym autem staje rozbite auto w poprzek pasa.
// Użycie: npx tsx tools/traffic-jams.ts [--city wroclaw] [--x 0 --z 0] [--min 10] [--wreck] [--hour 17]
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { World } from '../shared/src/world/world';
import { Terrain } from '../shared/src/world/terrain';
import type { TileData } from '../shared/src/tiles/types';
import { TILE_SIZE } from '../shared/src/tiles/types';
import { Simulation } from '../shared/src/sim/sim';
import { NO_INPUT } from '../shared/src/sim/types';
import type { CityKey } from '../shared/src/data/cities';
import { JAM } from '../shared/src/traffic/traffic';

const arg = (k: string, d: string) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const city = arg('city', 'wroclaw'), X = +arg('x', '0'), Z = +arg('z', '0'), MIN = +arg('min', '10'), HOUR = +arg('hour', '17');
const WRECK = process.argv.includes('--wreck');
if (process.argv.includes('--notow')) JAM.towNear = 1e9; // tylko omijanie (bez odholowania i usuwania aut)
const ROOT = join(import.meta.dirname, '..');
const tiles: TileData[] = [];
const tx = Math.floor(X / TILE_SIZE), tz = Math.floor(Z / TILE_SIZE);
for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
  const f = join(ROOT, `client/public/tiles/${city}/${tx + i}_${tz + j}.json.gz`); if (existsSync(f)) tiles.push(JSON.parse(gunzipSync(readFileSync(f)).toString()));
}
const tf = join(ROOT, `client/public/terrain/${city}.bin.gz`);
const terrain = existsSync(tf) ? (() => { const b = gunzipSync(readFileSync(tf)); return Terrain.parse(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)); })() : undefined;
const world = new World(city as CityKey, { tiles, terrain });
const sim = new Simulation(world), p = sim.addPlayer('pomiar'), w = sim.entity(p.walker);
const sp = world.freeSpot(X, Z, 0, true); Object.assign(w, { x: sp[0], z: sp[1], y: world.surfaceAt(sp[0], sp[1], 1e6), reg: -1, hide: true });
const tr = sim.enableTraffic(); p.dev = { noPolice: true };
const DT = 1 / 30; let t = 0;
const still = new Map<number, number>(); let jams = 0, longest = 0, maxStuck = 0, sumStuck = 0, samples = 0, moved = 0, wrecks = 0;
const counted = new Set<number>(), causes: Record<string, number> = {};
for (let i = 0; i < MIN * 60 * 30; i++) {
  sim.stepPlayer(p.id, NO_INPUT); sim.endStep(); sim.stepTraffic((t += DT), HOUR);
  if (WRECK && i % (60 * 30) === 900) { // wrak w poprzek ulicy: jadące auto 30–150 m od gracza
    const c = [...tr.cars.values()].find(c => c.v > 3 && Math.hypot(c.e.x - w.x, c.e.z - w.z) < 150 && Math.hypot(c.e.x - w.x, c.e.z - w.z) > 30);
    if (c) { tr.wreck(c, 0, 0, 0); c.e.yaw += Math.PI / 2; wrecks++; }
  }
  if (i % 30) continue;
  let stuck = 0;
  for (const c of tr.cars.values()) {
    if (c.v < .3) { const s = (still.get(c.e.id) ?? 0) + 1; still.set(c.e.id, s); longest = Math.max(longest, s); if (s >= 45) { stuck++; if (!counted.has(c.e.id)) { counted.add(c.e.id); jams++; } } if (s === 45) causes[c.why || 'brak'] = (causes[c.why || 'brak'] ?? 0) + 1; }
    else { if (still.has(c.e.id)) moved++; still.delete(c.e.id); }
  }
  for (const id of [...still.keys()]) if (!tr.cars.has(id)) still.delete(id);
  maxStuck = Math.max(maxStuck, stuck); sumStuck += stuck; samples++;
}
console.log(JSON.stringify({ city, x: X, z: Z, min: MIN, hour: HOUR, wreck: WRECK, wrecks, cars: tr.cars.size, carsStuck45s: jams, causes, avgStuckNow: +(sumStuck / samples).toFixed(1), maxStuckNow: maxStuck, longestStop: longest, crashes: tr.crashes, ...tr.jamStats }));
