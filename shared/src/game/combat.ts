// Walka i strzelanie (docs/ZADANIA.md, punkt 28): broń, amunicja, strzał liczony na serwerze.
// Strzał to promień od oka strzelca w kierunku celowania (z rozrzutem z ziarna): zatrzymują go teren, budynki, płoty i auta,
// trafia pierwszego człowieka (pionowa kapsuła; kucający niższy, przy strzale z kucania na chwilę się wychyla).
// Osłona działa więc sama z geometrii: kto kuca za autem albo murkiem, tego nie widać i nie da się trafić.
// NPC walczący (policja, gangsterzy): shared/src/game/fight.ts.
import type { Entity } from '../sim/types';
import { carBody, inBody, type Body } from '../sim/collide';
import type { World } from '../world/world';

export type WeaponKey = 'pistol' | 'rifle' | 'sniper';
export interface Weapon {
  key: WeaponKey; name: string; ammo: string;
  /** obrażenia (głowa ×2), zasięg [m], odstęp strzałów [s], rozrzut [rad] (stojąc, w miejscu), magazynek, przeładowanie [s], hałas [m] */
  dmg: number; range: number; every: number; spread: number; mag: number; reload: number; noise: number;
  /** luneta (karabin snajperski): przy celowaniu rozrzut mnożony przez scopeMul */
  scope?: boolean;
}
/** Kod broni w bycie (Entity.gun) i w protokole: 0 = bez broni w ręku. */
export const GUN_CODE: Record<WeaponKey, number> = { pistol: 1, rifle: 2, sniper: 3 };
export const WEAPONS: Record<WeaponKey, Weapon> = {
  pistol: { key: 'pistol', name: 'Pistolet', ammo: 'Naboje 9 mm', dmg: 24, range: 70, every: .3, spread: .018, mag: 12, reload: 1.6, noise: 140 },
  rifle: { key: 'rifle', name: 'Karabin', ammo: 'Naboje 5,56 mm', dmg: 28, range: 160, every: .11, spread: .03, mag: 30, reload: 2.4, noise: 220 },
  sniper: { key: 'sniper', name: 'Karabin snajperski', ammo: 'Naboje .308', dmg: 90, range: 450, every: 1.3, spread: .05, mag: 5, reload: 3, noise: 320, scope: true },
};
export const WEAPON_LIST = Object.values(WEAPONS);
export const weaponByName = (n: string): Weapon | undefined => WEAPON_LIST.find(w => w.name === n);
export const weaponByCode = (c: number): Weapon | undefined => WEAPON_LIST.find(w => GUN_CODE[w.key] === c);

export const COMBAT = {
  /** wysokość oka stojąc / kucając, wysokość postaci stojąc / kucając [m], promień kapsuły [m] */
  eye: 1.55, eyeCrouch: 1.05, tall: 1.78, tallCrouch: 1.12, r: .33,
  /** lufa niżej od oka [m]; wysokość auta zatrzymującego kule (karoseria do linii dachu) [m] */
  muzzle: .1, carH: 1.3,
  /** wychylenie z kucania przy strzale [s] */
  peek: .7,
  /** mnożnik rozrzutu: w biegu, w ruchu, kucając, z lunetą (celowanie), NPC */
  runMul: 3, moveMul: 1.8, crouchMul: .6, scopeMul: .02, npcMul: 2.2,
  /** prędkość chodu kucając [m/s] */
  crouchV: 1.6,
  /** sprzedaż amunicji: paczka (sztuk) */
  ammoPack: { 'Naboje 9 mm': 24, 'Naboje 5,56 mm': 30, 'Naboje .308': 10 } as Record<string, number>,
  /** przestępstwa: strzały słyszane (gwiazdki), postrzelenie przechodnia, policjanta; jedno zgłoszenie strzałów na tyle s */
  starsShots: 1, starsPed: 3, starsOfficer: 2, reportEvery: 20,
  /** policjant / gangster: zdrowie */
  npcHp: { police: 100, gang: 80 },
  /** obrażenia głowy ×, górna część kapsuły jako głowa [m] */
  headMul: 2, head: .3,
};

/** Czarny rynek (telefon, kontakty z półświatka): kto sprzedaje, od jakiej rangi (RANKS w underworld.ts), cena; dostawa od ręki. */
export interface BlackItem { n: string; price: number; from: number; rank: number }
export const BLACK_MARKET: BlackItem[] = [
  { n: 'Pistolet', price: 2400, from: -2, rank: 1 },
  { n: 'Naboje 9 mm', price: 90, from: -2, rank: 1 },
  { n: 'Karabin', price: 7500, from: -3, rank: 2 },
  { n: 'Naboje 5,56 mm', price: 150, from: -3, rank: 2 },
  // punkt 40: sprzęt i surowce do produkcji (shared/src/game/drugs.ts)
  { n: 'Namiot do uprawy', price: 600, from: -2, rank: 0 },
  { n: 'Nasiona konopi', price: 150, from: -2, rank: 0 },
  { n: 'Sprzęt laboratoryjny', price: 3500, from: -3, rank: 2 },
  { n: 'Prekursory', price: 700, from: -3, rank: 2 },
];

/** Cel strzału: pionowa kapsuła (od y0 do y1) w punkcie (x, z). */
export interface Target { id: number; x: number; z: number; y0: number; y1: number }
export interface Shot { x: number; y: number; z: number; dx: number; dy: number; dz: number; range: number }
export interface ShotHit { t: number; what: 'person' | 'wall' | 'car' | 'ground' | 'none'; id?: number; head?: boolean; x: number; y: number; z: number }

