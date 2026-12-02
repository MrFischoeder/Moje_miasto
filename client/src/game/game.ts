// Gra po stronie klienta: ładowanie miasta, sesja (lokalny serwer w Workerze albo serwer sieciowy),
// przewidywanie własnego ruchu, interpolacja innych graczy, renderowanie.
import { VAULT_T } from '@miasto/shared/sim/vehicles';
import { LootView } from '../world/lootView';
import { Navigator } from '@miasto/shared/game/nav';
import * as THREE from 'three';
import { CITIES, type CityKey } from '@miasto/shared/data/cities';
import type { RawOsm } from '@miasto/shared/osm/raw';
import { buildTiles } from '@miasto/shared/tiles/build';
import type { Entity, Mode, SaveState } from '@miasto/shared/sim/types';
import type { TileData } from '@miasto/shared/tiles/types';
import { World } from '@miasto/shared/world/world';
import type { Terrain } from '@miasto/shared/world/terrain';
import { createScene, GridDrape, type SceneCtx } from '../render/scene';
import { CityView } from '../world/cityView';
import { loadTerrain } from '../world/terrainLoader';
import { loadTransit } from '../world/transitLoader';
import { TransitView } from '../world/transitView';
import { listings, marketSeed, type Listing } from '@miasto/shared/game/market';
import { AirView, loadAir } from '../world/airView';
import { TransitSystem } from '@miasto/shared/transit/system';
import type { TransitData } from '@miasto/shared/transit/timetable';
import { EMBEDDED_TILES } from '../world/embedded';
import { decodeTile, HttpTileSource, MemoryTileSource, NoTiles, type TileSource } from '../world/tiles/source';
import { StationLabels } from '../world/labels';
import { CameraRig } from '../player/camera';
import { disposeModel, makeAvatar, makeOfficer, makeHeli, pose as avatarPose, setGun, type AvatarModel, type VehicleModel } from '../player/models';
import { CombatView } from './combatView';
import { carsNear, COMBAT, targetOf, traceShot, WEAPON_LIST, WEAPONS, type Target, type WeaponKey } from '@miasto/shared/game/combat';
import { DRUG } from '@miasto/shared/game/drugs';
import { makePoliceVehicle, makeAmbulance, makeVehicle, registerHQ, setOccupants, VEHICLE_Q, type Vehicle3D } from '../player/vehicles';
import { buildHQ } from '../player/vehiclesHQ';
registerHQ(buildHQ);
import { Input } from '../input/input';
import type { Action } from '../input/bindings';
import { NetSession, type ChatLine } from '../net/netSession';
import { WorkerTransport, WsTransport, type Transport, type WorkerIn } from '../net/transport';
import { localTime } from '@miasto/shared/transit/clock';
import { shopDoorId } from '@miasto/shared/game/shopfronts';
import { litFraction } from '@miasto/shared/interiors/facade';
import { InteriorView } from '../world/interiorView';
import { PerfStats } from './perf';
import { applyDaylight } from '../render/scene';
import { daylight } from '../render/palette';
import type { StopPoint } from '../world/tiles/props';
import { TILE_SIZE } from '@miasto/shared/tiles/types';
import type { LocalInit } from '../net/localServer.worker';
import LocalServer from '../net/localServer.worker?worker&inline';

export interface GameUI {
  onCityLoaded(game: Game): void;
  onModeChanged(mode: Mode, fp: boolean): void;
  onXray(on: boolean): void;
  onPhotoMarks?(on: boolean): void;
  onMenu(): void;
  onChat(l: ChatLine): void;
  /** wiadomość telefonu */
  onPm?(m: Extract<import('@miasto/shared/net/protocol').ServerMsg, { t: 'pm' }>): void;
  /** serwer zmienił tryb wnętrz */
  onInteriors?(on: boolean): void;
  onEvent(text: string, kind: 'crime' | 'arrest' | 'death' | 'info'): void;
  onPlayers(game: Game): void;
  setBusy(on: boolean): void;
  setStatus(text: string): void;
  frame(game: Game): void;
  slowFrame(game: Game): void;
}

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
/** pole widzenia kamery: zwykle, przy celowaniu, z lunetą [°]; kamera niżej przy kucaniu [m] (punkt 28) */
const FOV = 70, FOV_AIM = 48, FOV_SCOPE = 9, CROUCH_CAM = .55;
const lerpAngle = (a: number, b: number, t: number) => { let d = b - a; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI; return a + d * t; };
const tilesBase = (key: string) => `${new URL(import.meta.env.BASE_URL, location.href).href}tiles/${key}/`;
/** dokładny teren (NMT) w kaflach: public/terrain/<miasto>/ */
const demBase = (key: string) => `${new URL(import.meta.env.BASE_URL, location.href).href}terrain/${key}/`;

/** kolory pieszych NPC (stonowane, żeby gracze się wyróżniali) */
const PED_COLORS = ['#3a5a8a', '#8a3030', '#d8d0c0', '#2e6a4a', '#c88a30', '#5a5a64', '#7a4a8a', '#e0e0e0', '#2a2a30', '#b05a5a'];
/** kolory aut z ruchu ulicznego */
const NPC_COLORS = [0xf0f0f0, 0xb8bcc0, 0x2a2c30, 0x6a7078, 0xa82020, 0x1e3a78, 0x3a5a8a, 0x2e5a3a, 0xd8d0c0, 0x8a2a2a, 0x4a4a50, 0xc8a040];

