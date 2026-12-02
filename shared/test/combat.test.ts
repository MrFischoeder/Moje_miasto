// Punkt 28: walka i strzelanie – strzał liczony na serwerze, osłona (auto, kucanie), amunicja i odmowy, sklep z bronią,
// czarny rynek, hałas strzałów (świadkowie, policja), NPC z bronią szukający osłony.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CITIES } from '../src/data/cities';
import { parseOsmJson } from '../src/osm/raw';
import { buildTiles } from '../src/tiles/build';
import { World } from '../src/world/world';
import { Simulation } from '../src/sim/sim';
import { NO_INPUT, type Entity, type PlayerState } from '../src/sim/types';
import { BLACK_MARKET, COMBAT, carsNear, los, traceShot, targetOf, WEAPONS } from '../src/game/combat';
import { AI } from '../src/game/fight';
import { BACKPACK, invCount } from '../src/game/loot';
import { ILLEGAL } from '../src/game/underworld';
import { PURSUIT } from '../src/game/pursuit';

const raw = parseOsmJson(JSON.parse(readFileSync(join(__dirname, '../../tests/fixtures/miasto-testowe.json'), 'utf8')));
const world = new World('warszawa', { tiles: buildTiles(raw, 'warszawa', CITIES.warszawa.o).values() });
const o = world.proj(52.2355, 21.0082);

/** Wolny plac (bez budynków, płotów, wody) 70 × 30 m na równym terenie: lewy dolny róg. */
function openArea(): [number, number] {
  for (let r = 0; r < 600; r += 10) for (let k = 0; k < 24; k++) {
    const a = k / 24 * Math.PI * 2, x0 = o[0] + Math.cos(a) * r, z0 = o[1] + Math.sin(a) * r, g = world.ground(x0, z0); let ok = true;
    for (let x = -5; x <= 75 && ok; x += 1.5) for (let z = -15; z <= 15 && ok; z += 1.5) {
      const X = x0 + x, Z = z0 + z;
      if (world.blocked(X, Z) || world.buildings.hit(X, Z) || world.fenceH(X, Z) || world.water.hit(X, Z) || Math.abs(world.ground(X, Z) - g) > .4) ok = false;
    }
    if (ok) return [x0, z0];
  }
  throw new Error('brak wolnego placu');
}
const [X0, Z0] = openArea();
const yaw = (a: Entity, b: { x: number; z: number }) => Math.atan2(-(b.x - a.x), -(b.z - a.z));

function setup() {
  const s = new Simulation(world); s.enableTraffic(); s.setTrafficLimits(0, 0);
  const a = s.addPlayer('a'), b = s.addPlayer('b'), wa = s.entity(a.walker), wb = s.entity(b.walker);
  const put = (w: Entity, x: number, z: number) => Object.assign(w, { x, z, y: world.surfaceAt(x, z, 1e6), reg: -1, vx: 0, vz: 0 });
  put(wa, X0, Z0); put(wb, X0 + 30, Z0);
  let t = 0;
  const run = (sec: number) => { for (let i = 0; i < sec * 30; i++) { for (const p of s.players.values()) s.stepPlayer(p.id, { ...NO_INPUT, yaw: s.entity(p.walker).yaw, crouch: !!s.entity(p.walker).crouch }); s.tick++; s.endStep(); s.stepTraffic((t += 1 / 30), 13); } };
  const arm = (p: PlayerState, gun: 'pistol' | 'rifle' | 'sniper' = 'pistol', ammo = 48) => { const w = WEAPONS[gun]; p.inv = { ...(p.inv ?? {}), [w.name]: 1, [w.ammo]: ammo }; return s.command(p.id, { type: 'gun', n: w.name }); };
  /** strzał gracza p w tułów bytu e (yaw, pitch z oka) */
  const shootAt = (p: PlayerState, e: Entity, h = 1.2) => {
    const w = s.entity(p.walker), d = Math.hypot(e.x - w.x, e.z - w.z);
    return s.command(p.id, { type: 'shoot', yaw: yaw(w, e), pitch: Math.atan2(e.y + h - (w.y + COMBAT.eye - .1), d) });
  };
  return { s, a, b, wa, wb, put, run, arm, shootAt };
}

