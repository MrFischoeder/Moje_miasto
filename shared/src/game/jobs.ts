// Zlecenia od półświatka przez telefon (punkt 27: kariera przestępcza): oferta w wiadomości (przyjmij / odrzuć), cel na mapie,
// zapłata i respekt po wykonaniu. Rodzaje: przerzut towaru (paczka w plecaku – przepada przy zatrzymaniu), kradzież auta
// na zamówienie (podstawienie do dziupli), windykacja i „nauczka” (pobicie – B przy celu). Lepsze zlecenia od wyższej rangi.
// Działa po stronie serwera (pokój gry), tak samo w grze jedno- i wieloosobowej.
import type { ServerMsg } from '../net/protocol';
import type { PlayerState } from '../sim/types';
import type { World } from '../world/world';
import { VEH } from '../sim/vehicles';
import { CAR_PRICE, DZIUPLA, DZIUPLA_R } from './cars';
import { NPCS, rankOf, REP, TOWAR, type NpcContact } from './underworld';

export { NPCS, type NpcContact } from './underworld';

type XZ = [number, number];
export type JobKind = 'towar' | 'auto' | 'dlug' | 'nauczka';
interface Job {
  id: number; pid: number; npc: NpcContact; kind: JobKind; pts: XZ[]; names: string[]; stage: number; reward: number;
  state: 'offer' | 'active'; until: number;
  /** auto na zamówienie: wariant VEH */ v?: number;
  /** cel ciosów (dłużnik, „frajer”): id bytu, liczba ciosów */ npcId?: number; hits?: number;
  /** ostatni komunikat „nie ten model” [ms] */ warned?: number;
}

export interface JobsHost {
  world: World;
  player(pid: number): PlayerState | undefined;
  pos(pid: number): { x: number; z: number } | null;
  send(pid: number, msg: ServerMsg): void;
  /** wypłata, zwraca walutę */
  pay(pid: number, amount: number): string;
  now(): number;
  /** auto, którym gracz kieruje: id, wariant, czy jego (legalne) */
  car(pid: number): { id: number; v: number; mine: boolean } | null;
  /** dziupla przejmuje auto: gracz wysiada, auto znika */
  takeCar(pid: number): void;
  /** postać NPC stojąca przy punkcie (na chodniku); onHit – cios gracza (B); zwraca id bytu i miejsce */
  spawnNpc(x: number, z: number, onHit: (pid: number) => void): { id: number; x: number; z: number } | null;
  /** postać przewrócona (leży) */
  knockNpc(id: number): void;
  despawn(id: number): void;
  notify(pid: number, text: string): void;
  /** losowość (testy podają własną) */
  rand?(): number;
}

/** Czasy [ms]: pierwsza oferta, przerwa między ofertami, ważność oferty, limit na wykonanie. */
export const JOB_T = { first: 20_000, gap: [40_000, 80_000] as const, offer: 120_000, limit: 15 * 60_000 };
/** Odległość od celu, przy której etap się zalicza [m]; zasięg pojawienia się celu ciosów [m]. */
const REACH = 18, SPAWN_NEAR = 70;
/** Modele aut zamawiane przez pasera (warianty VEH), od rangi. */
const ORDER = [['Hatchback', 'Sedan', 'Kombi', 'Auto miejskie', 'Minivan'], ['SUV', 'Dostawczak', 'Motocykl'], ['Auto sportowe']];

export class Jobs {
  private jobs = new Map<number, Job>();
  private next = new Map<number, number>();
  private seq = 1;
  /** cele ciosów do usunięcia: [id bytu, kiedy] (leżą jeszcze chwilę po zleceniu) */
  private gone: [number, number][] = [];
  constructor(private h: JobsHost) {}

  private rnd(): number { return this.h.rand ? this.h.rand() : Math.random(); }
  private R(a: number, b: number): number { return a + this.rnd() * (b - a); }
  private pick<T>(l: readonly T[]): T { return l[Math.floor(this.rnd() * l.length)]; }

  /** Zlecenie gracza (oferta albo w toku) – do testów i telefonu. */
  of(pid: number): Readonly<Job> | undefined { return [...this.jobs.values()].find(q => q.pid === pid); }

