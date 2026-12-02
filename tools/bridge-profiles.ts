// Przeliczenie samych profili pomostów i obniżeń terenu pod mostami (prześwit nad drogami i torami, tools/lib/bridgeProfiles.ts)
// w gotowych kaflach:  npx tsx tools/bridge-profiles.ts --city wroclaw [--force]
// To samo robi tools/simplify-tiles.ts na końcu (po wysokościach końców mostów z tools/lib/waterBanks.ts).
// Uruchamiane raz na terenie (znacznik .mosty w katalogu terenu); --force tylko po przywróceniu terenu (git checkout).
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import type { TileData, TileIndex } from '../shared/src/tiles/types';
import { writeTiles } from './lib/common';
import { runBridgeProfiles } from './lib/bridgeProfiles';

const ROOT = new URL('..', import.meta.url).pathname, argv = process.argv.slice(2), city = argv.includes('--city') ? argv[argv.indexOf('--city') + 1] : 'wroclaw';
const dir = join(ROOT, 'client/public/tiles', city), idx = JSON.parse(readFileSync(join(dir, 'index.json'), 'utf8')) as TileIndex;
const tiles = new Map<string, TileData>();
for (const f of readdirSync(dir)) if (f.endsWith('.json.gz')) { const t = JSON.parse(gunzipSync(readFileSync(join(dir, f))).toString()) as TileData; tiles.set(`${t.x}_${t.y}`, t); }
const s = runBridgeProfiles(ROOT, city, tiles, argv.includes('--force'));
if (s) {
  console.log(`ciągi mostów ${s.chains}; pomost podniesiony nad drogi / tory: ${s.raised} (najwięcej o ${s.maxLift} m); obniżenia pod mostami: ${s.dips} (najgłębiej ${s.maxDip} m), kafle terenu ${s.demChanged.size}`);
  const ix = writeTiles(city, tiles, dir, idx.source); console.log(`zapisano ${ix.tiles.length} kafli`);
}
