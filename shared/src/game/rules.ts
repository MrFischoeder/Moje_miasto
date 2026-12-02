// Zasady gry: przestępstwa i poziom poszukiwania, zdrowie, potrącenia, śmierć i odrodzenie, zatrzymanie, pieniądze.
// Liczone na serwerze (autorytatywnie); gracz dostaje swój stan i zdarzenia.
import type { Entity, PlayerState } from '../sim/types';
import { consume, HUNGER } from './hunger';
import type { World } from '../world/world';
import type { Pedestrians } from '../traffic/peds';
import type { Traffic } from '../traffic/traffic';
import { Police } from '../traffic/police';
import { carBody, inBody, speedOf, type Body } from '../sim/collide';
import { rng } from '../util/rng';
import { PURSUIT } from './pursuit';
import { ILLEGAL, TOWAR_FINE } from './underworld';
import { BREAKIN, witnesses, witnessText, type Listener } from './burglary';
import type { Item } from '../interiors/plan';
import LOOT from '../interiors/data/lupy.json';

interface LootTable { p: number; money: number[]; items: (string | number)[][]; crime?: (string | number)[]; heal?: number; /** sytość (głód): podjadanie z lodówki */ food?: number }
const TABLES = LOOT.tabele as unknown as Record<string, LootTable>;

export interface GameEvent { pid: number; text: string; kind: 'crime' | 'arrest' | 'death' | 'info' }

/** Waluta, cena biletu jednorazowego, najmniejsza grzywna, utrata przy śmierci. */
export const MONEY: Record<string, { cur: string; fare: number; fine: number; death: number }> = {
  wroclaw: { cur: 'zł', fare: 4.6, fine: 100, death: 100 },
  warszawa: { cur: 'zł', fare: 4.4, fine: 100, death: 100 },
  londyn: { cur: '£', fare: 1.75, fine: 50, death: 50 },
};

export interface RulesHost {
  readonly world: World;
  players(): Iterable<PlayerState>;
  entity(id: number): Entity | undefined;
  spawn(kind: 'car' | 'walker', x: number, y: number, z: number, yaw: number): Entity;
  despawn(id: number): void;
  traffic: Traffic | null;
  peds: Pedestrians | null;
  /** gracz wysiada z pojazdu / komunikacji w miejscu (bez zmiany pozycji pieszego) */
  dropOut(p: PlayerState): void;
  /** przeniesienie pieszego gracza w punkt */
  place(p: PlayerState, x: number, z: number): void;
  /** pojazdy komunikacji miejskiej w pobliżu graczy (obrysy z prędkością) */
  bodies?(): Body[];
}

export class Rules {
  readonly events: GameEvent[] = [];
  readonly police: Police;
  readonly money: { cur: string; fare: number; fine: number; death: number };
  /** czas zegara gry [s] (ostatni krok) */
  t = 0;
  /** przeszukane pojemniki: id -> [czas, ile razy] */
  private searched = new Map<string, [number, number]>();

  constructor(private host: RulesHost) {
    this.money = MONEY[host.world.key] ?? MONEY.warszawa;
    this.police = new Police({
      world: host.world, spawn: (k, x, y, z, yaw) => host.spawn(k, x, y, z, yaw), despawn: id => host.despawn(id),
      graph: () => host.traffic?.graph ?? null, players: () => host.players(), entity: id => host.entity(id),
      arrest: p => this.arrest(p),
    });
  }

  /** Komunikat dla gracza. */
  notify(p: PlayerState, text: string): void { this.ev(p, text, 'info'); }
  private ev(p: PlayerState, text: string, kind: GameEvent['kind']): void { this.events.push({ pid: p.id, text, kind }); }

  /** Przestępstwo (punkt 26: stopniowo): delay = 0 – policja widzi od razu (pierwsza gwiazdka teraz), delay > 0 – ktoś dzwoni,
   *  pierwsza gwiazdka po delay s. Pozostałe gwiazdki dochodzą po jednej co PURSUIT.starStep s (do 5). */
  crime(p: PlayerState, stars: number, text: string, delay = 0): void {
    if (p.dead || stars <= 0) return;
    if (p.dev?.noPolice) { this.ev(p, `${text} · (policja wyłączona – tryb deweloperski)`, 'crime'); return; }
    const pending = p.heat ?? 0;
    if (delay <= 0) {
      const before = p.wanted; p.wanted = Math.min(5, p.wanted + 1); p.seenAt = this.t;
      p.heat = pending + stars - 1; if (!pending) p.heatAt = this.t + PURSUIT.starStep;
      this.ev(p, `${text}${p.wanted > before ? ' · poszukiwany ' + '★'.repeat(p.wanted) : ''}`, 'crime');
    } else {
      p.heat = pending + stars; p.heatAt = Math.min(pending ? p.heatAt ?? Infinity : Infinity, this.t + delay);
      this.ev(p, `${text}${/policj/.test(text) ? '' : ' · ktoś dzwoni na policję'}`, 'crime');
    }
  }