  /** co sekundę: nowe oferty, wygasanie ofert, postęp zleceń */
  step(pids: number[]): void {
    const now = this.h.now();
    this.gone = this.gone.filter(([id, at]) => { if (now < at) return true; this.h.despawn(id); return false; });
    for (const pid of pids) {
      const j = this.of(pid) as Job | undefined, me = this.h.pos(pid); if (!me) continue;
      if (!this.next.has(pid)) this.next.set(pid, now + JOB_T.first);
      if (!j) { if (now > this.next.get(pid)!) this.offer(pid, me); continue; }
      if (j.state === 'offer') { if (now > j.until) this.end(j, null); continue; }
      if (now > j.until) { this.fail(j, 'Za długo to trwa. Zapomnij o sprawie.'); continue; }
      this.progress(j, me);
    }
    for (const j of [...this.jobs.values()]) if (!pids.includes(j.pid)) this.end(j, null);
  }

  private progress(j: Job, me: { x: number; z: number }): void {
    const p = this.h.player(j.pid); if (!p) return;
    const t = j.pts[j.stage], near = Math.hypot(me.x - t[0], me.z - t[1]);
    if (j.kind === 'towar') {
      const has = (p.inv?.[TOWAR] ?? 0) > 0;
      if (j.stage === 1 && !has) return this.fail(j, 'Gdzie jest towar?! Straciłeś paczkę – wisisz mi to.');
      if (near > REACH) return;
      if (j.stage === 0) {
        if (Object.values(p.inv ?? {}).reduce((a, b) => a + b, 0) >= 12) { this.h.notify(j.pid, 'Plecak pełny – zrób miejsce na paczkę (Plecak w telefonie).'); return; }
        const inv = p.inv ??= {}; inv[TOWAR] = (inv[TOWAR] ?? 0) + 1; j.stage = 1;
        this.msg(j, `Masz paczkę. Nie daj się złapać – psy ją zabiorą. Wieź na: ${j.names[1]}.`, j.pts[1], 'active');
      } else { const inv = p.inv!; inv[TOWAR]--; if (inv[TOWAR] <= 0) delete inv[TOWAR]; this.done(j, 'Towar dotarł. Czysta robota.'); }
    } else if (j.kind === 'auto') {
      const c = this.h.car(j.pid), d = DZIUPLA[this.h.world.key]; if (!c || !d || Math.hypot(me.x - d.x, me.z - d.z) > DZIUPLA_R) return;
      if (c.v !== j.v || c.mine) { if (this.h.now() - (j.warned ?? 0) > 20_000) { j.warned = this.h.now(); this.h.notify(j.pid, c.mine ? 'Rysiek: swojego mi nie wciskaj. Ma być z ulicy.' : `Rysiek: to nie ten model. Zamawiałem: ${VEH[j.v!].name}.`); } return; }
      this.h.takeCar(j.pid); this.done(j, `Ładna sztuka. Chłopaki już ją rozbierają.`);
    } else { // dlug, nauczka: cel stoi na chodniku przy adresie, pojawia się, gdy gracz jest blisko
      if (j.npcId == null && near < SPAWN_NEAR) {
        const n = this.h.spawnNpc(t[0], t[1], pid => this.hit(j, pid)); if (!n) return;
        j.npcId = n.id; j.hits = 0; j.pts[j.stage] = [n.x, n.z];
        this.msg(j, j.kind === 'dlug' ? 'Widzę go, stoi na chodniku. Pogadaj z nim po swojemu (B).' : 'To ten. Wiesz, co robić (B).', [n.x, n.z], 'active');
      }
    }
  }

  /** Cios w cel zlecenia (Simulation.hitHooks). */
  private hit(j: Job, pid: number): void {
    if (pid !== j.pid || !this.jobs.has(j.id) || j.npcId == null) return;
    j.hits = (j.hits ?? 0) + 1;
    if (j.kind === 'dlug') {
      if (j.hits === 1) { this.h.notify(pid, 'Dłużnik: „Dobra, dobra! Spokojnie, mam kasę…”'); return; }
      this.h.knockNpc(j.npcId); this.done(j, 'Oddał wszystko. Twoja dola już na koncie.');
    } else {
      if (j.hits < 3) { this.h.notify(pid, `Cios (${j.hits}/3)`); return; }
      this.h.knockNpc(j.npcId); this.done(j, 'Zrozumiał. Następnym razem będzie grzeczniejszy.');
    }
  }

