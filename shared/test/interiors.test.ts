// Wnętrza budynków: szablony, plany na prawdziwych budynkach z OSM, dostępność wszystkich pomieszczeń
// fizyką chodzenia, determinizm (identyczne wnętrza u każdego), przeszukiwanie i napad na kasę.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { World } from '../src/world/world';
import { Terrain } from '../src/world/terrain';
import type { TileBuilding, TileData } from '../src/tiles/types';
import { layoutTemplate, TEMPLATES } from '../src/interiors/layout';
import { buildLevel, makePlan } from '../src/interiors/plan';
import { classify, windowSlots } from '../src/interiors/facade';
import { unreachable } from '../src/interiors/reach';
import { pip } from '../src/world/collision';
import { ringXZ, toWorld } from '../src/interiors/geom';
import { Simulation } from '../src/sim/sim';
import { NO_INPUT } from '../src/sim/types';
import { DOOR_OPEN as DOOR_OPEN_ } from '../src/interiors/interiors';
import { PURSUIT } from '../src/game/pursuit';
/** punkt 26: zgłoszenia docierają do policji z opóźnieniem – przesunięcie zegara zasad o s sekund */
const later = (sim: Simulation, s: number) => { const r = sim.rules!; r.step(.01, r.t + s); };

const ROOT = join(__dirname, '../..');
const tile = (city: string, x: number, y: number): TileData => JSON.parse(gunzipSync(readFileSync(join(ROOT, `client/public/tiles/${city}/${x}_${y}.json.gz`))).toString());
const terrain = (city: string) => { const b = gunzipSync(readFileSync(join(ROOT, `client/public/terrain/${city}.bin.gz`))); return Terrain.parse(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)); };
function worldAround(city: 'warszawa' | 'londyn' | 'wroclaw', tx: number, ty: number): World {
  const tiles: TileData[] = []; for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) { try { tiles.push(tile(city, tx + dx, ty + dy)); } catch { /* brak kafla */ } }
  return new World(city, { tiles, terrain: terrain(city) });
}
const center = (o: number[]) => { let x = 0, z = 0; for (let i = 0; i < o.length; i += 2) { x += o[i]; z += o[i + 1]; } return [x / (o.length / 2), z / (o.length / 2)]; };

describe('szablony wnętrz', () => {
  it('9 szablonów: wejście i każde pomieszczenie osiągalne drzwiami (wiele ziaren i rozmiarów)', () => {
    expect(Object.keys(TEMPLATES).length).toBe(11);
    const sizes: Record<string, [number, number][]> = {
      'pl-m2': [[11, 4], [10, 5]], 'pl-m3': [[11, 5.5], [12, 6]], 'pl-kamienica': [[13, 8], [15, 9.5]], 'uk-terraced': [[5, 10], [5.8, 12]],
      'uk-newbuild': [[6.5, 7], [7.5, 8.5]], 'uk-council': [[8, 7], [9, 8]], 'pl-maly': [[7, 9], [10, 11]], 'uk-conv': [[12, 16], [15, 18]], 'dyskont': [[30, 40], [40, 45]], 'pl-biuro': [[7, 7], [9, 8]], 'pl-hotel': [[4, 7], [4.6, 8]],
    };
    for (const [id, list] of Object.entries(sizes)) for (const [W, D] of list) for (let s = 0; s < 6; s++) {
      const t = TEMPLATES[id], lay = layoutTemplate(t, W, D, `test${s}`, .3, W - .3);
      expect(lay.entry, `${id} ${W}x${D} #${s}: wejście`).not.toBeNull();
      // graf drzwi (piętra łączą się przez schody)
      const key = (r: { id: string; floor: number }) => r.floor + ':' + r.id, adj = new Map<string, string[]>();
      const add = (a: string, b: string) => { adj.set(a, [...(adj.get(a) ?? []), b]); adj.set(b, [...(adj.get(b) ?? []), a]); };
      for (const d of lay.doors) add(d.A.startsWith('^') ? (d.floor - 1) + ':' + d.A.slice(1) : d.floor + ':' + d.A, d.floor + ':' + d.B);
      const seen = new Set([`0:${lay.entry!.room}`]), q = [...seen];
      while (q.length) for (const n of adj.get(q.pop()!) ?? []) if (!seen.has(n)) { seen.add(n); q.push(n); }
      for (const r of lay.rooms) expect(seen.has(key(r)), `${id} ${W}x${D} #${s}: ${key(r)}`).toBe(true);
    }
  });

  it('okna wnętrza = okna fasady (ta sama funkcja), parametry z typologii', () => {
    const t = tile('warszawa', 0, 0), b = t.b.find(q => classify(q, 'warszawa').typ === 'blok')!, c = classify(b, 'warszawa');
    expect(c.raise).toBe(1); expect(c.spacing).toBeGreaterThan(2.8);
    const s = windowSlots(12, c); expect(s.length).toBe(Math.floor((12 - .6) / c.spacing));
    expect(s[0][0]).toBeCloseTo(12 - s[s.length - 1][1], 5); // symetrycznie na ścianie
  });
});