  /** Zgłoszenia w toku: kolejna gwiazdka, gdy minie czas (wołane co krok). */
  private stepHeat(p: PlayerState, t: number): void {
    if (!p.heat || t < (p.heatAt ?? 0)) return;
    if (p.dev?.noPolice || p.wanted >= 5) { p.heat = 0; return; }
    p.wanted++; p.heat--; p.seenAt = t; p.heatAt = t + PURSUIT.starStep;
    this.ev(p, `Policja cię szuka: ${'★'.repeat(p.wanted)}`, 'crime');
  }

  /** Rejestr skradzionych aut: id auta -> złodziej, czas zgłoszenia, czy zgłoszone, kiedy patrol ostatnio rozpoznał. */
  readonly stolen = new Map<number, { by: number; at: number; reported: boolean; spot: number }>();
  /** Kradzież auta (punkt 26): bez gwiazdek od razu – auto trafi do rejestru po zgłoszeniu (kierowca szybciej niż właściciel). */
  theft(p: PlayerState, car: Entity, withDriver: boolean): void {
    const d = withDriver ? PURSUIT.stolenDriver : PURSUIT.stolenParked;
    this.stolen.set(car.id, { by: p.id, at: this.t + d, reported: false, spot: 0 });
    this.ev(p, withDriver ? 'Kradzież auta – kierowca zaraz zgłosi ją policji' : 'Kradzież auta – nikt nie widział; właściciel zgłosi ją za kilka minut', 'crime');
  }
  /** Czy auto jest w rejestrze skradzionych (zgłoszone). */
  isReported(id: number): boolean { return !!this.stolen.get(id)?.reported; }
  private stepStolen(players: PlayerState[], t: number): void {
    for (const [id, s] of this.stolen) {
      const car = this.host.entity(id);
      if (!car || car.legal != null) { this.stolen.delete(id); continue; } // auto zniknęło albo przerejestrowane w dziupli
      const d = players.find(q => q.vehicle === id && !q.passenger && !q.dead);
      if (!s.reported) {
        if (t < s.at) continue;
        s.reported = true; s.spot = t;
        if (d) this.crime(d, 1, 'Auto, którym jedziesz, trafiło do rejestru skradzionych – policja go szuka');
        else { const th = players.find(q => q.id === s.by); if (th) this.ev(th, 'Skradzione auto trafiło do rejestru – lepiej nim nie jeździć', 'info'); }
        continue;
      }
      if (d && !d.wanted && !d.heat && t - s.spot >= PURSUIT.spotEvery) { s.spot = t; this.crime(d, 1, 'Patrol rozpoznał auto z rejestru skradzionych'); }
    }
  }

  /** Hałas przy włamaniu (punkt 25): słuchacze w zasięgu r od (x, y, z). Jeśli ktoś słyszy – zgłasza włamanie (gwiazdki,
   *  więcej, gdy usłyszał policjant), przechodnie uciekają. Zwraca, czy włamanie zgłoszono. */
  noise(p: PlayerState, x: number, y: number, z: number, r: number, what: string): boolean {
    const H = this.host, list: Listener[] = [];
    if (H.peds) for (const q of H.peds.peds.values()) list.push({ kind: 'ped', id: q.e.id, x: q.e.x, y: q.e.y, z: q.e.z });
    for (const e of this.police.entities()) list.push({ kind: 'police', id: e.id, x: e.x, y: e.y, z: e.z });
    for (const q of H.players()) {
      if (q === p || q.dead) continue;
      const e = H.entity(q.vehicle ?? q.walker); if (e && !e.hide) list.push({ kind: 'player', id: q.id, x: e.x, y: e.y, z: e.z });
    }
    const ws = witnesses(x, y, z, r, list); if (!ws.length) return false;
    if (H.peds) for (const w of ws) if (w.kind === 'ped') { const q = H.peds.peds.get(w.id); if (q) q.flee = 20; }
    const pol = ws.some(w => w.kind === 'police');
    this.crime(p, BREAKIN.stars + (pol ? BREAKIN.policeExtra : 0), `${what}: ${witnessText(ws)} ${ws.length > 1 ? 'usłyszeli' : 'usłyszał'} hałas${pol ? '' : ' i dzwoni na policję'}`, pol ? 0 : PURSUIT.call);
    return true;
  }

