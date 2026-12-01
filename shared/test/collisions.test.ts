// Realistyczne kolizje (docs/ZADANIA.md, punkt 8): potrącenia przez auta i tramwaje, zderzenia aut, ostrożniejsi kierowcy NPC.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { World } from '../src/world/world';
import { Terrain } from '../src/world/terrain';
import type { TileData } from '../src/tiles/types';
import { Simulation } from '../src/sim/sim';
import { NO_INPUT } from '../src/sim/types';
import { GameClock } from '../src/transit/clock';
import { TransitSystem } from '../src/transit/system';
import { inBody, overlap, type Body } from '../src/sim/collide';
import { vspec } from '../src/sim/vehicles';

const ROOT = join(__dirname, '../..');
const tile = (x: number, y: number): TileData | null => { try { return JSON.parse(gunzipSync(readFileSync(join(ROOT, `client/public/tiles/wroclaw/${x}_${y}.json.gz`))).toString()); } catch { return null; } };
const terrain = () => { const b = gunzipSync(readFileSync(join(ROOT, 'client/public/terrain/wroclaw.bin.gz'))); return Terrain.parse(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)); };
const W = (() => { const tiles: TileData[] = []; for (let x = -1; x <= 1; x++) for (let y = -1; y <= 1; y++) { const t = tile(x, y); if (t) tiles.push(t); } return new World('wroclaw', { tiles, terrain: terrain() }); })();
const T0 = Date.parse('2026-11-25T06:30:00Z'); // środa 7:30

/** Symulacja przy Rynku z ruchem (i opcjonalnie rozkładem komunikacji); tick() = jeden krok serwera. */
function setup(transit = false) {
  const sim = new Simulation(W), p = sim.addPlayer('a'), wk = sim.entity(p.walker), clock = new GameClock(0, T0, 0);
  Object.assign(wk, { x: 0, z: 0, y: W.ground(0, 0), reg: -1 });
  if (transit) sim.transit = new TransitSystem(JSON.parse(gunzipSync(readFileSync(join(ROOT, 'client/public/transit/wroclaw.json.gz'))).toString()), W, clock);
  const tr = sim.enableTraffic(); let t = 0;
  const tick = (cmd = NO_INPUT) => { t++; clock.set(T0 + t * 1000 / 30, 0, 0); sim.stepPlayer(p.id, cmd); sim.endStep(); sim.stepTraffic(t / 30, 13); };
  return { sim, p, wk, tr, tick };
}

describe('kolizje: geometria', () => {
  const b = (x: number, z: number, yaw: number): Body => ({ x, z, y: 0, yaw, hl: 2.3, hw: .95, vx: 0, vz: 0, kind: 'car', id: 1 });
  it('punkt w obrysie, nachodzenie obrysów (także pod kątem)', () => {
    expect(inBody(b(0, 0, 0), 0, -2)).toBeTruthy(); expect(inBody(b(0, 0, 0), 1.5, 0)).toBeNull(); expect(inBody(b(0, 0, Math.PI / 2), -2, 0)).toBeTruthy();
    expect(overlap(b(0, 0, 0), b(1.5, 0, 0))).toBe(true); expect(overlap(b(0, 0, 0), b(2.1, 0, 0))).toBe(false);
    expect(overlap(b(0, 0, 0), b(0, -5.5, Math.PI / 2))).toBe(false); expect(overlap(b(0, 0, 0), b(0, -3, Math.PI / 2))).toBe(true);
  });
});

