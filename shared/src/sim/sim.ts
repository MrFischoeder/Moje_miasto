// Symulacja gry: stały krok, byty, gracze, polecenia. Bez three.js i DOM,
// więc ten sam kod działa w przeglądarce i na serwerze Node.js.
import { TrafficRules } from '../game/trafficRules';
import { BACKPACK, invCount, isAmmo, LootService } from '../game/loot';
import { Fight } from '../game/fight';
import { BLACK_MARKET, COMBAT, GUN_CODE, WEAPONS, type WeaponKey } from '../game/combat';
import { NPCS, rankOf } from '../game/underworld';
import { DRUG, PRODUCTS, RISK, SITES, StreetMarket, isDrug, progress, riskHit, type DrugSite, type SiteKind } from '../game/drugs';
import { spawnsOf } from '../game/spawns';
import { VEH } from './vehicles';
import { TILE_SIZE, tileKey } from '../tiles/types';
import type { World } from '../world/world';
import type { TransitSystem } from '../transit/system';
import { Traffic } from '../traffic/traffic';
import { Pedestrians } from '../traffic/peds';
import { Rules } from '../game/rules';
import { TaxiService } from '../game/taxi';
import { CabJobs } from '../game/cabJob';
import { MarketService } from '../game/marketService';
import { isOpen, shopKind, SHOP_R } from '../game/shops';
import { consumable, consume, EAT_HERE, HUNGER } from '../game/hunger';
import { shopAlarm, type Front } from '../game/shopfronts';
import { BREAKIN, noiseRange, TOOLS } from '../game/burglary';
import { PURSUIT } from '../game/pursuit';
import { HIT } from '../game/underworld';
import { rng } from '../util/rng';
import { INTERCOM_LINES, intercomAnswer } from '../game/intercom';
import { toWorld } from '../interiors/geom';
import { intercomUnits, LIFT_D, type Plan } from '../interiors/plan';
import { CAB_OK, CAR_PRICE, DZIUPLA, DZIUPLA_R, REREG_SHARE } from '../game/cars';
import { DOOR_BROKEN, DOOR_LOCKED, DOOR_OPEN, LIFT_V, type LiftState } from '../interiors/interiors';
/** czas otwarcia drzwi windy na przystanku [s] */
const LIFT_OPEN = 6;
import { SIM_DT } from './loop';
import { carStep, flyStep, heliStep, walkStep } from './vehicles';
import { carBody, impact, massOf, overlap, type Body } from './collide';
import { LENGTH } from '../transit/timetable';
import { NO_INPUT, PLAYER_COLORS, SEATS, type Command, type Entity, type EntityKind, type InputCmd, type Mode, type PlayerState, type SaveState } from './types';

/** Pieniądze na start. */
export const START_MONEY = 500;

/** Promień, w którym można wsiąść do pojazdu. */
export const ENTER_RADIUS = 4.5;

/** Jeden krok fizyki bytu sterowanego poleceniem (wspólny dla serwera i przewidywania klienta). */
export function stepEntity(e: Entity, cmd: InputCmd, dt: number, w: World): void {
  if (e.kind === 'walker') walkStep(e, cmd, dt, w);
  else if (e.kind === 'car') carStep(e, cmd, dt, w);
  else if (e.v === 1) flyStep(e, cmd, dt, w);
  else heliStep(e, cmd, dt, w);
}

export class Simulation {
  tick = 0;
  readonly entities = new Map<number, Entity>();
  readonly players = new Map<number, PlayerState>();
  /** zmiany stanu drzwi do rozesłania graczom [id, otwarte] */
  readonly doorEvents: [string, number][] = [];
  /** zmiany kabin wind do rozesłania (punkt 36) */
  readonly liftEvents: [string, LiftState][] = [];
  /** windy w ruchu lub z zamówieniami: id -> kolejka pięter */
  private liftQ = new Map<string, number[]>();
  /** czas do zamknięcia drzwi kabiny [s] */
  private liftT = new Map<string, number>();
  /** krok wejścia gracza do kabiny (wyjście krokiem dopiero po chwili) */
  private liftIn = new Map<number, number>();
  /** kopniaki w drzwi zamknięte na klucz: id drzwi -> [licznik, czas ostatniego] */
  /** wyważanie drzwi: id -> [uderzenia, czas ostatniego, czy już zgłoszone przez świadka] */
  private kicks = new Map<string, [number, number, boolean]>();
  /** otwieranie zamka wytrychem: gracz -> drzwi, miejsce i początek */
  private picks = new Map<number, { id: string; x: number; z: number; t: number; shop: Front | null }>();
  private readonly inputs = new Map<number, InputCmd>();
  private nextId = 1;

  /** komunikacja miejska (rozkłady); null = brak danych */
  transit: TransitSystem | null = null;
  /** ruch uliczny wokół graczy (włączany przez serwer) */
  traffic: Traffic | null = null;

  /** piesi NPC wokół graczy */
  peds: Pedestrians | null = null;
  /** taksówki na wezwanie (telefon) */
  taxi: TaxiService | null = null;
  /** przedmioty w mieście do podniesienia (shared/src/game/loot.ts) */
  readonly loot: LootService;
  /** przepisy ruchu dla gracza: limity, fotoradary, kamery na czerwonym (shared/src/game/trafficRules.ts) */
  trafficRules: TrafficRules | null = null;
  /** praca gracza jako kierowca taksówki */
  cab: CabJobs | null = null;
  /** giełda samochodowa: auta i sprzedający na miejscach ogłoszeń */
  market: MarketService | null = null;

  /** zasady gry: przestępstwa, policja, zdrowie, pieniądze */
  rules: Rules | null = null;
  /** tramwaje, autobusy i pociągi przy graczach: obrysy (odcinki składu) z prędkością, co krok ruchu (punkt 8) */
  bodies: Body[] = [];

  /** Włącza ruch uliczny (auta NPC), pieszych NPC, policję i zasady gry. */
  enableTraffic(): Traffic {
    this.peds = new Pedestrians({ world: this.world, spawn: (k, x, y, z, yaw) => this.spawn(k, x, y, z, yaw), despawn: id => { this.entities.delete(id); } });
    this.rules = new Rules({
      world: this.world, players: () => this.players.values(), entity: id => this.entities.get(id),
      spawn: (k, x, y, z, yaw) => this.spawn(k, x, y, z, yaw), despawn: id => { this.entities.delete(id); },
      get traffic() { return sim.traffic; }, get peds() { return sim.peds; },
      dropOut: p => { if (p.ride) this.leaveRide(p, null); else this.exitVehicle(p, true); },
      place: (p, x, z) => this.place(p, x, z),
      bodies: () => this.bodies,
    });
    this.rules.police.engaged = id => this.fight.engaged(id);
    this.rules.police.armed = p => this.fight.dangerous(p);
    const sim = this;
    this.taxi = new TaxiService({
      world: this.world, graph: () => sim.traffic?.graph ?? null,
      spawnCar: (x, y, z, yaw) => this.spawn('car', x, y, z, yaw), despawn: id => { this.entities.delete(id); },
      walker: p => this.entity(p.walker), seat: (p, e) => this.enter(p, e, true),
      unseat: (p, at) => { this.exitVehicle(p, true); if (at) { const w = this.entity(p.walker); w.x = at[0]; w.z = at[1]; w.y = this.world.surfaceAt(at[0], at[1], 1e6); w.reg = -1; p.viewSeq++; p.viewYaw = w.yaw; p.viewPitch = 0; this.unstuck.set(p.id, 300); } },
      notify: (p, text) => this.rules?.notify(p, text),
      charge: (p, a) => { const m = Math.min(p.money, Math.max(0, a)); p.money = Math.round((p.money - m) * 100) / 100; return m; },
      get cur() { return sim.rules?.money.cur ?? 'zł'; }, side: this.world.key === 'londyn' ? -1 : 1,
    }, this.world.key === 'londyn' ? .35 : 1);
    const scale = this.world.key === 'londyn' ? .35 : 1;
    this.cab = new CabJobs({
      world: this.world, graph: () => sim.traffic?.graph ?? null,
      car: p => { if (p.vehicle == null || p.passenger) return null; const v = this.entities.get(p.vehicle); return v && v.kind === 'car' && v.legal === p.id && CAB_OK(v.v ?? 0) ? v : null; },
      spawnPed: (x, y, z, yaw) => this.spawn('walker', x, y, z, yaw), despawn: id => { this.entities.delete(id); },
      notify: (p, text) => this.rules?.notify(p, text), pay: (p, a) => { p.money = Math.round((p.money + a) * 100) / 100; },
      get cur() { return sim.rules?.money.cur ?? 'zł'; }, scale,
    });
    this.market = new MarketService({
      world: this.world, graph: () => sim.traffic?.graph ?? null, stops: () => sim.transit?.tt.data.stops ?? [],
      now: () => { if (!sim.transit) return null; const lt = sim.transit.local(); return { date: lt.date, sec: lt.sec }; },
      spawn: (k, x, y, z, yaw) => this.spawn(k, x, y, z, yaw), despawn: id => { this.entities.delete(id); },
      get cur() { return sim.rules?.money.cur ?? 'zł'; }, scale, side: this.world.key === 'londyn' ? -1 : 1,
    });
    return this.traffic = new Traffic({
      world: this.world,
      spawn: (k, x, y, z, yaw) => this.spawn(k, x, y, z, yaw),
      despawn: id => { this.entities.delete(id); },
      obstacles: () => {
        const out: Entity[] = []; for (const p of this.players.values()) { const e = this.controlled(p); if (!e.hide) out.push(e); }
        if (this.peds) for (const p of this.peds.peds.values()) out.push(p.e);
        if (this.rules) for (const e of this.rules.police.entities()) if (e.kind === 'walker') out.push(e);
        return out;
      },
      bodies: () => this.bodies,
      bumped: (e, dv, px, pz) => { // auto NPC wjechało w pojazd gracza: pchnięcie, przy mocnym uderzeniu obrażenia
        const fx = -Math.sin(e.yaw), fz = -Math.cos(e.yaw); e.speed += px * fx + pz * fz;
        for (const q of this.players.values()) if (q.vehicle === e.id) { if (dv > 8) this.rules?.hurt(q, Math.round((dv - 8) * 2.5), 'wypadek'); if (dv > 3 && !q.passenger) this.rules?.notify(q, `Wjechało w ciebie auto (${Math.round(dv * 3.6)} km/h)`); }
      },
      boardPed: (x, z, r) => {
        if (!this.peds) return false;
        for (const q of this.peds.peds.values()) if (q.flee <= 0 && Math.hypot(q.e.x - x, q.e.z - z) < r) { this.peds.peds.delete(q.e.id); this.entities.delete(q.e.id); return true; }
        return false;
      },
    });
  }
  /** Krok ruchu ulicznego: t = czas zegara [s], hour = godzina lokalna. */
  stepTraffic(t: number, hour: number): void {
    if (!this.traffic) return;
    this.updateBodies();
    const pts: { x: number; z: number }[] = []; for (const p of this.players.values()) { const w = this.entity(p.walker); pts.push({ x: w.x, z: w.z }); }
    this.traffic.step(SIM_DT, t, hour, pts);
    this.peds?.step(SIM_DT, hour, pts);
    this.taxi?.step(SIM_DT);
    this.cab?.step(SIM_DT);
    if (!this.trafficRules) this.trafficRules = new TrafficRules({
      graph: () => this.traffic?.graph ?? null, light: (n, hd, tt) => this.traffic!.light(n, hd, tt),
      fine: (p, amount, text) => { const cur = this.rules?.money.cur ?? 'zł', paid = Math.min(p.money, amount); p.money = Math.round((p.money - paid) * 100) / 100; this.rules?.notify(p, `${text} ${amount} ${cur}${paid < amount ? ` (pobrano ${paid.toFixed(0)} ${cur})` : ''}.`); },
      crime: (p, n, text) => this.rules?.crime(p, n, text), reported: id => !!this.rules?.isReported(id), notify: (p, text) => this.rules?.notify(p, text),
    });
    { const drivers: { p: PlayerState; car: Entity }[] = []; for (const p of this.players.values()) if (p.vehicle != null && !p.passenger) { const car = this.entities.get(p.vehicle); if (car && car.kind === 'car') drivers.push({ p, car }); } this.trafficRules.step(SIM_DT, t, drivers); }
    if (this.market && this.tick % 15 === 0) this.market.step(pts);
    this.rules?.step(SIM_DT, t);
  }

