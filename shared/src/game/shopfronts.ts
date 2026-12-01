// Witryny sklepów i lokali na parterach (wspólne dla klienta i serwera): rozmieszczenie na ścianie od ulicy,
// wnętrze sklepu za szybą (do wejścia przez drzwi w witrynie) i strefa zakupów u ekspedienta (docs/ZADANIA.md, punkt 17).
// Wygląd: client/src/world/shopfronts.ts (buildFront).
import { signText } from '../config/branding';
import type { TileData, TilePoi } from '../tiles/types';
import type { World } from '../world/world';
import { pip } from '../world/collision';

type XZ = [number, number];
export const FOOD = new Set(['cafe', 'bar', 'pub', 'restaurant', 'fast_food', 'ice_cream', 'biergarten', 'food_court']);
const SHOP_AMEN = new Set(['pharmacy', 'bank', 'post_office', 'bureau_de_change']);
/** wysokość dolnej i górnej krawędzi witryny nad podstawą budynku [m] */
export const SHOP_Y0 = .45, SHOP_Y1 = 3.05;

/** Witryna: środek na licu ściany, kierunek wzdłuż ściany, normalna na zewnątrz, szerokość, poziom podstawy. */
export interface Front { p: TilePoi; c: XZ; u: XZ; n: XZ; w: number; base: number; food: boolean; text: string; /** ściana: początek, długość, położenie środka witryny */ a: XZ; L: number; t: number }

export const isFrontPoi = (p: TilePoi) => p.b != null && (p.c === 'shop' || (p.c === 'amenity' && (FOOD.has(p.t) || SHOP_AMEN.has(p.t))));

/** Witryny w kaflu: ściana od ulicy najbliżej punktu, bez ścian wspólnych z sąsiednim budynkiem. */
export function shopFronts(t: TileData, world: World | null, skip?: (o: number[]) => boolean): Front[] {
  const out: Front[] = [], used = new Map<string, [number, number][]>();
  const roads = t.r.filter(r => !r.tu && !r.br && r.k !== 'steps');
  // odcinki dróg w siatce 25 m (wcześniej każde zapytanie przeglądało wszystkie drogi kafla – wolno przy wczytywaniu)
  const RC = 25, rg = new Map<string, [number, number, number, number, number][]>();
  for (const r of roads) for (let i = 0; i + 3 < r.p.length; i += 2) {
    const sg: [number, number, number, number, number] = [r.p[i], r.p[i + 1], r.p[i + 2], r.p[i + 3], r.w / 2];
    for (let gx = Math.floor((Math.min(sg[0], sg[2]) - 20) / RC); gx <= Math.floor((Math.max(sg[0], sg[2]) + 20) / RC); gx++) for (let gz = Math.floor((Math.min(sg[1], sg[3]) - 20) / RC); gz <= Math.floor((Math.max(sg[1], sg[3]) + 20) / RC); gz++) { const k = gx + ',' + gz; let l = rg.get(k); if (!l) rg.set(k, l = []); l.push(sg); }
  }
  const nearRoad = (x: number, z: number, R: number) => (rg.get(Math.floor(x / RC) + ',' + Math.floor(z / RC)) ?? []).some(([ax, az, bx, bz, hw]) => { const dx = bx - ax, dz = bz - az, L2 = dx * dx + dz * dz || 1e-9, u = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / L2)); return Math.hypot(ax + dx * u - x, az + dz * u - z) < R + hw; });
  for (const p of t.poi) {
    if (!isFrontPoi(p)) continue;
    const b = t.b.find(q => q.id === p.b && !q.part && q.mh < .5); if (!b || b.wd || skip?.(b.o)) continue; // skip: budynki zastąpione własnym modelem (landmarki, klient)
    const ring: XZ[] = []; for (let i = 0; i < b.o.length; i += 2) ring.push([b.o[i], b.o[i + 1]]);
    const cands: { s: number; i: number; L: number; u: XZ; n: XZ; t: number }[] = [];
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i], c = ring[(i + 1) % ring.length], ex = c[0] - a[0], ez = c[1] - a[1], L = Math.hypot(ex, ez); if (L < 4.5) continue;
      const u: XZ = [ex / L, ez / L]; let n: XZ = [-u[1], u[0]]; const mx = (a[0] + c[0]) / 2, mz = (a[1] + c[1]) / 2;
      if (pip(ring, mx + n[0] * .5, mz + n[1] * .5)) n = [-n[0], -n[1]];
      if (world && world.buildings.hit(mx + n[0] * 1.2, mz + n[1] * 1.2)) continue; // ściana przylega do sąsiada
      const tt = Math.max(0, Math.min(L, (p.x - a[0]) * u[0] + (p.z - a[1]) * u[1])), d = Math.hypot(a[0] + u[0] * tt - p.x, a[1] + u[1] * tt - p.z);
      const s = d + (nearRoad(mx + n[0] * 6, mz + n[1] * 6, 12) ? 0 : 40);
      cands.push({ s, i, L, u, n, t: tt });
    }
    cands.sort((x, y) => x.s - y.s);
    // kolejne ściany (od najlepszej): pierwsza, na której witryna mieści się w całości
    for (const best of cands) {
    const W = Math.min(5.5, best.L - 1.6); if (W < 2.4) continue;
    // miejsce na ścianie: blisko punktu, bez nakładania na inne witryny tej ściany
    const key = b.id + ':' + best.i, taken = used.get(key) ?? [];
    let tc = Math.max(W / 2 + .8, Math.min(best.L - W / 2 - .8, best.t)), ok = false;
    // witryna w całości na wolnej ścianie: przed nią (0,5 i 1,5 m) bez innych budynków na całej szerokości,
    // a wnętrze za szybą (3,6 m w głąb) w obrysie własnego budynku – bez wchodzenia w sąsiednie bryły
    const A0 = ring[best.i], fits = (c2: number) => {
      for (const k of [-.5, -.25, 0, .25, .5]) {
        const x = A0[0] + best.u[0] * (c2 + k * W), z = A0[1] + best.u[1] * (c2 + k * W);
        if (world && (world.buildings.hit(x + best.n[0] * .5, z + best.n[1] * .5) || world.buildings.hit(x + best.n[0] * 1.5, z + best.n[1] * 1.5))) return false;
        if (!pip(ring, x - best.n[0] * 3.6, z - best.n[1] * 3.6)) return false;
      }
      return true;
    };
    for (const off of [0, W + .8, -(W + .8), 2 * (W + .8), -2 * (W + .8), 3 * (W + .8), -3 * (W + .8)]) { const c2 = tc + off; if (c2 < W / 2 + .8 || c2 > best.L - W / 2 - .8) continue; if (taken.every(([a0, a1]) => c2 + W / 2 + .5 < a0 || c2 - W / 2 - .5 > a1) && fits(c2)) { tc = c2; ok = true; break; } }
    if (!ok) continue; taken.push([tc - W / 2, tc + W / 2]); used.set(key, taken);
    const a = ring[best.i], c: XZ = [a[0] + best.u[0] * tc, a[1] + best.u[1] * tc];
    out.push({ p, c, u: best.u, n: best.n, w: W, base: world ? world.baseOf(ring) : 0, food: FOOD.has(p.t), text: signText(p), a, L: best.L, t: tc });
    break;
    }
  }
  return out;
}