  /** odpowiedź gracza na zlecenie (przycisk albo wiadomość „tak” / „nie” do NPC) */
  answer(pid: number, id: number | null, act: 'accept' | 'decline', npc?: number): void {
    const j = [...this.jobs.values()].find(q => q.pid === pid && q.state === 'offer' && (id == null || q.id === id) && (npc == null || q.npc.id === npc)); if (!j) return;
    if (act === 'decline') { this.msg(j, 'Jak chcesz. Znajdę kogoś innego.', undefined, 'cancel'); this.end(j, null); return; }
    j.state = 'active'; j.until = this.h.now() + JOB_T.limit;
    const first = j.kind === 'towar' ? `Dobra. Odbiór: ${j.names[0]}. Ktoś tam będzie czekał.`
      : j.kind === 'auto' ? `Szukaj na ulicy: ${VEH[j.v!].name}. Podstaw do dziupli – ${DZIUPLA[this.h.world.key]?.name ?? 'warsztat'}.`
      : j.kind === 'dlug' ? `Gość nazywa się Krawczyk, kręci się koło: ${j.names[0]}. Ma oddać. Po dobroci albo inaczej.`
      : `Frajer stoi koło: ${j.names[0]}. Ma zrozumieć, że nie podskakuje się do naszych.`;
    this.msg(j, first, j.pts[0], 'active');
  }

  /** wiadomość tekstowa do NPC: tak / nie albo odpowiedź */
  reply(pid: number, npc: number, text: string): void {
    const t = text.trim().toLowerCase(), c = NPCS.find(n => n.id === npc); if (!c) return;
    if (/^(tak|ok|okej|dobra|biorę|biore|przyjmuję|przyjmuje|jasne|wchodzę|wchodze)/.test(t)) return this.answer(pid, null, 'accept', npc);
    if (/^(nie|odpada|pas)/.test(t)) return this.answer(pid, null, 'decline', npc);
    const j = [...this.jobs.values()].find(q => q.pid === pid && q.npc.id === npc);
    this.h.send(pid, { t: 'pm', from: c.id, name: c.name, color: c.color, to: pid, at: this.h.now(), text: j ? (j.state === 'offer' ? 'Tak czy nie? Nie mam całego dnia.' : 'Rób swoje, nie gadaj przez telefon.') : 'Teraz nic nie mam. Odezwę się.' });
  }

  private offer(pid: number, me: { x: number; z: number }): void {
    const p = this.h.player(pid), rank = rankOf(p?.rep ?? 0).i, mul = 1 + rank * .25;
    const kinds: JobKind[] = ['towar', 'dlug', ...(rank >= 1 ? ['auto', 'nauczka'] as JobKind[] : [])];
    const kind = this.pick(kinds), pts: XZ[] = [], names: string[] = [];
    let from = me;
    const legs = kind === 'towar' ? 2 : kind === 'auto' ? 0 : 1;
    for (let k = 0; k < legs; k++) {
      const q = this.target(from, k === 0 ? 250 : 400, k === 0 ? 900 : 1400); if (!q) { this.next.set(pid, this.h.now() + 30_000); return; }
      pts.push([q.x, q.z]); names.push(q.name); from = q;
    }
    let npc: NpcContact, reward: number, v: number | undefined, text: string;
    if (kind === 'towar') {
      const big = rank >= 2 && this.rnd() < .5, dist = Math.hypot(pts[0][0] - me.x, pts[0][1] - me.z) + Math.hypot(pts[1][0] - pts[0][0], pts[1][1] - pts[0][1]);
      npc = big ? NPCS[2] : NPCS[1]; reward = Math.round((80 + dist * .12) * mul * (big ? 2.5 : 1) / 10) * 10;
      text = big ? `Mam większy transport. Odbiór ${names[0]}, zrzut ${names[1]}. ${reward} dla ciebie. Dyskrecja.` : `Jest towar do przerzucenia: odbiór ${names[0]}, dostawa ${names[1]}. Płacę ${reward}. Wchodzisz?`;
    } else if (kind === 'auto') {
      const d = DZIUPLA[this.h.world.key]; if (!d) { this.next.set(pid, this.h.now() + 30_000); return; }
      const list = ORDER.slice(0, Math.min(ORDER.length, rank)).flat(), name = this.pick(list.length ? list : ORDER[0]);
      v = VEH.findIndex(q => q.name === name); npc = NPCS[0]; pts.push([d.x, d.z]); names.push(d.name);
      reward = Math.round(CAR_PRICE[v] * .3 * mul / 10) * 10;
      text = `Klient szuka: ${name}. Skombinuj z ulicy i podstaw mi do warsztatu. ${reward} na rękę. Bierzesz?`;
    } else if (kind === 'dlug') {
      npc = NPCS[3]; reward = Math.round(this.R(60, 140) * mul / 10) * 10;
      text = `Jeden taki wisi mi kasę. Kręci się koło: ${names[0]}. Odzyskasz – ${reward} twoje. Pasuje?`;
    } else {
      npc = NPCS[3]; reward = Math.round(this.R(120, 220) * mul / 10) * 10;
      text = `Trzeba komuś dać nauczkę. ${names[0]}. ${reward} za fatygę. Tylko bez przesady.`;
    }
    const j: Job = { id: this.seq++, pid, npc, kind, pts, names, stage: 0, reward, state: 'offer', until: this.h.now() + JOB_T.offer, v };
    this.jobs.set(j.id, j);
    this.msg(j, text, undefined, 'offer');
  }

