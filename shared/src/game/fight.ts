// Walka (docs/ZADANIA.md, punkt 28): strzały graczy i NPC, trafienia, hałas i świadkowie, policjanci i gangsterzy z bronią.
// Liczone na serwerze. Geometria strzału i osłon: shared/src/game/combat.ts.
//
// NPC walczący (policja przy groźnym graczu, gangsterzy):
//  - szukają osłony: punktu, w którym kucając są zasłonięci od celu (ściana, auto, płot, róg budynku),
//    a wstając go widzą; nie wybierają miejsc na linii ognia kolegów i nie stoją jeden przy drugim,
//  - z osłony wychylają się na chwilę i strzelają tylko, gdy widzą cel i na torze strzału nie ma kolegi ani przechodnia,
//  - część oskrzydla (flankuje): szuka osłony z boku celu; gdy cel schowa się tak, że nie da się go trafić – zmieniają miejsce,
//  - ranni wycofują się do osłony dalej od celu i rzadziej się wychylają; bez osłony w zasięgu podchodzą i strzelają.
// Przechodnie w zasięgu strzałów uciekają.
import type { Entity, PlayerState } from '../sim/types';
import type { World } from '../world/world';
import type { Rules } from './rules';
import type { Pedestrians } from '../traffic/peds';
import { PURSUIT } from './pursuit';
import { aimDir, carsNear, COMBAT, eyeOf, GUN_CODE, los, spreadOf, targetOf, traceShot, weaponByName, WEAPONS, type ShotHit, type Target, type Weapon } from './combat';
import { rng } from '../util/rng';
import { inBody } from '../sim/collide';

export interface FightHost {
  readonly world: World;
  entities(): Iterable<Entity>;
  players(): Iterable<PlayerState>;
  entity(id: number): Entity | undefined;
  spawn(kind: 'walker', x: number, y: number, z: number, yaw: number): Entity;
  despawn(id: number): void;
  readonly rules: Rules | null;
  readonly peds: Pedestrians | null;
  /** policjanci pieszo (jednostki policji) i odłączenie zastrzelonego od jednostki */
  officers(): Iterable<Entity>;
  dropOfficer(id: number): void;
  /** punkt na chodniku najbliżej (x, z) (graf pieszych) */
  sidewalk(x: number, z: number): [number, number] | null;
}

type Side = 'police' | 'gang';
type State = 'move' | 'cover' | 'peek' | 'charge' | 'dead' | 'leave';
export interface Fighter {
  e: Entity; side: Side; target: number; hp: number; w: Weapon; state: State;
  cover: [number, number] | null; searchAt: number; until: number; shotAt: number; burst: number;
  flank: boolean; retreat: boolean; cycles: number; seenAt: number; deadT: number;
}

/** Zachowanie NPC w walce [s, m]. */
export const AI = {
  /** szukanie osłony: kierunki, odległości od siebie; co ile najwyżej; preferowana odległość od celu (zwykle / ranny) */
  dirs: 16, dists: [2.5, 5, 8, 12, 17], searchEvery: 1.4, prefer: 18, preferRetreat: 45,
  /** ukrycie i wychylenie [od, do] */
  hide: [1.4, 2.8], hideRetreat: [3.5, 6], peek: [1, 1.7],
  /** ranny (część zdrowia) – wycofanie; bieg do osłony; zasięg zauważenia; po tylu cyklach flankujący szuka nowej osłony */
  retreatHp: .35, run: 5.6, notice: 90, flankAfter: 2,
  /** brak celu w zasięgu wzroku tyle s – zmiana miejsca; odejście z walki (cel zniknął / daleko) */
  blindT: 6, giveUp: 220,
  /** seria karabinu (strzałów) */
  burst: 4,
  /** ciało znika po [s] */
  bodyT: 25,
  /** kolega / przechodzień bliżej linii strzału niż tyle – wstrzymanie ognia; kara za osłonę na linii ognia kolegi */
  clear: 1.2, lineGap: 2.2,
  /** osłona przy aucie: co najmniej tyle od karoserii [m] */
  carPad: .45,
};

const rand = (R: () => number, a: number[]) => a[0] + (a[1] - a[0]) * R();