describe('wnętrza na prawdziwych budynkach', () => {
  for (const [city, tx, ty] of [['warszawa', 0, 0], ['londyn', 0, 0]] as const) {
    it(`${city}: z ulicy dojście do każdego pomieszczenia parteru i dwóch pięter`, () => {
      const w = worldAround(city, tx, ty), t = [...w.tiles.values()].find(q => q.x === tx && q.y === ty)!;
      let tested = 0; const typs = new Set<string>();
      for (const b of t.b) {
        if (tested >= 14) break;
        const [cx, cz] = center(b.o);
        w.interiors.sync([{ x: cx, y: -99, z: cz }], 50);
        const lv = w.interiors.live.get(b.id); if (!lv) { w.interiors.sync([]); continue; }
        const p = lv.plan; tested++; typs.add(p.typ);
        w.interiors.sync([{ x: cx, y: p.f0, z: cz }], 0); w.interiors.sync([{ x: cx, y: p.f0 + p.H, z: cz }], 0);
        // drzwi zewnętrzne zaczynają się na ulicy (poza budynkiem)
        for (const e of p.ext) { const [x, z] = toWorld(p.frame, e.x, -e.tOut + .1); expect(pip(p.outer, x, z), `${b.id}: wejście poza obrysem`).toBe(false); }
        // drzwi: zamknięte blokują przejście; po otwarciu wszystkich dojście do każdego pomieszczenia
        const fl = [0, 1, 2].filter(k => k < p.levels), ds = [...w.interiors.liveDoors()].filter(q => q.plan === p);
        if (ds.some(q => q.d.ext)) {
          for (const { d } of ds) w.interiors.setDoor(d.id, 0);
          expect(unreachable(w, lv, fl).length, `${b.id}: zamknięte drzwi nie blokują`).toBeGreaterThan(0);
          const e = ds.find(q => q.d.ext); if (e) { const m = (e.d.a + e.d.b) / 2, [x, z] = toWorld(p.frame, m, -.5); expect(w.interiors.nearDoor(x, z, e.d.y0)?.d.id).toBe(e.d.id); }
        }
        for (const { d } of ds) w.interiors.setDoor(d.id, 1);
        expect(unreachable(w, lv, fl), `${p.typ} ${b.id}`).toEqual([]);
        w.interiors.sync([]);
      }
      expect(tested).toBeGreaterThanOrEqual(10);
      expect(typs.size).toBeGreaterThanOrEqual(2);
      expect(w.interiors.live.size).toBe(0); expect(w.regions.dyn.size).toBe(0); // po odejściu wszystko zwolnione
    }, 120_000);
  }

  it('determinizm: dwa niezależne światy (serwer, klient) składają identyczne piętro', () => {
    const t = tile('warszawa', 0, 0), w1 = new World('warszawa', { tiles: [t] }), w2 = new World('warszawa', { tiles: [tile('warszawa', 0, 0)] });
    let n = 0;
    for (const b of t.b) {
      const p1 = makePlan(b, t, w1); if (!p1) continue;
      const p2 = makePlan(b, [...w2.tiles.values()][0], w2)!;
      for (const k of [0, Math.min(2, p1.levels - 1)]) {
        const a = buildLevel(p1, k), c = buildLevel(p2, k);
        expect(JSON.stringify({ b: a.boxes, i: a.items, w: a.walks, d: a.doors })).toBe(JSON.stringify({ b: c.boxes, i: c.items, w: c.walks, d: c.doors }));
      }
      if (++n >= 8) break;
    }
    expect(n).toBe(8);
  });
});

describe('przeszukiwanie', () => {
  it('szafa daje łup raz (potem pusto), kasa w sklepie to napad: gwiazdki', () => {
    const w = worldAround('warszawa', -3, 1);
    const b = [...w.tiles.values()].flatMap(t => t.b).find(q => q.id === 238177212)!; // Al. Jerozolimskie 121/123, Żabka w parterze
    const [cx, cz] = center(b.o);
    const sim = new Simulation(w), p = sim.addPlayer('a'), wk = sim.entity(p.walker); sim.enableTraffic();
    Object.assign(wk, { x: cx, z: cz, y: -99 }); for (let i = 0; i < 5; i++) sim.syncInteriors();
    const lv = w.interiors.live.get(b.id)!; expect(lv).toBeTruthy();
    const items = [...lv.levels.get(0)!.level.items];
    const till = items.find(i => i.c === 'kasa')!, shelf = items.find(i => i.c && i.c !== 'kasa' && i.c !== 'polka' && i.c !== 'lodowka_sklep')!;
    expect(till).toBeTruthy(); expect(shelf).toBeTruthy();
    const stand = (it: typeof till) => { const [x, z] = toWorld(lv.plan.frame, (it.r.x0 + it.r.x1) / 2, it.r.y0 - .4); Object.assign(wk, { x, z, y: it.y }); };
    const ev = () => sim.rules!.events.splice(0).map(e => e.text);
    stand(shelf); sim.command(p.id, { type: 'enter' });
    const e1 = ev(); expect(e1.length).toBeGreaterThan(0); expect(e1[0]).toContain(shelf.n);
    sim.command(p.id, { type: 'enter' }); expect(ev()[0]).toContain('pusto');
    const m0 = p.money; stand(till); sim.command(p.id, { type: 'enter' });
    expect(p.money).toBeGreaterThan(m0); expect(p.wanted).toBe(0); later(sim, PURSUIT.alarm); later(sim, PURSUIT.starStep); expect(p.wanted).toBe(2);
    expect(ev().some(t => t.includes('Napad'))).toBe(true);
    sim.stepPlayer(p.id, NO_INPUT); sim.endStep();
  });
});

describe('przełącznik wnętrz', () => {
  it('wyłączenie zwalnia wnętrza, gracz z klatki wychodzi na ulicę i może chodzić; ponowne włączenie przywraca', () => {
    const w = worldAround('warszawa', -3, 1);
    const b = [...w.tiles.values()].flatMap(t => t.b).find(q => q.id === 238177212)!, [cx, cz] = center(b.o);
    const sim = new Simulation(w), p = sim.addPlayer('a'), wk = sim.entity(p.walker);
    Object.assign(wk, { x: cx, z: cz, y: -99 }); for (let i = 0; i < 5; i++) sim.syncInteriors();
    const lv = w.interiors.live.get(b.id)!, c = lv.plan.cores.find(q => !q.sealed)!;
    const [x, z] = toWorld(lv.plan.frame, (c.r.x0 + c.r.x1) / 2, c.r.y1 - 1 - (c.lift ? 1.7 : 0)), s = w.support(x, z, lv.plan.f0)!; // przed szybem windy
    Object.assign(wk, { x, z, y: s.h, reg: s.r!.id });
    sim.setInteriors(false);
    expect(w.interiors.live.size).toBe(0); expect(w.regions.dyn.size).toBe(0);
    expect(w.regions.get(wk.reg)?.info.b).toBeUndefined();
    sim.syncInteriors(); expect(w.interiors.live.size).toBe(0);
    const x0 = wk.x; for (let i = 0; i < 30; i++) sim.stepPlayer(p.id, { ...NO_INPUT, f: 1, yaw: 0 }); // idzie
    expect(Math.hypot(wk.x - x0, 0) + Math.abs(wk.z - z) > .5 || wk.x !== x0).toBe(true);
    sim.setInteriors(true); sim.syncInteriors(); expect(w.interiors.live.size).toBeGreaterThan(0);
  });
});