export interface OnlineInfo { http: string; session: string; name: string }

export class Game {
  readonly ctx: SceneCtx;
  readonly input: Input;
  readonly rig: CameraRig;
  session: NetSession | null = null;
  /** nawigacja (GPS) do celu wybranego w telefonie */
  readonly nav = new Navigator();
  /** przedmioty do podniesienia na ziemi */
  readonly lootView = new LootView();
  view: CityView | null = null;
  interiors: InteriorView | null = null;
  /** ustawienie: wnętrza budynków (gra jednoosobowa; w sieciowej decyduje serwer) */
  interiorsOn = true;
  /** ustawienia: najwięcej aut i pieszych NPC wokół gracza (gra jednoosobowa) */
  carMax = 70; pedMax = 50;
  /** zasięg widoczności (menu: 1 daleki, .7 średni, .5 bliski): promień kafli i mgła */
  viewScale = 1;
  /** licznik wydajności */
  readonly perf = new PerfStats();
  /** dane rysowania z ostatniej klatki */
  readonly drawInfo = { calls: 0, tris: 0, lines: 0 };
  private lastInt = 0;
  /** komunikacja miejska wg rozkładów (liczona lokalnie z zegara sesji) */
  transit: TransitSystem | null = null;
  private transitView: TransitView | null = null;
  airView: AirView | null = null;
  /** świat zbudowany z wczytanego pliku OSM */
  fromFile = false;
  /** gra sieciowa (null = jednoosobowa) */
  online: OnlineInfo | null = null;
  xray = false;
  /** podświetlenie budynków z fasadą ze zdjęcia (przełącznik deweloperski, punkt 29) */
  photoMarks = false;
  /** wybrany własny pojazd naziemny (wariant VEH) */
  vehicle = 0;
  playerName = 'Gracz';
  readonly labels = new StationLabels();
  private drape: GridDrape;
  private world3d = new THREE.Group();
  private models = new Map<number, VehicleModel | AvatarModel | Vehicle3D>();
  private walkPhase = new Map<number, { x: number; z: number; ph: number }>();
  /** kierunek patrzenia pieszego (należy do klienta, wysyłany w poleceniu wejścia) */
  viewYaw = 0; viewPitch = 0;
  private viewSeq = -1;
  private lastMode: Mode = 'walk';
  private last = performance.now(); private lastSlow = 0;
  private loadGen = 0;
  /** walka (punkt 28): smugi i huk strzałów, kucanie (przełącznik), celowanie, wciśnięty spust */
  readonly combat = new CombatView();
  crouch = false; aiming = false;
  private trigger = false; private nextShot = 0; private shotOnce = false;
  /** pozycja do renderowania bytu, za którym podąża kamera */
  readonly pose = { x: 0, y: 0, z: 0, yaw: 0 };

  constructor(canvas: HTMLCanvasElement, private ui: GameUI) {
    this.ctx = createScene(canvas);
    this.ctx.scene.add(this.world3d, this.labels.group, this.combat.group);
    this.drape = new GridDrape(this.ctx.grid);
    this.rig = new CameraRig(this.ctx.camera);
    this.input = new Input(canvas);
    this.input.onLook = (dx, dy) => this.look(dx, dy);
    this.input.onAction = a => this.action(a);
    this.input.onMouse = (b, down) => this.mouse(b, down);
    requestAnimationFrame(t => this.frame(t));
  }

  get world(): World | null { return this.session?.world ?? null; }
  get mode(): Mode { return this.lastMode; }
  get cityName(): string { return this.world ? CITIES[this.world.key].name : ''; }
  private mk: { seed: string; list: Listing[] } | null = null;
  /** Ogłoszenia giełdy samochodowej (te same co na serwerze: ziarno z daty i pory gry). */
  marketListings(): Listing[] {
    const t = this.transit, w = this.world; if (!t || !w) return [];
    const lt = t.local(), seed = marketSeed(lt.date, lt.sec);
    if (this.mk?.seed !== seed) this.mk = { seed, list: listings(w.key, seed, t.tt.data.stops, w.key === 'londyn' ? .35 : 1) };
    return this.mk.list;
  }

  // ---------- start ----------
  /** Gra jednoosobowa: lokalny serwer w Workerze (z obiektami OSM z pliku albo bez). */
  loadCity(key: CityKey, raw: RawOsm | null): Promise<void> { return this.start(key, raw, null); }

  /** Gra sieciowa: dołączenie do sesji na serwerze. */
  async joinOnline(http: string, session: string, name: string): Promise<void> {
    const r = await fetch(`${http}/api/sessions`); if (!r.ok) throw new Error('Serwer nie odpowiada');
    const s = (await r.json() as { id: string; city: CityKey }[]).find(x => x.id === session);
    if (!s) throw new Error('Nie ma takiej sesji');
    return this.start(s.city, null, { http, session, name });
  }

