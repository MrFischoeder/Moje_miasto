import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CITIES } from '../src/data/cities';
import { parseOsmJson } from '../src/osm/raw';
import { buildTiles } from '../src/tiles/build';
import { World } from '../src/world/world';
import { Simulation, START_MONEY } from '../src/sim/sim';
import { NO_INPUT } from '../src/sim/types';
import { HUNGER } from '../src/game/hunger';
import { PURSUIT } from '../src/game/pursuit';

const raw = parseOsmJson(JSON.parse(readFileSync(join(__dirname, '../../tests/fixtures/miasto-testowe.json'), 'utf8')));
const world = new World('warszawa', { tiles: buildTiles(raw, 'warszawa', CITIES.warszawa.o).values() });
const o = world.proj(52.2355, 21.0082);

function setup() {
  const sim = new Simulation(world), p = sim.addPlayer('a'), w = sim.entity(p.walker);
  Object.assign(w, { x: o[0] - 75, z: o[1] + 12, y: 0, reg: -1 }); // chodnik Świętokrzyskiej
  const tr = sim.enableTraffic(); let t = 0;
  const run = (sec: number, each?: () => void) => { for (let i = 0; i < sec * 30; i++) { each?.(); sim.stepPlayer(p.id, NO_INPUT); sim.endStep(); sim.stepTraffic((t += 1 / 30), 12); } };
  return { sim, p, w, tr, run };
}