  private done(j: Job, text: string): void {
    const p = this.h.player(j.pid), cur = this.h.pay(j.pid, j.reward), gain = REP[j.kind];
    let up = '';
    if (p) { const r0 = rankOf(p.rep ?? 0); p.rep = (p.rep ?? 0) + gain; const r1 = rankOf(p.rep); if (r1.i > r0.i) up = ` Awans: teraz jesteś „${r1.name}”.`; }
    this.msg(j, `${text} ${j.reward} ${cur} przelane. Respekt +${gain}.${up}`, undefined, 'done');
    this.end(j, j.npcId != null ? 20_000 : 0);
  }
  private fail(j: Job, text: string): void {
    const p = this.h.player(j.pid); if (p) p.rep = Math.max(0, (p.rep ?? 0) + REP.fail);
    this.msg(j, `${text} Respekt ${REP.fail}.`, undefined, 'cancel');
    this.end(j, 0);
  }
  /** koniec zlecenia: przerwa do następnej oferty, sprzątnięcie celu ciosów (po despawnAfter ms) */
  private end(j: Job, despawnAfter: number | null): void {
    this.jobs.delete(j.id); this.next.set(j.pid, this.h.now() + this.R(...JOB_T.gap));
    if (j.npcId != null) { if (despawnAfter) this.gone.push([j.npcId, this.h.now() + despawnAfter]); else this.h.despawn(j.npcId); }
  }

  /** losowy punkt na ulicy z nazwą w odległości [d0, d1] od punktu (z wczytanych kafli) */
  private target(from: { x: number; z: number }, d0: number, d1: number): { x: number; z: number; name: string } | null {
    const cand: { x: number; z: number; name: string }[] = [];
    for (const t of this.h.world.tiles.values()) for (const r of t.r) {
      if (!r.n || r.br || r.tu || ['footway', 'path', 'steps', 'cycleway'].includes(r.k)) continue;
      const i = 2 * Math.floor(this.rnd() * (r.p.length / 2)), x = r.p[i], z = r.p[i + 1], d = Math.hypot(x - from.x, z - from.z);
      if (d >= d0 && d <= d1) cand.push({ x, z, name: r.n });
    }
    return cand.length ? this.pick(cand) : null;
  }

  private msg(j: Job, text: string, loc: XZ | undefined, state: 'offer' | 'active' | 'done' | 'cancel'): void {
    this.h.send(j.pid, { t: 'pm', from: j.npc.id, name: j.npc.name, color: j.npc.color, to: j.pid, at: this.h.now(), text, ...(loc ? { loc } : {}),
      job: { id: j.id, state, reward: j.reward, ...(state === 'active' && j.stage < j.pts.length ? { target: j.pts[j.stage] } : {}) } });
  }
}
