// Doładowywanie kafelków wokół gracza (dalej dla helikoptera) i zwalnianie dalekich.
// Kolizje trafiają do World (shared), bryły do sceny. Praca nad nowym kaflem rozłożona na wiele klatek (płynność
// w locie): kolejka kroków z limitem czasu na klatkę, bryły z wątku składane w tym samym limicie, a elementy
// nowego kafla odsłaniane stopniowo (wysyłanie do karty graficznej po kilka na klatkę).
import * as THREE from 'three';
import { TILE_SIZE, tileKey, type TileData, type TileIndex } from '@miasto/shared/tiles/types';
import type { World } from '@miasto/shared/world/world';
import { toXZ } from '@miasto/shared/world/world';
import type { GroundGrid } from '../ground';
import type { TileSource } from './source';
import type { StopPoint } from './props';
import { MAX_LAMPS } from '../lampLight';
import TileBuildWorker from './tileWorker?worker&inline';
import type { TileWorkerIn, TileWorkerOut } from './tileWorker';
import { assembleTile, buildTileView, TileMaterials, type TileView } from './tileView';

export interface StreamStats {
  /** najdłuższy pojedynczy krok pracy nad kaflem [ms] i jego nazwa (diagnostyka płynności) */
  maxStepMs: number; maxStepName?: string;
  /** ostatnie wolne kroki (> 6 ms): nazwa i czas (diagnostyka) */
  slow?: [string, number][]; indexed: number; loaded: number; visible: number; pending: number; lastBuildMs: number; maxBuildMs: number; lastAssembleMs?: number; maxAssembleMs?: number }

const lab = (label: string, f: () => void) => Object.assign(f, { label });

export class TileStreamer {
  readonly group = new THREE.Group();
  readonly mats = new TileMaterials();
  private available = new Set<string>();
  private data = new Map<string, TileData>();
  private views = new Map<string, TileView>();
  private loading = new Set<string>();
  private ready: TileData[] = [];
  /** kroki pracy nad kaflami (wykonywane w limicie czasu na klatkę), gotowe bryły z wątku, elementy do odsłonięcia */
  private steps: (() => void)[] = [];
  private built: TileWorkerOut['d'][] = [];
  private reveal: { o: THREE.Object3D; win: boolean }[] = [];
  private xray = false;
  /** limit czasu pracy nad kaflami na klatkę [ms] i liczba elementów odsłanianych na klatkę */
  static BUDGET_MS = 4; static REVEAL_PER_FRAME = 3;
  private disposed = false;
  readonly stats: StreamStats = { maxStepMs: 0, indexed: 0, loaded: 0, visible: 0, pending: 0, lastBuildMs: 0, maxBuildMs: 0 };
  index: TileIndex | null = null;
  /** wywoływane po dołożeniu / usunięciu kafelka (np. odświeżenie podpisów) */
  onChange: () => void = () => {};

  /** przystanki komunikacji w kaflu (wiaty); ustawiane po wczytaniu rozkładów */
  stopsFor: (x: number, y: number) => StopPoint[] = () => [];
  constructor(private world: World, private source: TileSource, private ground: GroundGrid, private maxParallel = 3) {}

  // ---- wątek budowy kafli ----
  private worker: Worker | null = null; private workerFailed = false;
  private building = new Set<string>();
  private tileWorker(): Worker | null {
    if (this.worker || this.workerFailed) return this.worker;
    try {
      const w = new TileBuildWorker(); this.worker = w;
      const init: TileWorkerIn = { t: 'init', city: this.world.key, terrain: this.world.terrain ? this.world.terrain.encode() : null }; w.postMessage(init);
      w.onmessage = (e: MessageEvent<TileWorkerOut>) => {
        if (!this.disposed) this.built.push(e.data.d); // składanie w update() (limit czasu na klatkę)
      };
      w.onerror = () => { this.workerFailed = true; this.worker = null; };
    } catch { this.workerFailed = true; }
    return this.worker;
  }
  private addView(k: string, v: TileView): void {
    const old = this.views.get(k); if (old) { this.group.remove(old.group); old.dispose(); } // nigdy dwa widoki jednego kafla
    // elementy kafla ukryte i odsłaniane po kilka na klatkę (rozłożenie wysyłania brył do karty graficznej)
    for (const c of v.group.children) { this.reveal.push({ o: c, win: c === v.windows.group }); c.visible = false; }
    this.views.set(k, v); this.group.add(v.group);
    this.stats.lastBuildMs = v.ms; this.stats.maxBuildMs = Math.max(this.stats.maxBuildMs, v.ms);
    this.onChange();
  }