export class Fight {
  readonly fighters = new Map<number, Fighter>();
  /** strzały do rozesłania: [x, y, z, tx, ty, tz, kod broni, trafienie (0 nic, 1 człowiek, 2 przeszkoda)] */
  readonly shots: number[][] = [];
  /** gracz groźny dla policji (strzelał przy policji / do policji) do chwili [s] */
  private danger = new Map<number, number>();
  /** ostatnie zgłoszenie strzałów gracza [s] */
  private reported = new Map<number, number>();
  private R = rng('walka');
  private searched = -1;
  t = 0;
  constructor(private host: FightHost) {}

  /** Czy policja ma strzelać do gracza: strzelał przy policji / ranił policjanta (przez minutę) albo ★★★ i broń w ręku. */
  dangerous(p: PlayerState): boolean { return !p.dead && ((this.danger.get(p.id) ?? -1e9) > this.t || (p.wanted >= 3 && !!p.gun)); }
  /** Policjant prowadzony przez walkę (Police go nie rusza). */
  engaged(id: number): boolean { return this.fighters.has(id); }

  // ---------- gracz ----------
  /** Broń do ręki (z plecaka) albo schowanie. */
  draw(p: PlayerState, n: string | null): string | undefined {
    const w = this.host.entity(p.walker); if (!w) return;
    if (n == null) { p.gun = null; w.gun = 0; p.reloadAt = 0; return 'Broń schowana.'; }
    const wp = weaponByName(n); if (!wp) return 'To nie jest broń.';
    if (!p.inv?.[wp.name]) return `Nie masz: ${wp.name}.`;
    if (p.vehicle != null || p.ride) return 'Najpierw wysiądź.';
    p.gun = wp.key; w.gun = GUN_CODE[wp.key]; p.reloadAt = 0;
    const m = p.mag ??= {}; if (m[wp.key] == null) { m[wp.key] = 0; this.reload(p); }
    return `${wp.name} w ręku · ${m[wp.key]}/${wp.mag} · zapas ${p.inv?.[wp.ammo] ?? 0}`;
  }
  /** Przeładowanie: naboje z plecaka do magazynka (trwa wp.reload s). */
  reload(p: PlayerState): string | undefined {
    const wp = p.gun ? WEAPONS[p.gun as keyof typeof WEAPONS] : null; if (!wp) return;
    const m = p.mag ??= {}, have = m[wp.key] ?? 0, inv = p.inv ??= {}, box = inv[wp.ammo] ?? 0;
    if (have >= wp.mag) return; if (!box) return `Brak amunicji (${wp.ammo}).`;
    if ((p.reloadAt ?? 0) > this.t) return;
    const n = Math.min(wp.mag - have, box); inv[wp.ammo] = box - n; if (!inv[wp.ammo]) delete inv[wp.ammo];
    m[wp.key] = have + n; p.reloadAt = this.t + wp.reload; p.shotAt = Math.max(p.shotAt ?? 0, p.reloadAt);
    return `Przeładowanie (${wp.reload.toFixed(1).replace('.', ',')} s)…`;
  }
  /** Strzał gracza w kierunku (yaw, pitch); serwer sprawdza broń, magazynek, odstęp strzałów, miejsce. */
  shoot(p: PlayerState, yaw: number, pitch: number, aim: boolean): string | undefined {
    if (p.dead || p.vehicle != null || p.ride || p.inLift || !p.gun) return;
    const wp = WEAPONS[p.gun as keyof typeof WEAPONS], w = this.host.entity(p.walker); if (!wp || !w || w.tilt) return;
    if (!p.inv?.[wp.name]) { p.gun = null; w.gun = 0; return; }
    if (!Number.isFinite(yaw) || !Number.isFinite(pitch)) return;
    if ((p.shotAt ?? 0) > this.t + 1e-6) return;
    const W = this.host.world;
    if (W.buildings.hit(w.x, w.z) && !W.inPassage(w.x, w.z)) return 'W budynku nie strzelasz.';
    const m = p.mag ??= {};
    if (!m[wp.key]) return this.reload(p) ?? `Pusty magazynek, brak amunicji (${wp.ammo}).`;
    m[wp.key]--; p.shotAt = this.t + wp.every;
    if (w.crouch) w.peekT = this.t + COMBAT.peek; // z kucania: wychylenie do strzału
    w.yaw = yaw; w.pitch = Math.max(-1.4, Math.min(1.4, pitch));
    const R = rng(`strzal${p.id}#${Math.round(this.t * 1000)}`), sp = spreadOf(wp, w, aim);
    const hit = this.fire(w, wp, yaw + (R() - .5) * 2 * sp, w.pitch + (R() - .5) * 2 * sp);
    this.onPlayerShot(p, w, wp, hit);
    if (!m[wp.key] && p.inv?.[wp.ammo]) this.reload(p);
    return undefined;
  }

