// Wnętrza budynków: jeden scalony mesh i jedne linie na piętro budynku. Ściany z otworami drzwi i okien
// (przez okno widać miasto, bo ściana zewnętrzna od środka nie jest rysowana), schody, meble.
import * as THREE from 'three';
import type { World } from '@miasto/shared/world/world';
import type { Box, Club, DoorDef, Level, Plan, Slab } from '@miasto/shared/interiors/plan';
import { toLocal, toWorld } from '@miasto/shared/interiors/geom';
import { hex, mix, type RGB } from '@miasto/shared/util/rng';
import { GeoBuilder, type V3 } from './geometry';
import { drawItem } from './furniture';
import type { WindowUniforms } from './tiles/windows';
import { MAX_DOORS } from './tiles/windows';
import { LiftView } from './liftView';

const WALL = .06;
/** Kolory ścian (wypełnienie) wg rodzaju pomieszczenia; krawędzie fosforowe. */
const FILL: Record<string, RGB> = {
  core: [.78, .8, .76], corridor: [.82, .82, .78], lobby: [.86, .84, .78], hall: [.86, .82, .74], kitchen: [.9, .9, .82],
  bath: [.78, .86, .9], wc: [.78, .86, .9], living: [.9, .84, .74], bedroom: [.84, .8, .88], room: [.82, .86, .8], study: [.86, .8, .7],
  maid: [.84, .82, .76], storage: [.7, .7, .68], office: [.8, .84, .86], staff: [.82, .86, .8], sala: [.92, .92, .9], open: [.9, .88, .78], stair: [.78, .8, .76],
  club: [.24, .2, .3], clubstair: [.32, .29, .34], lift: [.72, .74, .76],
};
const FLOOR: Record<string, RGB> = { club: [.16, .14, .18], clubstair: [.3, .29, .3], bath: [.7, .74, .78], wc: [.7, .74, .78], kitchen: [.72, .7, .66], sala: [.78, .78, .76], core: [.6, .6, .58], corridor: [.6, .6, .58], lobby: [.62, .6, .56] };
const EDGE: RGB = [.25, .26, .28], EDGE_DIM: RGB = [.4, .4, .42], STEP: RGB = [.35, .35, .36];
const ITEM: Record<string, RGB> = {
  szafa: [.75, .6, .4], szafka: [.75, .6, .4], blat: [.85, .85, .7], kuchenka: [.9, .9, .9], lodowka: [.85, .95, 1], stol: [.75, .6, .4],
  wanna: [.85, .95, 1], umywalka: [.85, .95, 1], pralka: [.85, .95, 1], sedes: [.85, .95, 1], kanapa: [.9, .5, .4], meblosciana: [.75, .6, .4],
  rtv: [.6, .7, .9], fotel: [.9, .5, .4], stolik: [.75, .6, .4], lozko: [.6, .7, 1], lozko1: [.6, .7, 1], komoda: [.75, .6, .4], nocna: [.75, .6, .4],
  wersalka: [.6, .7, 1], biurko: [.75, .6, .4], regal: [.75, .6, .4], regal_mag: [.6, .6, .6], sejf: [.9, .8, .3], skrzynki: [.7, .8, .8],
  kasa: [1, .85, .3], samoobsluga: [1, .85, .3], polka: [.5, .9, .6], gondola: [.5, .9, .6], lodowka_sklep: [.6, .85, 1], piekarnia: [1, .75, .4], szafki: [.6, .6, .7], bar: [.4, .28, .2], dj: [.2, .2, .24],
};

export class InteriorView {
  readonly group = new THREE.Group();
  private levels = new Map<string, THREE.Object3D[]>();
  private version = -1;
  /** zostały piętra do zbudowania (limit czasu na klatkę) */
  private behind = false;
  /** skrzydła drzwi (przebudowa po zmianie stanu drzwi albo zestawu pięter) */
  private doorObjs: THREE.Object3D[] = []; private doorKey = '';
  /** neony klubów w piwnicach (z daleka, niezależnie od wnętrz) */
  private neons = new Map<number, THREE.Mesh>(); private neonT = -1e9;
  /** kabiny wind (punkt 36) */
  readonly liftView: LiftView;
  constructor(private world: World) { this.group.name = 'wnętrza'; this.liftView = new LiftView(world); this.group.add(this.liftView.group); }