describe('policja i zasady gry', () => {
  it('kradzież auta: rejestr skradzionych po zgłoszeniu, wtedy gwiazdka; policja przyjeżdża, wysiada i zatrzymuje (grzywna, zero gwiazdek)', () => {
    const { sim, p, w, tr, run } = setup();
    run(5);
    const c = [...tr.cars.values()][0]; c.v = 0; c.e.speed = 0;
    Object.assign(w, { x: c.e.x + 1.5, z: c.e.z, y: c.e.y });
    sim.command(p.id, { type: 'enter' }); const car = p.vehicle!;
    expect(p.wanted).toBe(0); expect(sim.rules!.events.some(e => e.kind === 'crime')).toBe(true); // punkt 26: jeszcze nie zgłoszone
    expect(sim.rules!.isReported(car)).toBe(false);
    run(PURSUIT.stolenDriver + 1);
    expect(sim.rules!.isReported(car)).toBe(true); expect(p.wanted).toBe(1);
    sim.command(p.id, { type: 'mode', mode: 'walk' }); // stoi pieszo obok auta
    expect(p.vehicle).toBeNull();
    let units = 0, minD = Infinity;
    run(90, () => {
      units = Math.max(units, sim.rules!.police.units.length);
      for (const u of sim.rules!.police.units) minD = Math.min(minD, Math.hypot(u.car.x - w.x, u.car.z - w.z));
    });
    expect(units).toBeGreaterThan(0);
    expect(minD).toBeLessThan(25);
    expect(p.wanted).toBe(0);
    expect(p.money).toBe(START_MONEY - 100);
    expect(sim.rules!.events.some(e => e.kind === 'arrest')).toBe(true);
  });

  it('potrącenie pieszego NPC autem: przestępstwo, pieszy leży', () => {
    const { sim, p, w, run } = setup();
    run(8);
    sim.command(p.id, { type: 'mode', mode: 'car' }); const car = sim.entity(p.vehicle!);
    const ped = [...sim.peds!.peds.values()][0];
    Object.assign(car, { x: ped.e.x + 1, z: ped.e.z, y: ped.e.y, speed: 10 });
    sim.rules!.step(1 / 30, 100);
    expect(p.wanted).toBe(0); expect(p.heat).toBe(1); // punkt 26: świadkowie dzwonią, policja z opóźnieniem
    expect(ped.e.tilt).toBeLessThan(-1); expect(sim.peds!.peds.has(ped.e.id)).toBe(false);
    expect(sim.peds!.isDown(ped.e.id)).toEqual({ up: false }); // 36 km/h: karetka
    sim.rules!.step(1 / 30, 100 + PURSUIT.call);
    expect(p.wanted).toBe(1);
    void w;
  });

  it('potrącony pieszy: lekko – wstaje i idzie dalej; mocno – przyjeżdża karetka i go zabiera (punkt 26)', () => {
    const { sim, p, run } = setup();
    run(8); p.dev = { noPolice: true };
    const [a, b] = [...sim.peds!.peds.values()];
    expect(sim.peds!.knock(a.e.id, 15)).toBe(true); expect(sim.peds!.knock(b.e.id, 60)).toBe(true);
    expect(sim.peds!.isDown(a.e.id)).toEqual({ up: true });
    run(PURSUIT.pedUp[1] + .5);
    expect(sim.peds!.peds.has(a.e.id)).toBe(true); expect(a.e.tilt).toBe(0); // wstał
    expect(sim.peds!.isDown(b.e.id)).toEqual({ up: false });
    run(PURSUIT.ambulance - PURSUIT.pedUp[1]);
    const amb = sim.peds!.ambulances; expect(amb.length).toBe(1); expect(amb[0].amb).toBe(true);
    expect(Math.hypot(amb[0].x - b.e.x, amb[0].z - b.e.z)).toBeLessThan(15);
    run(PURSUIT.ambulanceStay + 1);
    expect(sim.peds!.ambulances.length).toBe(0); expect(sim.peds!.isDown(b.e.id)).toBeNull(); expect(sim.entities.has(amb[0].id)).toBe(false);
  });

  it('gwiazdki rosną stopniowo; zgłoszenie z opóźnieniem; mandaty z kamer na niezgłoszone kradzione auto – bez policji', () => {
    const { sim, p } = setup(), R = sim.rules!;
    R.step(.03, 10); R.crime(p, 3, 'Test', PURSUIT.call);
    expect(p.wanted).toBe(0);
    R.step(.03, 10 + PURSUIT.call); expect(p.wanted).toBe(1);
    R.step(.03, 10 + PURSUIT.call + 1); expect(p.wanted).toBe(1); // jeszcze nie
    R.step(.03, 10 + PURSUIT.call + PURSUIT.starStep); expect(p.wanted).toBe(2);
    R.step(.03, 10 + PURSUIT.call + 2 * PURSUIT.starStep); expect(p.wanted).toBe(3); expect(p.heat).toBe(0);
    R.crime(p, 1, 'Na oczach policji'); expect(p.wanted).toBe(4); // policja widzi: od razu
  });

  it('śmierć: odrodzenie po 4 s z pełnym zdrowiem, strata pieniędzy, bez gwiazdek', () => {
    const { sim, p, run } = setup();
    p.wanted = 2; sim.rules!.hurt(p, 150, 'test');
    expect(p.hp).toBe(0); expect(p.dead).toBeGreaterThan(0); expect(p.wanted).toBe(0); expect(p.money).toBe(START_MONEY - 100);
    expect(sim.command(p.id, { type: 'mode', mode: 'car' })).toBeUndefined(); expect(p.vehicle).toBeNull(); // martwy nie steruje
    run(5);
    expect(p.dead).toBe(0); expect(p.hp).toBe(100);
  });

  it('głód: sytość spada, przy zerze zdrowie spada do granicy, bez regeneracji; jedzenie na miejscu i z plecaka', () => {
    const { sim, p, w } = setup(), R = sim.rules!;
    expect(p.food).toBe(100);
    R.step(60, 100); expect(p.food).toBeCloseTo(100 - 60 * HUNGER.drain, 3); // minuta: ok. 2,2 pkt
    p.food = 0.01; p.hp = 50; let t = 200;
    for (let i = 0; i < 400; i++) R.step(1, (t += 1)); // głód: zdrowie spada, ale nie zabija
    expect(p.hp).toBe(HUNGER.floorHp); expect(p.dead).toBe(0); expect(R.events.some(e => e.text.includes('Głodujesz'))).toBe(true);
    // lokal (fast food): posiłek na miejscu, nie do plecaka
    const tile = [...world.tiles.values()][0];
    tile.poi.push({ id: 990001, c: 'amenity', t: 'fast_food', x: w.x + 3, z: w.z }, { id: 990002, c: 'shop', t: 'convenience', x: w.x - 3, z: w.z });
    try {
      const m0 = p.money, msg = sim.command(p.id, { type: 'shopBuy', poi: 990001, item: 0 })!; // kebab
      expect(msg).toContain('Smacznego'); expect(p.food).toBeGreaterThan(55); expect(p.inv?.Kebab).toBeUndefined(); expect(p.money).toBeLessThan(m0);
      // sklep: kanapka do plecaka, zjedzenie z telefonu
      sim.command(p.id, { type: 'shopBuy', poi: 990002, item: 4 }); expect(p.inv?.Kanapka).toBe(1);
      const f1 = p.food!; expect(sim.command(p.id, { type: 'eat', n: 'Kanapka' })).toContain('Zjedzono');
      expect(p.food).toBeGreaterThan(f1); expect(p.inv?.Kanapka).toBeUndefined();
      expect(sim.command(p.id, { type: 'eat', n: 'Kanapka' })).toContain('Nie masz'); // odmowa: brak w plecaku
      p.inv = { Klucze: 1 }; expect(sim.command(p.id, { type: 'eat', n: 'Klucze' })).toContain('nie da się'); // odmowa: nie do jedzenia
      p.food = 100; p.hp = 100; p.inv = { Bułka: 1 }; expect(sim.command(p.id, { type: 'eat', n: 'Bułka' })).toContain('Nie jesteś głodny');
      // regeneracja zdrowia tylko przy sytości
      p.hp = 50; p.hurtAt = 0; p.food = HUNGER.noRegen - 5; R.step(1, (t += 1)); expect(p.hp).toBe(50);
      p.food = 80; R.step(1, (t += 1)); expect(p.hp).toBeGreaterThan(50);
    } finally { tile.poi.splice(-2, 2); }
  });
});