  /** Przeniesienie pieszego gracza w punkt (teleport, szpital, komisariat). */
  place(p: PlayerState, x: number, z: number): void {
    const w = this.entity(p.walker); w.x = x; w.z = z; w.y = this.world.surfaceAt(x, z, 1e6); w.reg = -1; w.hide = false;
    p.viewSeq++; p.viewYaw = w.yaw; p.viewPitch = 0;
  }

  /** Przejęcie auta NPC albo radiowozu: kierowca wyrzucony (ucieka chodnikiem), gracz siada za kierownicą. */
  private hijack(p: PlayerState, v: Entity): boolean {
    if (Math.abs(v.speed) > 2) return false;
    if (this.rules?.police.isUnitCar(v.id)) { this.rules.police.release(v.id); this.rules.crime(p, 2, 'Kradzież radiowozu'); this.enter(p, v); return true; }
    const parked = !!this.traffic?.isParked(v.id);
    if (!this.traffic || !this.traffic.release(v.id)) return false;
    this.rules?.theft(p, v, !parked);
    if (parked) { v.speed = 0; this.enter(p, v); return true; } // zaparkowane: bez kierowcy
    const rx = Math.cos(v.yaw), rz = -Math.sin(v.yaw), side = this.world.key === 'londyn' ? 1 : -1; // drzwi kierowcy
    this.peds?.flee(v.x + rx * 1.8 * side, v.z + rz * 1.8 * side);
    v.speed = 0; this.enter(p, v); return true;
  }

  /** walka i strzały (punkt 28): shared/src/game/fight.ts */
  readonly fight: Fight;
  constructor(readonly world: World) {
    this.loot = new LootService(this.world);
    const sim = this;
    this.fight = new Fight({
      world, entities: () => this.entities.values(), players: () => this.players.values(), entity: id => this.entities.get(id),
      spawn: (k, x, y, z, yaw) => this.spawn(k, x, y, z, yaw), despawn: id => { this.entities.delete(id); },
      get rules() { return sim.rules; }, get peds() { return sim.peds; },
      officers: function* () { if (sim.rules) for (const e of sim.rules.police.entities()) if (e.kind === 'walker') yield e; },
      dropOfficer: id => { sim.rules?.police.dropOfficer(id); },
      sidewalk: (x, z) => {
        const g = sim.peds?.graph, n = g?.nearest(x, z);
        if (g && n) { const q = { x: 0, z: 0, yaw: 0 }; g.pose(n.e, n.s, 0, q); return [q.x, q.z]; }
        return world.blocked(x, z) ? null : [x, z];
      },
    });
  }

  // ---------- byty ----------
  spawn(kind: EntityKind, x: number, y: number, z: number, yaw = 0): Entity {
    const e: Entity = { id: this.allocId(), kind, x, y, z, yaw, pitch: 0, speed: 0, vx: 0, vy: 0, vz: 0, roll: 0, tilt: 0, reg: -1, air: false, lift: 0, driver: null, pass: [], hide: false, owner: null };
    this.entities.set(e.id, e);
    return e;
  }
  entity(id: number): Entity { return this.entities.get(id)!; }
  /** Id bytu 1..65535 (sieć przesyła 16 bitów); po przepełnieniu wraca do wolnych. */
  private allocId(): number {
    for (let i = 0; i < 65535; i++) { const id = this.nextId; this.nextId = this.nextId >= 65535 ? 1 : this.nextId + 1; if (!this.entities.has(id)) return id; }
    throw new Error('Brak wolnych id bytów');
  }

  /** Nowy gracz (opcjonalnie w zapamiętanym miejscu). */
  addPlayer(name: string, at?: { x: number; y: number; z: number; yaw: number }): PlayerState {
    const pose = this.world.spawnPose();
    const w = this.spawn('walker', pose.x, pose.y, pose.z, pose.yaw);
    w.pitch = pose.pitch; w.reg = pose.reg ? pose.reg.id : -1;
    if (at) { Object.assign(w, at); const g = this.world.support(w.x, w.z, w.y); w.reg = g && g.r ? g.r.id : -1; }
    const used = new Set([...this.players.values()].map(q => q.color));
    const color = PLAYER_COLORS.find(c => !used.has(c)) ?? PLAYER_COLORS[this.players.size % PLAYER_COLORS.length];
    const p: PlayerState = { id: w.id, name, walker: w.id, vehicle: null, passenger: false, ride: null, color, hp: 100, food: HUNGER.max, money: START_MONEY, wanted: 0, seenAt: 0, hurtAt: 0, dead: 0, viewSeq: 1, viewYaw: w.yaw, viewPitch: w.pitch };
    w.owner = p.id;
    this.players.set(p.id, p);
    return p;
  }
  removePlayer(id: number): void {
    const p = this.players.get(id); if (!p) return;
    if (p.vehicle != null) this.leaveSeat(p, this.entity(p.vehicle));
    this.entities.delete(p.walker); this.players.delete(id); this.inputs.delete(id);
  }

  modeOf(p: PlayerState): Mode {
    if (p.vehicle == null) return 'walk';
    const v = this.entity(p.vehicle); return v.kind === 'heli' ? (v.v === 1 ? 'fly' : 'heli') : 'car';
  }
  /** Byt, za którym podąża gracz (pieszy albo pojazd, także jako pasażer). */
  controlled(p: PlayerState): Entity { return this.entity(p.vehicle ?? p.walker); }
  /** Byt, którym gracz steruje (null dla pasażera). */
  driven(p: PlayerState): Entity | null { return p.passenger || p.ride || p.inLift || p.dead ? null : this.controlled(p); }

  // ---------- wejście ----------
  setInput(pid: number, cmd: InputCmd): void { this.inputs.set(pid, cmd); }