describe('drzwi', () => {
  it('domyślnie większość zamknięta, stan zmieniany i zapamiętany', async () => {
    const { doorOpenByDefault } = await import('../src/interiors/interiors');
    let open = 0; for (let i = 0; i < 2000; i++) if (doorOpenByDefault(`123/${i % 7}/${i}`)) open++;
    expect(open / 2000).toBeGreaterThan(.08); expect(open / 2000).toBeLessThan(.25);
    const w = new World('warszawa', { tiles: [tile('warszawa', 0, 0)] }), I = w.interiors, id = '1/0/0', c0 = I.doorCode(id), c1 = c0 ^ 1;
    expect(I.setDoor(id, c1)).toBe(true); expect(I.isOpen(id)).toBe(!(c0 & 1)); expect(I.doorStates()).toEqual([[id, c1]]);
    expect(I.setDoor(id, c1)).toBe(false);
    I.setDoor(id, c0); expect(I.doorStates()).toEqual([]);
  });
  it('drzwi na klucz: nie otwierają się, trzy kopniaki wyważają (bez zamka), przy świadku dają poszukiwanie', async () => {
    const { doorDefault, DOOR_LOCKED, DOOR_BROKEN, DOOR_OPEN } = await import('../src/interiors/interiors');
    let locked = 0; for (let i = 0; i < 2000; i++) if (doorDefault(`9/${i % 5}/${i}`) & DOOR_LOCKED) locked++;
    expect(locked / 2000).toBeGreaterThan(.2); expect(locked / 2000).toBeLessThan(.4);
    const w = worldAround('warszawa', -3, 1);
    const b = [...w.tiles.values()].flatMap(t => t.b).find(q => q.id === 238177212)!, [cx, cz] = center(b.o);
    const sim = new Simulation(w); sim.enableTraffic(); const p = sim.addPlayer('a'), wk = sim.entity(p.walker);
    Object.assign(wk, { x: cx, z: cz, y: -99 }); for (let i = 0; i < 5; i++) sim.syncInteriors();
    const lv = w.interiors.live.get(b.id)!, e = [...w.interiors.liveDoors()].find(q => q.plan === lv.plan && q.d.ext)!;
    const m = (e.d.a + e.d.b) / 2, [x, z] = toWorld(lv.plan.frame, m, e.d.at - .5); Object.assign(wk, { x, z, y: e.d.y0, reg: -1 });
    w.interiors.setDoor(e.d.id, DOOR_LOCKED);
    sim.command(p.id, { type: 'enter' }); expect(w.interiors.isOpen(e.d.id)).toBe(false);
    const sw = sim.addPlayer('swiadek'); Object.assign(sim.entity(sw.walker), { x: x + 5, z, y: e.d.y0 }); // świadek (punkt 25)
    sim.command(p.id, { type: 'kick' }); sim.command(p.id, { type: 'kick' }); expect(w.interiors.isOpen(e.d.id)).toBe(false);
    sim.command(p.id, { type: 'kick' }); expect(w.interiors.doorCode(e.d.id)).toBe(DOOR_OPEN | DOOR_BROKEN);
    later(sim, PURSUIT.call); expect(p.wanted).toBeGreaterThan(0);
    sim.command(p.id, { type: 'enter' }); expect(w.interiors.doorCode(e.d.id)).toBe(DOOR_BROKEN); // wyważone: da się przymknąć, bez zamka
    sim.command(p.id, { type: 'enter' }); expect(w.interiors.isOpen(e.d.id)).toBe(true);
  });
});

describe('taksówka', () => {
  it('zamówienie, dojazd, wsiadanie, kurs z opłatą i wysiadanie u celu', () => {
    const w = worldAround('warszawa', -3, 1), sim = new Simulation(w); sim.enableTraffic();
    const p = sim.addPlayer('a'), wk = sim.entity(p.walker); p.money = 500;
    // gracz na jezdni (punkt grafu)
    sim.stepTraffic(0, 12); const G = sim.traffic!.graph, e0 = G.edges.find(e => e.len > 60)!, q = { x: 0, z: 0, yaw: 0 }; G.pose(e0, e0.len / 2, 4, q);
    Object.assign(wk, { x: q.x, z: q.z, y: w.surfaceAt(q.x, q.z, 1e6), reg: -1 });
    const dest: [number, number] = [q.x + 900, q.z + 300];
    // miejsce pojawienia się taksówki jest losowane: przy pechu „brak taksówek” – gracz zamawia ponownie
    let msg = ''; for (let k = 0; k < 10 && !msg.includes('Taksówka zamówiona'); k++) msg = sim.command(p.id, { type: 'taxi', x: dest[0], z: dest[1] }) ?? '';
    expect(msg).toContain('Taksówka zamówiona');
    let info = sim.taxi!.info(p.id)!; expect(info.st).toBe('coming');
    for (let i = 0; i < 30 * 180 && sim.taxi!.info(p.id)?.st !== 'waiting'; i++) sim.stepTraffic(i / 30, 12);
    info = sim.taxi!.info(p.id)!; expect(info.st).toBe('waiting');
    const cab = sim.entity(info.id); Object.assign(wk, { x: cab.x + 2, z: cab.z }); // podejście do auta
    sim.command(p.id, { type: 'enter' }); expect(p.vehicle).toBe(info.id); expect(p.passenger).toBe(true);
    const m0 = p.money;
    // kurs bez przewijania: taksówka jedzie całą drogę ulicami (ok. 1 km)
    for (let i = 0; i < 30 * 400 && sim.taxi!.info(p.id); i++) { sim.stepTraffic(i / 30, 12); sim.endStep(); }
    expect(sim.taxi!.info(p.id)).toBeNull(); expect(p.vehicle).toBeNull();
    expect(p.money).toBeLessThan(m0); expect(Math.hypot(wk.x - dest[0], wk.z - dest[1])).toBeLessThan(60);
  });
});