describe('kolizje w ruchu', () => {
  it('auto NPC nie zdąży zahamować przed pieszym, który wszedł tuż przed nie: potrącenie, leży, potem wstaje', () => {
    const { sim, p, wk, tr, tick } = setup();
    let car = null; for (let i = 0; i < 1800 && !car; i++) { tick(); car = [...tr.cars.values()].find(c => c.v > 7 && c.edge.len - c.s > 25) ?? null; }
    expect(car).toBeTruthy();
    const e = car!.e, fx = -Math.sin(e.yaw), fz = -Math.cos(e.yaw);
    Object.assign(wk, { x: e.x + fx * 5, z: e.z + fz * 5, y: e.y, reg: -1 });
    let hit = -1; for (let i = 0; i < 45 && hit < 0; i++) { tick(); if (p.hp < 100) hit = i; }
    expect(hit).toBeGreaterThanOrEqual(0);
    expect(wk.tilt).not.toBe(0);
    expect(sim.rules!.events.some(q => q.text.startsWith('Potrącenie przez samochód'))).toBe(true);
    const x0 = wk.x, z0 = wk.z; for (let i = 0; i < 15; i++) tick({ ...NO_INPUT, f: 1, yaw: 0 }); // leży: nie chodzi
    expect(Math.hypot(wk.x - x0, wk.z - z0)).toBeLessThan(.01);
    for (let i = 0; i < 90; i++) tick(); expect(wk.tilt).toBe(0); // wstał
  });

  it('pieszy daleko przed autem: kierowca NPC hamuje na czas (bez potrącenia)', () => {
    const { p, wk, tr, tick } = setup();
    let car = null; for (let i = 0; i < 1800 && !car; i++) { tick(); car = [...tr.cars.values()].find(c => c.v > 6 && c.edge.len - c.s > 45 && !c.edge.sig) ?? null; }
    const e = car!.e, fx = -Math.sin(e.yaw), fz = -Math.cos(e.yaw);
    Object.assign(wk, { x: e.x + fx * 30, z: e.z + fz * 30, y: e.y, reg: -1 });
    for (let i = 0; i < 240; i++) tick();
    expect(p.hp).toBe(100);
    if (tr.cars.has(e.id)) expect(Math.hypot(e.x - wk.x, e.z - wk.z)).toBeGreaterThan(2);
  });

  it('auto gracza w zaparkowane auto: rozbite i przesunięte, komunikat; mocne uderzenie rani kierowcę', () => {
    const { sim, p, tr, tick } = setup();
    const ok = (q: { edge: unknown; e: { v?: number } }) => !!q.edge && vspec(q.e).cls === 'car'; // osobówka (ciężarówka przesunęłaby się mniej)
    for (let i = 0; i < 3000 && ![...tr.parked.values()].some(ok); i++) tick();
    const pk = [...tr.parked.values()].find(ok)!; expect(pk).toBeTruthy();
    sim.command(p.id, { type: 'mode', mode: 'car' }); const car = sim.entity(p.vehicle!);
    const t = pk.e, fx = -Math.sin(t.yaw), fz = -Math.cos(t.yaw);
    Object.assign(car, { x: t.x - fx * 12, z: t.z - fz * 12, y: t.y, yaw: t.yaw, speed: 20 }); // 72 km/h prosto w tył auta
    const x0 = t.x, z0 = t.z;
    for (let i = 0; i < 40; i++) tick({ ...NO_INPUT, f: 1, yaw: car.yaw });
    expect(tr.wrecks.has(t.id)).toBe(true);
    expect(Math.hypot(t.x - x0, t.z - z0)).toBeGreaterThan(1);
    expect(sim.rules!.events.some(q => q.text.startsWith('Zderzenie'))).toBe(true);
    expect(p.hp).toBeLessThan(100);
  });

  it('tramwaj potrąca pieszego na torowisku', () => {
    const { sim, p, wk, tick } = setup(true);
    let fast: Body | undefined;
    for (let i = 0; i < 30 && !fast; i++) { tick(); fast = sim.bodies.find(q => q.kind === 'tram' && Math.hypot(q.vx, q.vz) > 3.5); }
    if (!fast) { // tramwaj w ruchu gdzieś w mieście: gracz obok niego
      const a = sim.transit!.near([-1500, -1500, 1500, 1500]).find(q => q.p.kind === 'tram' && q.st.stop < 0)!;
      const q = sim.transit!.pose(a.p, a.st.s); Object.assign(wk, { x: q.x + 30, z: q.z + 30, y: q.y, reg: -1 });
      for (let i = 0; i < 40 && !fast; i++) { tick(); fast = sim.bodies.find(q => q.kind === 'tram' && Math.hypot(q.vx, q.vz) > 3.5); }
    }
    expect(fast).toBeTruthy();
    const q = fast!; Object.assign(wk, { x: q.x - Math.sin(q.yaw) * 3, z: q.z - Math.cos(q.yaw) * 3, y: q.y, reg: -1 });
    for (let i = 0; i < 30 && p.hp === 100; i++) tick();
    expect(p.hp).toBeLessThan(100);
    expect(sim.rules!.events.some(e => e.text.startsWith('Potrącenie przez tramwaj'))).toBe(true);
  });

  it('płynna jazda (punkt 9): auta w pobliżu gracza skręcają po łuku – bez skoków kierunku i położenia', () => {
    const { tr, tick } = setup(); const last = new Map<number, { yaw: number; x: number; z: number }>(); let maxD = 0, maxJ = 0, n = 0;
    for (let i = 0; i < 30 * 60; i++) {
      tick();
      for (const c of tr.cars.values()) {
        const e = c.e; if (Math.hypot(e.x, e.z) > 200) { last.delete(e.id); continue; }
        const l = last.get(e.id);
        if (l && i > 150) { let d = Math.abs(e.yaw - l.yaw) % (2 * Math.PI); if (d > Math.PI) d = 2 * Math.PI - d; maxD = Math.max(maxD, d); maxJ = Math.max(maxJ, Math.hypot(e.x - l.x, e.z - l.z) - c.v / 30); n++; }
        last.set(e.id, { yaw: e.yaw, x: e.x, z: e.z });
      }
    }
    expect(n).toBeGreaterThan(1000);
    expect(maxD).toBeLessThan(.15); // wcześniej do 3 rad w jednym kroku (obrót o 90° i zawracanie skokiem)
    expect(maxJ).toBeLessThan(1);
  });

  it('ruch przy Rynku przez 2 minuty: auta jadą (bez zakleszczeń), zderzenia rzadkie', () => {
    const { tr, tick } = setup(); const stop = new Map<number, number>(); let worst = 0, sum = 0, n = 0;
    for (let i = 0; i < 30 * 120; i++) {
      tick();
      if (i > 30 * 20) for (const c of tr.cars.values()) { const s = c.v < .2 ? (stop.get(c.e.id) ?? 0) + 1 / 30 : 0; stop.set(c.e.id, s); worst = Math.max(worst, s); sum += c.v; n++; }
    }
    expect(worst).toBeLessThan(65); // czerwone światło + kolejka; bez wzajemnego czekania w nieskończoność
    expect(sum / n).toBeGreaterThan(3);
    expect(tr.crashes).toBeLessThan(6);
  });
});