  /** Przebudowa po zmianie zestawu pięter; wycięcia drzwi w ścianach budynków. */
  update(x: number, z: number, doors: WindowUniforms | null, extra: { c: [number, number]; u: [number, number]; w: number; y0: number; y1: number; up?: number }[] = []): void {
    const I = this.world.interiors;
    const tn = performance.now(); if (tn - this.neonT > 1000) { this.neonT = tn; this.updateNeons(x, z); }
    if (I.version !== this.version || this.behind) {
      this.version = I.version; this.behind = false;
      const want = new Map<string, { p: Plan; L: Level }>();
      for (const lv of I.live.values()) for (const [k, L] of lv.levels) want.set(lv.plan.id + '/' + k, { p: lv.plan, L: L.level });
      for (const [key, objs] of this.levels) if (!want.has(key)) { for (const o of objs) { this.group.remove(o); dispose(o); } this.levels.delete(key); }
      // budowa pięter w limicie czasu (punkt 18), najbliższe najpierw; reszta w kolejnych klatkach
      const add = [...want].filter(([key]) => !this.levels.has(key)).map(([key, v]) => { const f = v.p.frame; return { key, v, d: Math.hypot(f.ox - x, f.oz - z) }; }).sort((a, b) => a.d - b.d);
      const t0 = performance.now();
      for (const { key, v } of add) {
        if (performance.now() - t0 > 4) { this.behind = true; break; }
        const objs = buildLevelView(v.p, v.L); for (const o of objs) this.group.add(o); this.levels.set(key, objs);
      }
    }
    const dk = I.version + '/' + I.doorVersion;
    if (dk !== this.doorKey) {
      this.doorKey = dk;
      for (const o of this.doorObjs) { this.group.remove(o); dispose(o); }
      this.doorObjs = buildDoorLeaves(I.liveDoors()); for (const o of this.doorObjs) this.group.add(o);
    }
    if (doors) {
      const ds = [...I.doors(), ...extra].map(d => ({ d, dist: Math.hypot(d.c[0] - x, d.c[1] - z) })).sort((a, b) => a.dist - b.dist).slice(0, MAX_DOORS);
      ds.forEach(({ d }, i) => { const up = (d as { up?: number }).up; doors.uDoorA.value[i].set(d.c[0], d.c[1], d.u[0], d.u[1]); doors.uDoorB.value[i].set(d.y0, d.y1, d.w / 2, up ? 100 + up : .9); });
      doors.uDoorN.value = ds.length;
    }
  }

  private updateNeons(x: number, z: number): void {
    const list = this.world.interiors.clubs(x, z, 170), keep = new Set<number>();
    for (const { plan, club } of list) {
      keep.add(plan.id); if (this.neons.has(plan.id)) continue;
      const m = buildNeon(plan, club); this.group.add(m); this.neons.set(plan.id, m);
    }
    for (const [id, m] of this.neons) if (!keep.has(id)) { this.group.remove(m); disposeNeon(m); this.neons.delete(id); }
  }

  dispose(): void { this.liftView.dispose(); for (const m of this.neons.values()) { this.group.remove(m); disposeNeon(m); } this.neons.clear(); for (const objs of this.levels.values()) for (const o of objs) { this.group.remove(o); dispose(o); } this.levels.clear(); for (const o of this.doorObjs) { this.group.remove(o); dispose(o); } this.doorObjs = []; }
}