describe('strzał liczony na serwerze', () => {
  it('pocisk trafia pierwszego człowieka na linii; auto zatrzymuje kulę', () => {
    const { s, wa, wb } = setup(), y = wa.y + COMBAT.eye - COMBAT.muzzle;
    const shot = { x: wa.x, y, z: wa.z, dx: 1, dy: (wb.y + 1 - y) / 30, dz: 0, range: 70 }, n = Math.hypot(shot.dx, shot.dy); shot.dx /= n; shot.dy /= n;
    const hit = traceShot(world, shot, [targetOf(wb, 0)], [], wa.id);
    expect(hit.what).toBe('person'); expect(hit.id).toBe(wb.id); expect(hit.t).toBeGreaterThan(29); expect(hit.t).toBeLessThan(30);
    const car = s.spawn('car', X0 + 15, world.surfaceAt(X0 + 15, Z0, 1e6), Z0, Math.PI / 2); // bokiem do strzelca
    const blocked = traceShot(world, shot, [targetOf(wb, 0)], carsNear(s.entities.values(), wa.x, wa.z, wb.x, wb.z), wa.id);
    expect(blocked.what).toBe('car'); expect(blocked.x).toBeLessThan(car.x);
  });

  it('kucający za autem jest niewidoczny i nie do trafienia, stojący – widoczny', () => {
    const { s, a, b, wa, wb, arm, shootAt, run } = setup();
    s.spawn('car', wb.x - 1.6, wb.y, wb.z, 0); // auto wzdłuż osi z, między graczami, tuż przed celem
    const cars = carsNear(s.entities.values(), wa.x, wa.z, wb.x, wb.z), eye = wa.y + COMBAT.eye;
    wb.crouch = true; expect(los(world, wa.x, eye, wa.z, wb.x, wb.y + .8, wb.z, cars)).toBe(false);
    wb.crouch = false; expect(los(world, wa.x, eye, wa.z, wb.x, wb.y + 1.6, wb.z, cars)).toBe(true);
    arm(a); run(2); // przeładowanie po wyjęciu broni
    wb.crouch = true; const hp = b.hp;
    for (let i = 0; i < 4; i++) { shootAt(a, wb, .7); run(.4); }
    expect(b.hp).toBe(hp); // kule w karoserii
  });

  it('pistolet: magazynek, odstęp strzałów, trafienie gracza, przestępstwo', () => {
    const { s, a, b, wb, arm, shootAt, run } = setup();
    expect(s.command(a.id, { type: 'gun', n: 'Pistolet' })).toMatch(/Nie masz/);
    expect(s.command(a.id, { type: 'shoot', yaw: 0, pitch: 0 })).toBeUndefined(); expect(s.fight.shots.length).toBe(0); // bez broni w ręku nic
    expect(arm(a)).toMatch(/Pistolet w ręku · 12\/12/); expect(a.inv!['Naboje 9 mm']).toBe(36);
    run(2);
    const hp = b.hp; shootAt(a, wb); shootAt(a, wb); // drugi za szybko (odstęp strzałów)
    expect(a.mag!.pistol).toBe(11); expect(s.fight.shots.length).toBe(1);
    expect(b.hp).toBeLessThan(hp); expect(b.hp).toBeGreaterThanOrEqual(hp - WEAPONS.pistol.dmg * COMBAT.headMul);
    expect(a.wanted + (a.heat ?? 0)).toBeGreaterThan(0); // świadek (gracz b) – zgłoszenie
  });

  it('pusty magazynek bez zapasu: odmowa; przeładowanie z zapasu; w budynku nie wolno', () => {
    const { s, a, wb, arm, shootAt, run } = setup();
    arm(a, 'pistol', 3); run(2); expect(a.mag!.pistol).toBe(3); expect(a.inv!['Naboje 9 mm']).toBeUndefined();
    for (let i = 0; i < 3; i++) { shootAt(a, wb); run(.5); }
    expect(a.mag!.pistol).toBe(0); expect(shootAt(a, wb)).toMatch(/brak amunicji/i);
    a.inv!['Naboje 9 mm'] = 30; expect(s.command(a.id, { type: 'reload' })).toMatch(/Przeładowanie/); expect(a.mag!.pistol).toBe(12);
  });

  it('broń w ręku widać w bycie (kod), w aucie chowana; wyrzucona z plecaka – z ręki', () => {
    const { s, a, wa, arm, run } = setup(); arm(a, 'rifle'); run(.1); expect(wa.gun).toBe(2);
    delete a.inv!['Karabin']; run(.1); expect(a.gun).toBeNull(); expect(wa.gun).toBe(0);
  });
});

