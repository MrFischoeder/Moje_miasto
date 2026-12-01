// Pomiar konfliktów między warstwami mapy (docs/ZADANIA.md, punkt 31): ile jezdni i chodników wchodzi do wody poza
// mostami, ile budynków wchodzi na jezdnie i chodniki. Uruchomienie: npx tsx tools/conflicts.ts [--city wroclaw]
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import type { TileData } from '../shared/src/tiles/types';
import { LANE_W } from '../shared/src/tiles/build';

type XZ = [number, number];
const argv = process.argv.slice(2), city = argv[argv.indexOf('--city') + 1] || 'wroclaw';
const dir = join(new URL('..', import.meta.url).pathname, 'client/public/tiles', city);
const tiles: TileData[] = []; for (const f of readdirSync(dir)) if (f.endsWith('.json.gz')) tiles.push(JSON.parse(gunzipSync(readFileSync(join(dir, f))).toString()));
const ring = (f: number[]): XZ[] => { const o: XZ[] = []; for (let i = 0; i < f.length; i += 2) o.push([f[i], f[i + 1]]); return o; };
const pip = (r: XZ[], x: number, z: number) => { let c = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) { const a = r[i], b = r[j]; if ((a[1] > z) !== (b[1] > z) && x < (b[0] - a[0]) * (z - a[1]) / (b[1] - a[1]) + a[0]) c = !c; } return c; };
const C = 50;
const grid = <T>() => new Map<string, T[]>();
const put = <T>(m: Map<string, T[]>, o: XZ[], v: T) => { let x0 = 1e9, z0 = 1e9, x1 = -1e9, z1 = -1e9; for (const [x, z] of o) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); } for (let i = Math.floor(x0 / C); i <= Math.floor(x1 / C); i++) for (let j = Math.floor(z0 / C); j <= Math.floor(z1 / C); j++) { const k = i + ',' + j; let l = m.get(k); if (!l) m.set(k, l = []); l.push(v); } };
const at = <T>(m: Map<string, T[]>, x: number, z: number) => m.get(Math.floor(x / C) + ',' + Math.floor(z / C)) ?? [];
// woda (bez małych zbiorników – fontanny) i budynki
const water = grid<{ o: XZ[]; h: XZ[][] }>(), bld = grid<{ o: XZ[]; h: XZ[][]; id: number }>();
const areaOf = (o: XZ[]) => { let s = 0; for (let i = 0; i < o.length; i++) { const a = o[i], b = o[(i + 1) % o.length]; s += a[0] * b[1] - b[0] * a[1]; } return Math.abs(s) / 2; };
for (const t of tiles) {
  for (const a of t.a) if (a.k === 'water') { const o = ring(a.o); if (areaOf(o) >= 1500) put(water, o, { o, h: (a.i ?? []).map(ring) }); }
  for (const b of t.b) if (!b.part && !(b.mh > 0)) { const o = ring(b.o); put(bld, o, { o, h: (b.i ?? []).map(ring), id: b.id }); }
}
const inW = (x: number, z: number) => at(water, x, z).some(w => pip(w.o, x, z) && !w.h.some(h => pip(h, x, z)));
const inB = (x: number, z: number) => at(bld, x, z).find(b => pip(b.o, x, z) && !b.h.some(h => pip(h, x, z)));
// próbki co 2 m wzdłuż osi i krawędzi (jezdnia, chodnik)
const st = { vehM: 0, vehWaterM: 0, vehBldM: 0, swM: 0, swWaterM: 0, swBldM: 0, pathM: 0, pathWaterM: 0, pathBldM: 0 };
const bldHit = new Set<number>(), spotsW: string[] = [], spotsB: string[] = [], byK: Record<string, [number, number, number]> = {};
for (const t of tiles) for (const r of t.r) {
  if (r.br || r.tu || r.bp) continue;
  const p = ring(r.p), veh = !!LANE_W[r.k];
  for (let i = 0; i + 1 < p.length; i++) {
    const a = p[i], b = p[i + 1], L = Math.hypot(b[0] - a[0], b[1] - a[1]); if (L < .1) continue;
    const ux = (b[0] - a[0]) / L, uz = (b[1] - a[1]) / L, nx = -uz, nz = ux;
    for (let s = 1; s < L; s += 2) {
      const x = a[0] + ux * s, z = a[1] + uz * s;
      if (veh) {
        st.vehM += 2; const w = inW(x, z); if (w) { st.vehWaterM += 2; if (spotsW.length < 8 && Math.random() < .02) spotsW.push(`${r.n ?? r.k} @ ${Math.round(x)},${Math.round(z)}`); }
        // jezdnia w budynku: oś i obie krawędzie jezdni
        const hb = [0, -1, 1].map(k => inB(x + nx * k * (r.w / 2 - .3), z + nz * k * (r.w / 2 - .3))).find(q => q);
        const kk = (byK[r.k] ??= [0, 0, 0]); kk[0] += 2; if (hb) kk[1] += 2;
        if (hb) { st.vehBldM += 2; bldHit.add(hb.id); if (spotsB.length < 8 && Math.random() < .02) spotsB.push(`${r.n ?? r.k} @ ${Math.round(x)},${Math.round(z)}`); }
        for (const [bit, sd] of [[1, -1], [2, 1]] as const) if ((r.sw ?? 0) & bit) {
          st.swM += 2; const sv = r.swV?.[bit - 1], sW = sv ? sv[i] + (sv[i + 1] - sv[i]) * s / L : r.swW?.[bit - 1] ?? 2.5;
          if (sW < .3) continue;
          const sx = x + nx * sd * (r.w / 2 + sW / 2), sz = z + nz * sd * (r.w / 2 + sW / 2);
          if (inW(sx, sz)) st.swWaterM += 2; const sb = inB(sx, sz); if (sb) { st.swBldM += 2; bldHit.add(sb.id); kk[2] += 2; }
        }
      } else { st.pathM += 2; if (inW(x, z)) st.pathWaterM += 2; if (inB(x, z)) st.pathBldM += 2; }
    }
  }
}
// budynki wchodzące w wodę (obrys częściowo nad rzeką) i drogi tuż przy brzegu (oś < 3 m od wody, poza mostami)
let bWet = 0; for (const t of tiles) for (const b of t.b) if (!b.part && !(b.mh > 0)) { const o = ring(b.o); if (o.some(([x, z]) => inW(x, z))) bWet++; }
const km = (m: number) => (m / 1000).toFixed(1) + ' km', pc = (a: number, b: number) => (100 * a / (b || 1)).toFixed(2) + '%';
console.log(`jezdnie: ${km(st.vehM)}; w wodzie (poza mostami): ${km(st.vehWaterM)} (${pc(st.vehWaterM, st.vehM)}); w budynkach: ${km(st.vehBldM)} (${pc(st.vehBldM, st.vehM)})`);
console.log(`chodniki przy jezdniach: ${km(st.swM)}; w wodzie: ${km(st.swWaterM)} (${pc(st.swWaterM, st.swM)}); w budynkach: ${km(st.swBldM)} (${pc(st.swBldM, st.swM)})`);
console.log(`ścieżki: ${km(st.pathM)}; w wodzie: ${km(st.pathWaterM)} (${pc(st.pathWaterM, st.pathM)}); w budynkach (bez bram): ${km(st.pathBldM)} (${pc(st.pathBldM, st.pathM)})`);
console.log('wg klasy drogi (jezdnia km, w budynku km, chodnik w budynku km):', Object.entries(byK).sort((a, b) => b[1][1] + b[1][2] - a[1][1] - a[1][2]).map(([k, v]) => `${k} ${km(v[0])}/${km(v[1])}/${km(v[2])}`).join(' · '));
console.log(`budynki dotknięte przez jezdnię lub chodnik: ${bldHit.size}`);
console.log(`budynki z obrysem wchodzącym w wodę: ${bWet}`);
console.log('przykłady – jezdnia w wodzie:', spotsW.join(' | ') || '—');
console.log('przykłady – jezdnia w budynku:', spotsB.join(' | ') || '—');