  private start(key: CityKey, raw: RawOsm | null, online: OnlineInfo | null): Promise<void> {
    const gen = ++this.loadGen;
    this.ui.setBusy(true);
    return new Promise((res, rej) => setTimeout(async () => {
      try {
        const [terrain, transit] = await Promise.all([loadTerrain(key), loadTransit(key)]); if (gen !== this.loadGen) return res();
        await this.setup(key, raw, terrain, online, transit); res();
      } catch (e) { this.ui.setStatus('Błąd: ' + (e as Error).message); console.error(e); rej(e); }
      finally { this.ui.setBusy(false); }
    }, 30));
  }

  private async setup(key: CityKey, raw: RawOsm | null, terrain: Terrain | null, online: OnlineInfo | null, transit: TransitData | null): Promise<void> {
    this.teardown();
    let world: World, source: TileSource, fileTiles: TileData[] | null = null;
    const emb = !raw && location.protocol === 'file:' ? EMBEDDED_TILES[key] : undefined;
    if (emb) {
      // wersja jednoplikowa: wbudowane kafle centrum
      const tiles = new Map<string, TileData>();
      for (const [k, url] of Object.entries(emb)) tiles.set(k, await decodeTile(url));
      fileTiles = [...tiles.values()];
      world = new World(key, { tiles: fileTiles, terrain });
      source = new MemoryTileSource(tiles, key);
    } else if (raw) {
      // plik OSM: te same kafelki co z tools/fetch-osm, budowane w pamięci
      const tiles = buildTiles(raw, key, CITIES[key].o); fileTiles = [...tiles.values()];
      world = new World(key, { tiles: fileTiles, osmPoints: raw.taggedNodes(), terrain });
      source = new MemoryTileSource(tiles, key);
    } else {
      world = new World(key, { terrain });
      source = location.protocol === 'file:' ? new NoTiles() : new HttpTileSource(tilesBase(key), demBase(key));
    }
    let tr: Transport;
    if (online) {
      const ws = new WsTransport(`${online.http.replace(/^http/, 'ws')}/ws?session=${encodeURIComponent(online.session)}&name=${encodeURIComponent(online.name)}`);
      await ws.opened; tr = ws;
    } else {
      const w = new LocalServer(), init: LocalInit = {
        city: key, name: this.playerName, terrain: terrain ? terrain.encode() : null,
        tiles: fileTiles, tilesBase: raw || location.protocol === 'file:' ? null : tilesBase(key), demBase: raw || location.protocol === 'file:' ? null : demBase(key), osmPoints: raw ? raw.taggedNodes() : null, transit,
      };
      tr = new WorkerTransport(w);
      const m: WorkerIn = { t: 'init', init }; w.postMessage(m);
    }
    const s = this.session = new NetSession(world, tr);
    s.onChat = l => this.ui.onChat(l);
    s.onPm = m => this.ui.onPm?.(m);
    s.onInteriors = on => { this.interiorsOn = on; this.ui.onInteriors?.(on); };
    s.onEvent = (t, k) => this.ui.onEvent(t, k);
    s.onShots = sh => { const c = this.ctx.camera.position; this.combat.add(sh, { x: c.x, y: c.y, z: c.z }); };
    s.onPlayers = () => this.ui.onPlayers(this);
    s.onError = t => this.ui.setStatus(t);
    s.onClose = () => { if (this.session === s) this.ui.onChat({ from: '', color: '#ff6b6b', text: 'Rozłączono z serwerem.', sys: true, at: performance.now() }); };
    this.fromFile = !!raw; this.online = online;
    const view = this.view = new CityView(world, source, this.xray); view.streamer.mats.setPhotoMarks(this.photoMarks);
    this.world3d.add(view.group);
    this.interiors = new InteriorView(world); this.world3d.add(this.interiors.group);
    this.world3d.add(this.lootView.group);
    this.view!.signs.doorsAt = () => world.interiors.doors().map(d => ({ c: d.c, w: d.w }));
    this.view!.signs.hourAt = () => this.transit ? this.transit.local().sec / 3600 : 12;
    if (transit) {
      this.transit = new TransitSystem(transit, world, s.clock);
      const lc: Record<string, string> = {}; for (const l of world.city.lines) lc[l.n] = l.c;
      this.transitView = new TransitView(this.transit, lc); this.world3d.add(this.transitView.group);
      // wiaty przystanków autobusowych i tramwajowych: słupek z rozkładu, tyłem do chodnika (od toru jazdy)
      const byTile = new Map<string, StopPoint[]>(), seen = new Set<number>(), sys = this.transit;
      for (const p of sys.tt.patterns) {
        if (p.kind !== 'bus' && p.kind !== 'tram') continue;
        p.stops.forEach((si, j) => {
          if (seen.has(si)) return; const st = sys.tt.data.stops[si]; if (!st) return; seen.add(si);
          const q = sys.pose(p, p.stopS[j]), sx = st[1], sz = st[2], d = Math.hypot(sx - q.x, sz - q.z);
          const yaw = d > .5 && d < 25 ? Math.atan2(sx - q.x, sz - q.z) : q.yaw + Math.PI / 2;
          const k = Math.floor(sx / TILE_SIZE) + '_' + Math.floor(sz / TILE_SIZE); let l = byTile.get(k); if (!l) byTile.set(k, l = []);
          l.push({ x: sx, z: sz, yaw, kind: p.kind as 'bus' | 'tram' });
        });
      }
      view.streamer.stopsFor = (x, y) => byTile.get(x + '_' + y) ?? [];
      const transitSys = this.transit;
      loadAir(key).then(d => { if (d && this.transit === transitSys) { this.airView = new AirView(d, world, transitSys); this.world3d.add(this.airView.group); } });
    }
    view.streamer.init().then(n => { if (this.view === view && n) this.ui.slowFrame(this); });
    await Promise.race([s.ready, new Promise((_, rej) => setTimeout(() => rej(new Error('Serwer gry nie odpowiada')), 15000))]);
    await new Promise<void>(res => { const chk = () => s.player() ? res() : setTimeout(chk, 20); chk(); });
    this.viewSeq = -1; this.syncView();
    this.lastMode = 'walk'; this.rig.reset(); this.ui.onModeChanged('walk', this.rig.fp);
    if (!this.interiorsOn && !online) { world.interiors.setEnabled(false); s.setInteriors(false); }
    if (!online) s.setTraffic(this.carMax, this.pedMax);
    this.ui.onCityLoaded(this);
  }