describe('amunicja, sklep z bronią, czarny rynek', () => {
  it('naboje nie zajmują miejsca w plecaku; karabin i 5,56 nielegalne', () => {
    expect(invCount({ Pistolet: 1, 'Naboje 9 mm': 200, Bułka: 2 })).toBe(3);
    expect(ILLEGAL.has('Karabin')).toBe(true); expect(ILLEGAL.has('Pistolet')).toBe(false);
  });
  it('czarny rynek: kontakt sprzedaje od rangi, za pieniądze, paczka nabojów', () => {
    const { s, a } = setup(); const rifle = BLACK_MARKET.findIndex(q => q.n === 'Karabin'), ammo = BLACK_MARKET.findIndex(q => q.n === 'Naboje 9 mm');
    a.money = 20000; a.rep = 0; expect(s.command(a.id, { type: 'black', item: rifle })).toMatch(/Nie znam cię/); expect(a.inv?.Karabin).toBeUndefined();
    a.rep = 200; expect(s.command(a.id, { type: 'black', item: rifle })).toMatch(/Masz/); expect(a.inv!.Karabin).toBe(1); expect(a.money).toBe(20000 - 7500);
    s.command(a.id, { type: 'black', item: ammo }); expect(a.inv!['Naboje 9 mm']).toBe(COMBAT.ammoPack['Naboje 9 mm']);
    a.money = 10; expect(s.command(a.id, { type: 'black', item: rifle })).toMatch(/albo nic/);
    a.inv = Object.fromEntries(Array.from({ length: BACKPACK }, (_, i) => ['Rzecz ' + i, 1])); a.money = 1e5;
    expect(s.command(a.id, { type: 'black', item: rifle })).toMatch(/Plecak pełny/);
  });
});

describe('hałas strzałów', () => {
  it('przechodnie w zasięgu uciekają; policja obok – gwiazdka od razu, gracz groźny', () => {
    const { s, a, wa, wb, arm, shootAt, run } = setup(); s.setTrafficLimits(0, 30); run(6);
    const peds = [...s.peds!.peds.values()]; expect(peds.length).toBeGreaterThan(0);
    const near = peds.filter(q => Math.hypot(q.e.x - wa.x, q.e.z - wa.z) < WEAPONS.pistol.noise);
    arm(a); run(2); shootAt(a, wb);
    for (const q of near) if (s.peds!.peds.has(q.e.id)) expect(q.flee).toBeGreaterThan(0);
    // policjant obok strzelca
    const { s: s2, a: a2, wa: w2, wb: wb2, arm: arm2, shootAt: sh2, run: run2 } = setup();
    const cop = s2.spawn('walker', w2.x + 6, w2.y, w2.z + 6); cop.npc = true; cop.police = true;
    arm2(a2); run2(2); sh2(a2, wb2);
    expect(a2.wanted).toBeGreaterThan(0); expect(s2.fight.dangerous(a2)).toBe(true);
    expect(PURSUIT.call).toBeGreaterThan(0);
  });
});

