// Punkt 40 (pierwszy etap): uprawa i laboratorium tylko w budynku, czas produkcji, zbiór, sprzedaż przechodniowi
// (cena wg dzielnicy i popytu, odmowa, policja obok), hurt u Wąskiego, ryzyko (nalot, wybuch), towar nielegalny.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { World } from '../src/world/world';
import type { TileData } from '../src/tiles/types';
import { toWorld } from '../src/interiors/geom';
import { Simulation } from '../src/sim/sim';
import { SIM_DT } from '../src/sim/loop';
import { BLACK_MARKET } from '../src/game/combat';
import { BACKPACK, invCount } from '../src/game/loot';
import { ILLEGAL } from '../src/game/underworld';
import { DEMAND, DRUG, PRODUCTS, RISK, SITES, StreetMarket, districtMul, riskHit, type DrugSite } from '../src/game/drugs';

const ROOT = join(__dirname, '../..');
const tile = (x: number, y: number): TileData => JSON.parse(gunzipSync(readFileSync(join(ROOT, `client/public/tiles/warszawa/${x}_${y}.json.gz`))).toString());
let W: World | null = null;
function world(): World {
  if (W) return W;
  const tiles: TileData[] = []; for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) { try { tiles.push(tile(-3 + dx, 1 + dy)); } catch { /* brak */ } }
  return W = new World('warszawa', { tiles });
}
const center = (o: number[]) => { let x = 0, z = 0; for (let i = 0; i < o.length; i += 2) { x += o[i]; z += o[i + 1]; } return [x / (o.length / 2), z / (o.length / 2)]; };

/** Gracz w środku budynku (parter, przy regale) i drugi na ulicy obok. */
function setup() {
  const w = world(), b = [...w.tiles.values()].flatMap(t => t.b).find(q => q.id === 238177212)!, [cx, cz] = center(b.o);
  const sim = new Simulation(w); sim.enableTraffic(); const p = sim.addPlayer('a'), wk = sim.entity(p.walker);
  Object.assign(wk, { x: cx, z: cz, y: -99 }); for (let i = 0; i < 5; i++) sim.syncInteriors();
  const lv = w.interiors.live.get(b.id)!, it = [...lv.levels.get(0)!.level.items].find(i => i.c && i.c !== 'kasa')!;
  const [x, z] = toWorld(lv.plan.frame, (it.r.x0 + it.r.x1) / 2, it.r.y0 - .4); Object.assign(wk, { x, z, y: it.y, reg: -1 });
  const inside = { x, z, y: it.y };
  const ev = () => sim.rules!.events.splice(0).map(e => e.text);
  const cmd = (c: Record<string, unknown>) => sim.command(p.id, { type: 'drug', ...c } as never);
  /** przesunięcie czasu symulacji o sec s (tylko krok świata – bez ruchu graczy) */
  const later = (sec: number) => { for (let i = 0; i < sec / SIM_DT; i++) sim.endStep(); };
  return { w, sim, p, wk, inside, ev, cmd, later, b };
}

describe('towar: dane i ceny', () => {
  it('sprzęt i surowce na czarnym rynku, towar nielegalny, porcje zajmują jedno miejsce w plecaku', () => {
    for (const d of Object.values(SITES)) { expect(BLACK_MARKET.some(q => q.n === d.kit)).toBe(true); expect(BLACK_MARKET.some(q => q.n === d.feed)).toBe(true); expect(ILLEGAL.has(d.product)).toBe(true); expect(ILLEGAL.has(d.feed)).toBe(true); }
    expect(invCount({ Marihuana: 30, Amfetamina: 5, Chleb: 2 })).toBe(4);
  });
  it('śródmieście drożej niż obrzeża; popyt spada po sprzedaży i wraca z czasem', () => {
    expect(districtMul(500)).toBeGreaterThan(districtMul(3000)); expect(districtMul(3000)).toBeGreaterThan(districtMul(8000));
    const m = new StreetMarket(), p0 = m.price('Amfetamina', 100, 100, 0, 0, 0);
    expect(p0).toBe(Math.round(PRODUCTS.Amfetamina.price * districtMul(Math.hypot(100, 100))));
    m.sold(100, 100, 0); m.sold(100, 100, 0); expect(m.price('Amfetamina', 100, 100, 0, 0, 0)).toBeLessThan(p0);
    expect(m.price('Amfetamina', 100 + DEMAND.cell * 2, 100, 0, 0, 0)).toBeGreaterThan(m.price('Amfetamina', 100, 100, 0, 0, 0) - 1); // inny kwadrat – pełny popyt
    expect(m.price('Amfetamina', 100, 100, 3600, 0, 0)).toBe(p0);
    for (let i = 0; i < 20; i++) m.sold(100, 100, 0); expect(m.price('Amfetamina', 100, 100, 0, 0, 0)).toBe(Math.round(p0 * DEMAND.min));
  });
  it('ryzyko z ziarnem: ten sam wynik za każdym razem, częstość bliska założonej', () => {
    const s: DrugSite = { id: 1, k: 'lab', x: 0, y: 0, z: 0, b: 1, t0: 5 };
    expect(riskHit(1, s, 3)).toBe(riskHit(1, s, 3));
    let n = 0; for (let i = 0; i < 4000; i++) if (riskHit(i, s, 1)) n++;
    expect(n / 4000).toBeGreaterThan(SITES.lab.risk * .6); expect(n / 4000).toBeLessThan(SITES.lab.risk * 1.5);
  });
});