  /** liczba widocznych pojazdów komunikacji (licznik wydajności) */
  get transitVisible(): number { return this.transitView?.visible.length ?? 0; }

  /** Limity ruchu NPC (gra jednoosobowa). Zwraca false w grze sieciowej. */
  setTraffic(cars: number, peds: number): boolean {
    this.carMax = cars; this.pedMax = peds;
    if (!this.session) return true;
    this.session.setTraffic(cars, peds); return true; // serwer sieciowy przyjmuje tylko w trybie testowym
  }

  /** Włącza / wyłącza wnętrza budynków (klient i lokalny serwer razem). Zwraca false w grze sieciowej. */
  setInteriorsOn(on: boolean): boolean {
    this.interiorsOn = on;
    if (!this.session) return true;
    if (this.online) { this.session.setInteriors(on); return true; } // serwer sieciowy: tylko w trybie testowym, odpowiada komunikatem 'interiors'
    this.session.world.interiors.setEnabled(on); this.session.setInteriors(on); return true;
  }

  /** Pojazdy komunikacji w pobliżu (minimapa). */
  transitDots(): { x: number; z: number; color: string }[] {
    const out: { x: number; z: number; color: string }[] = []; const v = this.transitView, t = this.transit; if (!v || !t) return out;
    const col: Record<string, string> = { bus: '#ff5a6e', tram: '#ffd23f', metro: '#5aa0ff', rail: '#4ce08a', ferry: '#66e0ff', cable: '#ff8a3d' };
    for (const a of v.visible) { const q = t.pose(a.p, a.st.s); out.push({ x: q.x, z: q.z, color: col[a.p.kind] }); }
    return out;
  }
  /** Godzina gry, np. „08:12 · śr”. */
  /** Godzina lokalna w grze (0..24), jak na serwerze (godziny otwarcia sklepów). */
  localHour(): number {
    const s = this.session, w = s?.world; if (!s || !w) return 12;
    const tz = this.transit?.tz ?? (w.key === 'londyn' ? 'Europe/London' : 'Europe/Warsaw'); return localTime(s.clock.now(), tz).sec / 3600;
  }

  clockText(): string {
    if (!this.transit && !this.session) return '';
    const tz = this.transit?.tz ?? 'Europe/Warsaw', ms = this.session!.clock.now();
    return new Intl.DateTimeFormat('pl-PL', { timeZone: tz, hour: '2-digit', minute: '2-digit', weekday: 'short' }).format(new Date(ms));
  }

  private teardown(): void {
    this.session?.close(); this.session = null;
    if (this.transitView) { this.world3d.remove(this.transitView.group); this.transitView.dispose(); this.transitView = null; } this.transit = null;
    if (this.airView) { this.world3d.remove(this.airView.group); this.airView.dispose(); this.airView = null; }
    if (this.view) { this.world3d.remove(this.view.group); this.view.dispose(); this.view = null; }
    if (this.interiors) { this.world3d.remove(this.interiors.group); this.interiors.dispose(); this.interiors = null; }
    this.labels.clear();
    for (const m of this.models.values()) { this.world3d.remove(m.root); disposeModel(m); } this.models.clear();
  }

  // ---------- sterowanie ----------
  private look(dx: number, dy: number): void {
    if (this.lastMode !== 'walk' && this.lastMode !== 'fly') { this.rig.look(dx, dy, performance.now()); return; } // lot: patrzenie jak pieszo
    const k = this.ctx.camera.fov / FOV; dx *= k; dy *= k; // przy celowaniu (zbliżenie) wolniejszy obrót
    this.viewYaw -= dx * .0025; this.viewPitch = Math.max(-1.45, Math.min(1.45, this.viewPitch - dy * .0025));
  }