const NEON_GEO = new THREE.BoxGeometry(1, 1, 1);
/** Neon nad wejściem do klubu: blok (gruby szyld świetlny) przy licu fasady nad drzwiami, napis w kolorze klubu (materiał nieoświetlony – świeci). */
function buildNeon(p: Plan, c: Club): THREE.Mesh {
  const e = p.ext[c.ext], f = p.frame;
  const F = Math.max(facadeDepth(p, e.x - e.w / 2, e.fd), facadeDepth(p, e.x, e.fd), facadeDepth(p, e.x + e.w / 2, e.fd));
  const text = c.name.toUpperCase(), Wn = Math.max(3.2, Math.min(5.6, text.length * .4)), Hn = 1.3, Dn = .35;
  const cw = 1024, ch = Math.round(cw * Hn / Wn), cv = document.createElement('canvas'); cv.width = cw; cv.height = ch; const g = cv.getContext('2d')!;
  g.fillStyle = '#0d0812'; g.fillRect(0, 0, cw, ch);
  g.shadowColor = c.accent; g.shadowBlur = 28; g.strokeStyle = c.accent; g.lineWidth = 10; g.strokeRect(18, 18, cw - 36, ch - 36);
  let fs = Math.round(ch * .5); g.font = `700 ${fs}px "Chakra Petch", sans-serif`; while (g.measureText(text).width > cw - 110 && fs > 20) { fs -= 4; g.font = `700 ${fs}px "Chakra Petch", sans-serif`; }
  g.textAlign = 'center'; g.textBaseline = 'middle'; g.lineWidth = 9; g.strokeText(text, cw / 2, ch / 2 + 4); g.shadowBlur = 14; g.fillStyle = '#fff6fb'; g.fillText(text, cw / 2, ch / 2 + 4);
  const tex = new THREE.CanvasTexture(cv); tex.anisotropy = 4; tex.colorSpace = THREE.SRGBColorSpace;
  const face = new THREE.MeshBasicMaterial({ map: tex, fog: true }), side = new THREE.MeshBasicMaterial({ color: '#17121c' });
  const m = new THREE.Mesh(NEON_GEO, [side, side, side, side, face, face]);
  const [wx, wz] = toWorld(f, e.x, -F - Dn / 2 - .03);
  m.position.set(wx, e.hf + 2.45 + Hn / 2, wz); m.scale.set(Wn, Hn, Dn); m.rotation.y = Math.atan2(-f.uz, f.ux);
  m.name = `neon ${c.name}`; return m;
}
function disposeNeon(m: THREE.Mesh): void { for (const mt of m.material as THREE.MeshBasicMaterial[]) { mt.map?.dispose(); mt.dispose(); } }

function dispose(o: THREE.Object3D): void {
  const m = o as THREE.Mesh; m.geometry?.dispose(); (m.material as THREE.Material)?.dispose();
}

/**
 * Rzeczywista głębokość lica fasady przed drzwiami wejściowymi (układ budynku: od wnętrza y = 0 w stronę ulicy).
 * Obrys budynku bywa ukośny albo wysunięty względem prostokąta planu: wtedy ściana stoi dalej niż e.fd
 * i bez dopasowania z boku skrzydła widać jasne wnętrze („dziura”).
 */
function facadeDepth(p: Plan, x: number, fd: number): number {
  const o = p.outer.map(([wx, wz]) => toLocal(p.frame, wx, wz)); let best = Infinity;
  for (let i = 0; i < o.length; i++) {
    const a = o[i], b = o[(i + 1) % o.length]; if ((a[0] - x) * (b[0] - x) > 0 || a[0] === b[0]) continue;
    const y = a[1] + (b[1] - a[1]) * (x - a[0]) / (b[0] - a[0]); if (y <= .05 && -y < best) best = -y;
  }
  return best >= fd - .05 && best <= fd + 1.5 ? best : fd;
}