/** Drzwi sklepu w witrynie (punkt 34): stan jak drzwi w budynkach (shared/src/interiors/interiors.ts, bity DOOR_*), id „sklep/<id punktu>”. */
export const shopDoorId = (poiId: number): string => 'sklep/' + poiId;
/** Czy sklep ma alarm (ok. 60%, stałe dla sklepu): wyważenie drzwi od razu wzywa policję. */
export const shopAlarm = (poiId: number): boolean => { let h = (poiId | 0) ^ 0x9e3779b9; h = Math.imul(h ^ (h >>> 16), 0x85ebca6b); h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35); return ((h ^ (h >>> 16)) >>> 0) % 100 < 60; };
/** Środek drzwi w witrynie (na licu ściany). */
export const shopDoorPos = (f: Front): XZ => { const dc = doorOffset(f); return [f.c[0] + f.u[0] * dc, f.c[1] + f.u[1] * dc]; };

/** głębokość wnętrza witryny [m] (od lica ściany w głąb), szerokość drzwi [m] */
export const SHOP_D = 3.4, SHOP_DOOR_W = 1.1;
/** środek drzwi wzdłuż witryny (od jej środka): przy prawym brzegu, z zapasem na ościeżnicę */
export const doorOffset = (f: Front): number => f.w / 2 - .25 - SHOP_DOOR_W / 2;
/**
 * Strefy wejścia do sklepu (w układzie świata): wnętrze (od 0,4 m za licem do tylnej ściany) i przejście przez drzwi
 * (pas szyby przy licu jest nieprzechodni poza drzwiami – fizyka chodzenia sprawdza punkty, krok < 0,4 m).
 */
export function shopZones(f: Front): { room: XZ[]; door: XZ[] } {
  const P = (x: number, d: number): XZ => [f.c[0] + f.u[0] * x - f.n[0] * d, f.c[1] + f.u[1] * x - f.n[1] * d];
  const hw = f.w / 2 - .25, dc = doorOffset(f), dw = SHOP_DOOR_W / 2;
  return { room: [P(-hw, .4), P(hw, .4), P(hw, SHOP_D - .15), P(-hw, SHOP_D - .15)], door: [P(dc - dw, -.3), P(dc + dw, -.3), P(dc + dw, .6), P(dc - dw, .6)] };
}