  action(a: Action): void {
    const s = this.session;
    switch (a) {
      case 'modeWalk': s?.sendCommand({ type: 'mode', mode: 'walk' }); break;
      case 'modeCar': s?.sendCommand({ type: 'mode', mode: 'car', v: this.vehicle }); break;
      case 'modeHeli': s?.sendCommand({ type: 'mode', mode: 'heli' }); break;
      case 'modeFly': s?.sendCommand({ type: 'mode', mode: 'fly' }); break; // lot deweloperski
      case 'interact': if (this.lastMode === 'walk' || this.riding || s?.me.taxi?.st === 'riding') s?.sendCommand({ type: 'enter' }); break;
      case 'kick': if (this.lastMode === 'walk' && !this.riding) s?.sendCommand({ type: 'kick' }); break;
      case 'pick': if (this.lastMode === 'walk' && !this.riding) s?.sendCommand({ type: 'pick' }); break;
      case 'camera': this.rig.toggleFP(); this.ui.onModeChanged(this.lastMode, this.rig.fp); break;
      case 'xray': this.toggleXray(); break;
      case 'menu': this.ui.onMenu(); break;
      case 'gun': this.combat.unlock(); if (this.lastMode === 'walk' && !this.riding) this.nextGun(); break;
      case 'reload': if (s?.me.gun) s.sendCommand({ type: 'reload' }); break;
      case 'crouch': if (this.lastMode === 'walk' && !this.riding) this.crouch = !this.crouch; break;
      case 'deal': { // punkt 40: przy własnej uprawie / laboratorium – zbiór albo start; gdzie indziej – sprzedaż przechodniowi
        if (this.lastMode !== 'walk' || this.riding || !s) break;
        const site = this.drugSiteNear();
        if (site) s.sendCommand(site.pr < 0 ? { type: 'drug', a: 'set', k: site.k } : { type: 'drug', a: 'take' });
        else s.sendCommand({ type: 'drug', a: 'deal' });
        break;
      }
    }
  }

  /** Własna uprawa / laboratorium w zasięgu ręki (punkt 40; zasięg jak na serwerze). */
  drugSiteNear(): NetSession['me']['labs'][number] | null {
    const s = this.session, e = this.controlled(); if (!s || !e || this.lastMode !== 'walk') return null;
    let best: NetSession['me']['labs'][number] | null = null, bd = DRUG.reach;
    for (const q of s.me.labs) { const d = Math.hypot(q.x - e.x, q.z - e.z); if (d <= bd && Math.abs(q.y - e.y) < 2) { bd = d; best = q; } }
    return best;
  }

  // ---------- walka (punkt 28) ----------
  /** Broń z plecaka: następna (po ostatniej – schowana). */
  nextGun(): void {
    const s = this.session; if (!s) return;
    const mine = WEAPON_LIST.filter(w => s.me.inv[w.name]); if (!mine.length) { this.ui.onEvent('Nie masz broni (rusznikarz, czarny rynek w telefonie).', 'info'); return; }
    const i = mine.findIndex(w => w.key === s.me.gun), next = mine[i + 1] ?? null;
    s.sendCommand({ type: 'gun', n: i < 0 ? mine[0].name : next ? next.name : null }); if (!next && i >= 0) this.aiming = false;
  }
  /** Mysz: lewy – spust, prawy – celowanie (luneta). Zwraca true, gdy przejęte (broń w ręku, pieszo). */
  mouse(b: number, down: boolean): boolean {
    this.combat.unlock();
    const armed = !!this.session?.me.gun && this.lastMode === 'walk' && !this.riding;
    if (b === 0) { if (down && !armed) return false; this.trigger = down && armed; if (down) this.shotOnce = false; return armed; }
    if (b === 2) { this.aiming = down && armed; return armed; }
    return false;
  }
  setAim(on: boolean): void { this.aiming = on && !!this.session?.me.gun; }
  /** Strzał: punkt na osi kamery (pierwsza przeszkoda albo człowiek), kierunek liczony od oka postaci; wynik liczy serwer. */
  private fire(now: number): void {
    const s = this.session, p = s?.player(), wk = s?.me.gun as WeaponKey | null | undefined; if (!s || !p || !wk || s.me.dead || s.me.rl) return;
    const wp = WEAPONS[wk], me = s.entity(p.walker), W = s.world; if (!wp || !me) return;
    if (now < this.nextShot || (this.shotOnce && wk !== 'rifle')) return; // pistolet i snajperka: strzał na kliknięcie, karabin – seria
    this.nextShot = now + wp.every * 1000; this.shotOnce = true;
    const cam = this.ctx.camera, d = new THREE.Vector3(); cam.getWorldDirection(d); const c = cam.position;
    const tg: Target[] = []; for (const e of s.entities()) if (e.kind === 'walker' && e.id !== p.walker && !e.hide) tg.push(targetOf(e, 0));
    const R = wp.range, hit = traceShot(W, { x: c.x, y: c.y, z: c.z, dx: d.x, dy: d.y, dz: d.z, range: R }, tg, carsNear(s.entities(), c.x, c.z, c.x + d.x * R, c.z + d.z * R), p.walker);
    const eye = me.y + (me.crouch ? COMBAT.eye - .5 : COMBAT.eye) - COMBAT.muzzle, hd = Math.hypot(hit.x - me.x, hit.z - me.z);
    const yaw = hd > 1.5 ? Math.atan2(-(hit.x - me.x), -(hit.z - me.z)) : this.viewYaw, pitch = hd > 1.5 ? Math.atan2(hit.y - eye, hd) : this.viewPitch;
    s.sendCommand({ type: 'shoot', yaw, pitch, aim: this.aiming });
  }