describe('auta gracza i praca kierowcy', () => {
  it('salon, dziupla, praca kierowcy tylko legalnym autem: klient wsiada i płaci u celu', async () => {
    const { DZIUPLA } = await import('../src/game/cars');
    const w = worldAround('warszawa', -3, 1), sim = new Simulation(w); sim.enableTraffic();
    const p = sim.addPlayer('a'); p.money = 5000;
    sim.stepTraffic(0, 12); const G = sim.traffic!.graph, e0 = G.edges.find(e => e.len > 60)!, q = { x: 0, z: 0, yaw: 0 }; G.pose(e0, e0.len / 2, 2, q);
    Object.assign(sim.entity(p.walker), { x: q.x, z: q.z, y: w.surfaceAt(q.x, q.z, 1e6), reg: -1 });
    // auto bez papierów: praca niedostępna
    sim.command(p.id, { type: 'mode', mode: 'car', v: 0 }); const car = sim.entity(p.vehicle!);
    expect(car.legal).toBeUndefined(); expect(sim.command(p.id, { type: 'cab', on: true })).toContain('legalnego');
    // dziupla: za daleko, potem na miejscu
    expect(sim.command(p.id, { type: 'rereg' })).toContain('Podjedź');
    const d = DZIUPLA.warszawa, x0 = car.x, z0 = car.z; Object.assign(car, { x: d.x, z: d.z });
    const m0 = p.money; expect(sim.command(p.id, { type: 'rereg' })).toContain('przerejestrowane'); expect(car.legal).toBe(p.id); expect(p.money).toBeLessThan(m0);
    Object.assign(car, { x: x0, z: z0 });
    // salon: kupno innego modelu
    expect(sim.command(p.id, { type: 'buyCar', v: 1 })).toContain('Kupiono'); expect(p.owned).toContain(1);
    // praca kierowcy
    expect(sim.command(p.id, { type: 'cab', on: true })).toContain('Zaczynasz');
    let info = sim.cab!.info(p.id)!;
    for (let i = 0; i < 30 * 10 && info.st === 'search'; i++) { sim.stepTraffic(i / 30, 12); info = sim.cab!.info(p.id)!; }
    expect(info.st).toBe('pickup');
    Object.assign(car, { x: info.target![0], z: info.target![1], speed: 0 }); sim.stepTraffic(11, 12); info = sim.cab!.info(p.id)!;
    expect(info.st).toBe('ride');
    const m1 = p.money; Object.assign(car, { x: info.target![0], z: info.target![1], speed: 0 }); sim.stepTraffic(12, 12);
    info = sim.cab!.info(p.id)!; expect(info.rides).toBe(1); expect(p.money).toBeGreaterThan(m1);
    // wyjście z auta kończy pracę
    sim.command(p.id, { type: 'mode', mode: 'walk' }); sim.stepTraffic(13, 12); expect(sim.cab!.info(p.id)).toBeNull();
  });
});

describe('skrzyżowania', () => {
  it('kilka węzłów OSM = jedno skrzyżowanie: jedna sygnalizacja, łączniki wewnątrz bez świateł', () => {
    const w = worldAround('wroclaw', 1, -2), sim = new Simulation(w); sim.enableTraffic(); sim.stepTraffic(0, 12);
    const T = sim.traffic!, G = T.graph, Js = new Map<number, import('../src/tiles/types').TileJunction>();
    for (const t of w.tiles.values()) for (const J of t.jx ?? []) Js.set(J.id, J);
    expect(Js.size).toBeGreaterThan(10);
    const multi = [...Js.values()].find(J => J.k === 'sig' && J.n.length > 1);
    if (multi) {
      // wszystkie węzły skrzyżowania: ta sama faza dla tego samego kierunku
      for (const tt of [0, 13, 29, 41]) { const ph = new Set(multi.n.map(n => T.light(n, -multi.ax + Math.PI / 2, tt))); expect(ph.size).toBe(1); }
      // krawędzie wewnątrz skrzyżowania nie mają świateł
      for (const e of G.edges) if (multi.n.includes(e.from) && multi.n.includes(e.to)) expect(e.sig).toBe(false);
    }
  });
});

describe('giełda samochodowa', () => {
  it('20 ogłoszeń, takie same dla tego samego ziarna (klient = serwer), inne o innej porze', async () => {
    const { listings, marketSeed } = await import('../src/game/market');
    const stops: [string, number, number][] = Array.from({ length: 50 }, (_, i) => [`Przystanek ${i}`, i * 40, -i * 30]);
    const a = listings('wroclaw', marketSeed('2026-11-25', 13 * 3600), stops), b = listings('wroclaw', marketSeed('2026-11-25', 14 * 3600), stops), c = listings('wroclaw', marketSeed('2026-11-25', 19 * 3600), stops);
    expect(a.length).toBe(20); expect(b).toEqual(a); expect(c).not.toEqual(a);
    for (const q of a) { expect(q.title.startsWith('Sprzedam ')).toBe(true); expect(q.price).toBeGreaterThan(0); }
    expect(new Set(a.map(q => q.v)).size).toBeGreaterThan(4);
  });
});

describe('sklepy i ekspedient', () => {
  it('rodzaj sklepu, godziny otwarcia (także po północy) i towary', async () => {
    const { shopKind, isOpen } = await import('../src/game/shops');
    const z = shopKind({ id: 1, c: 'shop', t: 'convenience', x: 0, z: 0 }), bar = shopKind({ id: 2, c: 'amenity', t: 'pub', x: 0, z: 0 });
    expect(z.items.length).toBeGreaterThan(3); expect(isOpen(z, 12)).toBe(true); expect(isOpen(z, 3)).toBe(false);
    expect(isOpen(bar, 1)).toBe(true); expect(isOpen(bar, 9)).toBe(false); expect(bar.items.some(i => i.n === 'Piwo')).toBe(true);
  });
});

