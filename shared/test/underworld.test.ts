// Punkt 27: kariera przestępcza – zlecenia półświatka (towar, auto na zamówienie, windykacja, nauczka), respekt i rangi,
// konfiskata towaru przy zatrzymaniu, pobicie przechodnia (B) ze świadkami.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CITIES } from '../src/data/cities';
import { parseOsmJson } from '../src/osm/raw';
import { buildTiles } from '../src/tiles/build';
import { World } from '../src/world/world';
import { Simulation } from '../src/sim/sim';
import { NO_INPUT, type PlayerState } from '../src/sim/types';
import { Jobs, JOB_T, type JobsHost } from '../src/game/jobs';
import { rankOf, REP, TOWAR, TOWAR_FINE } from '../src/game/underworld';
import { DZIUPLA } from '../src/game/cars';
import { VEH } from '../src/sim/vehicles';
import { PURSUIT } from '../src/game/pursuit';
import { rng } from '../src/util/rng';
import type { ServerMsg } from '../src/net/protocol';

const raw = parseOsmJson(JSON.parse(readFileSync(join(__dirname, '../../tests/fixtures/miasto-testowe.json'), 'utf8')));
const world = new World('warszawa', { tiles: buildTiles(raw, 'warszawa', CITIES.warszawa.o).values() });
const o = world.proj(52.2355, 21.0082);

/** Zlecenia z udawanym serwerem: gracz w punkcie `at`, auto `car`, cele ciosów w `npcs`. */
function setup(seed: string, rep = 0) {
  let now = 0; const p = { id: 1, name: 'a', money: 0, rep, inv: {} } as unknown as PlayerState;
  const at = { x: o[0], z: o[1] }, msgs: Extract<ServerMsg, { t: 'pm' }>[] = [], notes: string[] = [];
  let car: { id: number; v: number; mine: boolean } | null = null, taken = 0;
  const npcs = new Map<number, (pid: number) => void>(), knocked = new Set<number>(), gone = new Set<number>(); let nid = 100;
  const host: JobsHost = {
    world, player: () => p, pos: () => at, now: () => now, rand: rng(seed),
    send: (_, m) => { if (m.t === 'pm') msgs.push(m); },
    pay: (_, a) => { p.money += a; return 'zł'; },
    car: () => car, takeCar: () => { car = null; taken++; },
    spawnNpc: (x, z, h) => { const id = nid++; npcs.set(id, h); return { id, x, z }; },
    knockNpc: id => { knocked.add(id); }, despawn: id => { gone.add(id); }, notify: (_, t) => { notes.push(t); },
  };
  const J = new Jobs(host);
  const tick = (ms = 1000) => { now += ms; J.step([1]); };
  const until = (f: () => boolean, max = 300) => { for (let i = 0; i < max && !f(); i++) tick(); };
  return { J, p, at, msgs, notes, npcs, knocked, gone, tick, until, setCar: (c: typeof car) => { car = c; }, taken: () => taken, go: (q: [number, number]) => { at.x = q[0]; at.z = q[1]; } };
}
/** Szuka ziarna, przy którym pierwsza oferta jest danego rodzaju. */
function offerOf(kind: string, rep = 0) {
  for (let s = 0; s < 200; s++) { const S = setup('z' + s, rep); S.until(() => !!S.J.of(1), 60); if (S.J.of(1)?.kind === kind) return S; }
  throw new Error('brak oferty ' + kind);
}