  goStation(i: number, street: boolean): void { this.session?.sendCommand({ type: 'goStation', station: i, street }); }
  togglePhotoMarks(): void { this.photoMarks = !this.photoMarks; this.view?.streamer.mats.setPhotoMarks(this.photoMarks); this.ui.onPhotoMarks?.(this.photoMarks); }
  toggleXray(): void { this.xray = !this.xray; this.view?.setXray(this.xray); this.ui.onXray(this.xray); }
  chat(text: string): void { this.session?.chat(text); }
  private shot: ((url: string) => void) | null = null;
  /** Zdjęcie ekranu gry (sama scena 3D, bez nakładek), JPEG jako data URL. */
  capture(): Promise<string> { return new Promise(res => { this.shot = res; }); }

  /** Zapis i odczyt (gra jednoosobowa; w sieci stan zapisuje serwer). */
  async save(): Promise<SaveState | null> { return this.session && !this.online ? this.session.save() : null; }
  async load(s: SaveState): Promise<void> {
    if (this.online) throw new Error('W grze sieciowej postęp zapisuje serwer');
    if (!this.session || s.city !== this.session.world.key) await this.loadCity(s.city as CityKey, null);
    this.session!.load(s);
  }

  /** Tryb (pieszo / auto / helikopter) wg serwera. */
  private sessionMode(): Mode {
    const s = this.session!, p = s.player(); if (!p || p.vehicle == null) return 'walk';
    const v = s.entity(p.vehicle); return v ? (v.kind === 'heli' ? (v.v === 1 ? 'fly' : 'heli') : 'car') : this.lastMode;
  }

  private syncView(): void {
    const p = this.session?.player(); if (!p || p.viewSeq === this.viewSeq) return;
    this.viewSeq = p.viewSeq;
    if (p.viewYaw != null) { this.viewYaw = p.viewYaw; this.viewPitch = p.viewPitch ?? 0; }
  }

  /** Byt, za którym podąża kamera (pieszy albo pojazd, także jako pasażer). */
  controlled(): Entity | null {
    const s = this.session, p = s?.player(); if (!s || !p) return null;
    return s.entity(p.vehicle ?? p.walker) ?? null;
  }
  get isPassenger(): boolean { return !!this.session?.player()?.passenger; }
  /** kurs komunikacji, którym jedzie gracz */
  get riding(): string | null { return this.session?.player()?.ride ?? null; }
  /** Pozycja pojazdu komunikacji, którym jedzie gracz (liczona lokalnie z rozkładu). */
  ridePose(): { x: number; y: number; z: number; yaw: number; desc: string } | null {
    const k = this.riding; if (!k || !this.transit) return null;
    const a = this.transit.trip(k); if (!a) return null;
    const q = this.transit.pose(a.p, a.st.s); return { ...q, desc: this.transit.describe(a) };
  }