export function buildLevelView(p: Plan, L: Level): THREE.Object3D[] {
  const G = new GeoBuilder(), f = p.frame;
  const P = (x: number, y: number, h: number): V3 => { const [wx, wz] = toWorld(f, x, y); return [wx, h, wz]; };
  const N = (dx: number, dy: number): V3 => { const [ax, az] = toWorld(f, 0, 0), [bx, bz] = toWorld(f, dx, dy); return [bx - ax, 0, bz - az]; };
  const up: V3 = [0, 1, 0], down: V3 = [0, -1, 0];

  for (const bx of L.boxes) {
    const r = bx.r, fill = FILL[bx.kind] ?? FILL.room, edge = bx.accent ? hex(bx.accent) : EDGE, top = bx.y + bx.h;
    const x0 = r.x0 + WALL, x1 = r.x1 - WALL, y0 = r.y0 + WALL, y1 = r.y1 - WALL;
    // podłoga i sufit do granicy pomieszczenia (pod ścianami i w progach drzwi bez przerw między pokojami)
    if (bx.floor) G.quad(P(r.x0, r.y0, bx.y + .01), P(r.x1, r.y0, bx.y + .01), P(r.x1, r.y1, bx.y + .01), P(r.x0, r.y1, bx.y + .01), FLOOR[bx.kind] ?? [.62, .5, .38], up); // domyślnie drewniana podłoga
    if (bx.ceil) G.quad(P(r.x0, r.y0, top), P(r.x1, r.y0, top), P(r.x1, r.y1, top), P(r.x0, r.y1, top), mix(fill, .95), down);
    // ściany: [bok, punkt początku, kierunek wzdłuż, normalna do środka, długość, współrzędna początku]
    const sides: [0 | 1 | 2 | 3, number, number, number, number][] = [[0, x0, y0, x1, y0], [1, x1, y0, x1, y1], [2, x0, y1, x1, y1], [3, x0, y0, x0, y1]];
    for (const [s, ax, ay, ex, ey] of sides) {
      const along = s === 0 || s === 2, lo = along ? ax : ay, hi = along ? ex : ey;
      const at = (t: number, h: number) => along ? P(t, ay, h) : P(ax, t, h);
      // granica pomieszczenia (ściana stoi WALL do środka): ościeża otworów zamykają tę grubość, bez szczelin
      const bnd = s === 0 ? r.y0 : s === 2 ? r.y1 : s === 3 ? r.x0 : r.x1;
      const atB = (t: number, h: number) => along ? P(t, bnd, h) : P(bnd, t, h);
      const nrm = s === 0 ? N(0, 1) : s === 2 ? N(0, -1) : s === 1 ? N(-1, 0) : N(1, 0);
      const holes = bx.holes.filter(h => h.side === s && h.b > lo && h.a < hi);
      const cuts = new Set<number>([lo, hi]); for (const h of holes) { cuts.add(Math.max(lo, h.a)); cuts.add(Math.min(hi, h.b)); }
      const cs = [...cuts].sort((a, b) => a - b);
      for (let i = 0; i < cs.length - 1; i++) {
        const a = cs[i], b = cs[i + 1]; if (b - a < .01) continue; const m = (a + b) / 2;
        const hs = holes.filter(h => h.a <= m && h.b >= m).sort((u, v) => u.y0 - v.y0);
        let yc = bx.y;
        for (const h of hs) {
          const h0 = Math.max(bx.y, Math.min(top, h.y0)), h1 = Math.max(bx.y, Math.min(top, h.y1));
          if (h0 - yc > .01) G.quad(at(a, yc), at(b, yc), at(b, h0), at(a, h0), fill, nrm);
          yc = Math.max(yc, h1);
        }
        if (top - yc > .01) G.quad(at(a, yc), at(b, yc), at(b, top), at(a, top), fill, nrm);
      }
      G.line(at(lo, bx.y + .01), at(hi, bx.y + .01), edge); G.line(at(lo, top - .01), at(hi, top - .01), EDGE_DIM);
      G.line(at(lo, bx.y), at(lo, top), edge);
      const tang = along ? N(1, 0) : N(0, 1), jamb = mix(fill, .88);
      for (const h of holes) {
        const a = Math.max(lo, h.a), b = Math.min(hi, h.b), h0 = Math.max(bx.y, h.y0), h1 = Math.min(top, h.y1);
        if (b - a > .02 && h1 - h0 > .02) {
          // boki otworu (normalna do środka otworu), nadproże (w dół), parapet okna (w górę)
          // okno: wnęka aż do lica fasady (mur gruby jak odległość fasady od pokoju)
          const o = h.kind === 'win' ? (h.out ?? 0) : 0, sg = s === 0 || s === 3 ? -1 : 1;
          const atO = (t: number, hh: number) => along ? P(t, bnd + sg * o, hh) : P(bnd + sg * o, t, hh);
          G.quad(at(a, h0), atO(a, h0), atO(a, h1), at(a, h1), jamb, tang);
          G.quad(at(b, h0), atO(b, h0), atO(b, h1), at(b, h1), jamb, [-tang[0], 0, -tang[2]]);
          if (h1 < top - .01) G.quad(at(a, h1), at(b, h1), atO(b, h1), atO(a, h1), jamb, [0, -1, 0]);
          if (h.kind === 'win' && h0 > bx.y + .01) G.quad(at(a, h0), at(b, h0), atO(b, h0), atO(a, h0), mix(jamb, 1.06), [0, 1, 0]); // parapet
        }
        const c: RGB = h.kind === 'win' ? [.95, .95, .92] : edge;
        G.line(at(a, h0), at(a, h1), c); G.line(at(b, h0), at(b, h1), c); G.line(at(a, h1), at(b, h1), c); if (h.kind === 'win') G.line(at(a, h0), at(b, h0), c);
      }
    }
  }
  // podesty i biegi schodów
  for (const s of L.slabs) slab(G, P, s);
  // meble i sprzęty: modele (client/src/world/furniture.ts)
  L.items.forEach((it, i) => drawItem(G, it, P, N, p.id % 997 + i * 7.3));
  // sień bramy: od lica fasady (drzwi) do wnętrza – ściany boczne, sufit, podłoga (bez prześwitów do środka budynku)
  if (L.k === 0) for (const e of p.ext) {
    const F = Math.max(facadeDepth(p, e.x - e.w / 2, e.fd), facadeDepth(p, e.x, e.fd), facadeDepth(p, e.x + e.w / 2, e.fd));
    if (F < .05) continue;
    const xa = e.x - e.w / 2, xb = e.x + e.w / 2, y0 = -F, top = Math.max(e.hf, e.yIn) + 2.3;
    const fh = (y: number) => e.g + (e.yIn - e.g) * (y + e.tOut) / (e.tOut + .45), wallC: RGB = [.3, .29, .27]; // ościeże w kolorze obramienia drzwi na fasadzie (bez jasnych „dziur” obok skrzydła)
    G.quad(P(xa, y0, fh(y0)), P(xa, 0, fh(0)), P(xa, 0, top), P(xa, y0, top), wallC, N(1, 0));
    G.quad(P(xb, y0, fh(y0)), P(xb, 0, fh(0)), P(xb, 0, top), P(xb, y0, top), wallC, N(-1, 0));
    G.quad(P(xa, y0, top), P(xb, y0, top), P(xb, 0, top), P(xa, 0, top), mix(wallC, .9), down);
    G.quad(P(xa, y0, fh(y0) + .01), P(xb, y0, fh(y0) + .01), P(xb, 0, fh(0) + .01), P(xa, 0, fh(0) + .01), [.55, .53, .5], up);
    G.line(P(xa, y0, top), P(xa, 0, top), EDGE_DIM); G.line(P(xb, y0, top), P(xb, 0, top), EDGE_DIM);
  }
  // ramki drzwi wejściowych na fasadzie (widoczne z ulicy)
  if (L.k === 0) for (const e of p.ext) {
    const F = Math.max(facadeDepth(p, e.x - e.w / 2, e.fd), facadeDepth(p, e.x, e.fd), facadeDepth(p, e.x + e.w / 2, e.fd));
    const a = P(e.x - e.w / 2, -F - .02, e.hf), b = P(e.x + e.w / 2, -F - .02, e.hf), h = e.hf + 2.3;
    G.line(a, [a[0], h, a[2]], [.35, .25, .15]); G.line(b, [b[0], h, b[2]], [.35, .25, .15]); G.line([a[0], h, a[2]], [b[0], h, b[2]], [.35, .25, .15]);
  }
  const objs = G.build(); for (const o of objs) o.name = `wnętrze ${p.id}/${L.k}`;
  return objs;
}