  /** Polecenie gracza; zwraca komunikat dla gracza (np. „drzwi zamknięte”) albo undefined. */
  command(pid: number, c: Command): string | undefined {
    const p = this.players.get(pid); if (!p || p.dead) return;
    if (c.type === 'eat') return this.eat(p, String(c.n));
    if (c.type === 'dev') return this.devSet(p, c);
    if (p.ride) {
      if (c.type === 'goStation') { this.leaveRide(p, null); }
      else if (c.type === 'enter' || c.type === 'alight' || c.type === 'mode') return this.alight(p);
      else return;
    }
    if (p.inLift) { // w kabinie windy: wybór piętra, wyjście (E / tryb); teleport i zmiana miejsca startu – poza windę
      if (c.type === 'lift') return this.lift(p, c.floor);
      if (c.type === 'enter' || c.type === 'alight' || c.type === 'mode') return this.liftExit(p);
      if (c.type === 'teleport' || c.type === 'spawnAt' || c.type === 'goStation') p.inLift = null; else if (c.type === 'kick' || c.type === 'pick') return;
    }
    if (c.type === 'spawnAt') {
      const sp = spawnsOf(this.world.key)[c.i]; if (!sp) return 'Nie ma takiego miejsca startu.';
      if (p.wanted > 0) return 'Nie możesz teraz zmienić miejsca – szuka cię policja.';
      if (p.dead) return;
      this.exitVehicle(p, false); const w = this.entity(p.walker);
      w.x = sp.x; w.z = sp.z; w.y = this.world.surfaceAt(sp.x, sp.z, 1e6); w.reg = -1; p.viewSeq++; p.viewYaw = w.yaw; p.viewPitch = 0; this.unstuck.set(p.id, 300);
      return `Jesteś: ${sp.name}.`;
    }
    if (c.type === 'teleport') {
      this.exitVehicle(p, false); const w = this.entity(p.walker);
      w.x = c.x; w.z = c.z; w.y = this.world.surfaceAt(c.x, c.z, 1e6); w.reg = -1; p.viewSeq++; p.viewYaw = w.yaw; p.viewPitch = 0;
      if (c.y != null && Number.isFinite(c.y)) { // na wysokość (np. piętro budynku): wnętrze wczytane od razu, stanie na podłodze
        this.syncInteriors(); for (const lv of this.world.interiors.live.values()) { const k = Math.round((c.y - lv.plan.f0) / lv.plan.H); if (k >= 0 && k < lv.plan.levels) this.world.interiors.ensureLevel(lv.plan.id, k); }
        const s = this.world.support(c.x, c.z, c.y); if (s) { w.y = s.h; w.reg = s.r ? s.r.id : -1; return; }
      }
      this.unstuck.set(p.id, 300); return;
    }
    if (c.type === 'shopBuy') return this.shopBuy(p, Number(c.poi), Number(c.item));
    if (c.type === 'gun') { this.fight.t = this.tick * SIM_DT; return this.fight.draw(p, c.n == null ? null : String(c.n)); }
    if (c.type === 'shoot') { this.fight.t = this.tick * SIM_DT; return this.fight.shoot(p, Number(c.yaw), Number(c.pitch), !!c.aim); }
    if (c.type === 'reload') { this.fight.t = this.tick * SIM_DT; return this.fight.reload(p); }
    if (c.type === 'black') return this.blackBuy(p, Number(c.item));
    if (c.type === 'drug') return this.drug(p, c.a, c.k, c.n);
    if (c.type === 'gang') { this.fight.t = this.tick * SIM_DT; const n = this.fight.spawnGang(p, Math.max(1, Math.min(6, Math.round(Number(c.n) || 3)))); return n ? `🛠 Gangsterzy z bronią: ${n}.` : 'Brak miejsca na gangsterów.'; }
    if (c.type === 'pickup') { // podniesienie przedmiotu do plecaka
      if (p.vehicle != null || p.ride) return;
      const w = this.entity(p.walker), q = this.loot.nearest(w.x, w.z, w.y); if (!q) return 'Nic tu nie leży.';
      if (invCount(p.inv) >= BACKPACK) return `Plecak pełny (${BACKPACK} rzeczy). Wyrzuć coś w telefonie (Plecak).`;
      this.loot.items.delete(q.id); const inv = p.inv ??= {}; inv[q.n] = (inv[q.n] ?? 0) + 1;
      return `Podniesiono: ${q.n} (plecak ${invCount(p.inv)}/${BACKPACK}).`;
    }
    if (c.type === 'drop') { // wyrzucenie z plecaka pod nogi
      const n = String(c.n), inv = p.inv ?? {}; if (!inv[n]) return 'Nie masz tego w plecaku.';
      inv[n]--; if (inv[n] <= 0) delete inv[n];
      const w = this.entity(p.walker); this.loot.drop(n, Math.round(w.x * 10) / 10, Math.round((w.y - (w.jy ?? 0)) * 100) / 100, Math.round(w.z * 10) / 10);
      return `Wyrzucono: ${n}.`;
    }
    if (c.type === 'buyCar') return this.buyCar(p, c.v);
    if (c.type === 'marketBuy') return this.market ? this.market.buy(p, this.entity(p.walker), String(c.id)) : 'Giełda jest niedostępna.';
    if (c.type === 'rereg') return this.rereg(p);
    if (c.type === 'cab') { if (!this.cab) return 'Praca kierowcy jest dostępna tylko z ruchem ulicznym.'; return c.on ? this.cab.start(p) : this.cab.stop(p); }
    if (c.type === 'taxi') {
      if (!this.taxi) return 'Taksówki są dostępne tylko z ruchem ulicznym.';
      if (c.cancel) return this.taxi.cancel(p);
      if (!Number.isFinite(c.x) || !Number.isFinite(c.z)) return; return this.taxi.order(p, [c.x!, c.z!]);
    }
    // pasażer taksówki: wysiadanie (E, tryb) z opłatą za przejechaną drogę
    if (p.passenger && p.vehicle != null && this.taxi?.isTaxi(p.vehicle) && (c.type === 'enter' || c.type === 'mode' || c.type === 'alight')) return this.taxi.alight(p);
    if (c.type === 'enter' && this.taxi?.tryBoard(p)) return;
    if (c.type === 'mode') this.setMode(p, c.mode, c.v);
    else if (c.type === 'kick') this.kick(p);
    else if (c.type === 'pick') return this.pick(p);
    else if (c.type === 'lift') return this.lift(p, c.floor);
    else if (c.type === 'intercom') return this.intercom(p, c.unit, c.line);
    else if (c.type === 'enter') { if (!this.board(p) && !this.door(p) && !this.search(p)) this.enterNearest(p); }
    else if (c.type === 'goStation') {
      const s = this.world.stations[c.station]; if (!s) return;
      this.exitVehicle(p, false);
      const pose = c.street ? this.world.streetPose(s) : this.world.platformPose(s);
      const w = this.entity(p.walker);
      Object.assign(w, { x: pose.x, y: pose.y, z: pose.z, yaw: pose.yaw, pitch: pose.pitch, reg: pose.reg ? pose.reg.id : -1 });
      p.viewSeq++; p.viewYaw = this.entity(p.walker).yaw; p.viewPitch = this.entity(p.walker).pitch;
    }
  }

  // ---------- krok ----------
  /** Obrysy tramwajów, autobusów i pociągów w promieniu ok. 220 m od graczy (odcinki składu, prędkość z położenia 0,5 s wcześniej). */
  private updateBodies(): void {
    this.bodies = []; const T = this.transit; if (!T) return;
    const now = T.clock.now(), seen = new Set<string>();
    for (const p of this.players.values()) {
      const w = this.entity(p.walker);
      for (const a of T.near([w.x - 220, w.z - 220, w.x + 220, w.z + 220], now)) {
        const kind = a.p.kind; if ((kind !== 'tram' && kind !== 'bus' && kind !== 'rail') || seen.has(a.key)) continue; seen.add(a.key);
        const prev = T.trip(a.key, now - 500), v = prev ? Math.max(0, (a.st.s - prev.st.s) / .5) : 0;
        const L = LENGTH[kind], n = kind === 'bus' ? 2 : kind === 'tram' ? 4 : 8, seg = L / n, hw = kind === 'bus' ? 1.3 : kind === 'tram' ? 1.2 : 1.45;
        let h = 0; for (let i = 0; i < a.key.length; i++) h = (Math.imul(h, 31) + a.key.charCodeAt(i)) | 0;
        for (let i = 0; i < n; i++) {
          const q = T.pose(a.p, a.st.s - L / 2 + (i + .5) * seg);
          this.bodies.push({ x: q.x, z: q.z, y: q.y, yaw: q.yaw, hl: seg / 2 + .05, hw, vx: -Math.sin(q.yaw) * v, vz: -Math.cos(q.yaw) * v, kind, id: -1 - ((h >>> 0) % 100000000) * 8 - i });
        }
      }
    }
  }

  step(): void {
    for (const p of this.players.values()) this.stepPlayer(p.id, this.inputs.get(p.id) ?? NO_INPUT);
    this.endStep();
  }

  /** Jeden krok sterowanego bytu gracza (serwer: jeden krok na jedno wejście klienta). */
  stepPlayer(pid: number, cmd: InputCmd): void {
    const p = this.players.get(pid);
    if (p?.inLift && Math.abs(cmd.f) > .5 && this.tick - (this.liftIn.get(p.id) ?? 0) > 30) this.liftExit(p); // w windzie: krok w stronę drzwi = wyjście (gdy otwarte)
    const e = p && this.driven(p); if (!e) return;
    const x = e.x, z = e.z, yaw = e.yaw, v0 = e.speed;
    stepEntity(e, cmd, SIM_DT, this.world);
    // zderzenia auta gracza (punkt 8): z autami (NPC, zaparkowanymi, rozbitymi, radiowozami, innych graczy) i z komunikacją miejską
    let crashed = false;
    if (e.kind === 'car') {
      const fx = -Math.sin(yaw), fz = -Math.cos(yaw), me = { ...carBody(e), vx: fx * v0, vz: fz * v0 };
      let hb: Body | null = null, he: Entity | null = null;
      for (const o of this.entities.values()) {
        if (o === e || o.kind !== 'car' || o.hide || Math.abs(o.x - e.x) > 14 || Math.abs(o.z - e.z) > 14 || Math.abs(o.y - e.y) > 2.5) continue;
        const ob = carBody(o); if (overlap(me, ob)) { hb = ob; he = o; break; }
      }
      if (!hb) for (const b of this.bodies) if (Math.abs(b.y - e.y) < 2.5 && overlap(me, b)) { hb = b; break; }
      if (hb) {
        crashed = true; const dv = impact(me, hb), m1 = massOf(me), m2 = massOf(hb);
        const vx = (me.vx * m1 + hb.vx * m2) / (m1 + m2), vz = (me.vz * m1 + hb.vz * m2) / (m1 + m2);
        const side = Math.sign((hb.x - e.x) * Math.cos(yaw) - (hb.z - e.z) * Math.sin(yaw)) || 1;
        const moved = he && this.traffic ? this.traffic.shove(he.id, dv, vx, vz, side * Math.min(2.5, dv * .12)) : false;
        e.x = x; e.z = z; e.yaw = yaw;
        // auto NPC przesunięte uderzeniem: jedziemy dalej wspólną prędkością (zderzenie niesprężyste); inaczej odbicie jak od ściany
        e.speed = moved && dv > 4 ? (vx * fx + vz * fz) * .9 : -.3 * v0;
        if (this.rules) for (const q of this.players.values()) if (q.vehicle === e.id) {
          if (dv > 12) this.rules.hurt(q, Math.round((dv - 12) * 3), 'wypadek');
          if (dv > 5 && !q.passenger) this.rules.notify(q, `Zderzenie: ${Math.round(dv * 3.6)} km/h${hb.kind === 'tram' ? ' z tramwajem' : hb.kind === 'bus' ? ' z autobusem' : ''}`);
        }
      }
    }
    // mocne uderzenie w budynek rani kierowcę i pasażerów
    if (!crashed && e.kind === 'car' && Math.abs(v0) > 12 && Math.sign(e.speed) !== Math.sign(v0) && this.rules) {
      const dmg = (Math.abs(v0) - 12) * 3;
      for (const q of this.players.values()) if (q.vehicle === e.id) this.rules.hurt(q, dmg, 'wypadek');
    }
  }

  /** Koniec kroku świata: pieszy siedzący w pojeździe jedzie razem z nim (zainteresowanie, zapis). */
  /** po teleporcie: gracze do sprawdzenia, czy nie stoją w budynku (kafle doczytują się z opóźnieniem) */
  private unstuck = new Map<number, number>();
  private freeNear(x: number, z: number): [number, number] | null {
    for (let r = 2; r <= 80; r += 2) for (let k = 0; k < 16; k++) { const a = k / 16 * Math.PI * 2, px = x + Math.cos(a) * r, pz = z + Math.sin(a) * r; if (!this.world.blocked(px, pz)) return [px, pz]; }
    return null;
  }