  /** Lot pocisku od oka strzelca: cele – piesi (gracze, przechodnie, policjanci, gangsterzy) w zasięgu broni. */
  private fire(e: Entity, wp: Weapon, yaw: number, pitch: number): ShotHit {
    const [dx, dy, dz] = aimDir(yaw, pitch), y = eyeOf(e, this.t) - COMBAT.muzzle, r = wp.range;
    const targets: Target[] = [];
    for (const o of this.host.entities()) if (o.kind === 'walker' && !o.hide && o !== e && Math.abs(o.x - e.x) < r && Math.abs(o.z - e.z) < r) targets.push(targetOf(o, this.t));
    const cars = carsNear(this.host.entities(), e.x, e.z, e.x + dx * r, e.z + dz * r);
    const hit = traceShot(this.host.world, { x: e.x, y, z: e.z, dx, dy, dz, range: r }, targets, cars, e.id);
    this.shots.push([e.x, y, e.z, hit.x, hit.y, hit.z, GUN_CODE[wp.key], hit.what === 'person' ? 1 : hit.what === 'none' ? 0 : 2].map(v => Math.round(v * 100) / 100));
    return hit;
  }

  /** Skutki strzału gracza: hałas (przechodnie uciekają, świadkowie dzwonią, policja reaguje), trafienie. */
  private onPlayerShot(p: PlayerState, w: Entity, wp: Weapon, hit: ShotHit): void {
    const R = this.host.rules, H = this.host;
    const police = this.policeNear(w, wp.noise);
    this.scare(w.x, w.z, wp.noise);
    if (police) { this.danger.set(p.id, this.t + 60); if (this.t - (this.reported.get(p.id) ?? -1e9) > COMBAT.reportEvery) { this.reported.set(p.id, this.t); R?.crime(p, 2, 'Strzały przy policji'); } }
    else if (this.t - (this.reported.get(p.id) ?? -1e9) > COMBAT.reportEvery && this.heard(p, w, wp.noise)) { this.reported.set(p.id, this.t); R?.crime(p, COMBAT.starsShots, 'Strzały w mieście: świadkowie słyszeli', PURSUIT.call); }
    if (hit.what !== 'person' || hit.id == null) return;
    const dmg = wp.dmg * (hit.head ? COMBAT.headMul : 1), tgt = H.entity(hit.id); if (!tgt) return;
    const q = [...H.players()].find(o => o.walker === hit.id);
    if (q) { R?.hurt(q, dmg, `postrzał (${p.name})`); R?.notify(q, `${p.name} cię postrzelił (-${Math.round(dmg)} zdrowia)`); R?.crime(p, 2, `Postrzelenie gracza ${q.name}`, police ? 0 : PURSUIT.call); return; }
    const f = this.fighters.get(hit.id) ?? (tgt.police ? this.enlistOfficer(tgt, p) : null);
    if (f) {
      this.damage(f, dmg);
      if (f.side === 'police') { this.danger.set(p.id, this.t + 90); R?.crime(p, COMBAT.starsOfficer, f.state === 'dead' ? 'Zastrzelenie policjanta' : 'Postrzelenie policjanta'); }
      else if (f.state === 'dead') R?.notify(p, 'Gangster leży.');
      return;
    }
    if (H.peds?.peds.has(hit.id)) { H.peds.knock(hit.id, 99); R?.crime(p, COMBAT.starsPed, 'Postrzelenie przechodnia', police ? 0 : PURSUIT.call); return; }
    if (tgt.npc && !tgt.tilt) { tgt.tilt = -Math.PI / 2; tgt.speed = 0; R?.crime(p, COMBAT.starsPed, 'Postrzelenie człowieka', police ? 0 : PURSUIT.call); }
  }