  /** Obrażenia gracza. */
  hurt(p: PlayerState, dmg: number, cause: string): void {
    if (p.dead || dmg <= 0) return;
    p.hp = Math.max(0, p.hp - dmg); p.hurtAt = this.t;
    if (p.hp <= 0) {
      p.dead = 4; const lost = Math.min(p.money, this.money.death); p.money -= lost; p.wanted = 0; p.heat = 0;
      this.host.dropOut(p);
      const w = this.host.entity(p.walker); if (w) w.tilt = -Math.PI / 2;
      const gone = this.dropIllegal(p);
      this.ev(p, `Nie żyjesz (${cause}). Szpital: -${lost} ${this.money.cur}${gone ? ` · przepadło: ${gone}` : ''}`, 'death');
    }
  }

  /** Bilet na komunikację (prawdziwa cena); bez pieniędzy: jazda na gapę. */
  fare(p: PlayerState): void {
    if (p.money >= this.money.fare) { p.money = Math.round((p.money - this.money.fare) * 100) / 100; this.ev(p, `Bilet: ${this.money.fare.toFixed(2).replace('.', ',')} ${this.money.cur}`, 'info'); }
    else this.ev(p, 'Jedziesz na gapę (brak pieniędzy na bilet)', 'info');
  }

  /** Przeszukanie pojemnika: łup z tabeli (powtarzalny z ziarna), odnawianie po LOOT.respawn s. */
  search(p: PlayerState, it: Item): void {
    if (p.dead || !it.c || !it.id) return;
    const tb = TABLES[it.c]; if (!tb) return;
    const prev = this.searched.get(it.id);
    if (prev && this.t - prev[0] < LOOT.respawn) { this.ev(p, `${it.n}: pusto (już przeszukane)`, 'info'); return; }
    const n = prev ? prev[1] + 1 : 0; this.searched.set(it.id, [this.t, n]);
    const R = rng(`lup${it.id}#${n}`), k = this.host.world.key === 'londyn' ? .2 : 1, got: string[] = [];
    if (R() < tb.p) {
      const m = Math.round((tb.money[0] + (tb.money[1] - tb.money[0]) * R()) * k);
      if (m > 0) { p.money = Math.round((p.money + m) * 100) / 100; got.push(`+${m} ${this.money.cur}`); }
      for (const [name, ch] of tb.items) if (R() < (ch as number)) got.push(name as string);
      if (tb.heal && p.hp < 100) { p.hp = Math.min(100, p.hp + tb.heal); got.push(`+${tb.heal} zdrowia`); }
      if (tb.food && (p.food ?? HUNGER.max) < HUNGER.max - 2) got.push(consume(p, { food: tb.food }) + ' (podjadasz)');
    }
    this.ev(p, `${it.n}: ${got.length ? got.join(', ') : 'nic'}`, got.length ? 'info' : 'info');
    if (tb.crime) this.crime(p, tb.crime[0] as number, tb.crime[1] as string, PURSUIT.alarm);
  }

  /** Nielegalny towar z plecaka przepada (zatrzymanie, śmierć); zwraca opis albo ''. */
  private dropIllegal(p: PlayerState): string {
    const inv = p.inv; if (!inv) return ''; const out: string[] = [];
    for (const n of Object.keys(inv)) if (ILLEGAL.has(n)) { out.push(inv[n] > 1 ? `${n} ×${inv[n]}` : n); delete inv[n]; }
    return out.join(', ');
  }

  /** Zatrzymanie przez policję: grzywna, gwiazdki zerowane, wypuszczenie przy komisariacie. */
  arrest(p: PlayerState): void {
    if (p.dead || !p.wanted) return;
    const fine = Math.min(p.money, Math.max(this.money.fine, Math.round(p.money * .1)));
    const gone = this.dropIllegal(p), extra = gone ? Math.min(p.money - fine, TOWAR_FINE) : 0;
    p.money -= fine + Math.max(0, extra); p.wanted = 0; p.heat = 0; this.host.dropOut(p);
    if (gone) this.ev(p, `Policja skonfiskowała: ${gone} (dodatkowo -${Math.max(0, extra)} ${this.money.cur})`, 'arrest');
    const at = this.nearestPoi(p, ['police']); if (at) this.host.place(p, at[0], at[1]);
    this.ev(p, `ZATRZYMANY! Grzywna ${fine} ${this.money.cur}`, 'arrest');
  }