describe('produkcja w budynku', () => {
  it('odmowy: bez sprzętu, bez surowca, na ulicy; potem uprawa, czas, zbiór, ponowny start', () => {
    const { sim, p, wk, inside, cmd, later, b } = setup();
    expect(sim.world.support(inside.x, inside.z, inside.y)?.r?.info.b).toBe(b.id);
    expect(cmd({ a: 'set', k: 'grow' })).toMatch(/Brak surowca/);
    p.inv = { 'Nasiona konopi': 2 }; expect(cmd({ a: 'set', k: 'grow' })).toMatch(/Potrzebujesz: Namiot/);
    p.inv['Namiot do uprawy'] = 1;
    const [ox, oz] = [wk.x, wk.z]; Object.assign(wk, { x: b.o[0] + 30, z: b.o[1] + 30, y: sim.world.surfaceAt(b.o[0] + 30, b.o[1] + 30, 1e6) }); // na zewnątrz
    if (sim.world.support(wk.x, wk.z, wk.y)?.r?.info.b == null) expect(cmd({ a: 'set', k: 'grow' })).toMatch(/tylko w budynku/);
    Object.assign(wk, { x: ox, z: oz, y: inside.y });
    expect(cmd({ a: 'set', k: 'grow' })).toMatch(/rozstawione/);
    expect(p.labs).toHaveLength(1); expect(p.inv['Namiot do uprawy']).toBeUndefined(); expect(p.inv['Nasiona konopi']).toBe(1);
    expect(cmd({ a: 'set', k: 'grow' })).toMatch(/już pracuje/);
    expect(cmd({ a: 'take' })).toMatch(/jeszcze \d+ min/);
    const s = p.labs![0]; s.id = 999; // ziarno ryzyka nie ma tu znaczenia – sprawdzamy sam czas: wyłączamy ryzyko
    const risk = SITES.grow.risk; SITES.grow.risk = 0;
    try { later(SITES.grow.time + 1); } finally { SITES.grow.risk = risk; }
    expect(cmd({ a: 'take' })).toMatch(/Zebrano: Marihuana ×10/); expect(p.inv.Marihuana).toBe(SITES.grow.yield);
    expect(cmd({ a: 'take' })).toMatch(/stoi puste/);
    expect(cmd({ a: 'set', k: 'grow' })).toMatch(/start/); expect(p.inv['Nasiona konopi']).toBeUndefined();
  });
  it('laboratorium: wybuch rani gracza obok i niszczy sprzęt; uprawa: nalot przy graczu to gwiazdki', () => {
    const { sim, p, cmd, later, ev } = setup();
    p.inv = { 'Sprzęt laboratoryjny': 1, Prekursory: 1 }; expect(cmd({ a: 'set', k: 'lab' })).toMatch(/rozstawione/);
    const s = p.labs![0], slot = [...Array(Math.floor(SITES.lab.time / RISK.every)).keys()].slice(1).find(k => riskHit(p.id, s, k));
    const hp = p.hp; later(SITES.lab.time);
    if (slot != null) { expect(p.labs).toHaveLength(0); expect(p.hp).toBe(hp - DRUG.boomDmg); expect(ev().some(t => t.includes('wybuchło'))).toBe(true); }
    else expect(p.labs).toHaveLength(1);
    // wymuszona wpadka uprawy (ryzyko 1): gracz obok – zatrzymanie, gwiazdki
    const risk = SITES.grow.risk; SITES.grow.risk = 1; p.labs = []; p.inv = { 'Namiot do uprawy': 1, 'Nasiona konopi': 1 };
    try { cmd({ a: 'set', k: 'grow' }); later(RISK.every + 2); } finally { SITES.grow.risk = risk; }
    expect(p.labs).toHaveLength(0); expect(p.wanted + (p.heat ?? 0)).toBe(DRUG.raidStars);
    expect(ev().some(t => t.includes('Nalot'))).toBe(true);
  });
  it('najwyżej DRUG.maxSites miejsc; plecak pełny blokuje zbiór', () => {
    const { p, cmd, later } = setup(); p.inv = { 'Namiot do uprawy': 9, 'Nasiona konopi': 9 };
    const risk = SITES.grow.risk; SITES.grow.risk = 0;
    try {
      p.labs = Array.from({ length: DRUG.maxSites }, (_, i) => ({ id: 500 + i, k: 'grow' as const, x: 1e4 + i * 10, y: 0, z: 1e4, b: 1, t0: null }));
      expect(cmd({ a: 'set', k: 'grow' })).toMatch(/Masz już/);
      p.labs = []; expect(cmd({ a: 'set', k: 'grow' })).toMatch(/rozstawione/); later(SITES.grow.time + 1);
      p.inv = Object.fromEntries(Array.from({ length: BACKPACK }, (_, i) => ['Rzecz ' + i, 1]));
      expect(cmd({ a: 'take' })).toMatch(/Plecak pełny/);
    } finally { SITES.grow.risk = risk; }
  });
});