  endStep(): void {
    this.stepPicks();
    for (const p of this.players.values()) { // broń w ręku widoczna tylko pieszo; wyrzucona z plecaka – z ręki
      const w = this.entities.get(p.walker); if (!w) continue;
      const wk = p.gun as WeaponKey | null | undefined, wp = wk ? WEAPONS[wk] : null;
      if (wp && !p.inv?.[wp.name]) p.gun = null;
      w.gun = p.gun && p.vehicle == null && !p.ride && !p.dead ? GUN_CODE[p.gun as WeaponKey] : 0;
    }
    this.fight.step(SIM_DT, this.tick * SIM_DT);
    if (this.tick % 30 === 0) this.stepDrugs();
    this.loot.step(SIM_DT, [...this.players.values()].filter(p => p.vehicle == null && !p.dead).map(p => this.entity(p.walker)));
    for (const [pid, n] of this.unstuck) {
      const p = this.players.get(pid); if (!p || n <= 0) { this.unstuck.delete(pid); continue; } this.unstuck.set(pid, n - 1);
      const w = this.entity(p.walker); if (!this.world.tiles.has(tileKey(Math.floor(w.x / TILE_SIZE), Math.floor(w.z / TILE_SIZE)))) continue;
      if (this.world.blocked(w.x, w.z)) { const q = this.freeNear(w.x, w.z); if (q) { w.x = q[0]; w.z = q[1]; w.y = this.world.surfaceAt(q[0], q[1], 1e6); p.viewSeq++; } }
      this.unstuck.delete(pid);
    }
    if (this.transit) for (const p of this.players.values()) if (p.ride) {
      const a = this.transit.trip(p.ride), w = this.entity(p.walker);
      if (!a) { this.leaveRide(p, null); continue; } // kurs się skończył: wysiada na pętli
      if (a.st.terminal && a.st.stop === a.p.stops.length - 1) { this.leaveRide(p, this.transit.alightPose(a)); continue; }
      if (p.rideOff != null && a.st.stop >= p.rideOff) { this.rules?.notify(p, 'Wysiadasz.'); this.leaveRide(p, this.transit.alightPose(a)); continue; } // zatrzymanie na żądanie
      const q = this.transit.pose(a.p, a.st.s); w.x = q.x; w.y = q.y; w.z = q.z; w.yaw = q.yaw;
    }
    for (const p of this.players.values()) if (p.vehicle != null) {
      const v = this.entity(p.vehicle), wk = this.entity(p.walker); wk.x = v.x; wk.y = v.y; wk.z = v.z;
    }
    // wnętrza budynków wokół graczy (co 1/3 s)
    this.stepLifts(SIM_DT);
    if (this.tick % 10 === 0) this.syncInteriors();
    this.tick++;
  }

  /** Wnętrza wokół graczy: plany budynków, piętra, regiony chodzenia. */
  syncInteriors(): void {
    const pts: { x: number; y: number; z: number }[] = [];
    for (const p of this.players.values()) { const w = this.entity(p.walker); pts.push({ x: w.x, y: w.y, z: w.z }); }
    this.world.interiors.sync(pts);
  }

  /** Limity ruchu (ustawienie gry): najwięcej aut i pieszych wokół gracza w szczycie. */
  setTrafficLimits(cars: number, peds: number): void {
    if (this.traffic && Number.isFinite(cars)) this.traffic.maxPerPlayer = Math.max(0, Math.min(500, Math.round(cars)));
    if (this.peds && Number.isFinite(peds)) this.peds.max = Math.max(0, Math.min(400, Math.round(peds)));
  }

  /** Włącza / wyłącza wnętrza budynków; gracz stojący w środku wychodzi na ulicę obok. */
  setInteriors(on: boolean): void {
    if (!on) for (const p of this.players.values()) {
      if (p.vehicle != null || p.ride) continue;
      const w = this.entity(p.walker); if (this.world.regions.get(w.reg)?.info.b == null) continue;
      const [x, z] = this.world.freeSpot(w.x, w.z, 0, true); this.place(p, x, z);
    }
    this.world.interiors.setEnabled(on);
  }

  /** Otwiera / zamyka najbliższe drzwi w zasięgu ręki (pierwszeństwo przed pojemnikiem, gdy drzwi są bliżej niż 1 m). */
  door(p: PlayerState): boolean {
    if (p.vehicle != null || p.ride) return false;
    const w = this.entity(p.walker), I = this.world.interiors, d = I.nearDoor(w.x, w.z, w.y);
    const sd = this.world.nearShopDoor(w.x, w.z, w.y);
    if (sd && (!d || sd.dist < d.dist)) return this.shopDoor(p, sd.f, sd.id, false);
    if (!d || (d.dist > 1 && I.container(w.x, w.z, w.y))) return false;
    if ((d.code & DOOR_LOCKED) && !(d.code & DOOR_BROKEN)) { this.rules?.notify(p, 'Zamknięte na klucz — możesz wyważyć drzwi (B / przycisk Wyważ)'); return true; }
    this.setDoorCode(d.d.id, d.code ^ DOOR_OPEN);
    return true;
  }

  /** Winda (punkt 23): gracz przy drzwiach windy jedzie na wybrane piętro – staje przed drzwiami windy na tym piętrze. */
  /** Winda (punkt 23, 36). Na podeście: piętro bieżące – wezwanie kabiny; inne piętro przy otwartej kabinie – wejście i jazda.
   *  W kabinie: dopisanie piętra do kolejki. Kabina jedzie naprawdę (stepLifts), gracz razem z nią. */
  lift(p: PlayerState, floor: number): string | undefined {
    if (p.vehicle != null || p.ride || p.dead) return;
    const I = this.world.interiors;
    if (p.inLift) {
      const g = this.liftGeo(p.inLift); if (!g) { p.inLift = null; return; }
      const k = Math.max(0, Math.min(g.plan.levels - 1, Math.floor(floor)));
      this.liftCall(g.id, k); this.liftT.set(g.id, Math.min(this.liftT.get(g.id) ?? 0, 1.2)); return; // drzwi zamykają się zaraz po wyborze
    }
    const w = this.entity(p.walker), L = I.nearLift(w.x, w.z, w.y); if (!L) return 'Podejdź do drzwi windy.';
    const id = L.plan.id + '/' + L.core, s = I.liftState(L.plan, L.core), here = s.st !== 2 && Math.abs(s.y - (L.plan.f0 + L.floor * L.plan.H)) < .05;
    const k = Math.max(0, Math.min(L.levels - 1, Math.floor(floor)));
    if (!here) { this.liftCall(id, L.floor); return `Winda jedzie (teraz: ${this.floorText(Math.round((s.y - L.plan.f0) / L.plan.H))}) – poczekaj, aż otworzy drzwi.`; }
    if (s.st === 0) { this.setLift(id, { ...s, st: 1 }); this.liftQ.set(id, this.liftQ.get(id) ?? []); this.liftT.set(id, 5); }
    if (k === L.floor) return;
    // wejście do kabiny: środek kabiny, przodem do drzwi
    const g = this.liftGeo(id)!; p.inLift = id; this.liftIn.set(p.id, this.tick);
    Object.assign(w, { x: g.cx, z: g.cz, y: s.y, reg: -1, yaw: g.yawOut }); w.vy = 0; w.jy = 0; p.viewSeq++; p.viewYaw = g.yawOut; p.viewPitch = 0;
    this.liftCall(id, k); this.liftT.set(id, 1.2);
  }
  private floorText(k: number): string { return k === 0 ? 'parter' : 'piętro ' + k; }
  /** Wyjście z kabiny na podest (drzwi otwarte – kabina stoi na piętrze). */
  liftExit(p: PlayerState): string | undefined {
    const id = p.inLift; if (!id) return; const g = this.liftGeo(id); if (!g) { p.inLift = null; return; }
    const s = this.world.interiors.liftState(g.plan, g.core); if (s.st === 2) return 'Winda jedzie – wysiądziesz, gdy otworzy drzwi.';
    if (s.st === 0) this.setLift(id, { ...s, st: 1 }), this.liftQ.set(id, this.liftQ.get(id) ?? []); // stoi zamknięta: przycisk otwierania drzwi
    const k = Math.round((s.y - g.plan.f0) / g.plan.H), q = g.out(k), w = this.entity(p.walker), sp = this.world.support(q.x, q.z, q.y);
    Object.assign(w, { x: q.x, z: q.z, y: sp ? sp.h : q.y, reg: sp?.r ? sp.r.id : -1 }); w.vy = 0; w.jy = 0; p.inLift = null;
    this.liftT.set(id, Math.max(this.liftT.get(id) ?? 0, 2));
  }
  /** Geometria kabiny: plan, klatka, środek kabiny (świat), kierunek wyjścia, miejsce na podeście przed drzwiami na piętrze k. */
  private liftGeo(id: string): { id: string; plan: Plan; core: number; cx: number; cz: number; yawOut: number; out: (k: number) => { x: number; z: number; y: number } } | null {
    const [pid, ci] = id.split('/').map(Number), lv = this.world.interiors.live.get(pid); if (!lv) return null;
    const plan = lv.plan, co = plan.cores[ci]; if (!co?.lift) return null;
    const cxm = (co.r.x0 + co.r.x1) / 2, [cx, cz] = toWorld(plan.frame, cxm, co.r.y1 - LIFT_D / 2), f = plan.frame;
    return { id, plan, core: ci, cx, cz, yawOut: Math.atan2(-f.uz, f.ux), out: k => { const [x, z] = toWorld(f, cxm, co.r.y1 - LIFT_D - .45); return { x, z, y: plan.f0 + k * plan.H }; } };
  }
  /** Zamówienie kabiny na piętro k (kolejka bez powtórzeń). */
  private liftCall(id: string, k: number): void { const q = this.liftQ.get(id) ?? []; if (!q.includes(k)) q.push(k); this.liftQ.set(id, q); }
  private setLift(id: string, s: LiftState): void { this.world.interiors.lifts.set(id, s); this.liftEvents.push([id, s]); }
  /** Krok wind: jazda kabin (LIFT_V), drzwi otwarte LIFT_OPEN s na przystanku, gracze w kabinach jadą razem z nimi. */
  private stepLifts(dt: number): void {
    const I = this.world.interiors;
    for (const [id, q] of this.liftQ) {
      const g = this.liftGeo(id); if (!g) continue;
      const s0 = I.liftState(g.plan, g.core), s: LiftState = { ...s0 }, F = (k: number) => g.plan.f0 + k * g.plan.H; let ch = false;
      const next = () => { // następne piętro z kolejki
        while (q.length) {
          const ty = F(q[0]); if (Math.abs(ty - s.y) < .05) { q.shift(); s.y = ty; s.to = ty; s.st = 1; this.liftT.set(id, LIFT_OPEN); ch = true; return; }
          s.to = ty; s.st = 2; ch = true; return;
        }
      };
      if (s.st === 2) {
        const d = s.to - s.y, st = LIFT_V * dt;
        if (Math.abs(d) <= st) { s.y = s.to; s.st = 1; this.liftT.set(id, LIFT_OPEN); if (q.length && Math.abs(F(q[0]) - s.y) < .05) q.shift(); ch = true; }
        else { s.y += Math.sign(d) * st; if (this.tick % 15 === 0) ch = true; else I.lifts.set(id, s); } // klient przewiduje ruch, korekta co 0,5 s
      } else if (s.st === 1) {
        const t = (this.liftT.get(id) ?? 0) - dt; this.liftT.set(id, t);
        if (t <= 0) { if (q.length) next(); else { s.st = 0; ch = true; } }
      } else next();
      if (ch) this.setLift(id, s);
      if (!q.length && s.st === 0) { this.liftQ.delete(id); this.liftT.delete(id); }
    }
    for (const p of this.players.values()) if (p.inLift) { // pasażerowie kabiny
      const g = this.liftGeo(p.inLift); if (!g || p.dead) { p.inLift = null; continue; }
      const w = this.entity(p.walker), s = I.liftState(g.plan, g.core); w.x = g.cx; w.z = g.cz; w.y = s.y; w.vy = 0; w.jy = 0; w.reg = -1;
    }
  }