/** Kierunek z kąta poziomego (yaw jak u pieszego: przód = (-sin, -cos)) i pochylenia (w górę dodatnie). */
export function aimDir(yaw: number, pitch: number): [number, number, number] {
  const c = Math.cos(pitch); return [-Math.sin(yaw) * c, Math.sin(pitch), -Math.cos(yaw) * c];
}

/** Kapsuła postaci (kucający niżej, chyba że się właśnie wychyla do strzału). */
export function targetOf(e: Entity, now: number): Target {
  const low = !!e.crouch && !(e.peekT != null && now < e.peekT);
  const lying = !!e.tilt;
  return { id: e.id, x: e.x, z: e.z, y0: e.y, y1: e.y + (lying ? .35 : low ? COMBAT.tallCrouch : COMBAT.tall) };
}

/** Wysokość oka postaci. */
export const eyeOf = (e: Entity, now: number): number => e.y + (e.crouch && !(e.peekT != null && now < e.peekT) ? COMBAT.eyeCrouch : COMBAT.eye);

/** Przeszkoda na promieniu (teren, budynek, płot, auto) w punkcie. */
function solidAt(W: World, cars: Body[], x: number, y: number, z: number): 'ground' | 'wall' | 'car' | null {
  if (y < W.ground(x, z)) return 'ground';
  if (W.buildings.hit(x, z) && !W.inPassage(x, z) && y < W.roofTop(x, z) + .05) return 'wall';
  const fh = W.fenceH(x, z); if (fh && y < W.ground(x, z) + fh) return 'wall';
  for (const b of cars) if (y > b.y && y < b.y + COMBAT.carH && inBody(b, x, z, 0)) return 'car';
  return null;
}

/** Auta w pobliżu odcinka (do osłon). */
export function carsNear(ents: Iterable<Entity>, x0: number, z0: number, x1: number, z1: number, skip = -1): Body[] {
  const out: Body[] = [], m = 4, ax = Math.min(x0, x1) - m, bx = Math.max(x0, x1) + m, az = Math.min(z0, z1) - m, bz = Math.max(z0, z1) + m;
  for (const e of ents) if (e.kind === 'car' && !e.hide && e.id !== skip && e.x > ax && e.x < bx && e.z > az && e.z < bz) out.push(carBody(e));
  return out;
}

/**
 * Lot pocisku: pierwsza przeszkoda (krok 0,35 m) i pierwszy trafiony człowiek przed nią.
 * skip: id strzelca (nie trafia samego siebie). Pierwsze 0,6 m bez przeszkód (lufa przy murku, za którym strzelec kuca).
 */
export function traceShot(W: World, s: Shot, targets: Target[], cars: Body[], skip = -1): ShotHit {
  const STEP = .35, n = Math.ceil(s.range / STEP);
  let wall: ShotHit = { t: s.range, what: 'none', x: s.x + s.dx * s.range, y: s.y + s.dy * s.range, z: s.z + s.dz * s.range };
  for (let i = 2; i <= n; i++) {
    const t = i * STEP, x = s.x + s.dx * t, y = s.y + s.dy * t, z = s.z + s.dz * t;
    const k = solidAt(W, cars, x, y, z); if (k) { wall = { t, what: k, x, y, z }; break; }
  }
  let best: ShotHit | null = null;
  const h2 = s.dx * s.dx + s.dz * s.dz;
  for (const q of targets) {
    if (q.id === skip) continue;
    const ox = q.x - s.x, oz = q.z - s.z;
    // najbliższe podejście promienia do osi kapsuły (w poziomie), potem wysokość na tym odcinku
    const tc = h2 > 1e-9 ? (ox * s.dx + oz * s.dz) / h2 : 0; if (tc < 0 || tc > wall.t) continue;
    const px = s.x + s.dx * tc - q.x, pz = s.z + s.dz * tc - q.z, d = Math.hypot(px, pz); if (d > COMBAT.r) continue;
    const back = Math.sqrt(Math.max(0, COMBAT.r * COMBAT.r - d * d)) / Math.sqrt(h2 || 1), t = Math.max(0, tc - back), y = s.y + s.dy * tc;
    if (y < q.y0 || y > q.y1 || t > wall.t) continue;
    if (!best || t < best.t) best = { t, what: 'person', id: q.id, head: y > q.y1 - COMBAT.head, x: s.x + s.dx * t, y, z: s.z + s.dz * t };
  }
  return best ?? wall;
}

/** Czy z punktu a widać punkt b (bez przeszkód; auta z listy). */
export function los(W: World, ax: number, ay: number, az: number, bx: number, by: number, bz: number, cars: Body[]): boolean {
  const L = Math.hypot(bx - ax, by - ay, bz - az); if (L < .5) return true;
  const STEP = .45, n = Math.floor((L - .3) / STEP);
  for (let i = 2; i <= n; i++) { const t = i * STEP / L; if (solidAt(W, cars, ax + (bx - ax) * t, ay + (by - ay) * t, az + (bz - az) * t)) return false; }
  return true;
}

/** Rozrzut strzału gracza wg ruchu, postawy i lunety. */
export function spreadOf(w: Weapon, e: Entity, aiming: boolean): number {
  const v = Math.hypot(e.vx, e.vz); let s = w.spread;
  if (v > 6) s *= COMBAT.runMul; else if (v > .5) s *= COMBAT.moveMul;
  if (e.crouch) s *= COMBAT.crouchMul;
  if (aiming && w.scope && v < .5) s *= COMBAT.scopeMul;
  return s;
}