  // ---------- pętla ----------
  private frame(now: number): void {
    requestAnimationFrame(t => this.frame(t));
    const s = this.session; if (!s || !s.player()) return;
    const raw = (now - this.last) / 1000, dt = Math.min(.05, raw); this.last = now; const T = this.perf; T.begin(now);
    const I = this.input;
    const f = I.axis('throttle'), st = I.axis('steer');
    const onFoot = this.lastMode === 'walk' && !this.riding; if (!onFoot) { this.crouch = false; this.aiming = false; this.trigger = false; }
    if (!s.me.gun) { this.aiming = false; this.trigger = false; }
    s.sendInput({ f, s: st, run: I.button('run') && !this.aiming, brake: I.button('handbrake'), lift: I.axis('lift'), yaw: this.viewYaw, pitch: this.viewPitch, crouch: this.crouch });
    if (this.trigger) this.fire(now);
    { const scope = this.aiming && s.me.gun === 'sniper', fov = scope ? FOV_SCOPE : this.aiming ? FOV_AIM : FOV, cam = this.ctx.camera; // celowanie: zbliżenie, luneta
      if (Math.abs(cam.fov - fov) > .05) { cam.fov += (fov - cam.fov) * Math.min(1, dt * 14); if (Math.abs(cam.fov - fov) < .1) cam.fov = fov; cam.updateProjectionMatrix(); } }
    this.combat.update(dt);
    const alpha = s.advance(Math.min(.25, raw)); // stały krok nadrabia wolne klatki
    this.syncView(); T.lap('symulacja (przewidywanie)');
    const m = this.sessionMode();
    if (m !== this.lastMode) { this.lastMode = m; this.rig.reset(); this.ui.onModeChanged(m, this.rig.fp); }
    const me = this.controlled(); if (!me) { T.end(); return; }
    const pv = s.previous(me.id) ?? me, P = this.pose, ride = this.ridePose();
    if (ride) { P.x = ride.x; P.y = ride.y + 1.0; P.z = ride.z; P.yaw = ride.yaw; }
    else { P.x = lerp(pv.x, me.x, alpha); P.y = lerp(pv.y, me.y, alpha); P.z = lerp(pv.z, me.z, alpha); P.yaw = lerpAngle(pv.yaw, me.yaw, alpha); }
    this.renderEntities(alpha, dt); if (this.session) this.lootView.update(this.session.loot, this.session.lootVer, performance.now() / 1000); T.lap('auta i postacie');
    const mode = this.lastMode, w = s.world, cam = this.rig, gr = w.ground(P.x, P.z), alt = P.y - gr, under = mode === 'walk' && P.y < gr - 1;
    if (mode === 'fly') cam.walk(P.x, P.y, P.z, this.viewYaw, this.viewPitch, 0); // lot: pierwsza osoba, bez modelu
    else if (mode === 'walk') {
      const bob = (f || st) ? Math.sin(now / 140) * .04 : 0;
      cam.walk(P.x, P.y - (me.crouch ? CROUCH_CAM : 0), P.z, this.viewYaw, this.viewPitch, bob);
    } else {
      const V = { x: P.x, y: P.y, z: P.z, yaw: P.yaw, roll: me.roll, kind: mode };
      const top = (x: number, z: number) => w.roofTop(x, z);
      if (mode === 'car') cam.chase(V, 9, 2.2, 1.2, dt, now, top); else cam.chase(V, 17, 5, 2.5, dt, now, top);
    }
    const air = mode === 'heli' || mode === 'fly';
    const radius = Math.max(450, (air ? Math.min(3000, 900 + alt * 10) : mode === 'car' ? 1200 : under ? 600 : 900) * this.viewScale);
    this.view!.update(P.x, P.z, radius); T.lap('kafle (doczytywanie)');
    this.transitView?.update(P.x, P.z, Math.min(radius, 1500), this.riding);
    this.airView?.update(P.x, P.z); T.lap('komunikacja i samoloty');
    const { grid, fog } = this.ctx;
    const gs = air && alt > 120 ? 5 : 1, step = 10 * gs, gx = Math.round(P.x / step) * step, gz = Math.round(P.z / step) * step;
    grid.scale.set(gs, 1, gs); grid.position.set(gx, w.terrain ? 0 : .04, gz); this.drape.update(gx, gz, gs, w.terrain ? w.ground : null);
    T.lap('teren i siatka'); fog.near = under ? 30 : 60; fog.far = under ? 240 : Math.max(380, (air ? Math.min(6000, 700 + alt * 12) : mode === 'car' ? 900 : 650) * this.viewScale);
    { const cam = this.ctx.camera, far = Math.min(6000, fog.far * 1.15 + 60); if (Math.abs(cam.far - far) > 25) { cam.far = far; cam.updateProjectionMatrix(); } } // poza mgłą nic nie jest rysowane
    // wnętrza budynków wokół gracza (ten sam algorytm co na serwerze: przewidywanie ruchu się zgadza)
    if (this.interiors) {
      if (now - this.lastInt > 300) { this.lastInt = now; const me = air && alt > 25 ? null : s0Pos(this); w.interiors.sync(me ? [me] : []); T.lap('wnętrza: plany'); } // wysoko w powietrzu bez wnętrz (niewidoczne, a ich budowa szarpała lot – punkt 18)
      this.interiors.update(P.x, P.z, this.view!.streamer.mats.windows, this.view!.signs.holes); { const il = s.player()?.inLift; this.interiors.liftView.update(dt, il ? { id: il, y: P.y } : null); }
      this.view!.signs.animateDoors(id => w.interiors.isOpen(shopDoorId(id)), dt); // drzwi sklepów (punkt 34)
    }
    T.lap('wnętrza');
    if (now - this.lastSlow > 500) {
      const tz = this.transit?.tz ?? (w.key === 'londyn' ? 'Europe/London' : 'Europe/Warsaw'), lt = localTime(this.session!.clock.now(), tz);
      this.view!.streamer.mats.windows.uLit.value = litFraction(lt.sec / 3600);
      applyDaylight(this.ctx, lt.sec / 3600, under);
      this.view!.streamer.mats.props.setNight(1 - daylight(lt.sec / 3600));
      const day = under ? .6 : daylight(lt.sec / 3600); this.view!.streamer.mats.setLight(day); this.transitView?.setLight(day);
      this.view!.streamer.updateLamps(P.x, P.z, under ? 0 : 1 - daylight(lt.sec / 3600));
      const cp = this.ctx.camera.position; this.view!.streamer.updateWindows(cp.x, cp.z, under ? 0 : litFraction(lt.sec / 3600));
      T.lap('światła i okna (co 0,5 s)');
    }
    if (now - this.lastSlow > 500) {
      this.lastSlow = now; this.labels.update(w, P.x, P.z); T.lap('etykiety');
      this.view!.slowUpdate(P.x, P.z); T.lap('kafle (co 0,5 s)'); this.ui.slowFrame(this);
    }
    T.lap('interfejs');
    const R = this.ctx.renderer; R.render(this.ctx.scene, this.ctx.camera); T.lap('rysowanie (wysłanie do GPU)');
    if (this.shot) { const f = this.shot; this.shot = null; f(R.domElement.toDataURL('image/jpeg', .9)); } // aparat w telefonie: obraz zaraz po narysowaniu
    this.drawInfo.calls = R.info.render.calls; this.drawInfo.tris = R.info.render.triangles; this.drawInfo.lines = R.info.render.lines;
    this.ui.frame(this); T.lap('interfejs (minimapa)');
    T.end();
  }