describe('nawigacja (GPS)', () => {
  it('trasa ulicami do celu, pozostała odległość, dotarcie kończy nawigację', async () => {
    const { Navigator } = await import('../src/game/nav');
    const w = worldAround('warszawa', -3, 1), sim = new Simulation(w); sim.enableTraffic(); sim.stepTraffic(0, 12);
    const G = sim.traffic!.graph, e0 = G.edges.find(e => e.len > 60)!, q = { x: 0, z: 0, yaw: 0 }; G.pose(e0, 5, 0, q);
    const far = G.edges.filter(e => Math.hypot(e.pts[0][0] - q.x, e.pts[0][1] - q.z) > 400)[0]; expect(far).toBeTruthy();
    const goal = far.pts[0], n = new Navigator(); n.set(goal[0], goal[1], 'cel');
    n.update(w, q.x, q.z, false, 0);
    expect(n.route.length).toBeGreaterThan(3); expect(n.dist).toBeGreaterThanOrEqual(Math.hypot(goal[0] - q.x, goal[1] - q.z) - 1);
    expect(n.aheadPoint(q.x, q.z)).not.toBeNull();
    n.update(w, goal[0] + 3, goal[1], false, 0); expect(n.target).toBeNull(); expect(n.arrived?.label).toBe('cel');
  });
});

describe('skok, przedmioty i plecak', () => {
  it('skok unosi pieszego i opada; podniesienie do plecaka, pojemność, wyrzucenie', async () => {
    const { BACKPACK, invCount } = await import('../src/game/loot');
    const w = worldAround('warszawa', -3, 1), sim = new Simulation(w); sim.enableTraffic(); sim.stepTraffic(0, 12);
    const p = sim.addPlayer('a'), wk = sim.entity(p.walker), G = sim.traffic!.graph, e0 = G.edges.find(e => e.len > 60)!, q = { x: 0, z: 0, yaw: 0 }; G.pose(e0, e0.len / 2, 4, q);
    Object.assign(wk, { x: q.x, z: q.z, y: w.surfaceAt(q.x, q.z, 1e6), reg: -1 });
    const y0 = wk.y; let top = y0;
    sim.stepPlayer(p.id, { f: 0, s: 0, run: false, brake: true, lift: 0, yaw: 0, pitch: 0 });
    for (let i = 0; i < 60; i++) { sim.stepPlayer(p.id, { f: 0, s: 0, run: false, brake: false, lift: 0, yaw: 0, pitch: 0 }); top = Math.max(top, wk.y); }
    expect(top - y0).toBeGreaterThan(.6); expect(top - y0).toBeLessThan(1.3); expect(Math.abs(wk.y - y0)).toBeLessThan(.05);
    // przedmiot pod nogami: podniesienie
    sim.loot.step(3, [{ x: wk.x, z: wk.z }]); expect(sim.loot.items.size).toBe(0); // bez losowych przedmiotów na ulicach
    const it = sim.loot.drop('Portfel', wk.x + .5, wk.y, wk.z);
    expect(sim.command(p.id, { type: 'pickup' })).toContain('Podniesiono'); expect(p.inv?.Portfel).toBe(1); expect(sim.loot.items.has(it.id)).toBe(false);
    // pełny plecak
    p.inv = { Klucze: BACKPACK }; sim.loot.drop('Zegarek', wk.x, wk.y, wk.z);
    expect(sim.command(p.id, { type: 'pickup' })).toContain('pełny'); expect(invCount(p.inv)).toBe(BACKPACK);
    // wyrzucenie
    expect(sim.command(p.id, { type: 'drop', n: 'Klucze' })).toContain('Wyrzucono'); expect(p.inv.Klucze).toBe(BACKPACK - 1);
  });
});

describe('przepisy ruchu', () => {
  it('fotoradar: mandat za wyraźne przekroczenie; czerwone przy kamerze: mandat, kradzione auto: gwiazdka', async () => {
    const { TrafficRules, limitKmh } = await import('../src/game/trafficRules');
    const w = worldAround('warszawa', -3, 1), sim = new Simulation(w); sim.enableTraffic(); sim.stepTraffic(0, 12);
    const G = sim.traffic!.graph, p = sim.addPlayer('a'); p.money = 5000;
    const fines: number[] = [], crimes: string[] = []; let red = 2;
    const R = new TrafficRules({ graph: () => G, light: () => red, fine: (_p, a) => { fines.push(a); }, crime: (_p, _n, t) => { crimes.push(t); }, notify: () => {} });
    const hashOk = (e: import('../src/traffic/graph').Edge) => { let h = (e.from * 31 + e.to) | 0; h = Math.imul(h ^ (h >>> 16), 0x45d9f3b); h = Math.imul(h ^ (h >>> 16), 0x45d9f3b); return ((h ^ (h >>> 16)) >>> 0) % 5 === 0; };
    const cam = G.edges.find(e => ['primary', 'secondary', 'tertiary'].includes(e.cls) && e.len > 80 && hashOk(e) && !e.sig);
    expect(cam).toBeTruthy();
    const q = { x: 0, z: 0, yaw: 0 }; G.pose(cam!, 20, 0, q);
    const car = { ...sim.entity(p.walker), kind: 'car' as const, x: q.x, z: q.z, yaw: q.yaw, speed: (limitKmh(cam!) * 1.6) / 3.6, legal: p.id };
    for (let i = 0; i < 60; i++) R.step(1 / 30, 0, [{ p, car }]);
    expect(R.limit(p.id)).toBe(limitKmh(cam!)); expect(fines.length).toBe(1);
    // czerwone: przejazd przez linię zatrzymania na krawędzi ze światłami, kamera na węźle
    const nodeHash = (n: number) => { let h = n | 0; h = Math.imul(h ^ (h >>> 16), 0x45d9f3b); h = Math.imul(h ^ (h >>> 16), 0x45d9f3b); return ((h ^ (h >>> 16)) >>> 0) % 2 === 0; };
    const sig = G.edges.find(e => e.sig && e.len > 30 && nodeHash(e.to));
    if (sig) {
      for (const legal of [p.id, undefined]) {
        const R2 = new TrafficRules({ graph: () => G, light: () => red, fine: (_p, a) => { fines.push(a); }, crime: (_p, _n, t) => { crimes.push(t); }, notify: () => {} });
        const f0 = fines.length, c0 = crimes.length;
        for (const s of [sig.len - 6, sig.len - 1.5]) { G.pose(sig, s, 0, q); const c2 = { ...car, x: q.x, z: q.z, yaw: q.yaw, speed: 8, legal }; R2.step(1 / 30, 0, [{ p, car: c2 }]); }
        if (legal) expect(fines.length).toBe(f0 + 1); else expect(crimes.length).toBe(c0 + 1);
      }
    }
  });
});