  /** domofon: lokal -> czas [s], do którego się nie odezwie (po rozmowie) */
  private calls = new Map<string, number>();
  /** Domofon (punkt 24): dzwonek z zamkniętych drzwi klatki do mieszkania; przy udanej wymówce lokator otwiera drzwi. */
  intercom(p: PlayerState, unit: number, line: number): string | undefined {
    if (p.vehicle != null || p.ride || p.dead) return;
    const w = this.entity(p.walker), I = this.world.interiors, d = I.nearDoor(w.x, w.z, w.y);
    if (!d || !d.d.ext) return 'Podejdź do drzwi wejściowych.';
    const list = intercomUnits(d.plan, d.d), u = list?.find(q => q.idx === unit); if (!u) return 'Nie ma takiego lokalu w tej klatce.';
    if (d.open || !(d.code & DOOR_LOCKED) || (d.code & DOOR_BROKEN)) return 'Drzwi nie są zamknięte – możesz wejść.';
    const key = d.d.id + '/' + unit, t = this.tick * SIM_DT, L = INTERCOM_LINES[line] ?? INTERCOM_LINES[0];
    if ((this.calls.get(key) ?? 0) > t) { this.rules?.notify(p, `Lokal ${u.nr}: cisza (lokator się rozłączył).`); return; }
    const a = intercomAnswer(this.hourNow(), line, Math.random(), Math.random());
    if (a.answered) this.calls.set(key, t + 20);
    this.rules?.notify(p, `📟 Lokal ${u.nr}: „${L.text}” – ${a.answered ? 'lokator: ' : ''}${a.reply}`);
    if (a.opens) this.setDoorCode(d.d.id, d.code | DOOR_OPEN); // lokator otworzył: drzwi otwarte (zamek zostaje – po zamknięciu znów na klucz)
  }

  /** Godzina lokalna w grze (0..24). */
  private hourNow(): number { return this.transit ? this.transit.local().sec / 3600 : 12; }
  /** Czy sklep jest teraz zamknięty (poza godzinami otwarcia). */
  shopClosed(f: Front): boolean { return !isOpen(shopKind(f.p), this.hourNow()); }

  /** Drzwi sklepu w witrynie (punkt 34): otwieranie i zamykanie (E), zamknięty sklep – drzwi zatrzaśnięte; wyważenie (B, 3 kopniaki):
   *  sklep z alarmem – od razu policja (2 gwiazdki), bez alarmu – jak włamanie do mieszkania (1 gwiazdka). */
  private shopDoor(p: PlayerState, f: Front, id: string, kick: boolean): boolean {
    const code = this.world.interiors.doorCode(id), open = (code & DOOR_OPEN) !== 0, broken = (code & DOOR_BROKEN) !== 0, k = shopKind(f.p);
    const locked = !broken && this.shopClosed(f);
    if (!kick) {
      if (!open && locked) { this.rules?.notify(p, `${f.text}: zamknięte (czynne ${k.open}:00–${k.close}:00). Możesz wyważyć drzwi (B)${shopAlarm(f.p.id) ? ' – uwaga, sklep może mieć alarm' : ''}.`); return true; }
      this.setDoorCode(id, code ^ DOOR_OPEN); return true;
    }
    if (open) return false;
    if (!locked) { this.setDoorCode(id, code | DOOR_OPEN); return true; } // otwarty sklep: kopniak otwiera
    return this.force(p, id, false, f);
  }

  /** Wyważanie zamkniętych drzwi (punkt 25): kopniaki (BREAKIN.kicks) albo jedno podważenie łomem. Każde uderzenie robi hałas –
   *  policję wzywa świadek w jego zasięgu (Rules.noise); bez świadków włamanie uchodzi na sucho. Sklep z alarmem: policja zawsze. */
  private force(p: PlayerState, id: string, indoor: boolean, shop: Front | null): boolean {
    const w = this.entity(p.walker), bar = !!p.inv?.[TOOLS.crowbar], t = this.tick * SIM_DT, k = this.kicks.get(id);
    const fresh = !k || t - k[1] >= BREAKIN.kickGap, n = fresh ? 1 : k[0] + 1, need = bar ? 1 : BREAKIN.kicks;
    const what = shop ? `Włamanie do sklepu ${shop.text}` : 'Włamanie';
    let rep = !fresh && k[2];
    if (!rep && this.rules) rep = this.rules.noise(p, w.x, w.y, w.z, noiseRange(bar ? 'crowbar' : 'kick', indoor), what);
    if (n < need) { this.kicks.set(id, [n, t, rep]); this.rules?.notify(p, `Kopniak w drzwi${shop ? ' sklepu' : ''} (${n}/${need})${rep ? '' : ' · nikt nie słyszy'}`); return true; }
    this.kicks.delete(id);
    this.setDoorCode(id, DOOR_OPEN | DOOR_BROKEN);
    if (shop && shopAlarm(shop.p.id)) this.rules?.crime(p, 2, `${what}: włączył się alarm, policja w drodze`, PURSUIT.alarm);
    else if (!rep) this.rules?.notify(p, `${bar ? 'Drzwi podważone łomem' : 'Drzwi wyważone'} – nikt nie słyszał, policja nie została wezwana`);
    return true;
  }

  /** Najbliższe drzwi zamknięte na klucz (mieszkanie, klatka) albo zamkniętego sklepu w zasięgu ręki. */
  private lockedDoor(p: PlayerState): { id: string; indoor: boolean; shop: Front | null } | null {
    const w = this.entity(p.walker), d = this.world.interiors.nearDoor(w.x, w.z, w.y), sd = this.world.nearShopDoor(w.x, w.z, w.y);
    if (sd && (!d || sd.dist < d.dist)) {
      const code = this.world.interiors.doorCode(sd.id);
      return !(code & DOOR_OPEN) && !(code & DOOR_BROKEN) && this.shopClosed(sd.f) ? { id: sd.id, indoor: false, shop: sd.f } : null;
    }
    return d && !d.open && (d.code & DOOR_LOCKED) && !(d.code & DOOR_BROKEN) ? { id: d.d.id, indoor: !d.d.ext, shop: null } : null;
  }

  /** Wytrych (punkt 25): cicho (mały zasięg hałasu), ale trwa BREAKIN.pickTime s przy drzwiach i może pęknąć. */
  pick(p: PlayerState): string | undefined {
    if (p.vehicle != null || p.ride || p.dead) return;
    if (!p.inv?.[TOOLS.pick]) return 'Nie masz wytrycha – kupisz go w sklepie z narzędziami.';
    if (this.picks.has(p.id)) return 'Już otwierasz zamek…';
    const L = this.lockedDoor(p); if (!L) return 'W zasięgu ręki nie ma zamkniętych drzwi.';
    const w = this.entity(p.walker);
    this.picks.set(p.id, { id: L.id, x: w.x, z: w.z, t: this.tick * SIM_DT, shop: L.shop });
    this.rules?.noise(p, w.x, w.y, w.z, noiseRange('pick', L.indoor), L.shop ? `Włamanie do sklepu ${L.shop.text}` : 'Włamanie');
    return `Otwierasz zamek wytrychem (${BREAKIN.pickTime} s) – nie odchodź od drzwi.`;
  }

  private stepPicks(): void {
    const t = this.tick * SIM_DT;
    for (const [pid, k] of [...this.picks]) {
      const p = this.players.get(pid), w = p && this.entities.get(p.walker);
      if (!p || !w || p.dead || p.vehicle != null || p.ride) { this.picks.delete(pid); continue; }
      if (Math.hypot(w.x - k.x, w.z - k.z) > BREAKIN.pickMove) { this.picks.delete(pid); this.rules?.notify(p, 'Przerwano otwieranie zamka.'); continue; }
      if (t - k.t < BREAKIN.pickTime) continue;
      this.picks.delete(pid);
      if (rng(`wytrych${k.id}#${this.tick}`)() < BREAKIN.pickBreak) {
        const inv = p.inv ?? {}; if (inv[TOOLS.pick]) { inv[TOOLS.pick]--; if (inv[TOOLS.pick] <= 0) delete inv[TOOLS.pick]; }
        this.rules?.notify(p, 'Wytrych pękł w zamku – drzwi dalej zamknięte.'); continue;
      }
      this.setDoorCode(k.id, this.world.interiors.doorCode(k.id) | DOOR_OPEN); // zamek cały: po zamknięciu drzwi znów na klucz
      if (k.shop && shopAlarm(k.shop.p.id)) this.rules?.crime(p, 2, `Włamanie do sklepu ${k.shop.text}: włączył się alarm, policja w drodze`, PURSUIT.alarm);
      else this.rules?.notify(p, 'Zamek puścił – drzwi otwarte, bez śladów włamania.');
    }
  }

  private setDoorCode(id: string, code: number): void { if (this.world.interiors.setDoor(id, code)) this.doorEvents.push([id, code]); }

  /** Kopniak w najbliższe drzwi: zamknięte na klucz puszczają po BREAKIN.kicks kopniakach albo jednym podważeniu łomem (wyważone: otwarte, już bez zamka). */
  kick(p: PlayerState): boolean {
    if (p.vehicle != null || p.ride || p.dead) return false;
    const w = this.entity(p.walker), d = this.world.interiors.nearDoor(w.x, w.z, w.y);
    const sd = this.world.nearShopDoor(w.x, w.z, w.y);
    const target = this.hitTarget(p);
    if (target && (!d || d.open || target.d < d.dist) && (!sd || target.d < sd.dist)) return this.hit(p, target.e); // człowiek bliżej niż drzwi: cios
    if (sd && (!d || sd.dist < d.dist)) return this.shopDoor(p, sd.f, sd.id, true);
    if (!d || d.open) return false;
    if (!(d.code & DOOR_LOCKED) || (d.code & DOOR_BROKEN)) { this.setDoorCode(d.d.id, d.code | DOOR_OPEN); return true; } // nie na klucz: kopniak otwiera
    return this.force(p, d.d.id, !d.d.ext, null);
  }