  private policeNear(w: Entity, r: number): boolean {
    for (const o of this.host.entities()) if (o.police && Math.hypot(o.x - w.x, o.z - w.z) < Math.min(r, 120) && Math.abs(o.y - w.y) < 8) return true;
    return false;
  }
  /** Ktoś słyszał strzały (przechodzień, inny gracz) – jak świadkowie przy włamaniu. */
  private heard(p: PlayerState, w: Entity, r: number): boolean {
    const H = this.host;
    if (H.peds) for (const q of H.peds.peds.values()) if (Math.hypot(q.e.x - w.x, q.e.z - w.z) < r) return true;
    for (const q of H.players()) { if (q === p || q.dead) continue; const e = H.entity(q.vehicle ?? q.walker); if (e && Math.hypot(e.x - w.x, e.z - w.z) < r) return true; }
    return false;
  }
  /** Przechodnie w zasięgu strzałów uciekają. */
  private scare(x: number, z: number, r: number): void { if (this.host.peds) for (const q of this.host.peds.peds.values()) if (Math.hypot(q.e.x - x, q.e.z - z) < r) q.flee = 25; }

  // ---------- NPC walczący ----------
  /** Gangsterzy (tryb deweloperski, zlecenia): n uzbrojonych NPC 30–55 m od gracza, atakują go. */
  spawnGang(p: PlayerState, n = 3): number {
    const me = this.host.entity(p.walker); if (!me) return 0; let k = 0;
    for (let i = 0; i < 12 && k < n; i++) {
      const a = this.R() * Math.PI * 2, d = 30 + this.R() * 25;
      const sw = this.host.sidewalk(me.x + Math.cos(a) * d, me.z + Math.sin(a) * d); if (!sw) continue;
      const W = this.host.world; if (W.blocked(sw[0], sw[1])) continue;
      const e = this.host.spawn('walker', sw[0], W.surfaceAt(sw[0], sw[1], 1e6), sw[1], 0); e.npc = true;
      this.add(e, 'gang', p.id, k === 0 ? WEAPONS.rifle : WEAPONS.pistol, k % 2 === 1); k++;
    }
    return k;
  }
  private add(e: Entity, side: Side, target: number, w: Weapon, flank: boolean): Fighter {
    const f: Fighter = { e, side, target, hp: COMBAT.npcHp[side], w, state: 'move', cover: null, searchAt: -1e9, until: 0, shotAt: this.t + 1 + this.R(), burst: 0, flank, retreat: false, cycles: 0, seenAt: this.t, deadT: 0 };
    e.gun = GUN_CODE[w.key]; this.fighters.set(e.id, f); return f;
  }
  /** Policjant przechodzi do walki (gracz groźny). */
  enlistOfficer(e: Entity, p: PlayerState): Fighter { return this.fighters.get(e.id) ?? this.add(e, 'police', p.id, p.wanted >= 4 ? WEAPONS.rifle : WEAPONS.pistol, (e.id % 3) === 1); }
  private damage(f: Fighter, dmg: number): void {
    if (f.state === 'dead') return;
    f.hp -= dmg; f.searchAt = -1e9; // trafiony: od razu nowa osłona
    if (f.hp <= 0) { if (f.side === 'police') this.host.dropOfficer(f.e.id); f.state = 'dead'; f.e.tilt = -Math.PI / 2; f.e.speed = 0; f.e.crouch = false; f.e.gun = 0; f.deadT = this.t + AI.bodyT; }
    else if (f.hp < COMBAT.npcHp[f.side] * AI.retreatHp) f.retreat = true;
  }

  step(dt: number, t: number): void {
    this.t = t;
    // policjanci przy groźnym graczu przechodzą do walki
    for (const p of this.host.players()) {
      if (!this.dangerous(p)) continue; const me = this.host.entity(p.vehicle ?? p.walker); if (!me) continue;
      for (const o of this.host.officers()) if (!this.fighters.has(o.id) && !o.tilt && Math.hypot(o.x - me.x, o.z - me.z) < AI.notice) this.enlistOfficer(o, p);
    }
    for (const f of [...this.fighters.values()]) {
      if (f.state === 'dead') { if (t > f.deadT) this.remove(f); continue; }
      if (!this.host.entity(f.e.id)) { this.fighters.delete(f.e.id); continue; }
      this.think(f, dt);
    }
  }
  private remove(f: Fighter): void { this.fighters.delete(f.e.id); this.host.despawn(f.e.id); }

