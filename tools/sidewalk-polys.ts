// Przeliczenie samych chodników (jedna płyta na kafel, tools/lib/sidewalkPolys.ts) w gotowych kaflach:
//   npx tsx tools/sidewalk-polys.ts --city wroclaw [--dry] [--only X_Y]
// To samo robi tools/simplify-tiles.ts na końcu (po kształtach skrzyżowań).
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import type { TileData, TileIndex } from '../shared/src/tiles/types';
import { writeTiles } from './lib/common';
import { buildSidewalkPolys, sidewalkPolys, smoothStat } from './lib/sidewalkPolys';

const ROOT = new URL('..', import.meta.url).pathname, argv = process.argv.slice(2), city = argv.includes('--city') ? argv[argv.indexOf('--city') + 1] : 'wroclaw';
const dir = join(ROOT, 'client/public/tiles', city), idx = JSON.parse(readFileSync(join(dir, 'index.json'), 'utf8')) as TileIndex;
const tiles = new Map<string, TileData>();
for (const f of readdirSync(dir)) if (f.endsWith('.json.gz')) { const t = JSON.parse(gunzipSync(readFileSync(join(dir, f))).toString()) as TileData; tiles.set(`${t.x}_${t.y}`, t); }
const only = argv.includes('--only') ? argv[argv.indexOf('--only') + 1] : null;
const t0 = Date.now();
if (only) {
  const t = tiles.get(only)!, near: TileData[] = []; for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) { const q = tiles.get(`${t.x + i}_${t.y + j}`); if (q) near.push(q); }
  const sp = sidewalkPolys(t, near); console.log(`${only}: wielokąty ${sp.length}, ${Date.now() - t0} ms, ścięte kliny ${smoothStat.cut}, szczeliny ${smoothStat.slots}, porządek nieudany ${smoothStat.fail}`);
} else {
  const s = buildSidewalkPolys(tiles); console.log(`kafle ${tiles.size}; chodniki jako płyta: ${s.tiles} kafli, wielokąty ${s.polys}, powierzchnia ${s.area} m², torowiska tramwajowe: wielokąty ${s.tram}, ścięte kliny ${smoothStat.cut}, usunięte szczeliny / paski ${smoothStat.slots}, porządek nieudany ${smoothStat.fail}, ${((Date.now() - t0) / 1000).toFixed(0)} s`);
  if (!argv.includes('--dry')) { const ix = writeTiles(city, tiles, dir, idx.source); console.log(`zapisano ${ix.tiles.length} kafli`); }
}
