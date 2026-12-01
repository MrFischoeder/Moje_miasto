// Minimapa zawsze północą do góry (strzałka gracza pokazuje kierunek patrzenia): budynki, ulice, tunele w kolorach linii, hale i lokale.
import { CELL } from '@miasto/shared/world/grid';
import type { BuildingPoly } from '@miasto/shared/world/collision';
import type { Mode } from '@miasto/shared/sim/types';
import type { World } from '@miasto/shared/world/world';
import type { TileData } from '@miasto/shared/tiles/types';

export interface MiniView { x: number; y: number; z: number; yaw: number; mode: Mode; xray: boolean; under: boolean; height: number; others?: { x: number; z: number; color: string }[]; transit?: { x: number; z: number; color: string }[]; route?: [number, number][]; goal?: { x: number; z: number } }

const layers: HTMLCanvasElement[] = []; let li = 0;
/** Pomocnicza warstwa rysowania (po jednej na wywołanie, wielokrotnego użytku). */
function layer(W: number): HTMLCanvasElement { const c = layers[li % 2] ?? (layers[li % 2] = document.createElement('canvas')); li++; if (c.width !== W) { c.width = W; c.height = W; } return c; }

/**
 * Tło minimapy (tereny, budynki, ulice, tunele, hale) w pamięci podręcznej: płótno 1,6× widoku wokół punktu (cx, cz),
 * przerysowane po przesunięciu gracza o ćwierć widoku, zmianie skali albo zestawu kafli. Co klatkę tylko przesunięcie
 * tła i elementy ruchome (pojazdy, gracze, trasa, strzałka) – wcześniej całość co klatkę (ok. 10 ms).
 */
const cache = { c: null as HTMLCanvasElement | null, cx: 0, cz: 0, key: '' };
const CK = 1.6;

function drawStatic(g: CanvasRenderingContext2D, Wc: number, world: World, cx: number, cz: number, s: number, view: number, C: MiniView, under: boolean): void {
  const city = world.city, R = view * CK / 2 * 1.45;
  g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, Wc, Wc);
  g.save(); g.translate(Wc / 2, Wc / 2); g.scale(s, s); g.translate(-cx, -cz);
  const lw = 1 / s;
  if (!C.under) {
    g.fillStyle = 'rgba(125,255,176,.3)'; g.strokeStyle = 'rgba(125,255,176,.8)'; g.lineWidth = lw; const seen = new Set<BuildingPoly>();
    if (view < 1500) for (let i = Math.floor((cx - R) / CELL); i <= Math.floor((cx + R) / CELL); i++) for (let j = Math.floor((cz - R) / CELL); j <= Math.floor((cz + R) / CELL); j++) {
      const l = world.buildings.grid.get(i + ',' + j); if (!l) continue;
      for (const p of l) { if (seen.has(p)) continue; seen.add(p); g.beginPath(); p.poly.forEach((q, k) => k ? g.lineTo(q[0], q[1]) : g.moveTo(q[0], q[1])); g.closePath(); g.fill(); g.stroke(); }
    }
    const near = (t: TileData) => Math.abs((t.x + .5) * t.size - cx) < R + t.size && Math.abs((t.y + .5) * t.size - cz) < R + t.size;
    const path = (f: number[], close = false) => { g.beginPath(); for (let i = 0; i < f.length; i += 2) i ? g.lineTo(f[i], f[i + 1]) : g.moveTo(f[i], f[i + 1]); if (close) g.closePath(); };
    for (const t of world.tiles.values()) {
      if (!near(t)) continue;
      for (const a of t.a) { g.fillStyle = a.k === 'water' ? 'rgba(60,140,255,.45)' : a.k === 'park' || a.k === 'forest' ? 'rgba(60,200,100,.18)' : 'rgba(150,170,170,.12)'; path(a.o, true); g.fill(); }
    }
    // ulice: bez przezroczystości na osobnej warstwie (zaokrąglone łączenia i końce), nakładane raz z przezroczystością
    for (const [jezdnie, col, alpha] of [[false, '#96d2b4', .3], [true, '#cfe9ff', .5]] as const) {
      const L = layer(Wc), lc = L.getContext('2d')!; lc.setTransform(1, 0, 0, 1, 0, 0); lc.clearRect(0, 0, Wc, Wc);
      lc.translate(Wc / 2, Wc / 2); lc.scale(s, s); lc.translate(-cx, -cz);
      lc.strokeStyle = col; lc.lineCap = 'round'; lc.lineJoin = 'round';
      for (const t of world.tiles.values()) {
        if (!near(t)) continue;
        for (const r of t.r) { if (!!r.ln !== jezdnie) continue; lc.lineWidth = Math.max(2 * lw, r.w); lc.beginPath(); for (let i = 0; i < r.p.length; i += 2) i ? lc.lineTo(r.p[i], r.p[i + 1]) : lc.moveTo(r.p[i], r.p[i + 1]); lc.stroke(); }
      }
      g.save(); g.setTransform(1, 0, 0, 1, 0, 0); g.globalAlpha = alpha; g.drawImage(L, 0, 0); g.restore();
    }
  }
  g.globalAlpha = under ? 1 : .45;
  for (const t of world.metro.tunnels) {
    if (Math.min(t.a[0], t.b[0]) > cx + R || Math.max(t.a[0], t.b[0]) < cx - R || Math.min(t.a[1], t.b[1]) > cz + R || Math.max(t.a[1], t.b[1]) < cz - R) continue;
    g.strokeStyle = city.lines[t.l].c; g.lineWidth = 3 * lw; g.beginPath(); g.moveTo(t.a[0], t.a[1]); g.lineTo(t.b[0], t.b[1]); g.stroke();
  }
  for (const r of world.regions.list) {
    if (r.kind === 'tunnel' || Math.abs(r.a[0] - cx) > R + 150 || Math.abs(r.a[1] - cz) > R + 150) continue;
    g.fillStyle = r.kind === 'hall' ? city.lines[r.info.l!].c : r.kind === 'room' ? '#ffbe5a' : '#9fd8b8';
    const c = [[0, -r.hw], [r.len, -r.hw], [r.len, r.hw], [0, r.hw]].map(([t, q]) => [r.a[0] + r.u[0] * t + r.n[0] * q, r.a[1] + r.u[1] * t + r.n[1] * q]);
    g.beginPath(); c.forEach((q, k) => k ? g.lineTo(q[0], q[1]) : g.moveTo(q[0], q[1])); g.closePath(); g.fill();
  }
  g.globalAlpha = 1; g.restore();
}