  private think(f: Fighter, dt: number): void {
    const H = this.host, W = H.world, e = f.e, p = [...H.players()].find(q => q.id === f.target);
    const tgtE = p && !p.dead ? H.entity(p.vehicle ?? p.walker) : undefined;
    const d = tgtE ? Math.hypot(tgtE.x - e.x, tgtE.z - e.z) : Infinity;
    // koniec walki: cel zniknął, nie żyje, daleko; policja – gdy gracz przestał być groźny (wtedy wraca do zatrzymania)
    if (!tgtE || !p || d > AI.giveUp || (f.side === 'police' && !this.dangerous(p))) {
      if (f.side === 'police') { e.crouch = false; e.gun = 0; this.fighters.delete(e.id); return; }
      if (f.state !== 'leave') { f.state = 'leave'; f.until = this.t + 15; }
      if (this.t > f.until) { this.remove(f); return; }
      e.crouch = false; return;
    }
    const tEye = tgtE.kind === 'walker' ? eyeOf(tgtE, this.t) : tgtE.y + 1.2, T: [number, number, number] = [tgtE.x, tEye, tgtE.z];
    // osłona: na początku, po trafieniu, gdy cel ją obszedł, flankujący po kilku wychyleniach, bez widoku na cel zbyt długo
    const exposed = f.cover && f.state === 'cover' && los(W, T[0], T[1], T[2], e.x, e.y + .8, e.z, carsNear(H.entities(), T[0], T[2], e.x, e.z));
    const blind = this.t - f.seenAt > AI.blindT;
    const want = !f.cover || exposed || blind || (f.flank && f.cycles >= AI.flankAfter) || (f.retreat && f.state !== 'move' && Math.hypot(e.x - T[0], e.z - T[2]) < AI.preferRetreat * .7);
    if (want && this.t - f.searchAt > AI.searchEvery && this.searched !== Math.floor(this.t * 30)) {
      this.searched = Math.floor(this.t * 30); f.searchAt = this.t; f.cycles = 0; if (blind) f.seenAt = this.t;
      const c = this.findCover(f, T); f.cover = c; f.state = c ? 'move' : 'charge';
    }
    if (f.state === 'move' && f.cover) {
      const dx = f.cover[0] - e.x, dz = f.cover[1] - e.z, dd = Math.hypot(dx, dz);
      e.crouch = false;
      if (dd < .5) { f.state = 'cover'; f.until = this.t + rand(this.R, f.retreat ? AI.hideRetreat : AI.hide); }
      else if (!this.walk(e, dx / dd, dz / dd, Math.min(dd, AI.run * dt))) { f.cover = null; f.state = 'charge'; }
      e.yaw = Math.atan2(-dx, -dz);
      return;
    }
    e.speed = 0;
    const face = Math.atan2(-(T[0] - e.x), -(T[2] - e.z));
    if (f.state === 'cover') { // ukryty, kuca
      e.crouch = true; e.yaw = face;
      if (this.t > f.until) { f.state = 'peek'; f.until = this.t + rand(this.R, AI.peek); f.burst = f.w.key === 'rifle' ? AI.burst : 1; }
      return;
    }
    // wychylenie (z osłony) albo atak bez osłony: wstaje, celuje, strzela gdy widzi cel i tor strzału jest czysty
    e.crouch = false; e.yaw = face;
    if (f.state === 'charge' && d > AI.prefer) { const k = Math.min(d - AI.prefer, AI.run * .6 * dt); this.walk(e, (T[0] - e.x) / d, (T[2] - e.z) / d, k); }
    const aimPt = this.visiblePoint(e, tgtE);
    if (aimPt) {
      f.seenAt = this.t;
      e.pitch = Math.atan2(aimPt[1] - (eyeOf(e, this.t) - COMBAT.muzzle), Math.hypot(aimPt[0] - e.x, aimPt[2] - e.z));
      if (this.t >= f.shotAt && d < f.w.range && this.clearLine(f, aimPt)) {
        const sp = f.w.spread * COMBAT.npcMul * (1 + d / 60) * (tgtE.kind === 'walker' && Math.hypot(tgtE.vx, tgtE.vz) > 3 ? 1.8 : 1);
        const yaw = Math.atan2(-(aimPt[0] - e.x), -(aimPt[2] - e.z));
        const hit = this.fire(e, f.w, yaw + (this.R() - .5) * 2 * sp, e.pitch + (this.R() - .5) * 2 * sp);
        this.scare(e.x, e.z, f.w.noise * .6);
        this.npcHit(f, p, hit);
        f.burst--; f.shotAt = this.t + (f.burst > 0 ? f.w.every : Math.max(f.w.every, .55 + this.R() * .6));
        if (f.burst <= 0) f.burst = f.w.key === 'rifle' ? AI.burst : 1;
      }
    }
    if (f.state === 'peek' && this.t > f.until) { f.state = 'cover'; f.cycles++; f.until = this.t + rand(this.R, f.retreat ? AI.hideRetreat : AI.hide); }
  }

