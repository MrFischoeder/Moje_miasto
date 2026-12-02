// Fizyka pojazdów i chodzenia (przeniesiona 1:1 z prototypu).
import type { World } from '../world/world';
import type { Entity, InputCmd } from './types';

/** Pojazdy naziemne (wariant e.v): klasa, długość [m], prędkość zwykła / z dopalaniem [m/s], przyspieszenie, miejsca */
export interface VSpec { name: string; cls: 'car' | 'van' | 'truck' | 'moto' | 'scooter' | 'escooter'; len: number; max: number; boost: number; acc: number; seats: number }
export const VEH: VSpec[] = [
  { name: 'Hatchback', cls: 'car', len: 4.3, max: 28, boost: 45, acc: 8, seats: 4 },
  { name: 'Sedan', cls: 'car', len: 4.7, max: 28, boost: 46, acc: 8, seats: 4 },
  { name: 'Kombi', cls: 'car', len: 4.7, max: 28, boost: 45, acc: 7.6, seats: 4 },
  { name: 'SUV', cls: 'car', len: 4.6, max: 27, boost: 43, acc: 7.6, seats: 4 },
  { name: 'Auto miejskie', cls: 'car', len: 3.6, max: 25, boost: 38, acc: 7.4, seats: 3 },
  { name: 'Minivan', cls: 'car', len: 4.8, max: 26, boost: 40, acc: 7, seats: 4 },
  { name: 'Taksówka', cls: 'car', len: 4.7, max: 28, boost: 46, acc: 8, seats: 4 },
  { name: 'Auto sportowe', cls: 'car', len: 4.6, max: 33, boost: 58, acc: 10.5, seats: 1 },
  { name: 'Dostawczak', cls: 'van', len: 5.9, max: 25, boost: 33, acc: 6, seats: 2 },
  { name: 'Ciężarówka', cls: 'truck', len: 8.5, max: 22, boost: 26, acc: 4.5, seats: 1 },
  { name: 'Ciągnik z naczepą', cls: 'truck', len: 16, max: 22, boost: 25, acc: 3.6, seats: 1 },
  { name: 'Motocykl', cls: 'moto', len: 2.2, max: 32, boost: 60, acc: 11.5, seats: 1 },
  { name: 'Skuter', cls: 'scooter', len: 1.9, max: 15, boost: 19, acc: 6.5, seats: 1 },
  { name: 'Hulajnoga elektryczna', cls: 'escooter', len: 1.1, max: 6.9, boost: 6.9, acc: 3.5, seats: 0 },
];
/** losowy wariant pojazdu NPC (r w [0, 1)): głównie osobowe, trochę dostawczych, ciężarówek, jednośladów */
const NPC_W = [14, 12, 10, 10, 9, 6, 4, 3, 7, 3, 2, 2, 2, .6];
export function npcVariant(r: number): number { const s = NPC_W.reduce((a, b) => a + b, 0); let x = r * s; for (let i = 0; i < NPC_W.length; i++) { x -= NPC_W[i]; if (x <= 0) return i; } return 0; }
export const vspec = (e: { v?: number }) => VEH[e.v ?? 0] ?? VEH[0];