  /** cele ciosów z zleceń (dłużnik, „frajer”): id bytu -> reakcja na cios (punkt 27) */
  readonly hitHooks = new Map<number, (p: PlayerState, e: Entity) => void>();
  /** ostatnie zgłoszenie bójki: id celu -> czas [s] (jedna bójka = jedno zgłoszenie) */
  private fights = new Map<number, number>();
  /** Człowiek (pieszy NPC, policjant, inny gracz, cel zlecenia) w zasięgu ręki przed graczem. */
  hitTarget(p: PlayerState): { e: Entity; d: number } | null {
    const w = this.entity(p.walker), fx = -Math.sin(w.yaw), fz = -Math.cos(w.yaw); let best: { e: Entity; d: number } | null = null;
    for (const e of this.entities.values()) {
      if (e.kind !== 'walker' || e === w || e.hide || Math.abs(e.y - w.y) > 1.5) continue;
      const dx = e.x - w.x, dz = e.z - w.z, d = Math.hypot(dx, dz);
      if (d > HIT.reach || (d > .4 && (dx * fx + dz * fz) / d < .2)) continue; // przed graczem
      if (!best || d < best.d) best = { e, d };
    }
    return best;
  }
  /** Pobicie (punkt 27): cios w człowieka przed graczem. Hałas bójki – świadkowie dzwonią na policję (Rules.noise);
   *  pieszy po ciosie przewraca się i po chwili wstaje; uderzenie policjanta to od razu 2 gwiazdki. */
  hit(p: PlayerState, e: Entity): boolean {
    const w = this.entity(p.walker), t = this.tick * SIM_DT;
    w.yaw = Math.atan2(-(e.x - w.x), -(e.z - w.z));
    const hook = this.hitHooks.get(e.id);
    if (hook) hook(p, e);
    else if (e.police) { this.rules?.crime(p, 2, 'Napaść na policjanta'); return true; }
    else if (this.peds?.peds.has(e.id)) { this.peds.knock(e.id, 10); this.rules?.notify(p, 'Cios – przechodzień leży.'); }
    else { const q = [...this.players.values()].find(o => o.walker === e.id); if (q) { this.rules?.hurt(q, 12, `pobicie (${p.name})`); this.rules?.notify(q, `${p.name} cię uderzył (-12 zdrowia)`); } }
    if (t - (this.fights.get(e.id) ?? -1e9) > HIT.report) { // świadkowie bójki (jedno zgłoszenie na bójkę)
      this.fights.set(e.id, t);
      if (this.rules?.noise(p, w.x, w.y, w.z, HIT.noise, 'Pobicie') === false && !hook) this.rules.notify(p, 'Nikt nie widział bójki.');
    }
    return true;
  }

  /** Przeszukanie pojemnika (szafa, lodówka, kasa...) w zasięgu ręki. */
  search(p: PlayerState): boolean {
    if (!this.rules || p.vehicle != null) return false;
    const w = this.entity(p.walker), c = this.world.interiors.container(w.x, w.z, w.y); if (!c) return false;
    this.rules.search(p, c.item); return true;
  }

  // ---------- komunikacja miejska ----------
  /** Wsiada do pojazdu komunikacji stojącego na przystanku obok. */
  board(p: PlayerState): boolean {
    if (!this.transit || p.vehicle != null || p.ride) return false;
    const w = this.entity(p.walker), a = this.transit.boardable(w.x, w.y, w.z); if (!a) return false;
    p.ride = a.key; w.hide = true; w.reg = -1; this.rules?.fare(p); return true;
  }
  /** Wysiada, jeśli pojazd stoi na przystanku. */
  alight(p: PlayerState): string | undefined {
    if (!p.ride || !this.transit) return;
    const a = this.transit.trip(p.ride);
    if (a && a.st.stop < 0) { // w trakcie jazdy: zatrzymanie na żądanie – wysiada na najbliższym przystanku
      const n = this.transit.nextStop(a); if (!n) return 'Drzwi zamknięte: wysiądziesz na pętli.';
      if (p.rideOff === n.i) return `Już zgłoszone: wysiadasz na przystanku ${n.name}.`;
      p.rideOff = n.i; return `🔔 Zatrzymanie na żądanie: wysiądziesz na przystanku ${n.name}.`;
    }
    this.leaveRide(p, a ? this.transit.alightPose(a) : null);
  }
  private leaveRide(p: PlayerState, at: { x: number; y: number; z: number; yaw: number } | null): void {
    const w = this.entity(p.walker); p.ride = null; p.rideOff = null; w.hide = false;
    if (at) { w.x = at.x; w.y = at.y; w.z = at.z; w.yaw = at.yaw; }
    const g = this.world.support(w.x, w.z, w.y); if (g) { w.y = g.h; w.reg = g.r ? g.r.id : -1; } else w.reg = -1;
    w.pitch = 0; p.viewSeq++; p.viewYaw = w.yaw; p.viewPitch = 0;
  }

  /** Głód (punkt 11): zjedzenie / użycie rzeczy z plecaka (także w pojeździe, komunikacji i windzie). */
  eat(p: PlayerState, n: string): string {
    const inv = p.inv ?? {}; if (!inv[n]) return 'Nie masz tego w plecaku.';
    const v = consumable(n); if (!v) return `${n} – tego nie da się zjeść ani użyć.`;
    const full = !v.food || (p.food ?? HUNGER.max) >= HUNGER.max - 2;
    if (full && (!v.heal || p.hp >= 100)) return v.food ? 'Nie jesteś głodny.' : 'Nie potrzebujesz tego teraz (pełne zdrowie).';
    inv[n]--; if (inv[n] <= 0) delete inv[n];
    const got = consume(p, v); return `${v.food ? 'Zjedzono' : 'Użyto'}: ${n}${got ? ` (${got})` : ''}.`;
  }

  /** Tryb deweloperski: przełączniki (głód, policja, blokada gwiazdek) i ustawienie sytości, poszukiwania, zdrowia, pieniędzy. */
  devSet(p: PlayerState, c: Extract<Command, { type: 'dev' }>): string {
    const d = p.dev ??= {}, out: string[] = [], num = (v: unknown, lo: number, hi: number) => typeof v === 'number' && Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : null;
    if (typeof c.noHunger === 'boolean') { d.noHunger = c.noHunger; if (c.noHunger) p.food = HUNGER.max; out.push(`głód ${c.noHunger ? 'wyłączony' : 'włączony'}`); }
    if (typeof c.noPolice === 'boolean') { d.noPolice = c.noPolice; if (c.noPolice) { p.wanted = 0; p.heat = 0; } out.push(`policja ${c.noPolice ? 'wyłączona' : 'włączona'}`); }
    if (typeof c.lockWanted === 'boolean') { d.lockWanted = c.lockWanted; out.push(`poziom poszukiwania ${c.lockWanted ? 'zablokowany' : 'odblokowany'}`); }
    const f = num(c.food, 0, HUNGER.max); if (f != null) { p.food = f; out.push(`sytość ${Math.round(f)}%`); }
    const wv = num(c.wanted, 0, 5); if (wv != null) { p.heat = 0; // zgłoszenia w drodze (punkt 26) kasowane
      if (wv > 0 && d.noPolice) out.push('najpierw włącz policję');
      else { p.wanted = Math.round(wv); p.seenAt = this.rules?.t ?? 0; out.push(p.wanted ? `poszukiwany ${'★'.repeat(p.wanted)}` : 'bez poszukiwania'); }
    }
    const hv = num(c.hp, 1, 100); if (hv != null) { p.hp = hv; out.push(`zdrowie ${Math.round(hv)}`); }
    const mv = num(c.money, 0, 1e7); if (mv != null) { p.money = Math.round(mv * 100) / 100; out.push(`pieniądze ${p.money}`); }
    if (!d.noHunger && !d.noPolice && !d.lockWanted) delete p.dev;
    return out.length ? `🛠 Deweloper: ${out.join(', ')}.` : 'Deweloper: brak zmian.';
  }

  // ---------- sklepy i lokale (ekspedient) ----------
  /** Zakup u ekspedienta: sklep otwarty, gracz pieszo przy sklepie, pieniądze; w lokalu posiłek na miejscu, w sklepie do plecaka. */
  shopBuy(p: PlayerState, poiId: number, item: number): string {
    if (p.vehicle != null || p.ride) return 'Wysiądź i podejdź do sklepu.';
    const w = this.entity(p.walker); let poi = null;
    for (const t of this.world.tiles.values()) { const q = t.poi.find(o => o.id === poiId); if (q) { poi = q; break; } }
    if (!poi) return 'Nie ma takiego sklepu.';
    // sklep z witryną: zakupy tylko w środku (wejście drzwiami w witrynie); bez witryny (duże sklepy z wnętrzem): blisko
    let hasFront = false; for (const fr of this.world.fronts.values()) if (fr.some(f => f.p.id === poiId)) { hasFront = true; break; }
    if (hasFront) { if (!this.world.shopRooms.containing(w.x, w.z).some(q => q.h === poiId)) return 'Wejdź do sklepu (drzwi w witrynie), żeby zrobić zakupy.'; }
    else if (Math.hypot(poi.x - w.x, poi.z - w.z) > SHOP_R) return 'Podejdź bliżej do sklepu.';
    const k = shopKind(poi), it = k.items[item], h = this.transit ? this.transit.local().sec / 3600 : 12, cur = this.rules?.money.cur ?? 'zł';
    if (!it) return 'Nie ma takiego towaru.';
    if (!isOpen(k, h)) return `Zamknięte. Otwarte ${k.open}:00–${k.close}:00.`;
    const price = Math.round(it.price * (this.world.key === 'londyn' ? .35 : 1) * 100) / 100;
    if (p.money < price) return `${k.clerk}: „Brakuje panu ${(price - p.money).toFixed(2)} ${cur}.”`;
    // lokal gastronomiczny: posiłek na miejscu (bez plecaka); sklep: towar do plecaka (jedzenie i leki – z telefonu)
    const here = EAT_HERE.has(k.k) && (it.food || it.heal), ammo = isAmmo(it.n);
    if (!here && !ammo && invCount(p.inv) >= BACKPACK) return `Plecak pełny (${BACKPACK} rzeczy) – wyrzuć coś w telefonie (Plecak).`;
    p.money = Math.round((p.money - price) * 100) / 100;
    if (here) { const got = consume(p, it); return `${k.clerk}: „Smacznego!” ${it.n} za ${price.toFixed(2)} ${cur}${got ? ` (${got})` : ''}.`; }
    const inv = p.inv ??= {}, pack = ammo ? COMBAT.ammoPack[it.n] ?? 10 : 1; inv[it.n] = (inv[it.n] ?? 0) + pack;
    if (ammo) return `${k.clerk}: „Proszę bardzo.” ${it.n} (${pack} szt.) za ${price.toFixed(2)} ${cur} – masz ${inv[it.n]}.`;
    return `${k.clerk}: „Proszę bardzo.” ${it.n} za ${price.toFixed(2)} ${cur}${it.food || it.heal ? ' – w plecaku (zjedz / użyj w telefonie: Plecak)' : ''}.`;
  }