  private nearestPoi(p: PlayerState, kinds: string[]): [number, number] | null {
    const me = this.host.entity(p.walker); if (!me) return null;
    let best: [number, number] | null = null, bd = Infinity;
    for (const t of this.host.world.tiles.values()) for (const poi of t.poi) if (kinds.includes(poi.t)) {
      const d = Math.hypot(poi.x - me.x, poi.z - me.z); if (d < bd) { bd = d; best = [poi.x, poi.z]; }
    }
    if (!best) return null;
    const [x, z] = this.host.world.freeSpot(best[0] + 6, best[1] + 6, 0, true); return [x, z];
  }

  /** Krok zasad (po ruchu graczy i ruchu ulicznego). t = czas zegara gry [s]. */
  step(dt: number, t: number): void {
    this.t = t; const H = this.host, players = [...H.players()];
    for (const p of players) {
      // odrodzenie po śmierci przy najbliższym szpitalu
      if (p.dead > 0) {
        p.dead -= dt;
        if (p.dead <= 0) {
          p.dead = 0; p.hp = 100; p.food = Math.max(p.food ?? 0, 60); /* szpital: kroplówka */ const w = H.entity(p.walker); if (w) w.tilt = 0;
          const at = this.nearestPoi(p, ['hospital', 'clinic']); if (at) H.place(p, at[0], at[1]);
          this.ev(p, 'Wypisany ze szpitala', 'info');
        }
        continue;
      }
      // głód (punkt 11): sytość spada (szybciej w biegu); przy niskiej brak regeneracji, przy zerowej zdrowie spada do HUNGER.floorHp
      const f0 = p.food ?? HUNGER.max, w = p.vehicle == null ? H.entity(p.walker) : null, run = !!w && Math.hypot(w.vx, w.vz) > 6;
      const f1 = p.food = p.dev?.noHunger ? HUNGER.max : Math.max(0, f0 - HUNGER.drain * (run ? HUNGER.runMul : 1) * dt); // tryb deweloperski: głód wyłączony
      for (const lv of HUNGER.warn) if (f0 > lv && f1 <= lv) this.ev(p, lv === 0 ? '🍽 Głodujesz! Tracisz zdrowie – zjedz coś (plecak w telefonie, sklep, bar, restauracja).' : lv === 10 ? '🍽 Jesteś bardzo głodny – zdrowie się nie odnawia.' : '🍽 Robisz się głodny – czas coś zjeść.', 'info');
      if (f1 <= 0 && p.hp > HUNGER.floorHp) p.hp = Math.max(HUNGER.floorHp, p.hp - HUNGER.starveDmg * dt);
      // regeneracja zdrowia po 8 s bez obrażeń (tylko gdy gracz nie jest głodny)
      if (p.hp < 100 && t - p.hurtAt > 8 && f1 >= HUNGER.noRegen) p.hp = Math.min(100, p.hp + 4 * dt);
      this.stepHeat(p, t);
      // gwiazdki wygasają, gdy policja nie widzi gracza (nie w trakcie zgłoszeń)
      if (p.wanted && !p.heat && !p.dev?.lockWanted && t - p.seenAt > 30 + 10 * p.wanted) { p.wanted--; p.seenAt = t; this.ev(p, p.wanted ? `Poziom poszukiwania spada: ${'★'.repeat(p.wanted)}` : 'Zgubiłeś policję', 'info'); }
    }
    this.stepStolen(players, t);
    this.police.step(dt, t);
    this.hits(players, dt);
  }