describe('sprzedaż', () => {
  it('przechodzień przed graczem: kupuje albo odmawia (raz na przechodnia); pieniądze, respekt, popyt', () => {
    const { sim, p, wk } = setup(); sim.setTrafficLimits(0, 40);
    for (let i = 0; i < 300; i++) { sim.stepTraffic(i / 30, 13); }
    Object.assign(wk, { reg: -1 }); p.inv = { Amfetamina: 40 };
    expect(sim.command(p.id, { type: 'drug', a: 'deal' })).toMatch(/Podejdź do przechodnia/);
    let sold = 0, refused = 0, again = '';
    const peds = [...sim.peds!.peds.values()]; expect(peds.length).toBeGreaterThan(5);
    for (const q of peds.slice(0, 20)) {
      // przechodzień tuż przed graczem, policja daleko
      Object.assign(wk, { x: q.e.x, z: q.e.z + 1, y: q.e.y, yaw: 0 });
      (sim.rules!.police as unknown as { entities: () => Iterable<unknown> }).entities = () => [];
      const m0 = p.money, r = sim.command(p.id, { type: 'drug', a: 'deal' }) ?? '';
      if (/Sprzedano/.test(r)) { sold++; expect(p.money).toBeGreaterThan(m0); }
      else if (r === '' || /Spadaj/.test(r)) refused++;
      again = sim.command(p.id, { type: 'drug', a: 'deal' }) ?? '';
    }
    expect(sold).toBeGreaterThan(8); expect(refused).toBeGreaterThan(0); expect(sold + refused).toBe(20);
    expect(again).toMatch(/już cię zna/);
    expect(p.inv.Amfetamina).toBe(40 - sold); expect(p.rep).toBe(sold);
  });
  it('policjant obok: handel na oczach policji – gwiazdki, bez sprzedaży', () => {
    const { sim, p, wk } = setup(); sim.setTrafficLimits(0, 40);
    for (let i = 0; i < 300; i++) sim.stepTraffic(i / 30, 13);
    const q = [...sim.peds!.peds.values()][0]; p.inv = { Marihuana: 3 };
    Object.assign(wk, { x: q.e.x, z: q.e.z + 1, y: q.e.y, yaw: 0 });
    const cop = { kind: 'walker', x: q.e.x + 5, z: q.e.z, y: q.e.y };
    (sim.rules!.police as unknown as { entities: () => Iterable<unknown> }).entities = () => [cop];
    sim.command(p.id, { type: 'drug', a: 'deal' });
    expect(p.inv.Marihuana).toBe(3); expect(p.wanted).toBeGreaterThan(0);
  });
  it('hurt u Wąskiego: cały towar za część ceny', () => {
    const { sim, p } = setup(); p.inv = { Marihuana: 10 }; const m0 = p.money;
    expect(sim.command(p.id, { type: 'drug', a: 'bulk', n: 'Marihuana' })).toMatch(/Biorę wszystko/);
    expect(p.money - m0).toBe(Math.round(10 * PRODUCTS.Marihuana.price * DRUG.bulk)); expect(p.inv.Marihuana).toBeUndefined();
    expect(sim.command(p.id, { type: 'drug', a: 'bulk', n: 'Marihuana' })).toMatch(/Nie masz/);
  });
});