/**
 * Skrzydła drzwi: zamknięte – w płaszczyźnie otworu, otwarte – obrócone o 90° na zawiasie (początek otworu)
 * do środka (+x / +y układu budynku; drzwi wejściowe do wnętrza budynku). Klamka po stronie przeciwnej zawiasowi.
 */
function buildDoorLeaves(list: Iterable<{ d: DoorDef; plan: Plan; open: boolean }>): THREE.Object3D[] {
  const G = new GeoBuilder();
  for (const { d, plan, open } of list) {
    const f = plan.frame, P = (x: number, y: number, h: number): V3 => { const [wx, wz] = toWorld(f, x, y); return [wx, h, wz]; };
    const w = d.b - d.a - .01, T = .045;
    // układ skrzydła: zawias H, kierunek skrzydła S, grubość wzdłuż N (wszystko w układzie budynku)
    let H: [number, number], S: [number, number], N: [number, number];
    if (d.axis === 'x') { H = [d.at, d.a + .005]; S = [0, 1]; N = [1, 0]; } else { H = [d.a + .005, d.ext ? -Math.min(facadeDepth(plan, d.a, -d.at), facadeDepth(plan, (d.a + d.b) / 2, -d.at), facadeDepth(plan, d.b, -d.at)) + T + .005 : d.at]; S = [1, 0]; N = [0, 1]; } // drzwi wejściowe: lico skrzydła równo z (rzeczywistą) fasadą
    if (open) { const s = S; S = N; N = [-s[0], -s[1]]; }
    const shopDoor = d.ext && plan.typ === 'sklep', col: RGB = shopDoor ? [.55, .72, .82] : d.ext ? [.36, .25, .16] : [.88, .86, .8], edge: RGB = shopDoor ? [.2, .22, .25] : d.ext ? [.2, .14, .09] : [.5, .48, .44]; // sklep: drzwi szklane
    const y0 = d.y0 + .005, y1 = d.y1 - .005;
    const pt = (s: number, n: number, h: number) => P(H[0] + S[0] * s + N[0] * n, H[1] + S[1] * s + N[1] * n, h);
    const nW = (sx: number, sy: number): V3 => { const [ax, az] = toWorld(f, 0, 0), [bx, bz] = toWorld(f, sx, sy); return [bx - ax, 0, bz - az]; };
    for (const sg of [-1, 1]) G.quad(pt(0, sg * T, y0), pt(w, sg * T, y0), pt(w, sg * T, y1), pt(0, sg * T, y1), col, nW(N[0] * sg, N[1] * sg));
    G.quad(pt(w, -T, y0), pt(w, T, y0), pt(w, T, y1), pt(w, -T, y1), mix(col, .8), nW(S[0], S[1]));
    G.quad(pt(0, -T, y1), pt(w, -T, y1), pt(w, T, y1), pt(0, T, y1), mix(col, .9), [0, 1, 0]);
    G.line(pt(0, T + .005, y0), pt(0, T + .005, y1), edge); G.line(pt(w, T + .005, y0), pt(w, T + .005, y1), edge); G.line(pt(0, T + .005, y1), pt(w, T + .005, y1), edge);
    // klamka (obie strony)
    const hy = d.y0 + 1.02, hs = w - .12;
    for (const sg of [-1, 1]) G.quad(pt(hs - .07, sg * (T + .04), hy - .02), pt(hs + .05, sg * (T + .04), hy - .02), pt(hs + .05, sg * (T + .04), hy + .02), pt(hs - .07, sg * (T + .04), hy + .02), [.75, .72, .6], nW(N[0] * sg, N[1] * sg));
  }
  const objs = G.build(); for (const o of objs) o.name = 'drzwi'; return objs;
}