describe('kluby w piwnicach', () => {
  it('kamienice przy Rynku: wejście z ulicy, zejście po schodach do sali pod parterem (oba warianty schodów), bar z kasą', () => {
    const w = worldAround('wroclaw', 0, 0), tiles = [...w.tiles.values()];
    void tiles; const plans = w.interiors.clubs(0, 0, 1500, 10000).map(q => q.plan); // te same budynki co w grze (neony)
    expect(plans.length).toBeGreaterThan(8);
    const kinds = new Set(plans.map(p => p!.club!.flight.axis)); expect(kinds.size).toBe(2);
    const sim = new Simulation(w), pl = sim.addPlayer('a'), wk = sim.entity(pl.walker);
    for (const p of [...plans.filter(q => q!.club!.flight.axis === 'y').slice(0, 4), ...plans.filter(q => q!.club!.flight.axis === 'x').slice(0, 4)]) {
      const c = p!.club!, e = p!.ext[c.ext], f = p!.frame;
      expect(c.yB + c.hh).toBeLessThan(Math.min(e.g, p!.base) - .3); // sala w całości pod ziemią
      Object.assign(wk, { x: e.c[0], z: e.c[1], y: e.g }); for (let i = 0; i < 200 && !w.interiors.live.get(p!.id)?.levels.has(0); i++) sim.syncInteriors();
      const L = w.interiors.live.get(p!.id)!.levels.get(0)!.level;
      expect(L.items.some(it => it.c === 'kasa_bar' && it.y === c.yB)).toBe(true);
      for (const d of L.doors) if (d.ext) w.interiors.setDoor(d.id, DOOR_OPEN_);
      // ścieżka: ulica → drzwi → podest → bieg → (podest dolny) → przejście → środek sali; podłoże ciągłe, bez skoków wysokości
      const fl = c.flight.r, pts: [number, number][] = [[e.x, -e.tOut - .5], [e.x, (c.land.y0 + c.land.y1) / 2]];
      if (c.flight.axis === 'y') pts.push([e.x, fl.y1 + .6]);
      else { const bm = (c.bottom!.x0 + c.bottom!.x1) / 2; pts.push([bm, (fl.y0 + fl.y1) / 2], [bm, fl.y1 + .6]); }
      pts.push([(c.open.a + c.open.b) / 2, c.hall.y0 + .8]); // za przejściem (strefa wolna od mebli)
      let y = e.g, on = false;
      for (let i = 0; i + 1 < pts.length; i++) {
        const [a, b] = [pts[i], pts[i + 1]], n = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / .15);
        for (let k = 0; k <= n; k++) {
          const [x, z] = toWorld(f, a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n), s = w.support(x, z, y);
          if (!on && !s) continue; on = true; // ulica: chodzenie po gruncie (bez regionu)
          expect(s, `${c.name}: brak podłoża ${i}/${k}`).not.toBeNull(); expect(Math.abs(s!.h - y), `${c.name}: skok ${i}/${k}`).toBeLessThan(.45); y = s!.h;
        }
      }
      expect(y).toBeCloseTo(c.yB, 1);
    }
    // prawdziwy spacer (zejście w głąb): otwarte drzwi, prosto do sali
    const p = plans.find(q => q!.club!.flight.axis === 'y')!, c = p.club!, e = p.ext[c.ext], f = p.frame;
    const [sx, sz] = toWorld(f, e.x, -e.tOut - .3), yaw = Math.atan2(f.uz, -f.ux);
    Object.assign(wk, { x: sx, z: sz, y: e.g, yaw, reg: -1 }); for (let i = 0; i < 200 && !w.interiors.live.get(p.id)?.levels.has(0); i++) sim.syncInteriors();
    const d = w.interiors.live.get(p.id)!.levels.get(0)!.level.doors.find(q => q.ext && Math.abs((q.a + q.b) / 2 - e.x) < .1)!;
    w.interiors.setDoor(d.id, DOOR_OPEN_);
    for (let i = 0; i < 900 && wk.y > c.yB + .05; i++) sim.stepPlayer(pl.id, { ...NO_INPUT, f: 1, yaw });
    expect(wk.y).toBeCloseTo(c.yB, 1);
    expect(w.regions.get(wk.reg)?.info.nm).toContain(c.name);
  });
});

describe('sklep na parterze', () => {
  it('kamienica z witryną albo sklepem: parter bez mieszkań, mieszkania od 1. piętra; bez sklepu mieszkania na parterze zostają', () => {
    const w = worldAround('wroclaw', 0, 0); let withShop = 0, without = 0;
    for (const t of w.tiles.values()) {
      const fr = new Set((w.fronts.get(`${t.x}_${t.y}`) ?? []).map(f => f.p.b));
      for (const b of t.b) {
        if (b.part || classify(b, t.city).typ !== 'kamienica') continue;
        const p = makePlan(b, t, w); if (!p || p.club) continue;
        const flats = p.units.filter(u => !u.ext), shop = fr.has(b.id) || t.poi.some(q => q.b === b.id && q.c === 'shop' && ['convenience', 'supermarket', 'discount'].includes(q.t));
        if (shop) { withShop++; expect(flats.some(u => u.floor0 === 0), `${b.id}: mieszkanie na parterze`).toBe(false); if (p.levels > 1 && p.cores.some(c => !c.sealed)) expect(flats.some(u => u.floor0 === 1)).toBe(true); }
        else if (flats.some(u => u.floor0 === 0)) without++;
      }
    }
    expect(withShop).toBeGreaterThan(20); expect(without).toBeGreaterThan(10);
  });
});

