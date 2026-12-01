// Kolizje pojazdów (docs/ZADANIA.md, punkt 8): obrys pojazdu jako obrócony prostokąt (auta, tramwaje, autobusy),
// test punktu (pieszy) i dwóch prostokątów (zderzenie), prędkość pojazdu jako wektor.
// Kierunek jazdy przy kącie yaw: (-sin yaw, -cos yaw), prawo: (cos yaw, -sin yaw).
import { vspec } from './vehicles';
import type { Entity } from './types';

/** Obrys poruszającego się pojazdu: środek, kąt, połowa długości i szerokości, prędkość (wektor), wysokość. */
export interface Body { x: number; z: number; y: number; yaw: number; hl: number; hw: number; vx: number; vz: number; kind: string; id: number }

const HALF_W: Record<string, number> = { car: .95, van: 1.05, truck: 1.25, moto: .45, scooter: .4, escooter: .3 };

/** Obrys auta (byt kind 'car'). */
export function carBody(e: Entity): Body {
  const s = vspec(e), fx = -Math.sin(e.yaw), fz = -Math.cos(e.yaw);
  return { x: e.x, z: e.z, y: e.y, yaw: e.yaw, hl: s.len / 2, hw: HALF_W[s.cls] ?? .95, vx: fx * e.speed, vz: fz * e.speed, kind: s.cls, id: e.id };
}

export const speedOf = (b: Body): number => Math.hypot(b.vx, b.vz);

/** Punkt (x, z) w obrysie powiększonym o pad [m]; zwraca położenie wzdłuż (u) i w poprzek (v) albo null. */
export function inBody(b: Body, x: number, z: number, pad = 0): { u: number; v: number } | null {
  const dx = x - b.x, dz = z - b.z, fx = -Math.sin(b.yaw), fz = -Math.cos(b.yaw);
  const u = dx * fx + dz * fz, v = dx * -fz + dz * fx;
  return Math.abs(u) <= b.hl + pad && Math.abs(v) <= b.hw + pad ? { u, v } : null;
}

/** Czy obrysy dwóch pojazdów nachodzą na siebie (twierdzenie o osi rozdzielającej, 2D). */
export function overlap(a: Body, b: Body, pad = 0): boolean {
  if (Math.abs(a.x - b.x) > a.hl + b.hl + a.hw + b.hw + 2 * pad || Math.abs(a.z - b.z) > a.hl + b.hl + a.hw + b.hw + 2 * pad) return false;
  const ax = [[-Math.sin(a.yaw), -Math.cos(a.yaw)], [Math.cos(a.yaw), -Math.sin(a.yaw)]], bx = [[-Math.sin(b.yaw), -Math.cos(b.yaw)], [Math.cos(b.yaw), -Math.sin(b.yaw)]];
  const dx = b.x - a.x, dz = b.z - a.z;
  for (const [nx, nz] of [...ax, ...bx]) {
    const ra = (a.hl + pad) * Math.abs(ax[0][0] * nx + ax[0][1] * nz) + (a.hw + pad) * Math.abs(ax[1][0] * nx + ax[1][1] * nz);
    const rb = (b.hl + pad) * Math.abs(bx[0][0] * nx + bx[0][1] * nz) + (b.hw + pad) * Math.abs(bx[1][0] * nx + bx[1][1] * nz);
    if (Math.abs(dx * nx + dz * nz) > ra + rb) return false;
  }
  return true;
}

/** Siła uderzenia [m/s]: prędkość względna pojazdów. */
export const impact = (a: Body, b: Body): number => Math.hypot(a.vx - b.vx, a.vz - b.vz);

/** Masa umowna pojazdu (do podziału pędu przy zderzeniu). */
export const massOf = (b: Body): number => b.kind === 'tram' ? 30 : b.kind === 'bus' || b.kind === 'truck' ? 10 : b.kind === 'van' ? 2.5 : b.kind === 'moto' || b.kind === 'scooter' || b.kind === 'escooter' ? .3 : 1.4;