  /** Potrącenia (punkt 8): pojazd w ruchu (auto gracza, auto NPC, radiowóz, tramwaj, autobus) a pieszy w jego obrysie.
   *  Gracz: obrażenia wg prędkości, przewrócenie na 2,5 s, odrzucenie; pieszy NPC i policjant: leży; kierowca-gracz: przestępstwo. */
  private hitCool = new Map<number, number>();
  private downs = new Map<number, number>();
  private hits(players: PlayerState[], dt: number): void {
    const H = this.host;
    for (const [id, t] of this.hitCool) if (t - dt <= 0) this.hitCool.delete(id); else this.hitCool.set(id, t - dt);
    for (const [pid, t] of this.downs) {
      const p = [...players].find(q => q.id === pid);
      if (!p || p.dead || t - dt <= 0) { this.downs.delete(pid); if (p && !p.dead) { const w = H.entity(p.walker); if (w) w.tilt = 0; } } else this.downs.set(pid, t - dt);
    }
    const movers: { b: Body; by: PlayerState | null; what: string; k: number }[] = [];
    for (const p of players) {
      if (p.vehicle == null || p.passenger || p.dead) continue;
      const v = H.entity(p.vehicle); if (v && v.kind === 'car' && Math.abs(v.speed) > 2.5) movers.push({ b: carBody(v), by: p, what: 'przez ' + p.name, k: 4 });
    }
    if (H.traffic) for (const c of H.traffic.cars.values()) if (c.v > 2.5) movers.push({ b: carBody(c.e), by: null, what: 'przez samochód', k: 4 });
    for (const e of this.police.entities()) if (e.kind === 'car' && Math.abs(e.speed) > 2.5) movers.push({ b: carBody(e), by: null, what: 'przez radiowóz', k: 4 });
    for (const b of H.bodies?.() ?? []) if (speedOf(b) > 1.5) movers.push({ b, by: null, what: b.kind === 'tram' ? 'przez tramwaj' : b.kind === 'bus' ? 'przez autobus' : 'przez pociąg', k: 6 });
    if (!movers.length) return;
    const under = (m: { b: Body }, e: Entity) => Math.abs(e.y - m.b.y) < 2 && !!inBody(m.b, e.x, e.z, .3);
    for (const m of movers) {
      const sp = speedOf(m.b);
      if (H.peds) for (const ped of [...H.peds.peds.values()]) if (under(m, ped.e) && H.peds.knock(ped.e.id, sp * 3.6)) { if (m.by) this.crime(m.by, 1, sp * 3.6 < PURSUIT.pedUpKmh ? 'Potrącenie pieszego (wstaje, ale świadkowie dzwonią)' : 'Potrącenie pieszego – ranny czeka na karetkę', PURSUIT.call); this.fling(ped.e, m.b, sp); }
      if (m.by) for (const e of [...this.police.entities()]) if (e.kind === 'walker' && under(m, e) && this.police.knockOfficer(e.id)) this.crime(m.by, 2, 'Potrącenie policjanta');
      for (const q of players) {
        if (q === m.by || q.vehicle != null || q.ride || q.dead || this.hitCool.has(q.id)) continue; const w = H.entity(q.walker);
        if (!w || w.hide || !under(m, w)) continue;
        const dmg = Math.round(Math.max(5, (sp - 2) * m.k));
        this.hitCool.set(q.id, 1.5); this.downs.set(q.id, 2.5); w.tilt = -Math.PI / 2;
        this.fling(w, m.b, sp);
        this.ev(q, `Potrącenie ${m.what} (${Math.round(sp * 3.6)} km/h): -${dmg} zdrowia`, 'crime');
        this.hurt(q, dmg, 'potrącenie ' + m.what);
        if (m.by) this.crime(m.by, 1, `Potrącenie gracza ${q.name}`, PURSUIT.call);
      }
    }
  }

  /** Potrącony: odrzucony na bok (z dala od pojazdu) i w górę, tym wyżej, im szybciej jechał pojazd. */
  private fling(w: Entity, b: Body, sp: number): void {
    const rx = Math.cos(b.yaw), rz = -Math.sin(b.yaw), fx = -Math.sin(b.yaw), fz = -Math.cos(b.yaw), sd = (w.x - b.x) * rx + (w.z - b.z) * rz >= 0 ? 1 : -1;
    const side = b.hw + .8 + Math.min(2.5, sp * .12), fwd = Math.min(4, sp * .2);
    const lat = (w.x - b.x) * rx + (w.z - b.z) * rz, nx = w.x + rx * (sd * side - lat) + fx * fwd, nz = w.z + rz * (sd * side - lat) + fz * fwd;
    if (!this.host.world.blocked(nx, nz, w.y)) { w.x = nx; w.z = nz; }
    else { const mx = w.x + rx * (sd * side - lat), mz = w.z + rz * (sd * side - lat); if (!this.host.world.blocked(mx, mz, w.y)) { w.x = mx; w.z = mz; } }
    w.vy = Math.min(5, sp * .3); w.jy = Math.max(w.jy ?? 0, .05);
  }

}