describe('drzwi sklepów (punkt 34)', () => {
  it('zamknięte drzwi blokują wejście, E otwiera; sklep zamknięty – zatrzaśnięte, 3 kopniaki wyważają (alarm: 2 gwiazdki, bez alarmu i świadków: 0)', async () => {
    const { shopDoorPos, shopDoorId, shopAlarm } = await import('../src/game/shopfronts');
    const w = worldAround('wroclaw', 0, 0), sim = new Simulation(w); sim.enableTraffic();
    const fronts = [...w.fronts.values()].flat();
    expect(fronts.length).toBeGreaterThan(20);
    const tryFront = (alarm: boolean) => fronts.find(f => shopAlarm(f.p.id) === alarm && !w.blocked(shopDoorPos(f)[0] + f.n[0] * 1.2, shopDoorPos(f)[1] + f.n[1] * 1.2))!;
    for (const alarm of [true, false]) {
      const f = tryFront(alarm); expect(f).toBeTruthy();
      const p = sim.addPlayer('g' + alarm), wk = sim.entity(p.walker), [dx, dz] = shopDoorPos(f), id = shopDoorId(f.p.id);
      const inX = dx - f.n[0] * .3, inZ = dz - f.n[1] * .3; // w progu drzwi (po stronie sklepu)
      expect(w.blocked(inX, inZ)).toBe(true); // zamknięte: nie da się wejść przez witrynę
      Object.assign(wk, { x: dx + f.n[0] * 1, z: dz + f.n[1] * 1, y: f.base, reg: -1 });
      (sim as unknown as { shopClosed: () => boolean }).shopClosed = () => false;
      sim.command(p.id, { type: 'enter' }); expect(w.interiors.isOpen(id)).toBe(true); expect(w.blocked(inX, inZ)).toBe(false);
      sim.command(p.id, { type: 'enter' }); expect(w.interiors.isOpen(id)).toBe(false);
      (sim as unknown as { shopClosed: () => boolean }).shopClosed = () => true; // poza godzinami otwarcia
      const ev = () => sim.rules!.events.splice(0).map(e => e.text);
      ev(); sim.command(p.id, { type: 'enter' }); expect(w.interiors.isOpen(id)).toBe(false); expect(ev().some(t => t.includes('zamknięte'))).toBe(true);
      for (let k = 0; k < 3; k++) sim.command(p.id, { type: 'kick' });
      expect(w.interiors.isOpen(id)).toBe(true); later(sim, PURSUIT.alarm); later(sim, PURSUIT.starStep); expect(p.wanted).toBe(alarm ? 2 : 0); // bez alarmu i bez świadków (punkt 25) – bez policji
      expect(ev().some(t => t.includes(alarm ? 'alarm' : 'nikt nie słyszał'))).toBe(true);
    }
  });
});

describe('windy i nowe budynki (punkt 23)', () => {
  it('blok od 5 kondygnacji ma windę: z parteru na wybrane piętro, przed drzwiami windy na podeście', () => {
    const w = worldAround('wroclaw', 0, 0), sim = new Simulation(w), p = sim.addPlayer('a'), wk = sim.entity(p.walker);
    let found: { b: TileBuilding; t: TileData } | null = null;
    for (const t of w.tiles.values()) { for (const b of t.b) { const c = classify(b, t.city); if (!b.part && c.typ === 'blok' && c.levels >= 6) { const pl = makePlan(b, t, w); if (pl?.cores.some(q => q.lift && q.street)) { found = { b, t }; break; } } } if (found) break; }
    expect(found).toBeTruthy();
    const [cx, cz] = center(found!.b.o); Object.assign(wk, { x: cx, z: cz, y: -99 }); for (let i = 0; i < 60 && !w.interiors.live.get(found!.b.id)?.levels.has(0); i++) sim.syncInteriors();
    const lv = w.interiors.live.get(found!.b.id)!, pl = lv.plan, co = pl.cores.find(q => q.lift && q.street)!;
    const [lx, lz] = toWorld(pl.frame, (co.r.x0 + co.r.x1) / 2, co.r.y1 - 1.7 - .45);
    const s0 = w.support(lx, lz, pl.f0)!; expect(s0).toBeTruthy(); // przed windą na parterze da się stanąć
    Object.assign(wk, { x: lx, z: lz, y: s0.h, reg: s0.r!.id });
    expect(w.interiors.nearLift(wk.x, wk.z, wk.y)?.floor).toBe(0);
    // punkt 36: kabina stoi na parterze – wejście, jazda na 4. piętro (gracz jedzie z kabiną, bez skoku), wyjście na podest
    const id = pl.id + '/' + pl.cores.indexOf(co), F = (k: number) => pl.f0 + k * pl.H;
    sim.command(p.id, { type: 'lift', floor: 4 }); expect(p.inLift).toBe(id);
    let t = 0, prev = wk.y, maxStep = 0, loaded2 = false;
    while (t < 30 && !(w.interiors.liftState(pl, pl.cores.indexOf(co)).st === 1 && Math.abs(wk.y - F(4)) < .01)) {
      sim.endStep(); t += 1 / 30; maxStep = Math.max(maxStep, Math.abs(wk.y - prev)); prev = wk.y;
      if (Math.abs(wk.y - F(2)) < 1) loaded2 ||= lv.levels.has(2) && lv.levels.has(3);
    }
    expect(wk.y).toBeCloseTo(F(4), 2); expect(maxStep).toBeLessThan(.06); // 1,5 m/s – płynnie
    expect(t).toBeGreaterThan(4 * pl.H / 1.5); expect(t).toBeLessThan(4 * pl.H / 1.5 + 3);
    expect(loaded2).toBe(true); // piętra wczytywane w trakcie jazdy
    expect(sim.command(p.id, { type: 'enter' })).toBeUndefined(); expect(p.inLift).toBeNull();
    expect(w.regions.get(wk.reg)?.info.nm).toContain('piętro 4'); expect(w.interiors.nearLift(wk.x, wk.z, wk.y)?.floor).toBe(4);
    // ktoś zjeżdża na parter… (kabina odjeżdża), gracz na 4. piętrze wzywa windę: kabina przyjeżdża i otwiera drzwi
    for (let i = 0; i < 30 * 6; i++) sim.endStep(); // drzwi się zamykają
    (sim as unknown as { liftCall(id: string, k: number): void }).liftCall(id, 0);
    for (let i = 0; i < 30 * 16; i++) sim.endStep(); expect(w.interiors.liftState(pl, pl.cores.indexOf(co))).toMatchObject({ st: 0 }); expect(w.interiors.liftState(pl, pl.cores.indexOf(co)).y).toBeCloseTo(F(0), 2);
    expect(sim.command(p.id, { type: 'lift', floor: 4 })).toContain('Winda jedzie');
    t = 0; while (t < 30 && w.interiors.liftState(pl, pl.cores.indexOf(co)).st !== 1) { sim.endStep(); t += 1 / 30; }
    expect(w.interiors.liftState(pl, pl.cores.indexOf(co)).y).toBeCloseTo(F(4), 2);
    sim.command(p.id, { type: 'lift', floor: 0 }); expect(p.inLift).toBe(id);
    expect(sim.command(p.id, { type: 'enter' })).toBeUndefined(); // drzwi jeszcze otwarte: można się rozmyślić
    sim.command(p.id, { type: 'lift', floor: 0 }); for (let i = 0; i < 60; i++) sim.endStep();
    expect(sim.command(p.id, { type: 'enter' })).toContain('Winda jedzie'); // w biegu nie wysiądzie
    for (let i = 0; i < 30 * 12; i++) sim.endStep(); expect(wk.y).toBeCloseTo(F(0), 2);
  });

  it('biura i hotele mają wnętrza (budynek korytarzowy z lokalami „Biuro” / pokojami hotelowymi)', () => {
    const w = worldAround('wroclaw', 0, 0); const uses = new Set<string>();
    for (const t of w.tiles.values()) for (const b of t.b) { const c = classify(b, t.city); if (b.part || !c.use) continue; const pl = makePlan(b, t, w); if (pl?.units.length) uses.add(pl.units[0].tpl.id); }
    expect(uses.has('pl-biuro')).toBe(true); expect(uses.has('pl-hotel')).toBe(true);
  });
});