  /** Czarny rynek (punkt 28): kupno broni u kontaktu z półświatka przez telefon (ranga, pieniądze, plecak); dostawa od ręki. */
  blackBuy(p: PlayerState, item: number): string {
    const it = BLACK_MARKET[item]; if (!it) return 'Nie ma takiego towaru.';
    const who = NPCS.find(n => n.id === it.from)?.name ?? 'Kontakt', cur = this.rules?.money.cur ?? 'zł', r = rankOf(p.rep ?? 0);
    if (r.i < it.rank) return `${who}: „Nie znam cię. Pogadamy, jak coś znaczysz w mieście.”`;
    const price = Math.round(it.price * (this.world.key === 'londyn' ? .35 : 1));
    if (p.money < price) return `${who}: „${price} ${cur} albo nic.”`;
    const ammo = isAmmo(it.n); if (!ammo && invCount(p.inv) >= BACKPACK) return `Plecak pełny (${BACKPACK} rzeczy).`;
    p.money = Math.round((p.money - price) * 100) / 100;
    const inv = p.inv ??= {}, n = ammo ? COMBAT.ammoPack[it.n] ?? 10 : 1; inv[it.n] = (inv[it.n] ?? 0) + n;
    return `${who}: „Masz, i nie mów, skąd.” ${it.n}${ammo ? ` (${n} szt.)` : ''} za ${price} ${cur}.`;
  }

  // ---------- narkotyki (punkt 40) ----------
  /** popyt na ulicy i przechodnie, którzy już mieli kontakt z gracza towarem */
  readonly street = new StreetMarket();
  private siteId = 1;
  /** Najbliższe własne miejsce produkcji w zasięgu ręki. */
  private siteNear(p: PlayerState, k?: SiteKind): DrugSite | null {
    const w = this.entity(p.walker); let best: DrugSite | null = null, bd = DRUG.reach;
    for (const s of p.labs ?? []) { if (k && s.k !== k) continue; const d = Math.hypot(s.x - w.x, s.z - w.z); if (d <= bd && Math.abs(s.y - w.y) < 2) { bd = d; best = s; } }
    return best;
  }
  /** Środek miasta (pierwsze miejsce startu) – ceny wg dzielnicy. */
  private centre(): [number, number] { const s = spawnsOf(this.world.key)[0]; return s ? [s.x, s.z] : [0, 0]; }
  /** Polecenia towaru: uruchomienie produkcji, zbiór, sprzedaż na ulicy, hurt przez telefon. */
  drug(p: PlayerState, a: string, k?: string, n?: string): string | undefined {
    if (p.dead) return;
    const t = this.tick * SIM_DT, cur = this.rules?.money.cur ?? 'zł', inv = p.inv ??= {};
    const take = (item: string) => { inv[item]--; if (inv[item] <= 0) delete inv[item]; };
    if (a === 'bulk') { // hurt u Wąskiego (telefon): cały towar danego rodzaju, połowa ceny ulicznej z centrum
      const name = String(n); if (!isDrug(name) || !inv[name]) return 'Nie masz takiego towaru.';
      const q = inv[name], pay = Math.round(q * PRODUCTS[name].price * DRUG.bulk * (this.world.key === 'londyn' ? .35 : 1));
      delete inv[name]; p.money = Math.round((p.money + pay) * 100) / 100; p.rep = (p.rep ?? 0) + Math.min(10, q);
      return `Wąski: „Biorę wszystko.” ${name} ×${q} za ${pay} ${cur}.`;
    }
    if (p.vehicle != null || p.ride) return 'Wysiądź najpierw.';
    const w = this.entity(p.walker);
    if (a === 'set') {
      const kind = k === 'lab' ? 'lab' : 'grow', def = SITES[kind];
      const old = this.siteNear(p, kind);
      if (old && old.t0 != null) return `${def.name} już pracuje (${Math.round((progress(old, t) ?? 0) * 100)}%).`;
      if (!inv[def.feed]) return `Brak surowca: ${def.feed} (czarny rynek w telefonie: Broń).`;
      if (old) { take(def.feed); old.t0 = t; return `${def.name}: start, gotowe za ${Math.round(def.time / 60)} min.`; }
      if (!inv[def.kit]) return `Potrzebujesz: ${def.kit} (czarny rynek w telefonie: Broń).`;
      const b = this.world.support(w.x, w.z, w.y)?.r?.info.b;
      if (b == null) return `${def.name} tylko w budynku – w mieszkaniu albo piwnicy, nie na ulicy.`;
      if ((p.labs ?? []).length >= DRUG.maxSites) return `Masz już ${DRUG.maxSites} miejsca produkcji.`;
      take(def.kit); take(def.feed);
      (p.labs ??= []).push({ id: this.siteId++, k: kind, x: Math.round(w.x * 10) / 10, y: Math.round(w.y * 100) / 100, z: Math.round(w.z * 10) / 10, b, t0: t });
      return `${def.name} rozstawione. Gotowe za ${Math.round(def.time / 60)} min. ${kind === 'grow' ? 'Uważaj – zapach może ściągnąć policję.' : 'Uważaj – laboratorium może wybuchnąć.'}`;
    }
    if (a === 'take') {
      const s = this.siteNear(p); if (!s) return 'Tu nie ma twojej uprawy ani laboratorium.';
      const def = SITES[s.k], pr = progress(s, t);
      if (pr == null) return `${def.name} stoi puste – dosyp surowca (${def.feed}).`;
      if (pr < 1) return `${def.name}: jeszcze ${Math.ceil((1 - pr) * def.time / 60)} min.`;
      if (!inv[def.product] && invCount(p.inv) >= BACKPACK) return `Plecak pełny (${BACKPACK} rzeczy).`;
      inv[def.product] = (inv[def.product] ?? 0) + def.yield; s.t0 = null;
      return `Zebrano: ${def.product} ×${def.yield} (masz ${inv[def.product]}).`;
    }
    if (a === 'deal') {
      const name = Object.keys(PRODUCTS).sort((x, y) => PRODUCTS[y].price - PRODUCTS[x].price).find(q => inv[q]);
      if (!name) return 'Nie masz towaru na sprzedaż.';
      const tg = this.hitTarget(p), ped = tg && this.peds?.peds.get(tg.e.id);
      if (!tg || (!ped && !tg.e.police)) return 'Podejdź do przechodnia.';
      if (tg.e.police) { this.rules?.crime(p, DRUG.copStars, 'Próbowałeś sprzedać towar policjantowi'); return; }
      if (this.street.asked.has(tg.e.id)) return 'Ten przechodzień już cię zna – szukaj innych.';
      this.street.asked.add(tg.e.id);
      w.yaw = Math.atan2(-(tg.e.x - w.x), -(tg.e.z - w.z));
      const cop = this.rules ? [...this.rules.police.entities()].some(e => e.kind === 'walker' && Math.hypot(e.x - w.x, e.z - w.z) < DRUG.copR && Math.abs(e.y - w.y) < 3) : false;
      if (cop) { this.rules?.crime(p, DRUG.copStars, 'Handel na oczach policji'); return; }
      const r = rng(`deal/${tg.e.id}/${this.tick}`);
      if (r() < DRUG.refuse) {
        if (ped) ped.flee = 10;
        if (r() < DRUG.snitch) { this.rules?.crime(p, 1, 'Przechodzień nie chciał towaru', PURSUIT.call); return; }
        return 'Przechodzień: „Spadaj!” – nie kupił.';
      }
      const [cx, cz] = this.centre(), price = this.street.price(name, w.x, w.z, t, cx, cz, this.world.key === 'londyn' ? .35 : 1);
      take(name); this.street.sold(w.x, w.z, t); p.money = Math.round((p.money + price) * 100) / 100; p.rep = (p.rep ?? 0) + 1;
      return `Sprzedano: ${name} za ${price} ${cur} (zostało ${inv[name] ?? 0}).`;
    }
    return;
  }
  /** Ryzyko produkcji co sekundę: nalot po zapachu (uprawa), wybuch (laboratorium). Okno ryzyka co RISK.every s pracy. */
  private stepDrugs(): void {
    const t = this.tick * SIM_DT;
    for (const p of this.players.values()) {
      if (!p.labs?.length) continue;
      for (const s of [...p.labs]) {
        if (s.t0 == null || (progress(s, t) ?? 0) >= 1) continue;
        const slot = Math.floor((t - s.t0) / RISK.every); if (slot < 1 || t - s.t0 - slot * RISK.every >= 1) continue; // raz na okno
        if (!riskHit(p.id, s, slot)) continue;
        p.labs.splice(p.labs.indexOf(s), 1);
        const w = this.entity(p.walker), d = Math.hypot(w.x - s.x, w.z - s.z);
        if (s.k === 'grow') {
          if (d < DRUG.raidNear && !p.dead) this.rules?.crime(p, DRUG.raidStars, 'Nalot policji na uprawę – sąsiedzi poczuli zapach');
          else this.rules?.notify(p, 'Policja zlikwidowała twoją uprawę (sąsiedzi poczuli zapach).');
        } else {
          for (const q of this.players.values()) { const e = this.entity(q.walker); if (Math.hypot(e.x - s.x, e.z - s.z) < DRUG.boomR && Math.abs(e.y - s.y) < 4) this.rules?.hurt(q, DRUG.boomDmg, 'wybuch laboratorium'); }
          this.rules?.notify(p, '💥 Laboratorium wybuchło – sprzęt stracony.');
          this.rules?.noise(p, s.x, s.y, s.z, DRUG.boomNoise, 'Wybuch w mieszkaniu');
        }
      }
    }
  }