  /** Trafienie NPC: gracz (obrażenia), auto gracza (część obrażeń kierowcy), przechodzień. */
  private npcHit(f: Fighter, p: PlayerState, hit: ShotHit): void {
    const H = this.host, R = H.rules;
    if (hit.what === 'person' && hit.id != null) {
      const dmg = f.w.dmg * (hit.head ? COMBAT.headMul : 1) * (f.side === 'police' ? .8 : .7);
      const q = [...H.players()].find(o => o.walker === hit.id);
      if (q) { R?.hurt(q, dmg, f.side === 'police' ? 'postrzał (policja)' : 'postrzał (gangster)'); R?.notify(q, `Trafiony! -${Math.round(dmg)} zdrowia`); return; }
      const g = this.fighters.get(hit.id); if (g) { this.damage(g, dmg); return; }
      if (H.peds?.peds.has(hit.id)) H.peds.knock(hit.id, 99);
    } else if (hit.what === 'car' && p.vehicle != null) {
      const v = H.entity(p.vehicle); if (v && Math.hypot(v.x - hit.x, v.z - hit.z) < 3.5 && !p.passenger && this.R() < .35) { R?.hurt(p, f.w.dmg * .5, 'postrzał przez karoserię'); R?.notify(p, 'Kula przeszła przez karoserię!'); }
    }
  }

  /** Punkt celu widoczny z oka NPC (stojącego): tułów, głowa (gdy cel kuca za murkiem), bez widoku – null. */
  private visiblePoint(e: Entity, t: Entity): [number, number, number] | null {
    const W = this.host.world, y0 = eyeOf(e, this.t) - COMBAT.muzzle, tg = t.kind === 'walker' ? targetOf(t, this.t) : { y0: t.y, y1: t.y + 1.4 };
    const cars = carsNear(this.host.entities(), e.x, e.z, t.x, t.z, t.kind === 'car' ? t.id : -1);
    for (const y of [tg.y0 + (tg.y1 - tg.y0) * .62, tg.y1 - .12]) if (los(W, e.x, y0, e.z, t.x, y, t.z, cars)) return [t.x, y, t.z];
    return null;
  }
  /** Tor strzału bez kolegów i przechodniów (nie strzela, gdy ktoś stoi na linii ognia). */
  private clearLine(f: Fighter, a: [number, number, number]): boolean {
    const e = f.e, dx = a[0] - e.x, dz = a[2] - e.z, L = Math.hypot(dx, dz) || 1;
    const near = (o: Entity) => { const u = ((o.x - e.x) * dx + (o.z - e.z) * dz) / L; if (u < .5 || u > L - .8) return false; return Math.abs((o.x - e.x) * dz - (o.z - e.z) * dx) / L < AI.clear; };
    for (const g of this.fighters.values()) if (g !== f && g.side === f.side && g.state !== 'dead' && near(g.e)) return false;
    if (this.host.peds) for (const q of this.host.peds.peds.values()) if (near(q.e)) return false;
    return true;
  }