describe('domofon (punkt 24)', () => {
  it('pora dnia i wymówka decydują o odpowiedzi', async () => {
    const { intercomAnswer, answerChance } = await import('../src/game/intercom');
    expect(answerChance(19)).toBeGreaterThan(answerChance(11)); expect(answerChance(3)).toBeLessThan(answerChance(11));
    expect(intercomAnswer(12, 0, .99, 0).answered).toBe(false);                 // nikogo w domu
    expect(intercomAnswer(12, 0, 0, .5).opens).toBe(true);                      // listonosz w dzień
    expect(intercomAnswer(23, 0, 0, .5).opens).toBe(false);                     // listonosz w nocy – nie
    expect(intercomAnswer(12, 2, 0, .5).opens).toBe(false);                     // „mamo, to ja” zwykle nie działa
    expect(intercomAnswer(3, 1, 0, .1).reply).toContain('nocy');                // w nocy lokator wściekły
  });
  it('przy zamkniętej klatce: lista mieszkań, dzwonek, lokator otwiera drzwi (bez wyważania)', async () => {
    const { vi } = await import('vitest');
    const { intercomUnits } = await import('../src/interiors/plan');
    const { DOOR_LOCKED, DOOR_OPEN } = await import('../src/interiors/interiors');
    const w = worldAround('warszawa', -3, 1);
    const b = [...w.tiles.values()].flatMap(t => t.b).find(q => q.id === 238177212)!, [cx, cz] = center(b.o);
    const sim = new Simulation(w); sim.enableTraffic(); const p = sim.addPlayer('a'), wk = sim.entity(p.walker);
    Object.assign(wk, { x: cx, z: cz, y: -99 }); for (let i = 0; i < 5; i++) sim.syncInteriors();
    const lv = w.interiors.live.get(b.id)!, e = [...w.interiors.liveDoors()].find(q => q.plan === lv.plan && q.d.ext && intercomUnits(q.plan, q.d))!;
    expect(e).toBeTruthy();
    const list = intercomUnits(e.plan, e.d)!; expect(list.length).toBeGreaterThan(1);
    expect(list.every(u => /^\d+$/.test(u.nr))).toBe(true);
    const m = (e.d.a + e.d.b) / 2, [x, z] = toWorld(lv.plan.frame, m, e.d.at - .5); Object.assign(wk, { x, z, y: e.d.y0, reg: -1 });
    w.interiors.setDoor(e.d.id, DOOR_LOCKED);
    const ev = () => sim.rules!.events.splice(0).map(q => q.text);
    expect(sim.command(p.id, { type: 'intercom', unit: 9999, line: 0 })).toContain('Nie ma');
    const r = vi.spyOn(Math, 'random');
    r.mockReturnValue(.99); sim.command(p.id, { type: 'intercom', unit: list[0].idx, line: 0 });
    expect(ev().some(t => t.includes('Nikt nie odbiera'))).toBe(true); expect(w.interiors.isOpen(e.d.id)).toBe(false);
    r.mockReturnValue(.01); sim.command(p.id, { type: 'intercom', unit: list[1].idx, line: 0 }); // 12:00, listonosz
    expect(ev().some(t => t.includes('bzzz'))).toBe(true);
    expect(w.interiors.doorCode(e.d.id)).toBe(DOOR_LOCKED | DOOR_OPEN); expect(p.wanted ?? 0).toBe(0);
    r.mockRestore();
    expect(sim.command(p.id, { type: 'intercom', unit: list[1].idx, line: 0 })).toContain('nie są zamknięte');
  });
});