  async init(): Promise<number> {
    this.index = await this.source.index();
    if (this.disposed || !this.index) return 0;
    for (const [x, y] of this.index.tiles) this.available.add(tileKey(x, y));
    this.stats.indexed = this.available.size;
    return this.available.size;
  }

  /** Wywoływane co klatkę z pozycją gracza i promieniem widoczności [m]. */
  update(x: number, z: number, radius: number): void {
    if (!this.available.size) return;
    const R = Math.ceil(radius / TILE_SIZE), cx = Math.floor(x / TILE_SIZE), cz = Math.floor(z / TILE_SIZE);
    const want: [number, string][] = [];
    for (let i = cx - R; i <= cx + R; i++) for (let j = cz - R; j <= cz + R; j++) {
      const k = tileKey(i, j); if (!this.available.has(k)) continue;
      const dx = Math.max(0, Math.abs((i + .5) * TILE_SIZE - x) - TILE_SIZE / 2), dz = Math.max(0, Math.abs((j + .5) * TILE_SIZE - z) - TILE_SIZE / 2);
      const d = Math.hypot(dx, dz); if (d <= radius) want.push([d, k]);
    }
    want.sort((a, b) => a[0] - b[0]);
    for (const [, k] of want) {
      if (this.loading.size >= this.maxParallel) break;
      if (this.data.has(k) || this.loading.has(k) || this.ready.some(t => tileKey(t.x, t.y) === k)) continue; // bez podwójnego wczytania
      const [tx, ty] = k.split('_').map(Number); this.loading.add(k);
      this.source.load(tx, ty).then(t => { this.loading.delete(k); if (!this.disposed && t) this.ready.push(t); else if (!t) this.available.delete(k); });
    }
    // nowy kafel (gdy poprzedni już przerobiony): kroki – kolizje i świat, grunt i woda, zlecenie brył wątkowi
    if (!this.steps.length) {
      let t = this.ready.shift();
      while (t && this.data.has(tileKey(t.x, t.y))) t = this.ready.shift(); // już wczytany
      if (t) {
        const tt = t, k = tileKey(tt.x, tt.y);
        this.data.set(k, tt);
        this.world.addTileSteps(tt).forEach(st => this.steps.push(lab((st as { label?: string }).label ?? 'świat', () => { if (this.data.get(k) === tt) st(); }))); // świat: kroki (budynki porcjami itd.)
        this.steps.push(lab('grunt', () => {
          if (this.data.get(k) !== tt) return;
          if (tt.dem) this.ground.refresh(tt.x, tt.y); // dokładny teren: siatka gruntu od nowa
          const water = tt.a.filter(a => a.k === 'water');
          if (water.length) this.ground.setWater(tt.x, tt.y, water.flatMap(a => [toXZ(a.o)]));
        }));
        this.steps.push(lab('wątek', () => {
          if (this.data.get(k) !== tt) return;
          const w = this.tileWorker();
          if (w) { this.building.add(k); const msg: TileWorkerIn = { t: 'build', tile: tt, stops: this.stopsFor(tt.x, tt.y) }; w.postMessage(msg); }
          else this.addView(k, buildTileView(tt, this.mats, this.world.terrain ? this.world : null, this.world, this.stopsFor(tt.x, tt.y)));
        }));
      }
    }
    // gotowe bryły z wątku: złożenie jako krok
    while (this.built.length) {
      const d = this.built.shift()!;
      this.steps.push(lab('składanie', () => {
        if (!this.building.delete(d.key) || !this.data.has(d.key) || this.disposed) return; // kafel już zwolniony
        const t0 = performance.now(); this.addView(d.key, assembleTile(d, this.mats));
        const a = performance.now() - t0; this.stats.lastAssembleMs = a; this.stats.maxAssembleMs = Math.max(this.stats.maxAssembleMs ?? 0, a);
      }));
    }
    // kroki w limicie czasu (co najmniej jeden na klatkę)
    { const t0 = performance.now(); do { const st = this.steps.shift(); if (!st) break; const s0 = performance.now(); st(); const ds = performance.now() - s0; if (ds > this.stats.maxStepMs) { this.stats.maxStepMs = ds; this.stats.maxStepName = (st as { label?: string }).label ?? '?'; } if (ds > 6) { const sl = this.stats.slow ??= []; sl.push([(st as { label?: string }).label ?? '?', Math.round(ds)]); if (sl.length > 40) sl.shift(); } } while (performance.now() - t0 < TileStreamer.BUDGET_MS); }
    // odsłanianie elementów nowych kafli po kilka na klatkę
    for (let n = 0; n < TileStreamer.REVEAL_PER_FRAME && this.reveal.length; n++) { const q = this.reveal.shift()!; q.o.visible = !(q.win && this.xray); }
    // zwalnianie: poza promieniem + 600 m
    for (const [k, v] of this.views) {
      const [i, j] = k.split('_').map(Number);
      const dx = Math.max(0, Math.abs((i + .5) * TILE_SIZE - x) - TILE_SIZE / 2), dz = Math.max(0, Math.abs((j + .5) * TILE_SIZE - z) - TILE_SIZE / 2);
      if (Math.hypot(dx, dz) <= radius + 600) continue;
      this.group.remove(v.group); v.dispose(); this.views.delete(k); this.data.delete(k); this.world.removeTile(k); this.worker?.postMessage({ t: 'remove', key: k } as TileWorkerIn);
      const tt = { x: i, y: j }; this.ground.setWater(tt.x, tt.y, null); this.onChange();
    }
    this.stats.loaded = this.data.size; this.stats.visible = this.views.size; this.stats.pending = this.loading.size + this.ready.length + this.steps.length + this.built.length + this.building.size + (this.reveal.length ? 1 : 0);
  }