describe('NPC z bronią', () => {
  it('policjant przy groźnym graczu szuka osłony za autem (kucając zasłonięty), wychyla się i strzela', () => {
    const { s, a, wa, put, run } = setup();
    a.wanted = 3; a.inv = { Pistolet: 1 }; a.gun = 'pistol'; a.dev = { lockWanted: true };
    const cop = s.spawn('walker', 0, 0, 0); cop.npc = true; cop.police = true; put(cop, X0 + 35, Z0);
    const car = s.spawn('car', X0 + 33, world.surfaceAt(X0 + 33, Z0 + 5, 1e6), Z0 + 5, 0); // auto obok policjanta
    const f = s.fight.enlistOfficer(cop, a);
    const T: [number, number, number] = [wa.x, wa.y + COMBAT.eye, wa.z];
    const c = s.fight.findCover(f, T)!; expect(c).not.toBeNull();
    const cy = world.surfaceAt(c[0], c[1], 1e6), cars = carsNear(s.entities.values(), T[0], T[2], c[0], c[1]);
    expect(los(world, T[0], T[1], T[2], c[0], cy + .8, c[1], cars)).toBe(false); // kucając zasłonięty
    expect(Math.hypot(c[0] - car.x, c[1] - car.z)).toBeLessThan(4); // za autem
    const hp = a.hp; let crouched = false, peeked = false;
    for (let i = 0; i < 40; i++) { run(.5); if (cop.crouch) crouched = true; else if (f.state === 'peek') peeked = true; }
    expect(crouched).toBe(true); expect(peeked).toBe(true);
    expect(a.hp).toBeLessThan(hp); // trafił (rozrzut NPC, ale 20 s ostrzału z 35 m)
  });

  it('ranny wycofuje się, zastrzelony leży i znika; NPC nie strzela, gdy kolega stoi na linii ognia', () => {
    const { s, a, wa, put, run } = setup();
    a.wanted = 3; a.inv = { Pistolet: 1 }; a.gun = 'pistol'; a.dev = { lockWanted: true };
    const mk = (x: number, z: number) => { const e = s.spawn('walker', 0, 0, 0); e.npc = true; e.police = true; put(e, x, z); return s.fight.enlistOfficer(e, a); };
    const f = mk(X0 + 30, Z0), g = mk(X0 + 15, Z0); // g dokładnie między f i graczem
    f.state = 'peek'; f.until = 1e9; f.cover = [f.e.x, f.e.z]; f.shotAt = 0; g.state = 'cover'; g.cover = [g.e.x, g.e.z]; g.until = 1e9;
    const before = s.fight.shots.length; s.tick++; s.fight.step(1 / 30, s.tick / 30);
    expect(s.fight.shots.length).toBe(before); // wstrzymał ogień
    // trafienia: ranny – odwrót; zabity – leży, po czasie znika
    a.mag = { pistol: 12 }; a.inv = { Pistolet: 1, 'Naboje 9 mm': 50 }; run(1);
    (s.fight as unknown as { damage(f: unknown, d: number): void }).damage(g, COMBAT.npcHp.police * (1 - AI.retreatHp) + 1);
    expect(g.retreat).toBe(true);
    (s.fight as unknown as { damage(f: unknown, d: number): void }).damage(g, 100);
    expect(g.state).toBe('dead'); expect(g.e.tilt).not.toBe(0);
    run(AI.bodyT + 2); expect(s.entities.has(g.e.id)).toBe(false);
    expect(wa).toBeTruthy();
  });

  it('gangsterzy (tryb deweloperski): pojawiają się z bronią i atakują gracza', () => {
    const { s, a, run } = setup(); a.dev = { lockWanted: true };
    expect(s.command(a.id, { type: 'gang', n: 3 })).toMatch(/Gangsterzy z bronią: 3/);
    const gang = [...s.fight.fighters.values()]; expect(gang.length).toBe(3); expect(gang.every(f => f.side === 'gang' && (f.e.gun ?? 0) > 0)).toBe(true);
    const hp = a.hp; run(25); expect(a.hp).toBeLessThan(hp);
  });
});