  /** Pojazdy i postacie innych graczy; własny byt interpolowany między krokami przewidywania. */
  private renderEntities(alpha: number, dt: number): void {
    const s = this.session!, p = s.player()!, seen = new Set<number>(), t0 = performance.now();
    for (const e of s.entities()) {
      if (e.kind === 'walker' && (e.id === p.walker || e.hide)) continue;
      seen.add(e.id);
      let m = this.models.get(e.id);
      if (m && e.kind === 'car' && (m.root.userData.v !== (e.v ?? 0) || m.root.userData.hq !== VEHICLE_Q.hq || (e.npc && m.root.userData.pk !== !!e.parked))) { this.world3d.remove(m.root); disposeModel(m); this.models.delete(e.id); m = undefined; } // zmiana pojazdu gracza
      if (!m && e.npc && performance.now() - t0 > 3) continue; // nowe modele NPC w limicie czasu na klatkę (punkt 18) – reszta w następnych klatkach
      if (!m) {
        if (e.kind === 'walker') {
          if (e.police) m = makeOfficer(e.id);
          else if (e.npc) m = makeAvatar(PED_COLORS[e.id % PED_COLORS.length], '', e.id);
          else { const pl = [...s.players.values()].find(q => q.walker === e.id); m = makeAvatar(pl?.color ?? '#7dffb0', pl?.name ?? '?', e.id); }
        }
        else if (e.kind === 'car') { m = e.police ? makePoliceVehicle(e.id) : e.amb ? makeAmbulance(e.v ?? 8, e.id) : makeVehicle(e.v ?? 0, e.npc || e.parked ? NPC_COLORS[e.id % NPC_COLORS.length] : 0xe8b830, !!e.npc && !e.parked, e.id); m.root.userData.v = e.v ?? 0; m.root.userData.pk = !!e.parked; }
        else m = makeHeli();
        this.models.set(e.id, m); this.world3d.add(m.root);
      }
      const pv = s.previous(e.id) ?? e, x = lerp(pv.x, e.x, alpha), y = lerp(pv.y, e.y, alpha), z = lerp(pv.z, e.z, alpha), yaw = lerpAngle(pv.yaw, e.yaw, alpha);
      if (e.kind === 'walker') {
        const a = m as AvatarModel, w = this.walkPhase.get(e.id) ?? { x, z, ph: 0 }, sp = Math.hypot(x - w.x, z - w.z) / Math.max(dt, 1e-3);
        w.ph += sp * dt * 2.2; w.x = x; w.z = z; this.walkPhase.set(e.id, w);
        const sw = Math.min(1, sp / 4) * Math.sin(w.ph) * .6;
        a.legs[0].rotation.x = sw; a.legs[1].rotation.x = -sw; a.arms[0].rotation.x = -sw; a.arms[1].rotation.x = sw;
        const vt = e.vault ?? 0, vp = vt > 0 ? Math.sin(Math.PI * Math.min(1, vt / VAULT_T[2])) : 0; // przeskok przez płot: nogi podkulone, ręce do przodu, pochylenie
        if (vp) { a.legs[0].rotation.x = 1.3 * vp; a.legs[1].rotation.x = .8 * vp; a.arms[0].rotation.x = a.arms[1].rotation.x = 2.2 * vp; }
        a.root.position.set(x, y + (e.tilt ? .15 : 0), z); a.root.rotation.set(0, yaw, 0); a.root.rotateX(e.tilt - .45 * vp);
        setGun(a, e.tilt ? 0 : e.gun ?? 0); avatarPose(a, !!e.crouch && !e.tilt, !!e.gun && !e.tilt, e.pitch); // punkt 28: broń w ręku, kucanie
        continue;
      }
      m.root.visible = !(e.id === p.vehicle && this.rig.fp) && !(e.kind === 'heli' && e.v === 1); // lot deweloperski: bez helikoptera
      if (e.kind === 'car') {
        m.root.position.set(x, y, z); m.root.rotation.set(0, yaw, 0); m.root.rotateZ(e.roll);
        if (m.lights) { const ph = Math.floor(performance.now() / 160) % 2; m.lights[0].visible = ph === 0; m.lights[1].visible = ph === 1; }
        if ('occupants' in m) setOccupants(m, e.driver != null, e.pass.length); // widać, kto siedzi w środku
      }
      else {
        m.root.position.set(x, y, z); m.root.rotation.set(e.tilt, yaw, e.roll);
        const hm = m as VehicleModel; hm.rotor!.rotation.y += dt * (e.driver == null ? 0 : e.air || e.lift > 0 ? 30 : 10); hm.trotor!.rotation.x += dt * 45;
      }
    }
    for (const [id, m] of this.models) if (!seen.has(id)) { this.world3d.remove(m.root); disposeModel(m); this.models.delete(id); this.walkPhase.delete(id); }
  }
}

/** Pozycja pieszego gracza (także w pojeździe) do synchronizacji wnętrz. */
function s0Pos(g: Game): { x: number; y: number; z: number } | null {
  const s = g.session, p = s?.player(); if (!s || !p) return null;
  const e = g.controlled(); return e ? { x: e.x, y: e.y, z: e.z } : null;
}
