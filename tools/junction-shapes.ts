// Przeliczenie samych kształtów skrzyżowań w gotowych kaflach (bez pełnego upraszczania):
//   npx tsx tools/junction-shapes.ts --city wroclaw
// To samo robi tools/simplify-tiles.ts na końcu (po chodnikach i dojazdach).
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import type { TileData, TileIndex } from '../shared/src/tiles/types';
import { writeTiles } from './lib/common';
import { buildJunctionShapes } from './lib/junctionShapes';

const ROOT = new URL('..', import.meta.url).pathname, argv = process.argv.slice(2), city = argv[argv.indexOf('--city') + 1] || 'wroclaw';
const dir = join(ROOT, 'client/public/tiles', city), idx = JSON.parse(readFileSync(join(dir, 'index.json'), 'utf8')) as TileIndex;
const tiles = new Map<string, TileData>();
for (const f of readdirSync(dir)) if (f.endsWith('.json.gz')) { const t = JSON.parse(gunzipSync(readFileSync(join(dir, f))).toString()) as TileData; tiles.set(`${t.x}_${t.y}`, t); }
const js = buildJunctionShapes(tiles);
console.log(`kafle ${tiles.size}; skrzyżowania z nawierzchnią ${js.shaped}, narożniki ${js.corners}, pominięte ${JSON.stringify(js.skipped)}`);
if (!argv.includes('--dry')) { const ix = writeTiles(city, tiles, dir, idx.source); console.log(`zapisano ${ix.tiles.length} kafli`); }