function slab(G: GeoBuilder, P: (x: number, y: number, h: number) => V3, s: Slab): void {
  const r = s.r, hAt = (x: number, y: number) => s.axis === 'x' ? s.ya + (s.yb - s.ya) * (x - r.x0) / (r.x1 - r.x0 || 1) : s.ya + (s.yb - s.ya) * (y - r.y0) / (r.y1 - r.y0 || 1);
  const c: RGB = [.62, .62, .6];
  G.quad(P(r.x0, r.y0, hAt(r.x0, r.y0) + .01), P(r.x1, r.y0, hAt(r.x1, r.y0) + .01), P(r.x1, r.y1, hAt(r.x1, r.y1) + .01), P(r.x0, r.y1, hAt(r.x0, r.y1) + .01), c, [0, 1, 0]);
  G.quad(P(r.x0, r.y0, hAt(r.x0, r.y0) - .15), P(r.x1, r.y0, hAt(r.x1, r.y0) - .15), P(r.x1, r.y1, hAt(r.x1, r.y1) - .15), P(r.x0, r.y1, hAt(r.x0, r.y1) - .15), mix(c, .6), [0, -1, 0]);
  if (!s.steps) return;
  const len = s.axis === 'x' ? r.x1 - r.x0 : r.y1 - r.y0, n = Math.max(2, Math.round(len / .28));
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    if (s.axis === 'y') { const y = r.y0 + (r.y1 - r.y0) * t; G.line(P(r.x0, y, hAt(0, y) + .02), P(r.x1, y, hAt(0, y) + .02), STEP); }
    else { const x = r.x0 + (r.x1 - r.x0) * t; G.line(P(x, r.y0, hAt(x, 0) + .02), P(x, r.y1, hAt(x, 0) + .02), STEP); }
  }
  // poręcze po bokach biegu
  if (s.axis === 'y') for (const x of [r.x0, r.x1]) G.line(P(x, r.y0, s.ya + .95), P(x, r.y1, s.yb + .95), EDGE_DIM);
  else for (const y of [r.y0, r.y1]) G.line(P(r.x0, y, s.ya + .95), P(r.x1, y, s.yb + .95), EDGE_DIM);
}

export type { Box };