  /** Osłona: punkt w zasięgu, gdzie kucając jest się zasłoniętym od celu T, a stojąc widać cel (strzał). */
  findCover(f: Fighter, T: [number, number, number]): [number, number] | null {
    const H = this.host, W = H.world, e = f.e, prefer = f.retreat ? AI.preferRetreat : AI.prefer;
    const cars = carsNear(H.entities(), e.x - 30, e.z - 30, e.x + 30, e.z + 30);
    const allies = [...this.fighters.values()].filter(g => g !== f && g.side === f.side && g.state !== 'dead');
    const team = allies.length ? [allies.reduce((s, g) => s + g.e.x, e.x) / (allies.length + 1), allies.reduce((s, g) => s + g.e.z, e.z) / (allies.length + 1)] : [e.x, e.z];
    const teamA = Math.atan2(team[1] - T[2], team[0] - T[0]);
    let best: [number, number] | null = null, bs = Infinity;
    for (let i = 0; i < AI.dirs; i++) for (const r of AI.dists) {
      const a = i / AI.dirs * Math.PI * 2, x = e.x + Math.cos(a) * r, z = e.z + Math.sin(a) * r;
      if (W.blocked(x, z) || W.water.hit(x, z) || cars.some(b => inBody(b, x, z, AI.carPad))) continue; // nie w aucie
      const y = W.surfaceAt(x, z, e.y + 1); if (Math.abs(y - e.y) > 2.5) continue;
      const dT = Math.hypot(x - T[0], z - T[2]); if (dT < 6) continue;
      if (los(W, T[0], T[1], T[2], x, y + .8, z, cars)) continue; // kucając widoczny: to nie osłona
      const shoot = los(W, x, y + COMBAT.eye - COMBAT.muzzle, z, T[0], T[1] - .3, T[2], cars);
      let s = r * 1.1 + Math.abs(dT - prefer) * .45 + (shoot || f.retreat ? 0 : 14);
      // nie na linii ognia kolegów i nie jeden przy drugim
      for (const g of allies) {
        const gx = g.cover?.[0] ?? g.e.x, gz = g.cover?.[1] ?? g.e.z; if (Math.hypot(gx - x, gz - z) < 2.5) s += 30;
        const ux = T[0] - gx, uz = T[2] - gz, L = Math.hypot(ux, uz) || 1, u = ((x - gx) * ux + (z - gz) * uz) / L;
        if (u > 0 && u < L && Math.abs((x - gx) * uz - (z - gz) * ux) / L < AI.lineGap) s += 40;
      }
      // oskrzydlanie: osłona z boku celu (kąt od kierunku, z którego naciera reszta)
      if (f.flank) { let da = Math.abs(Math.atan2(z - T[2], x - T[0]) - teamA); if (da > Math.PI) da = 2 * Math.PI - da; s -= Math.min(da, 1.6) * 12; }
      // droga do osłony: na wprost bez przeszkód
      if (!this.pathFree(e.x, e.z, x, z, e.y)) continue;
      if (s < bs) { bs = s; best = [x, z]; }
    }
    return best;
  }
  private pathFree(x0: number, z0: number, x1: number, z1: number, y: number): boolean {
    const W = this.host.world, L = Math.hypot(x1 - x0, z1 - z0), n = Math.ceil(L / .8);
    for (let i = 1; i <= n; i++) { const t = i / n; if (W.blocked(x0 + (x1 - x0) * t, z0 + (z1 - z0) * t, y)) return false; }
    return true;
  }
  /** Krok pieszego NPC (z obejściem przeszkody wzdłuż osi). */
  private walk(e: Entity, ux: number, uz: number, step: number): boolean {
    const W = this.host.world, nx = e.x + ux * step, nz = e.z + uz * step;
    if (!W.blocked(nx, nz, e.y)) { e.x = nx; e.z = nz; } else if (!W.blocked(nx, e.z, e.y)) e.x = nx; else if (!W.blocked(e.x, nz, e.y)) e.z = nz; else return false;
    e.y = W.surfaceAt(e.x, e.z, e.y + 1); e.speed = step / (1 / 30); return true;
  }
}