/** skok pieszego: prędkość początkowa [m/s] (ok. 0,9 m w górę) i grawitacja */
export const JUMP_V = 4.2, GRAVITY = 9.81;
/** prędkość kucając [m/s] (COMBAT.crouchV w shared/src/game/combat.ts) */
const CROUCH_V = 1.6;
export function walkStep(e: Entity, cmd: InputCmd, dt: number, w: World): void {
  e.yaw = cmd.yaw; e.pitch = cmd.pitch;
  // skok (spacja / przycisk „Skok”; w trybie pieszym sygnał hamulca): pionowe uniesienie nad podłożem e.jy,
  // ruch poziomy i kolizje jak przy chodzeniu (przeszkód się nie przeskakuje)
  let jy = e.jy ?? 0; const base = e.y - jy;
  // potrącony (leży: tilt ≠ 0, ustawia serwer): bez chodzenia i skoku, tylko opadanie po wyrzuceniu w górę
  const down = !!e.tilt;
  // kucanie (punkt 28): wolniej, bez biegu i skoku
  const crouch = e.crouch = !!cmd.crouch && !down && !(e.jy ?? 0);
  // przeskok przez płot: skok przy płocie, na który gracz patrzy (World.fenceAhead) – zaplanowany tor zamiast fizyki
  if ((e.vault ?? 0) > 0) return vaultStep(e, dt, w, base);
  if (cmd.brake && !down && !crouch && jy <= 0 && (e.vy ?? 0) <= 0) {
    const v = w.fenceAhead(e.x, e.z, e.yaw, base);
    if (v) { e.vx = v.x - e.x; e.vz = v.z - e.z; e.vy = v.h + VAULT_CLEAR; e.vault = 0; return vaultStep(e, dt, w, base); }
    e.vy = JUMP_V;
  }
  const { f, s } = down ? { f: 0, s: 0 } : cmd, sp = crouch ? CROUCH_V : 4.5 * (cmd.run ? 3 : 1);
  let ground = base;
  if (f || s) {
    const m = Math.min(1, Math.hypot(f, s)) / Math.hypot(f, s), sy = Math.sin(e.yaw), cy = Math.cos(e.yaw);
    const dx = (-sy * f + cy * s) * m * sp * dt, dz = (-cy * f - sy * s) * m * sp * dt;
    let cur = base; const sup = (x: number, z: number) => w.support(x, z, cur);
    const x0 = e.x, z0 = e.z;
    // kroki najwyżej WALK_STEP: w biegu przesunięcie w klatce (ok. 0,45 m) przeskakiwało cienkie przeszkody (szyba witryny 0,4 m)
    const n = Math.max(1, Math.ceil(Math.hypot(dx, dz) / WALK_STEP)), sx = dx / n, sz = dz / n;
    for (let k = 0; k < n; k++) {
      let g = sup(e.x + sx, e.z + sz);
      if (g) { e.x += sx; e.z += sz; }
      else if ((g = sup(e.x + sx, e.z))) e.x += sx;
      else if ((g = sup(e.x, e.z + sz))) e.z += sz;
      if (!g) break;
      ground = g.h; cur = g.h; e.reg = g.r ? g.r.id : -1;
    }
    e.vx = (e.x - x0) / dt; e.vz = (e.z - z0) / dt; // prędkość (np. bieg przy głodzie)
  } else e.vx = e.vz = 0;
  if ((e.vy ?? 0) !== 0 || jy > 0) {
    e.vy = (e.vy ?? 0) - GRAVITY * dt; jy = Math.max(0, jy + e.vy * dt);
    if (jy <= 0) { jy = 0; e.vy = 0; }
  }
  e.jy = jy; e.y = ground + jy;
}

/** najdłuższy krok sprawdzany kolizją pieszego [m] (mniej niż najcieńsza przeszkoda: szyba witryny 0,4 m) */
export const WALK_STEP = .2;

/** Przeskok: wybicie (VAULT_T[0]), przejście nad płotem (do VAULT_T[1]), lądowanie (do VAULT_T[2]); uniesienie ponad płot o VAULT_CLEAR [m]. */
export const VAULT_T = [.22, .5, .72], VAULT_CLEAR = .3;
/** postęp przesunięcia poziomego w chwili t (0..1): mało przy wybiciu i lądowaniu, większość nad płotem */
const vaultFrac = (t: number) => t <= VAULT_T[0] ? .06 * t / VAULT_T[0] : t <= VAULT_T[1] ? .06 + .86 * (t - VAULT_T[0]) / (VAULT_T[1] - VAULT_T[0]) : Math.min(1, .92 + .08 * (t - VAULT_T[1]) / (VAULT_T[2] - VAULT_T[1]));
/** uniesienie nad podłożem w chwili t przy wysokości p */
const vaultJy = (t: number, p: number) => t <= VAULT_T[0] ? p * Math.sin(Math.PI / 2 * t / VAULT_T[0]) : t <= VAULT_T[1] ? p : p * Math.cos(Math.PI / 2 * Math.min(1, (t - VAULT_T[1]) / (VAULT_T[2] - VAULT_T[1])));
function vaultStep(e: Entity, dt: number, w: World, base: number): void {
  const t0 = e.vault ?? 0, t1 = Math.min(VAULT_T[2], t0 + dt), df = vaultFrac(t1) - vaultFrac(t0);
  const nx = e.x + e.vx * df, nz = e.z + e.vz * df;
  if (!(w.inBuilding(nx, nz) && !w.inPassage(nx, nz))) { e.x = nx; e.z = nz; }
  const g = w.support(e.x, e.z, base); let ground = base; if (g) { ground = g.h; e.reg = g.r ? g.r.id : -1; }
  if (t1 >= VAULT_T[2]) { e.vault = 0; e.jy = 0; e.vy = 0; e.vx = e.vz = 0; e.y = ground; return; }
  e.vault = t1; e.jy = vaultJy(t1, e.vy); e.y = ground + e.jy;
}