describe('kariera przestępcza (punkt 27)', () => {
  it('rangi wg respektu', () => {
    expect(rankOf(0).name).toBe('Płotka'); expect(rankOf(60).name).toBe('Chłopak na posyłki'); expect(rankOf(60).next).toBe(150); expect(rankOf(5000).next).toBeNull();
  });

  it('płotka dostaje tylko towar i windykację; auto i nauczka od rangi 1', () => {
    const low = new Set<string>(), high = new Set<string>();
    for (let s = 0; s < 40; s++) { const a = setup('r' + s, 0); a.until(() => !!a.J.of(1), 60); low.add(a.J.of(1)!.kind); const b = setup('r' + s, 60); b.until(() => !!b.J.of(1), 60); high.add(b.J.of(1)!.kind); }
    expect([...low].sort()).toEqual(['dlug', 'towar']); expect(high.has('auto')).toBe(true); expect(high.has('nauczka')).toBe(true);
  });

  it('towar: odbiór – paczka w plecaku, dostawa – zapłata i respekt; zgubiona paczka – porażka', () => {
    const S = offerOf('towar'), j = S.J.of(1)!;
    expect(S.msgs.at(-1)!.job!.state).toBe('offer');
    S.J.answer(1, j.id, 'accept'); expect(S.msgs.at(-1)!.loc).toEqual(j.pts[0]);
    S.go(j.pts[0]); S.tick(); expect(S.p.inv![TOWAR]).toBe(1);
    S.go(j.pts[1]); S.tick(); expect(S.p.inv![TOWAR]).toBeUndefined();
    expect(S.p.money).toBe(j.reward); expect(S.p.rep).toBe(REP.towar); expect(S.J.of(1)).toBeUndefined();
    // druga robota: paczka przepada po drodze
    const F = offerOf('towar'), k = F.J.of(1)!; F.p.rep = 30; F.J.answer(1, k.id, 'accept'); F.go(k.pts[0]); F.tick();
    delete F.p.inv![TOWAR]; F.tick(); expect(F.p.rep).toBe(30 + REP.fail); expect(F.msgs.at(-1)!.job!.state).toBe('cancel');
  });

  it('auto na zamówienie: tylko zamówiony model z ulicy, podstawiony do dziupli', () => {
    const S = offerOf('auto', 60), j = S.J.of(1)!, d = DZIUPLA.warszawa;
    S.J.answer(1, j.id, 'accept'); S.go([d.x, d.z]);
    S.setCar({ id: 5, v: (j.v! + 1) % VEH.length, mine: false }); S.tick(); expect(S.taken()).toBe(0); expect(S.notes.at(-1)).toContain('nie ten model');
    S.setCar({ id: 5, v: j.v!, mine: true }); S.tick(25_000); expect(S.taken()).toBe(0);
    S.setCar({ id: 5, v: j.v!, mine: false }); S.tick(); expect(S.taken()).toBe(1); expect(S.p.money).toBe(j.reward); expect(S.p.rep).toBe(60 + REP.auto);
  });

  it('windykacja: dłużnik pojawia się blisko adresu, dwa ciosy – oddaje; nauczka: trzy ciosy; potem znika', () => {
    const S = offerOf('dlug'), j = S.J.of(1)!;
    S.J.answer(1, j.id, 'accept'); S.go(j.pts[0]); S.tick();
    expect(S.npcs.size).toBe(1); const [id, hit] = [...S.npcs][0];
    hit(1); expect(S.p.money).toBe(0); hit(1); expect(S.p.money).toBe(j.reward); expect(S.knocked.has(id)).toBe(true);
    S.tick(); expect(S.gone.has(id)).toBe(false); S.tick(25_000); expect(S.gone.has(id)).toBe(true);
    const N = offerOf('nauczka', 60), k = N.J.of(1)!; N.J.answer(1, k.id, 'accept'); N.go(k.pts[0]); N.tick();
    const h2 = [...N.npcs.values()][0]; h2(1); h2(1); expect(N.p.money).toBe(0); h2(1); expect(N.p.money).toBe(k.reward);
  });

  it('nieprzyjęta oferta wygasa, zlecenie bez wykonania w limicie czasu – porażka', () => {
    const S = offerOf('towar'); S.tick(JOB_T.offer + 1); expect(S.J.of(1)).toBeUndefined(); expect(S.p.rep).toBe(0);
    const T = offerOf('dlug'); T.p.rep = 20; T.J.answer(1, T.J.of(1)!.id, 'accept'); T.tick(JOB_T.limit + 1); expect(T.p.rep).toBe(20 + REP.fail);
  });
});

describe('pobicie i konfiskata', () => {
  function sim() {
    const s = new Simulation(world), p = s.addPlayer('a'), w = s.entity(p.walker);
    Object.assign(w, { x: o[0] - 75, z: o[1] + 12, y: 0, reg: -1 }); s.enableTraffic(); let t = 0;
    const run = (sec: number) => { for (let i = 0; i < sec * 30; i++) { s.stepPlayer(p.id, NO_INPUT); s.endStep(); s.stepTraffic((t += 1 / 30), 12); } };
    return { s, p, w, run };
  }
  it('cios w przechodnia: przewraca się i wstaje; przy świadkach policja (z opóźnieniem), bez świadków – nic', () => {
    const { s, p, w, run } = sim(); run(8);
    const peds = [...s.peds!.peds.values()]; expect(peds.length).toBeGreaterThan(1);
    const v = peds[0]; Object.assign(w, { x: v.e.x, z: v.e.z + 1, yaw: 0, y: v.e.y }); // pieszy przed graczem (-z)
    for (const q of peds.slice(1)) { q.e.x += 500; } // reszta daleko
    s.command(p.id, { type: 'kick' });
    expect(s.peds!.isDown(v.e.id)).toEqual({ up: true }); expect(p.wanted).toBe(0); expect(p.heat ?? 0).toBe(0);
    // drugi przechodzień obok – świadek
    const { s: s2, p: p2, w: w2, run: run2 } = sim(); run2(8); const [a, b] = [...s2.peds!.peds.values()];
    Object.assign(w2, { x: a.e.x, z: a.e.z + 1, yaw: 0, y: a.e.y }); Object.assign(b.e, { x: a.e.x + 5, z: a.e.z });
    s2.command(p2.id, { type: 'kick' }); expect(p2.heat).toBe(1);
    s2.rules!.step(.01, s2.rules!.t + PURSUIT.call); expect(p2.wanted).toBe(1);
  });
  it('zatrzymanie z towarem: konfiskata i dodatkowa grzywna', () => {
    const { s, p } = sim(); p.money = 2000; p.inv = { [TOWAR]: 2, Bułka: 1 }; p.wanted = 1;
    s.rules!.arrest(p);
    expect(p.inv[TOWAR]).toBeUndefined(); expect(p.inv['Bułka']).toBe(1); expect(p.money).toBe(2000 - 200 - TOWAR_FINE);
  });
});