export function renderMinimap(mini: HTMLCanvasElement, world: World | null, C: MiniView): void {
  const mctx = mini.getContext('2d')!, W = mini.width; mctx.clearRect(0, 0, W, W); if (!world) return;
  const MODE = C.mode === 'fly' ? 'heli' : C.mode; // lot: mapa jak w helikopterze
  const under = (MODE === 'walk' && C.under) || C.xray;
  const raw = MODE === 'heli' ? Math.min(3000, 300 + C.height * 5) : MODE === 'car' ? 450 : (C.under ? 500 : 260);
  const view = MODE === 'heli' ? Math.min(3000, 300 * Math.pow(1.15, Math.round(Math.log(raw / 300) / Math.log(1.15)))) : raw, s = W / view;
  const Wc = Math.round(W * CK), key = `${view.toFixed(1)}|${C.under}|${under}|${world.tiles.size}|${world.regions.list.length}|${W}`;
  if (!cache.c || cache.key !== key || Math.abs(C.x - cache.cx) > view / 4 || Math.abs(C.z - cache.cz) > view / 4) {
    if (!cache.c) cache.c = document.createElement('canvas');
    if (cache.c.width !== Wc) { cache.c.width = Wc; cache.c.height = Wc; }
    drawStatic(cache.c.getContext('2d')!, Wc, world, C.x, C.z, s, view, C, under); cache.cx = C.x; cache.cz = C.z; cache.key = key;
  }
  mctx.save(); mctx.beginPath(); mctx.arc(W / 2, W / 2, W / 2 - 2, 0, 7); mctx.clip();
  mctx.drawImage(cache.c, W / 2 - Wc / 2 - (C.x - cache.cx) * s, W / 2 - Wc / 2 - (C.z - cache.cz) * s);
  mctx.translate(W / 2, W / 2); mctx.scale(s, s); mctx.translate(-C.x, -C.z);
  const lw = 1 / s;
  // nawigacja: trasa i cel
  if (C.route && C.route.length > 1) { mctx.strokeStyle = '#ffd60a'; mctx.lineWidth = 5 * lw; mctx.lineCap = 'round'; mctx.lineJoin = 'round'; mctx.beginPath(); C.route.forEach((q, k) => k ? mctx.lineTo(q[0], q[1]) : mctx.moveTo(q[0], q[1])); mctx.stroke(); }
  if (C.goal) { mctx.fillStyle = '#ffd60a'; mctx.strokeStyle = '#000'; mctx.lineWidth = 1.5 * lw; mctx.beginPath(); mctx.arc(C.goal.x, C.goal.z, 8 * lw, 0, 7); mctx.fill(); mctx.stroke(); }
  for (const o of C.transit || []) { mctx.fillStyle = o.color; mctx.fillRect(o.x - 3 * lw, o.z - 3 * lw, 6 * lw, 6 * lw); }
  for (const o of C.others || []) { mctx.fillStyle = o.color; mctx.beginPath(); mctx.arc(o.x, o.z, 5 * lw, 0, 7); mctx.fill(); }
  mctx.restore();
  mctx.fillStyle = MODE === 'car' ? '#ffcc33' : MODE === 'heli' ? '#66e0ff' : '#fff';
  // gracz: strzałka obrócona w kierunku patrzenia (mapa stoi: północ u góry)
  mctx.save(); mctx.translate(W / 2, W / 2); mctx.rotate(-C.yaw);
  mctx.beginPath(); mctx.moveTo(0, -13); mctx.lineTo(-9, 9); mctx.lineTo(0, 4); mctx.lineTo(9, 9); mctx.closePath(); mctx.fill();
  mctx.strokeStyle = 'rgba(0,0,0,.6)'; mctx.lineWidth = 1.5; mctx.stroke(); mctx.restore();
  // oznaczenie północy
  mctx.font = `700 ${Math.round(W / 11)}px "Chakra Petch", sans-serif`; mctx.textAlign = 'center'; mctx.textBaseline = 'top';
  mctx.fillStyle = 'rgba(0,0,0,.55)'; mctx.fillText('N', W / 2 + 1, 7); mctx.fillStyle = '#ff6b6b'; mctx.fillText('N', W / 2, 6);
}