export function carStep(e: Entity, cmd: InputCmd, dt: number, w: World): void {
  const sp = vspec(e), { f, s, run } = cmd, max = run ? sp.boost : sp.max;
  if (f > 0) e.speed = e.speed < 0 ? e.speed + 22 * dt : Math.min(max, e.speed + sp.acc * f * (run ? 1.7 : 1) * dt);
  else if (f < 0) e.speed = e.speed > 0 ? e.speed - 22 * dt : Math.max(-9, e.speed + 6 * f * dt);
  else e.speed *= Math.max(0, 1 - .45 * dt);
  if (cmd.brake) e.speed *= Math.max(0, 1 - 3 * dt);
  if (Math.abs(e.speed) < .08 && !f) e.speed = 0;
  const as = Math.abs(e.speed), turn = s * 1.6 / (1 + as / 18) * Math.min(1, as / 3) * Math.sign(e.speed), ny = e.yaw - turn * dt;
  const nx = e.x - Math.sin(ny) * e.speed * dt, nz = e.z - Math.cos(ny) * e.speed * dt;
  if (!w.carHit(nx, nz, ny, e.y)) { e.x = nx; e.z = nz; e.yaw = ny; }
  else { if (!w.carHit(e.x, e.z, ny, e.y)) e.yaw = ny; e.speed *= -.3; }
  e.y = w.surfaceAt(e.x, e.z, e.y);
  e.roll += (turn * as * .004 - e.roll) * Math.min(1, 5 * dt);
}

/** Lot deweloperski (tryb „Lot”): w kierunku patrzenia (mysz), bez bezwładności helikoptera; przenika przez budynki,
 *  nie schodzi pod teren. f/s: przód/bok, lift: góra/dół, run: szybko. */
export function flyStep(e: Entity, cmd: InputCmd, dt: number, w: World): void {
  e.yaw = cmd.yaw; e.pitch = cmd.pitch;
  const sp = cmd.run ? 120 : 35, cp = Math.cos(cmd.pitch), fx = -Math.sin(cmd.yaw) * cp, fy = Math.sin(cmd.pitch), fz = -Math.cos(cmd.yaw) * cp;
  const rx = Math.cos(cmd.yaw), rz = -Math.sin(cmd.yaw), k = Math.min(1, 8 * dt);
  e.vx += ((fx * cmd.f + rx * cmd.s) * sp - e.vx) * k; e.vz += ((fz * cmd.f + rz * cmd.s) * sp - e.vz) * k; e.vy += ((fy * cmd.f + cmd.lift) * sp - e.vy) * k;
  e.x += e.vx * dt; e.z += e.vz * dt; e.y = Math.max(w.ground(e.x, e.z) + .3, Math.min(1500, e.y + e.vy * dt));
  e.air = true; e.tilt = 0; e.roll = 0; e.lift = cmd.lift;
}

export function heliStep(e: Entity, cmd: InputCmd, dt: number, w: World): void {
  const { f, s, run } = cmd, max = run ? 85 : 42, fx = -Math.sin(e.yaw), fz = -Math.cos(e.yaw), k = Math.min(1, 1.2 * dt);
  e.yaw -= s * 1.3 * dt;
  e.vx += (fx * f * max - e.vx) * k; e.vz += (fz * f * max - e.vz) * k;
  const up = cmd.lift; e.lift = up;
  e.vy += (up * (run ? 25 : 14) - e.vy) * Math.min(1, 2.5 * dt);
  let nx = e.x + e.vx * dt, nz = e.z + e.vz * dt, ny = Math.min(1500, e.y + e.vy * dt);
  if (w.roofTop(nx, nz) > ny + .3) { e.vx = e.vz = 0; nx = e.x; nz = e.z; }
  const floor = w.roofTop(nx, nz); if (ny < floor) { ny = floor; if (e.vy < 0) e.vy = 0; }
  e.x = nx; e.z = nz; e.y = ny;
  const fs = e.vx * fx + e.vz * fz, air = ny > floor + .2; e.air = air;
  e.tilt += ((air ? -fs / max * .3 : 0) - e.tilt) * Math.min(1, 3 * dt);
  e.roll += ((air ? -s * .3 : 0) - e.roll) * Math.min(1, 3 * dt);
}