  // ---------- auta gracza: salon i dziupla ----------
  private carPrice(v: number): number { return Math.round(CAR_PRICE[v] * (this.world.key === 'londyn' ? .35 : 1)); }
  /** Kupno auta w salonie: wariant staje się legalnym autem gracza (przywoływanym w trybie Auto). */
  buyCar(p: PlayerState, v: number): string {
    if (!Number.isInteger(v) || !VEH[v]) return 'Nie ma takiego auta.';
    const own = p.owned ??= []; if (own.includes(v)) return `Masz już: ${VEH[v].name}.`;
    const price = this.carPrice(v), cur = this.rules?.money.cur ?? 'zł'; if (p.money < price) return `Za mało pieniędzy: ${VEH[v].name} kosztuje ${price} ${cur}.`;
    p.money = Math.round((p.money - price) * 100) / 100; own.push(v);
    // auto, którym gracz właśnie jedzie (ten sam model), od razu z papierami
    if (p.vehicle != null) { const e = this.entities.get(p.vehicle); if (e && e.kind === 'car' && e.v === v && e.owner === p.id) e.legal = p.id; }
    return `Kupiono: ${VEH[v].name} za ${price} ${cur}. Przywołasz je w trybie Auto (wybierz model w menu).`;
  }
  /** Dziupla: przerejestrowanie auta, którym gracz jedzie (kradzione / bez papierów), za część ceny. */
  rereg(p: PlayerState): string {
    const d = DZIUPLA[this.world.key]; if (!d) return 'W tym mieście nie ma dziupli.';
    if (p.vehicle == null || p.passenger) return 'Przyjedź do dziupli autem, które chcesz przerejestrować.';
    const e = this.entity(p.vehicle); if (e.kind !== 'car') return 'Tu przerejestrujesz tylko auto.';
    if (e.legal === p.id) return 'To auto ma już papiery na ciebie.';
    if (Math.hypot(e.x - d.x, e.z - d.z) > DZIUPLA_R) return `Podjedź do dziupli (${d.name}) – znacznik na mapie w telefonie.`;
    const v = e.v ?? 0, fee = Math.round(this.carPrice(v) * REREG_SHARE), cur = this.rules?.money.cur ?? 'zł';
    if (p.money < fee) return `Przerejestrowanie kosztuje ${fee} ${cur} – za mało pieniędzy.`;
    p.money = Math.round((p.money - fee) * 100) / 100; e.legal = p.id; e.owner = p.id; e.npc = false; e.parked = false;
    const own = p.owned ??= []; if (!own.includes(v)) own.push(v);
    return `Auto (${VEH[v].name}) przerejestrowane na ciebie za ${fee} ${cur}. Ma teraz „papiery”.`;
  }

  /** Dziupla zabiera auto gracza (zlecenie pasera, punkt 27): gracz wysiada obok, auto znika. */
  takeCar(p: PlayerState): void {
    const id = p.vehicle; if (id == null) return; const v = this.entities.get(id); if (!v || v.kind !== 'car') return;
    this.exitVehicle(p, true); for (const q of this.players.values()) if (q.vehicle === id) this.exitVehicle(q, true);
    this.entities.delete(id);
  }

  // ---------- pojazdy ----------
  /** Pojazd gracza danego typu (przywoływany klawiszem); tworzy go, gdy nie istnieje. */
  private personal(p: PlayerState, kind: 'car' | 'heli', variant?: number): Entity {
    const v = kind === 'car' && Number.isInteger(variant) && VEH[variant!] ? variant! : 0;
    const hv = kind === 'heli' && variant === 1 ? 1 : 0; // heli: 0 helikopter, 1 lot deweloperski (bez kadłuba)
    for (const e of this.entities.values()) if (e.kind === kind && e.owner === p.id && (e.driver == null || e.driver === p.id) && !e.pass.length) { e.v = kind === 'car' ? v : hv; return e; }
    const e = this.spawn(kind, 0, 0, 0); e.owner = p.id; e.v = kind === 'car' ? v : hv; return e;
  }

  private enter(p: PlayerState, v: Entity, passenger = false): void {
    p.vehicle = v.id; p.passenger = passenger; this.entity(p.walker).hide = true;
    if (passenger) v.pass.push(p.id); else v.driver = p.id;
  }
  private leaveSeat(p: PlayerState, v: Entity): void {
    if (v.driver === p.id) v.driver = null; v.pass = v.pass.filter(id => id !== p.id);
    p.vehicle = null; p.passenger = false; const w = this.entities.get(p.walker); if (w) w.hide = false;
  }

  /** Zatrzymuje pojazd i zostawia go zaparkowanego. */
  private park(v: Entity): void {
    v.speed = 0; v.vx = v.vy = v.vz = 0; v.lift = 0;
    if (v.kind === 'heli') { v.y = this.world.roofTop(v.x, v.z); v.air = false; v.tilt = v.roll = 0; }
  }

  /** Wysiada obok pojazdu (z lewej strony, a gdy tam budynek, w najbliższym wolnym miejscu). */
  private exitVehicle(p: PlayerState, place = true): void {
    if (p.vehicle == null) return;
    const v = this.entity(p.vehicle), w = this.entity(p.walker), W = this.world;
    if (place) {
      const rx = Math.cos(v.yaw), rz = -Math.sin(v.yaw); let q: [number, number] = [v.x - rx * 2.6, v.z - rz * 2.6];
      if (W.blocked(q[0], q[1])) q = W.freeSpot(v.x, v.z, v.yaw, true);
      Object.assign(w, { x: q[0], z: q[1], y: W.surfaceAt(q[0], q[1], v.y), reg: -1, yaw: v.yaw, pitch: 0 });
      p.viewSeq++; p.viewYaw = this.entity(p.walker).yaw; p.viewPitch = this.entity(p.walker).pitch;
    }
    const wasDriver = v.driver === p.id; this.leaveSeat(p, v);
    if (wasDriver && !v.pass.length) this.park(v); else if (wasDriver) { v.speed *= .5; }
  }

  /** Wsiada do najbliższego pojazdu w zasięgu: za kierownicę albo jako pasażer, gdy ktoś prowadzi. */
  enterNearest(p: PlayerState): boolean {
    if (p.vehicle != null) return false;
    const w = this.entity(p.walker); if (this.world.underground(w.x, w.z, w.y)) return false;
    let best: Entity | null = null, bd = ENTER_RADIUS ** 2;
    for (const e of this.entities.values()) {
      if (e.kind === 'walker' || (e.npc && Math.abs(e.speed) > 2) || (e.driver != null && e.pass.length >= SEATS[e.kind])) continue;
      const d = (e.x - w.x) ** 2 + (e.z - w.z) ** 2 + ((e.y - w.y) / 2) ** 2; if (d < bd) { bd = d; best = e; }
    }
    if (!best) return false;
    if (best.npc) return this.hijack(p, best);
    this.enter(p, best, best.driver != null); return true;
  }

  /** Przełączanie trybu jak w prototypie: ponowne wybranie trybu pojazdu = wysiadanie. */
  setMode(p: PlayerState, m: Mode, variant?: number): void {
    if (p.passenger) { this.exitVehicle(p); return; }
    const from = this.modeOf(p);
    if (m === from && m !== 'walk') m = 'walk'; if (m === from) return;
    const kind: 'car' | 'heli' = m === 'car' ? 'car' : 'heli', hv = m === 'fly' ? 1 : variant; // lot: byt heli z wariantem 1
    const W = this.world;
    if (m === 'walk') { this.exitVehicle(p); return; }
    if (from === 'walk') {
      const w = this.entity(p.walker); let x = w.x, z = w.z, yaw = w.yaw; const under = W.underground(w.x, w.z, w.y);
      if (under) {
        const s = W.nearestStation(w.x, w.z), t = s?.tops[0];
        if (t) { x = t[0] + t[2][0] * 5; z = t[1] + t[2][1] * 5; yaw = Math.atan2(-t[2][0], -t[2][1]); } else if (s) { x = s.x; z = s.z; }
      }
      if (m === 'car') [x, z] = W.freeSpot(x, z, yaw);
      const v = this.personal(p, kind, kind === 'heli' ? hv : variant);
      if (m === 'car') v.legal = (p.owned ?? []).includes(v.v ?? 0) ? p.id : undefined; // własne auto: legalne tylko kupione / przerejestrowane
      Object.assign(v, { x, z, yaw, y: m === 'fly' ? Math.max(w.y, W.ground(x, z)) + (under ? 40 : 1.6) : m === 'heli' ? W.roofTop(x, z) + (under ? 40 : 0) : under ? W.ground(x, z) : W.surfaceAt(x, z, w.y), speed: 0, vx: 0, vz: 0, vy: 0, tilt: 0, roll: 0, air: false });
      this.enter(p, v);
      return;
    }
    // przesiadka między pojazdami
    const old = this.entity(p.vehicle!), v = this.personal(p, kind, kind === 'heli' ? hv : variant);
    if (v === old) { v.vx = v.vy = v.vz = 0; v.tilt = v.roll = 0; return; } // helikopter ↔ lot: ten sam byt, zmiana wariantu
    if (m === 'car') {
      const [x, z] = W.freeSpot(old.x, old.z, old.yaw);
      Object.assign(v, { x, z, y: W.ground(x, z), yaw: old.yaw, speed: 0, roll: 0, tilt: 0 });
    } else {
      Object.assign(v, { x: old.x, y: old.y, z: old.z, yaw: old.yaw, vx: -Math.sin(old.yaw) * old.speed, vz: -Math.cos(old.yaw) * old.speed, vy: 0, roll: old.roll, tilt: 0 });
    }
    this.leaveSeat(p, old); this.park(old); this.enter(p, v);
  }

  // ---------- zapis i odczyt ----------
  serialize(): SaveState {
    return {
      v: 1, city: this.world.key, tick: this.tick, nextId: this.nextId,
      entities: [...this.entities.values()].map(e => ({ ...e })),
      players: [...this.players.values()].map(p => ({ ...p })),
    };
  }

  load(s: SaveState): void {
    if (s.v !== 1) throw new Error('Nieznana wersja zapisu');
    if (s.city !== this.world.key) throw new Error('Zapis dotyczy innego miasta');
    this.entities.clear(); this.players.clear(); this.inputs.clear();
    this.tick = s.tick; this.nextId = s.nextId;
    for (const e of s.entities) {
      const c = { ...e };
      // region liczony od nowa: świat mógł powstać z innego pliku OSM
      if (c.kind === 'walker') { const g = this.world.support(c.x, c.z, c.y); c.reg = g && g.r ? g.r.id : -1; }
      this.entities.set(c.id, c);
    }
    for (const p of s.players) this.players.set(p.id, { ...p, hp: p.hp ?? 100, food: p.food ?? HUNGER.max, money: p.money ?? START_MONEY, wanted: p.wanted ?? 0, seenAt: 0, hurtAt: 0, dead: 0, ride: null, passenger: p.passenger ?? false, color: p.color ?? PLAYER_COLORS[0], viewSeq: p.viewSeq + 1 });
    for (const e of this.entities.values()) { e.pass ??= []; e.hide ??= false; }
  }
}