  loadedTiles(): Iterable<TileData> { return this.data.values(); }
  get hasTiles(): boolean { return this.available.size > 0; }
  get buildingCount(): number { let n = 0; for (const t of this.data.values()) n += t.b.length; return n; }

  setXray(on: boolean): void { this.xray = on; this.mats.setXray(on); for (const v of this.views.values()) if (!this.reveal.some(q => q.o === v.windows.group)) v.windows.group.visible = !on; }

  /** Fizyczne okna przy kamerze; lit: odsetek zapalonych okien. */
  updateWindows(x: number, z: number, lit: number): void {
    this.mats.physWin.uLit.value = lit;
    for (const v of this.views.values()) v.windows.update(x, z);
  }

  /** Najbliższe latarnie (do światła na terenie); night: 0 dzień .. 1 noc. */
  updateLamps(x: number, z: number, night: number): void {
    const U = this.mats.lamps, cand: [number, number, number, number][] = [];
    U.uLampNight.value = night; if (night < .01) { U.uLampN.value = 0; return; }
    for (const [k, v] of this.views) {
      const [i, j] = k.split('_').map(Number); if (Math.abs((i + .5) * TILE_SIZE - x) > 500 || Math.abs((j + .5) * TILE_SIZE - z) > 500) continue;
      const L = v.lamps; for (let q = 0; q < L.length; q += 3) { const d = Math.hypot(L[q] - x, L[q + 2] - z); if (d < 220) cand.push([d, L[q], L[q + 1], L[q + 2]]); }
    }
    cand.sort((a, b) => a[0] - b[0]);
    const n = Math.min(MAX_LAMPS, cand.length); for (let q = 0; q < n; q++) U.uLamps.value[q].set(cand[q][1], cand[q][2], cand[q][3], 16);
    U.uLampN.value = n;
  }
  dispose(): void {
    this.disposed = true;
    this.worker?.terminate(); this.worker = null;
    for (const v of this.views.values()) v.dispose(); this.views.clear(); this.mats.dispose();
  }
}
