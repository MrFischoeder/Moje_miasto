// Wejście klienta: łączy grę z HUD, menu, minimapą i sterowaniem dotykowym.
import { isOpen as isShopOpen, shopKind as shopKindOf } from '@miasto/shared/game/shops';
import { PICK_R } from '@miasto/shared/game/loot';
import { isDrug, SITES } from '@miasto/shared/game/drugs';
import { INTERCOM_LINES } from '@miasto/shared/game/intercom';
import { MONEY } from '@miasto/shared/game/rules';
import { intercomUnits } from '@miasto/shared/interiors/plan';
import { spawnsOf } from '@miasto/shared/game/spawns';
import '@fontsource/chakra-petch/400.css';
import '@fontsource/chakra-petch/600.css';
import '@fontsource/chakra-petch/700.css';
import './style.css';
import { CITIES, cityAt, type CityKey } from '@miasto/shared/data/cities';
import type { SaveState } from '@miasto/shared/sim/types';
import { Game, type GameUI } from './game/game';
import { Phone } from './phone/phone';
import { setVehicleQuality, VEHICLE_Q } from './player/vehicles';
import { TRANSIT_Q } from './world/transitView';
import { VEH } from '@miasto/shared/sim/vehicles';
import { cellName, fmtLatLon, gridOf, unprojPoint } from '@miasto/shared/data/grid';
import { parseOsmText } from './osm/parse';
import { locText } from './ui/hud';
import { WEAPON_LIST, WEAPONS } from '@miasto/shared/game/combat';
import { renderMinimap } from './ui/minimap';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
let miniOn = true; // minimapa włączona (menu: Wydajność)
const canvas = $<HTMLCanvasElement>('c'), mini = $<HTMLCanvasElement>('mini'), menu = $('menu'), stSel = $<HTMLSelectElement>('stSel');
if (matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window) document.body.classList.add('touch');
const SAVE_KEY = 'moje-miasto.save';

const nearestIndex = (g: Game) => { const w = g.world!; return w.stations.length ? w.nearestStation(g.pose.x, g.pose.z).i : -1; };
const openMenu = () => { menu.classList.remove('hide'); if (game.world) stSel.value = String(nearestIndex(game)); game.input.releasePointer(); };
const closeMenu = () => menu.classList.add('hide');
const menuOpen = () => !menu.classList.contains('hide');
$('menuClose').onclick = closeMenu;
menu.addEventListener('mousedown', e => { if (e.target === menu && game.world) closeMenu(); }); // klik w tło obok okna
addEventListener('keydown', e => {
  if (!menuOpen() || !game.world) return;
  const typing = e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement;
  if (e.key === 'Escape' || (e.code === 'KeyM' && !typing)) { e.preventDefault(); e.stopPropagation(); closeMenu(); }
}, true);

function info(g: Game): void {
  const w = g.world!, v = g.view!, st = v.streamer.stats, s = g.session;
  const b = v.streamer.hasTiles ? ` · budynki: ${v.buildingCount}` + (g.fromFile ? '' : ` · kafelki: ${st.visible}/${st.indexed}`) : ' · bez budynków';
  const on = g.online && s ? ` · sieć: ${s.players.size} graczy` : '';
  const tr = g.transit ? ` · komunikacja: ${g.transitDots().length} w pobliżu` : '';
  $('info').textContent = (w.stations.length ? `${w.stations.length} stacji · ${w.metro.tunnels.length} tuneli` : 'bez metra') + b + (w.osmStations ? ` · stacje z OSM: ${w.osmStations}` : '') + tr + on;
}

// ---------- czat ----------
const chatBox = $('chat'), chatLog = $('chatLog'), chatIn = $<HTMLInputElement>('chatIn');
function addChat(from: string, color: string, text: string, sys = false): void {
  const d = document.createElement('div'); if (sys) d.className = 'sys';
  if (from) { const b = document.createElement('b'); b.style.color = color; b.textContent = from + ': '; d.append(b); }
  d.append(document.createTextNode(text)); chatLog.append(d);
  while (chatLog.children.length > 8) chatLog.firstChild!.remove();
  setTimeout(() => { if (!chatBox.classList.contains('open')) d.remove(); }, 12000);
}
function openChat(): void { chatBox.classList.add('open'); game.input.releasePointer(); setTimeout(() => chatIn.focus(), 0); }
function closeChat(): void { chatBox.classList.remove('open'); chatIn.value = ''; chatIn.blur(); }
chatIn.addEventListener('keydown', e => {
  if (e.key === 'Enter') { const t = chatIn.value.trim(); if (t) game.chat(t); closeChat(); e.preventDefault(); }
  else if (e.key === 'Escape') closeChat();
});

const ui: GameUI = {
  setBusy(on) { $('busy').style.display = on ? 'grid' : 'none'; },
  setStatus(t) { $('status').textContent = t; },
  onMenu: () => { if (menuOpen()) closeMenu(); else openMenu(); },
  onChat(l) { addChat(l.from, l.color, l.text, l.sys); },
  onPm(m) { phone?.onPm(m); },
  onInteriors(on) { const c = $<HTMLInputElement>('intChk'); if (c.checked !== on) { c.checked = on; logEvent(`serwer: wnętrza budynków ${on ? 'włączone' : 'wyłączone'}`); } },
  onEvent(text, kind) {
    const box = $('evt'), d = document.createElement('div'); d.className = kind; d.textContent = text; box.append(d);
    while (box.children.length > 3) box.firstChild!.remove();
    setTimeout(() => { d.style.opacity = '0'; setTimeout(() => d.remove(), 700); }, kind === 'info' ? 2600 : 4500);
  },
  onPlayers(g) { info(g); },
  onXray(on) { $('xrayBtn').className = on ? 'on' : 'ghost'; },
  onPhotoMarks(on) { $('fotoBtn').className = on ? 'on' : 'ghost'; },
  onModeChanged(mode) {
    for (const [id, k] of [['walkBtn', 'walk'], ['carBtn', 'car'], ['heliBtn', 'heli'], ['flyBtn', 'fly']]) $(id).className = mode === k ? 'on' : 'ghost';
    document.body.classList.toggle('heli', mode === 'heli' || mode === 'fly'); document.body.classList.toggle('car', mode === 'car');
  },
  onCityLoaded(g) {
    $('flyBtn').hidden = !!g.online; // lot deweloperski: tylko gra lokalna (serwer sieciowy go odrzuca)
    const w = g.world!, city = w.city, k = w.key;
    $('cityName').textContent = city.name.toUpperCase();
    info(g);
    $('note').textContent = city.note;
    $('cityWr').className = k === 'wroclaw' ? '' : 'ghost'; $('cityW').className = k === 'warszawa' ? '' : 'ghost'; $('cityL').className = k === 'londyn' ? '' : 'ghost';
    { const sp = spawnsOf(w.key); $('spSel').innerHTML = sp.map((q, k) => `<option value="${k}">${q.name}</option>`).join(''); }
    stSel.innerHTML = w.stations.map(s => [s.name, s.i] as [string, number]).sort((a, b) => a[0].localeCompare(b[0], 'pl'))
      .map(([n, i]) => `<option value="${i}">${n} (${[...w.stations[i].lines.keys()].map(l => city.lines[l].n).join(', ')})</option>`).join('');
    stSel.value = String(nearestIndex(g));
  },
  slowFrame(g) {
    const e = g.controlled(); if (!e || !g.world) return;
    const ride = g.ridePose(), clock = g.clockText();
    const I = g.world.interiors, box = g.mode === 'walk' && !ride ? I.container(e.x, e.z, e.y) : null, dr = g.mode === 'walk' && !ride ? I.nearDoor(e.x, e.z, e.y) : null;
    // akcja w pobliżu: drzwi (otwórz / zamknij / na klucz → wyważ), pojemnik, auto do wejścia, wysiadanie z komunikacji
    // drzwi sklepu w witrynie (punkt 34): zamknięte poza godzinami otwarcia
    const sd = g.mode === 'walk' && !ride ? g.world.nearShopDoor(e.x, e.z, e.y) : null, useShop = !!sd && (!dr || sd.dist < dr.dist);
    const sCode = useShop ? I.doorCode(sd!.id) : 0, sOpen = (sCode & 1) !== 0, sLocked = useShop && !(sCode & 4) && !isShopOpen(shopKindOf(sd!.f.p), g.localHour());
    const useDoor = !useShop && dr && (dr.dist <= 1 || !box), locked = useShop ? sLocked && !sOpen : !!useDoor && !dr!.open && (dr!.code & 2) !== 0 && (dr!.code & 4) === 0; // otwarte (np. przez lokatora) – nie „zamknięte”
    // winda (punkt 36): gracz w kabinie
    const inLift = g.session?.player()?.inLift ?? null, liftIn = inLift ? (() => { const [pid, ci] = inLift.split('/').map(Number), lv = I.live.get(pid); if (!lv) return null; const s = I.liftState(lv.plan, ci); return { floor: Math.round((s.y - lv.plan.f0) / lv.plan.H), levels: lv.plan.levels, open: s.st !== 2, inside: true, here: true }; })() : null;
    // przy drzwiach windy (na podeście) winda ma pierwszeństwo przed drzwiami mieszkań obok
    const nearL = !liftIn && g.mode === 'walk' && !ride ? I.nearLift(e.x, e.z, e.y, 1.1) : null;
    // domofon (punkt 24): zamknięte drzwi wejściowe klatki / holu – dzwonek do mieszkania
    const icom = useDoor && locked && !nearL && !liftIn && dr!.d.ext ? intercomUnits(dr!.plan, dr!.d) : null;
    ($('actBtn') as HTMLElement & { icom?: typeof icom }).icom = icom;
    let act = '', kick = false, board: import('@miasto/shared/transit/timetable').ActiveTrip | null = null;
    if (liftIn) act = liftIn.open ? `🛗 Winda · ${liftIn.floor === 0 ? 'parter' : 'piętro ' + liftIn.floor} · wybierz piętro` : `🛗 Winda jedzie… ${liftIn.floor === 0 ? 'parter' : 'piętro ' + liftIn.floor}`;
    else if (nearL) act = ' ';
    else if (useShop) { act = sOpen ? 'Zamknij drzwi sklepu' : sLocked ? 'Sklep zamknięty' : (sCode & 4) ? 'Otwórz (wyważone)' : 'Otwórz drzwi sklepu'; kick = locked; }
    else if (useDoor) { act = icom ? '📟 Domofon' : locked ? 'Zamknięte' : dr!.open ? 'Zamknij' : (dr!.code & 4) ? 'Otwórz (wyważone)' : 'Otwórz'; kick = locked; }
    else if (box) act = 'Przeszukaj';
    else if (ride) { // komunikacja (punkt 37): na przystanku wysiada od razu, w trakcie jazdy – zatrzymanie na żądanie
      const a = g.transit?.trip(g.riding!), n = a ? g.transit!.nextStop(a) : null, off = g.session?.player()?.rideOff;
      act = !n || n.at ? 'Wysiądź' : off != null ? `🔔 Wysiadasz: ${g.transit!.tt.data.stops[a!.p.stops[off]]?.[0] ?? n.name}` : `🔔 Wysiądź na następnym: ${n.name}`;
    }
    else if (g.session?.me.taxi?.st === 'riding') act = 'Wysiądź';
    else if (g.mode === 'walk' && g.transit && (board = g.transit.boardable(e.x, e.y, e.z))) act = `${board.p.kind === 'tram' ? '🚋' : board.p.kind === 'bus' ? '🚌' : '🚆'} Wsiądź: ${g.transit.lineText(board)}`;
    else if (g.mode === 'walk' && g.session) for (const q of g.session.entities()) if (q.kind !== 'walker' && Math.hypot(q.x - e.x, q.z - e.z) < 3.5 && Math.abs(q.y - e.y) < 2) { act = g.session.me.taxi?.id === q.id ? 'Wsiądź do taksówki' : q.npc && !q.parked ? 'Przejmij auto' : 'Wsiądź'; break; }
    // giełda: sprzedający w pobliżu (pieszo) – kupno przyciskiem
    let sale: { id: string; price: number; title: string } | null = null;
    if (!act && g.mode === 'walk' && g.session) for (const q of g.marketListings()) if (!g.session.me.sold.includes(q.id) && Math.hypot(q.x - e.x, q.z - e.z) < 60) {
      for (const o of g.session.entities()) if (o.kind === 'walker' && o.npc && Math.hypot(o.x - e.x, o.z - e.z) < 6) { sale = { id: q.id, price: q.price, title: q.title }; break; }
      if (sale) break;
    }
    if (sale) act = `Kup auto (${sale.price} ${g.session!.me.cur})`;
    // sklep / lokal przy witrynie (pieszo): ekspedient i towary w telefonie
    let shop: { p: import('@miasto/shared/tiles/types').TilePoi; name: string } | null = null;
    let loot: import('@miasto/shared/game/loot').LootItem | null = null;
    if (!act && g.mode === 'walk' && !ride && g.session) { let bd = PICK_R; for (const q of g.session.loot) { const d = Math.hypot(q.x - e.x, q.z - e.z); if (d < bd) { bd = d; loot = q; } } } // przedmiot pod nogami
    if (!act && !loot && g.mode === 'walk' && !ride && g.view && g.world) { const ids = g.world.shopRooms.containing(e.x, e.z).map(q => q.h); for (const f of g.view.signs.fronts) if (ids.includes(f.p.id)) { shop = { p: f.p, name: f.text }; break; } } // zakupy tylko w środku sklepu
    if (shop) act = `🛒 ${shop.name}`;
    // winda (punkt 23): przy drzwiach windy wybór piętra
    const near = nearL ?? (!act && !loot && g.mode === 'walk' && !ride ? I.nearLift(e.x, e.z, e.y) : null);
    const nearS = near ? I.liftState(near.plan, near.core) : null, nearHere = !!nearS && nearS.st !== 2 && Math.abs(nearS.y - (near!.plan.f0 + near!.floor * near!.plan.H)) < .05;
    const lift = liftIn ?? (near ? { floor: near.floor, levels: near.levels, open: nearS!.st === 1, inside: false, here: nearHere } : null);
    if (near) act = nearHere ? `🛗 Winda · ${near.floor === 0 ? 'parter' : 'piętro ' + near.floor} · wsiądź` : `🛗 Wezwij windę (jest: ${Math.round((nearS!.y - near.plan.f0) / near.plan.H) || 'parter'})`;
    ($('actBtn') as HTMLElement & { lift?: typeof lift }).lift = lift;
    if (loot) act = `✋ Podnieś: ${loot.n}`;
    // płot przed pieszym (patrzy na niego, w zasięgu ręki): przeskok
    const vault = !act && g.mode === 'walk' && !ride && !liftIn && !(e.vault ?? 0) && !!g.world.fenceAhead(e.x, e.z, e.yaw, e.y - (e.jy ?? 0));
    if (vault) act = '🤸 Przeskocz płot';
    ($('actBtn') as HTMLElement & { vault?: boolean }).vault = vault;
    const ab = $('actBtn'), kb = $('kickBtn'); (ab as HTMLElement & { sale?: string | null }).sale = sale?.id ?? null; (ab as HTMLElement & { shop?: typeof shop }).shop = shop; (ab as HTMLElement & { loot?: boolean }).loot = !!loot;
    ab.hidden = !act; ab.innerHTML = act + '<span class="k">E</span>'; ab.className = locked && !icom ? 'ghost' : '';
    const inv = g.session?.me.inv ?? {}, pb = $('pickBtn'); // narzędzia z plecaka (punkt 25)
    // człowiek w zasięgu ręki przed graczem (punkt 27): cios
    let fist = false;
    if (!kick && g.mode === 'walk' && !ride && g.session) { const fx = -Math.sin(e.yaw), fz = -Math.cos(e.yaw); for (const q of g.session.entities()) if (q.kind === 'walker' && q.npc && !q.hide && Math.abs(q.y - e.y) < 1.5) { const dx = q.x - e.x, dz = q.z - e.z, d = Math.hypot(dx, dz); if (d < 1.8 && (d < .4 || (dx * fx + dz * fz) / d > .2)) { fist = true; break; } } }
    kb.hidden = !kick && !fist; kb.innerHTML = (fist ? '👊 Uderz' : inv['Łom'] ? 'Podważ łomem' : 'Wyważ') + '<span class="k">B</span>';
    pb.hidden = !kick || !inv['Wytrych']; pb.innerHTML = '🔓 Wytrych<span class="k">N</span>';
    // towar (punkt 40): przy własnej uprawie / laboratorium – stan i zbiór; przy przechodniu z towarem w plecaku – sprzedaż
    const site = g.drugSiteNear(), db = $('dealBtn'), hasDrug = Object.keys(inv).some(n => isDrug(n) && inv[n] > 0);
    db.hidden = !site && !(fist && hasDrug);
    if (site) db.innerHTML = `${site.k === 'grow' ? '🌿' : '⚗️'} ${SITES[site.k].name}: ${site.pr < 0 ? 'start' : site.pr >= 100 ? 'zbierz' : site.pr + '%'}<span class="k">H</span>`;
    else db.innerHTML = '💊 Sprzedaj towar<span class="k">H</span>';
    const cab = g.session?.me.cab, cabHint = cab?.target ? ` · ${cab.st === 'pickup' ? 'klient' : 'cel kursu'}: ${Math.round(Math.hypot(cab.target[0] - e.x, cab.target[1] - e.z))} m` : cab ? ' · czekasz na zlecenie' : '';
    const pickHint = inv['Wytrych'] ? ' · N: wytrych' : '';
    const hint = cabHint + (useShop ? ` · ${sd!.f.text}: ${locked ? `zamknięte (czynne ${shopKindOf(sd!.f.p).open}:00–${shopKindOf(sd!.f.p).close}:00) · B: wyważ${pickHint}` : 'E: ' + (sOpen ? 'zamknij' : 'otwórz') + ' drzwi'}` : '') + (useDoor && !nearL ? ` · E: ${icom ? 'domofon · B: wyważ' + pickHint : locked ? 'zamknięte na klucz · B: wyważ' + pickHint : (dr!.open ? 'zamknij' : 'otwórz') + ' drzwi'}` : box ? ` · E: przeszukaj (${box.item.n})` : '') + (board ? ` · E: wsiądź (bilet ${(MONEY[g.world.key]?.fare ?? 0).toFixed(2).replace('.', ',')} ${g.session?.me.cur ?? 'zł'})` : '');
    $('loc').textContent = (clock ? clock + ' · ' : '') + (ride ? ride.desc : liftIn ? `🛗 Winda · ${liftIn.floor === 0 ? 'parter' : 'piętro ' + liftIn.floor}` : locText(g.world, g.mode, e)) + hint; info(g);
    // współrzędne do testów: szerokość/długość geograficzna, kratka mapy, układ gry
    const city = g.world.city; $('coords').textContent = `📍 ${fmtLatLon(unprojPoint(city.o, e.x, e.z))} · kratka ${cellName(gridOf(city), e.x, e.z)} · x ${Math.round(e.x)} z ${Math.round(e.z)}`;
  },
  frame(g) {
    const st = g.session?.me;
    if (st) {
      const hp = Math.max(0, Math.min(100, st.hp));
      $('hpFill').style.width = hp + '%'; $('hpBar').classList.toggle('low', hp < 30);
      const fd = Math.max(0, Math.min(100, st.food)); $('foodFill').style.width = fd + '%'; $('foodBar').classList.toggle('low', fd < 20);
      $('money').textContent = `${st.money.toFixed(2).replace(/\.00$/, '')} ${st.cur}`;
      $('stars').textContent = '★'.repeat(st.wanted) + '☆'.repeat(5 - st.wanted); $('stars').classList.toggle('flash', st.wanted > 0);
      document.body.classList.toggle('dead', st.dead);
      // walka (punkt 28): amunicja, celownik / luneta, przyciski dotykowe
      const wp = st.gun ? WEAPONS[st.gun as keyof typeof WEAPONS] : null, onFoot = g.mode === 'walk' && !g.riding && !st.dead, am = $('ammo');
      am.hidden = !wp; if (wp) { am.textContent = `🔫 ${st.rl ? 'przeładowanie…' : `${st.mag}/${wp.mag}`} · ${st.inv[wp.ammo] ?? 0}`; am.className = st.rl ? 'rl' : st.mag ? '' : 'empty'; }
      const scoped = !!wp && onFoot && g.aiming && wp.scope; $('scope').hidden = !scoped || g.ctx.camera.fov > 20;
      const xh = $('xhair'); xh.hidden = !wp || !onFoot || !$('scope').hidden; xh.classList.toggle('aim', g.aiming);
      const owns = WEAPON_LIST.some(w => st.inv[w.name]), gc = $('gunCtl'); gc.hidden = !document.body.classList.contains('touch') || !onFoot || !owns;
      if (!gc.hidden) { for (const id of ['fireB', 'aimB', 'reloadB']) $(id).hidden = !wp; $('aimB').classList.toggle('on', g.aiming); $('crouchB').classList.toggle('on', g.crouch); $('gunB').textContent = wp ? wp.name.split(' ')[0] : 'Broń'; }
    }
    const w = g.world, P = g.pose, gr = w ? w.ground(P.x, P.z) : 0;
    const s = g.session, me = s?.player(), others = [];
    if (s && me) for (const p of s.players.values()) if (p.id !== me.id) { const e = s.entity(p.vehicle ?? p.walker); if (e) others.push({ x: e.x, z: e.z, color: p.color }); }
    const cabT = g.session?.me.cab?.target; if (cabT) others.push({ x: cabT[0], z: cabT[1], color: '#ffcc00' }); // praca kierowcy: klient / cel kursu
    // prędkościomierz i ograniczenie prędkości (jazda autem)
    { const sp = $('speedo'), veh = me && me.vehicle != null ? s?.entity(me.vehicle) : null, lim = s?.me.lim ?? 0;
      sp.hidden = !(veh && veh.kind === 'car' && !me!.passenger);
      if (!sp.hidden) { const kmh = Math.round(Math.abs(veh!.speed) * 3.6); $('spdV').textContent = String(kmh); $('spdL').textContent = lim ? String(lim) : '–'; sp.classList.toggle('over', !!lim && kmh > lim + 5); } }
    // nawigacja: aktualizacja trasy, strzałka i odległość na ekranie
    const yawV = g.mode === 'walk' ? g.viewYaw : P.yaw, nav = g.nav; nav.update(w, P.x, P.z, g.mode === 'car', 1 / 60);
    if (nav.arrived) { toastNav(`Jesteś u celu: ${nav.arrived.label}`); nav.arrived = null; }
    const navEl = $('nav'); navEl.hidden = !nav.target;
    if (nav.target) {
      const a = nav.aheadPoint(P.x, P.z), yT = a ? Math.atan2(-(a[0] - P.x), -(a[1] - P.z)) : yawV;
      $('navArrow').style.transform = `rotate(${(yawV - yT) * 180 / Math.PI}deg)`;
      $('navTxt').textContent = `${nav.dist >= 1000 ? (nav.dist / 1000).toFixed(1).replace('.', ',') + ' km' : Math.round(nav.dist / 10) * 10 + ' m'} · ${nav.target.label}`;
    }
    if (miniOn) renderMinimap(mini, w, { ...P, yaw: g.mode === 'walk' ? g.viewYaw : P.yaw, mode: g.mode, xray: g.xray, under: P.y < gr - 1, height: P.y - gr, others, transit: g.transitDots(), route: g.nav.target ? g.nav.route : undefined, goal: g.nav.target ?? undefined });
  },
};

const game = new Game(canvas, ui);
const origAction = game.action.bind(game);
// wybór własnego pojazdu (zapamiętany w przeglądarce)
const vehSel = $<HTMLSelectElement>('vehSel');
vehSel.innerHTML = VEH.map((v, i) => `<option value="${i}">${v.name}</option>`).join('');
try { game.vehicle = Math.min(VEH.length - 1, Math.max(0, +(localStorage.getItem('mm.pojazd') ?? 0) || 0)); } catch { /* brak pamięci */ } vehSel.value = String(game.vehicle);
vehSel.onchange = () => { game.vehicle = +vehSel.value; try { localStorage.setItem('mm.pojazd', vehSel.value); } catch { /* */ } };

// telefon (klawisz C, przycisk Telefon)
const phone: Phone = new Phone(game);
const phoneBtn = $('phoneBtn');
// ikona telefonu komórkowego (bez napisu) z licznikiem nieprzeczytanych (punkt 35)
const PHONE_ICON = '<svg viewBox="0 0 30 50" aria-hidden="true"><defs><linearGradient id="pScr" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#3a8dff"/><stop offset=".55" stop-color="#7d5cff"/><stop offset="1" stop-color="#ff5ca8"/></linearGradient></defs>'
  + '<rect x="0.5" y="12" width="1.6" height="7" rx=".8" fill="#9aa0a6"/><rect x="27.9" y="10" width="1.6" height="10" rx=".8" fill="#9aa0a6"/>'
  + '<rect x="1.5" y="1" width="27" height="48" rx="6" fill="#1c1c1e" stroke="#c7c7cc" stroke-width="1.4"/>'
  + '<rect x="3.6" y="3.2" width="22.8" height="43.6" rx="4.2" fill="url(#pScr)"/>'
  + '<rect x="11" y="4.4" width="8" height="2.6" rx="1.3" fill="#000"/>'
  + '<g fill="#fff" opacity=".9"><rect x="6.4" y="11" width="4.4" height="4.4" rx="1.2"/><rect x="12.8" y="11" width="4.4" height="4.4" rx="1.2"/><rect x="19.2" y="11" width="4.4" height="4.4" rx="1.2"/><rect x="6.4" y="18" width="4.4" height="4.4" rx="1.2"/><rect x="12.8" y="18" width="4.4" height="4.4" rx="1.2"/><rect x="19.2" y="18" width="4.4" height="4.4" rx="1.2"/></g>'
  + '<rect x="10.5" y="43.6" width="9" height="1.2" rx=".6" fill="#fff" opacity=".8"/></svg>';
phone.onUnread = n => { phoneBtn.innerHTML = PHONE_ICON + (n ? `<span class="n">${n}</span>` : ''); };
phoneBtn.innerHTML = PHONE_ICON;
phoneBtn.onclick = () => phone.toggle();
// winda: okienko wyboru piętra (góra – najwyższe piętro)
const ab0 = () => $('actBtn');
const openLift = () => {
  const L = (ab0() as HTMLElement & { lift?: { floor: number; levels: number; open: boolean; inside: boolean; here: boolean } | null }).lift; if (!L) return false;
  if (!L.here) { game.session?.sendCommand({ type: 'lift', floor: L.floor }); setTimeout(() => ui.slowFrame(game), 200); return true; } // wezwanie kabiny
  if (L.inside && !L.open) return true; // jedzie – wybór po zatrzymaniu
  const box = $('liftFloors'); box.innerHTML = '';
  for (let k = L.levels - 1; k >= 0; k--) { const b = document.createElement('button'); b.className = k === L.floor ? 'on' : 'ghost'; b.textContent = k === 0 ? 'P' : String(k); b.onclick = () => { $('liftUi').hidden = true; if (k !== L.floor) game.session?.sendCommand({ type: 'lift', floor: k }); setTimeout(() => ui.slowFrame(game), 200); }; box.append(b); }
  if (L.inside) { const b = document.createElement('button'); b.className = 'ghost'; b.style.gridColumn = '1/-1'; b.textContent = '🚪 Wyjdź'; b.onclick = () => { $('liftUi').hidden = true; game.session?.sendCommand({ type: 'enter' }); setTimeout(() => ui.slowFrame(game), 200); }; box.append(b); }
  $('liftUi').hidden = false; game.input.releasePointer(); return true;
};
$('liftX').onclick = () => { $('liftUi').hidden = true; };
// domofon (punkt 24): wybór mieszkania, potem tekstu do lokatora
type Icom = { idx: number; nr: string; floor: number }[];
const openIntercom = () => {
  const L = (ab0() as HTMLElement & { icom?: Icom | null }).icom; if (!L || $('actBtn').hidden) return false;
  const box = $('icomList'); box.innerHTML = ''; $('icomHead').textContent = '📟 Domofon – wybierz lokal';
  for (const u of L) {
    const b = document.createElement('button'); b.className = 'ghost'; b.textContent = u.nr; b.title = u.floor === 0 ? 'parter' : 'piętro ' + u.floor;
    b.onclick = () => {
      box.innerHTML = ''; $('icomHead').textContent = `📟 Lokal ${u.nr} – co mówisz?`;
      INTERCOM_LINES.forEach((l, i) => { const t = document.createElement('button'); t.className = 'ghost line'; t.textContent = '„' + l.text + '”'; t.onclick = () => { $('icomUi').hidden = true; game.session?.sendCommand({ type: 'intercom', unit: u.idx, line: i }); setTimeout(() => ui.slowFrame(game), 250); }; box.append(t); });
    };
    box.append(b);
  }
  $('icomUi').hidden = false; game.input.releasePointer(); return true;
};
$('icomX').onclick = () => { $('icomUi').hidden = true; };
game.action = a => { if (a === 'interact' && !$('actBtn').hidden && (openLift() || openIntercom())) return; if (a === 'interact' && !$('actBtn').hidden && ($('actBtn') as HTMLElement & { vault?: boolean }).vault) { game.input.pulseJump(); return; } const sh = ($('actBtn') as HTMLElement & { shop?: { p: import('@miasto/shared/tiles/types').TilePoi; name: string } | null }).shop; if (a === 'chat') openChat(); else if (a === 'phone') phone.toggle(); else if (a === 'interact' && ($('actBtn') as HTMLElement & { loot?: boolean }).loot && !$('actBtn').hidden) game.session?.sendCommand({ type: 'pickup' }); else if (a === 'interact' && sh && !$('actBtn').hidden) phone.shopApp(sh.p, sh.name); else origAction(a); }; // E przy sklepie: ekspedient
game.input.attachTouch($('joy'), $('knob'), $('upB'), $('dnB')); game.input.attachJump($('jumpB'));

$('xrayBtn').onclick = () => game.toggleXray();
$('fotoBtn').onclick = () => game.togglePhotoMarks();
// walka na dotyk (punkt 28): spust trzymany, celowanie i kucanie przełącznikami
{ const fb = $('fireB'); fb.addEventListener('pointerdown', e => { e.preventDefault(); game.mouse(0, true); });
  for (const ev of ['pointerup', 'pointerleave', 'pointercancel']) fb.addEventListener(ev, () => game.mouse(0, false));
  $('aimB').onclick = () => game.setAim(!game.aiming); $('reloadB').onclick = () => game.action('reload');
  $('crouchB').onclick = () => game.action('crouch'); $('gunB').onclick = () => game.action('gun'); }
$('actBtn').onclick = () => { if (openLift() || openIntercom()) return; if (($('actBtn') as HTMLElement & { vault?: boolean }).vault) { game.input.pulseJump(); return; } const el = $('actBtn') as HTMLElement & { sale?: string | null; loot?: boolean; shop?: { p: import('@miasto/shared/tiles/types').TilePoi; name: string } | null }; if (el.loot) game.session?.sendCommand({ type: 'pickup' }); else if (el.sale) game.session?.sendCommand({ type: 'marketBuy', id: el.sale }); else if (el.shop) phone.shopApp(el.shop.p, el.shop.name); else game.action('interact'); setTimeout(() => ui.slowFrame(game), 150); };
$('kickBtn').onclick = () => { game.action('kick'); setTimeout(() => ui.slowFrame(game), 150); };
$('pickBtn').onclick = () => { game.action('pick'); setTimeout(() => ui.slowFrame(game), 150); };
$('dealBtn').onclick = () => { game.action('deal'); setTimeout(() => ui.slowFrame(game), 150); };
$('walkBtn').onclick = () => game.action('modeWalk');
$('carBtn').onclick = () => game.action('modeCar');
$('heliBtn').onclick = () => game.action('modeHeli');
$('flyBtn').onclick = () => game.action('modeFly');
$('camBtn').onclick = () => game.action('camera');
// telefon: przycisk menu rozwija panel trybów (Pieszo, Auto, Heli, Lot, Kamera, Prześwietl, Ustawienia); wybór zamyka panel
const touchUi = document.body.classList.contains('touch');
if (touchUi) $('menuBtn').textContent = '☰';
const closeModes = () => document.body.classList.remove('modesOpen');
$('menuBtn').onclick = () => { if (touchUi) document.body.classList.toggle('modesOpen'); else openMenu(); };
phone.onFullMenu = openMenu; // telefon → Ustawienia → „Wszystkie ustawienia”
$('setBtn').onclick = () => { closeModes(); openMenu(); };
for (const id of ['walkBtn', 'carBtn', 'heliBtn', 'flyBtn', 'camBtn', 'xrayBtn', 'fotoBtn']) $(id).addEventListener('click', closeModes);
$('phoneBtn').addEventListener('click', closeModes);
$('c').addEventListener('pointerdown', closeModes); // stuknięcie w obraz gry zamyka panel
// przycisk czatu usunięty: gracze piszą przez komunikator w telefonie
$('cityWr').onclick = () => { game.loadCity('wroclaw', null); closeMenu(); };
$('cityW').onclick = () => { game.loadCity('warszawa', null); closeMenu(); };
$('cityL').onclick = () => { game.loadCity('londyn', null); closeMenu(); };
$('navX').onclick = () => game.nav.clear();
function toastNav(text: string): void { const t = $('navToast'); t.textContent = text; t.hidden = false; setTimeout(() => { t.hidden = true; }, 4000); }
$('spBtn').onclick = () => { game.session?.sendCommand({ type: 'spawnAt', i: +$<HTMLSelectElement>('spSel').value }); closeMenu(); };
$('goBtn').onclick = () => { game.goStation(+stSel.value, false); closeMenu(); };
$('upBtn').onclick = () => { game.goStation(+stSel.value, true); closeMenu(); };
$('copyBtn').onclick = async () => {
  try { await navigator.clipboard.writeText($('q').textContent || ''); $('copyBtn').textContent = 'Skopiowano'; }
  catch { $('copyBtn').textContent = 'Zaznacz i skopiuj ręcznie'; }
};
$<HTMLInputElement>('fileIn').onchange = async e => {
  const inp = e.target as HTMLInputElement, f = inp.files?.[0]; if (!f) return; $('status').textContent = 'Wczytuję ' + f.name + '…';
  try {
    const raw = parseOsmText(await f.text()), [la, lo] = raw.center(), best = cityAt(la, lo);
    if (!best) throw new Error('Ten plik nie leży w Warszawie ani w Londynie');
    $('status').textContent = ''; closeMenu(); game.loadCity(best, raw);
  } catch (err) { $('status').textContent = 'Błąd: ' + (err as Error).message; }
  inp.value = '';
};
$('saveBtn').onclick = async () => {
  const s = await game.save(); if (!s) { $('status').textContent = 'W grze sieciowej postęp zapisuje serwer.'; return; }
  try { localStorage.setItem(SAVE_KEY, JSON.stringify(s)); $('status').textContent = 'Zapisano stan gry.'; }
  catch { $('status').textContent = 'Nie udało się zapisać (pamięć przeglądarki niedostępna).'; }
};
$('loadBtn').onclick = () => {
  let s: SaveState | null = null;
  try { const t = localStorage.getItem(SAVE_KEY); s = t ? JSON.parse(t) : null; } catch { s = null; }
  if (!s) { $('status').textContent = 'Brak zapisanego stanu.'; return; }
  game.load(s).then(() => { $('status').textContent = ''; closeMenu(); }, err => { $('status').textContent = 'Błąd: ' + (err as Error).message; });
};

// ---------- lobby ----------
const store = { get: (k: string) => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* brak */ } } };
const nickIn = $<HTMLInputElement>('nick'), serverIn = $<HTMLInputElement>('server');
nickIn.value = store.get('moje-miasto.nick') || ''; game.playerName = nickIn.value || 'Gracz';
serverIn.value = store.get('moje-miasto.server') || (location.port === '8787' ? location.origin : `http://${location.hostname || 'localhost'}:8787`);
nickIn.onchange = () => { store.set('moje-miasto.nick', nickIn.value); game.playerName = nickIn.value || 'Gracz'; };
serverIn.onchange = () => store.set('moje-miasto.server', serverIn.value);
const httpBase = () => { let u = serverIn.value.trim().replace(/\/+$/, ''); if (!/^https?:\/\//.test(u)) u = 'http://' + u; return u.replace(/^ws/, 'http'); };
interface SessionRow { id: string; city: CityKey; cityName: string; players: number; max: number }
async function refreshSessions(): Promise<void> {
  const list = $('sessList'); list.textContent = 'Łączę…';
  try {
    const r = await fetch(httpBase() + '/api/sessions'); const rows = await r.json() as SessionRow[];
    list.textContent = rows.length ? '' : 'Brak gier na serwerze.';
    for (const row of rows) {
      const d = document.createElement('div'); d.className = 's';
      const t = document.createElement('span'); t.textContent = `${row.cityName} · ${row.players}/${row.max} graczy`;
      const b = document.createElement('button'); b.className = 'ghost'; b.textContent = 'Dołącz'; b.onclick = () => join(row.id);
      d.append(t, b); list.append(d);
    }
  } catch { list.textContent = 'Serwer nie odpowiada. Uruchom go poleceniem: npm run server'; }
}
async function join(id: string): Promise<void> {
  if (!nickIn.value.trim()) { nickIn.focus(); $('status').textContent = 'Podaj nick.'; return; }
  store.set('moje-miasto.nick', nickIn.value); $('status').textContent = '';
  try { closeMenu(); await game.joinOnline(httpBase(), id, nickIn.value.trim()); } catch (e) { openMenu(); $('status').textContent = 'Błąd: ' + (e as Error).message; }
}
async function create(city: CityKey): Promise<void> {
  try {
    const r = await fetch(httpBase() + '/api/sessions', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ city }) });
    if (!r.ok) throw new Error(await r.text()); const row = await r.json() as SessionRow; await join(row.id);
  } catch (e) { $('status').textContent = 'Błąd: ' + (e as Error).message; }
}
$('refreshBtn').onclick = refreshSessions;
// zegar gry (gra jednoosobowa)
const timeSel = $<HTMLSelectElement>('timeSel'), speedSel = $<HTMLSelectElement>('speedSel');
const applyTime = () => {
  if (game.online) { $('status').textContent = 'W grze sieciowej czas ustala serwer.'; return; }
  game.session?.setTime(timeSel.value === 'now' ? null : +timeSel.value, +speedSel.value);
};
timeSel.onchange = applyTime; speedSel.onchange = applyTime;
$('newWr').onclick = () => create('wroclaw'); $('newW').onclick = () => create('warszawa'); $('newL').onclick = () => create('londyn');

// wydajność: wnętrza budynków (zapamiętane w przeglądarce)
const intChk = $<HTMLInputElement>('intChk');
// przyciski na górze menu (test wydajności): stan widoczny na przycisku, zsynchronizowany z polami w sekcji Wydajność
$('ver').textContent = __VERSION__;
// instalacja ze strony (aplikacja na ekranie głównym, pełny ekran): service worker tylko na https / localhost
if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) navigator.serviceWorker.register('./sw.js').catch(() => {});
{
  let prompt: (Event & { prompt(): Promise<void>; userChoice: Promise<{ outcome: string }> }) | null = null;
  const btn = $('installBtn') as HTMLButtonElement;
  // przycisk zawsze w menu (poza samą zainstalowaną aplikacją); Chrome nie zawsze daje okno instalacji – wtedy instrukcja
  const installed = matchMedia('(display-mode: fullscreen), (display-mode: standalone)').matches || new URLSearchParams(location.search).has('app');
  btn.hidden = installed;
  addEventListener('beforeinstallprompt', e => { e.preventDefault(); prompt = e as typeof prompt; });
  addEventListener('appinstalled', () => { btn.hidden = true; prompt = null; logEvent('aplikacja zainstalowana'); });
  const install = async (): Promise<void> => {
    if (prompt) { await prompt.prompt(); const r = await prompt.userChoice; logEvent('instalacja aplikacji: ' + r.outcome); prompt = null; if (r.outcome === 'accepted') btn.hidden = true; return; }
    logEvent('instalacja aplikacji: instrukcja');
    alert('Instalacja aplikacji „Moje miasto”:\n\n1. Otwórz grę w przeglądarce Chrome (nie w Messengerze).\n2. Stuknij menu Chrome ⋮ (prawy górny róg).\n3. Wybierz „Zainstaluj aplikację” albo „Dodaj do ekranu głównego” → „Zainstaluj”.\n\nIkona „Moje miasto” pojawi się na ekranie głównym; gra z niej otwiera się na pełnym ekranie.\n\nJeśli w menu jest tylko „Dodaj skrót”, odśwież stronę i spróbuj ponownie za chwilę.');
  };
  btn.onclick = () => { void install(); };
  // link do wysłania znajomym (…/?instaluj): od razu ekran instalacji – Android jednym przyciskiem, iPhone instrukcja,
  // przeglądarka wbudowana w komunikator (instalacja tam nie działa): prośba o otwarcie w Chrome / Safari
  if (new URLSearchParams(location.search).has('instaluj') && !installed) {
    const ua = navigator.userAgent, ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
    const inApp = /FBAN|FBAV|FB_IAB|Messenger|Instagram|Line\/|WhatsApp|Snapchat|TikTok|; wv\)/.test(ua);
    const box = document.createElement('div'); box.id = 'instaluj';
    const link = location.origin + location.pathname + '?instaluj';
    box.innerHTML = `<div class="card"><h1>Moje miasto</h1><p>Gra w otwartym mieście. Zainstaluj ją na telefonie: ikona na ekranie głównym, gra na pełnym ekranie.</p><div id="instTresc"></div>
      <div class="row"><button class="ghost" id="instGraj">Zagraj bez instalacji</button></div></div>`;
    document.body.appendChild(box);
    const tr = $('instTresc');
    const iosSteps = '<ol><li>Stuknij <b>Udostępnij</b> (kwadrat ze strzałką w górę – na dole ekranu albo obok adresu).</li><li>Przewiń i wybierz <b>„Do ekranu początkowego”</b>.</li><li>Stuknij <b>„Dodaj”</b>.</li></ol>';
    const andSteps = '<ol><li>Stuknij menu <b>⋮</b> w prawym górnym rogu Chrome.</li><li>Wybierz <b>„Zainstaluj aplikację”</b> albo <b>„Dodaj do ekranu głównego”</b>.</li></ol>';
    if (inApp) {
      tr.innerHTML = `<p><b>Ta przeglądarka (wbudowana w komunikator) nie instaluje aplikacji.</b> Otwórz link w ${ios ? 'Safari' : 'Chrome'}: stuknij <b>⋮</b> albo <b>…</b> u góry i wybierz <b>„Otwórz w przeglądarce”</b>${ios ? ' / „Otwórz w Safari”' : ''}.</p>
        <div class="row"><button id="instKopiuj">Skopiuj link</button></div>`;
      $('instKopiuj').onclick = async () => { try { await navigator.clipboard.writeText(link); $('instKopiuj').textContent = 'Skopiowano – wklej w przeglądarce'; } catch { prompt_(link); } };
      if (!ios) location.href = 'intent://' + location.host + location.pathname + '?instaluj#Intent;scheme=https;package=com.android.chrome;end'; // Android: próba otwarcia od razu w Chrome
    } else if (ios) tr.innerHTML = iosSteps;
    else {
      tr.innerHTML = `<div class="row"><button id="instTeraz">Zainstaluj</button></div><p id="instInfo" class="dim">Przygotowanie instalacji…</p>`;
      const go = $<HTMLButtonElement>('instTeraz'), info = $('instInfo');
      const ready = () => { info.textContent = 'Jedno stuknięcie – ikona „Moje miasto” pojawi się na ekranie głównym.'; };
      if (prompt) ready(); else addEventListener('beforeinstallprompt', ready, { once: true });
      setTimeout(() => { if (!prompt) info.innerHTML = 'Jeśli przycisk nie otwiera okna instalacji:' + andSteps; }, 4000);
      go.onclick = async () => { if (!prompt) { info.innerHTML = 'Instalacja z menu przeglądarki:' + andSteps; return; } await install(); if (btn.hidden) tr.innerHTML = '<p><b>Gotowe.</b> Gra jest na ekranie głównym telefonu – otwórz ją ikoną „Moje miasto”.</p>'; };
    }
    $('instGraj').onclick = () => box.remove();
    addEventListener('appinstalled', () => { tr.innerHTML = '<p><b>Gotowe.</b> Gra jest na ekranie głównym telefonu – otwórz ją ikoną „Moje miasto”.</p>'; });
    setTimeout(() => logEvent('link instalacji: ' + (inApp ? 'komunikator' : ios ? 'iPhone' : 'Android/komputer')), 0); // dziennik zainicjowany niżej w module
  }
  function prompt_(t: string) { window.prompt('Skopiuj link i otwórz go w przeglądarce:', t); }
}
const intBtn = $<HTMLButtonElement>('intBtn'), perfBtn = $<HTMLButtonElement>('perfBtn');
const showTestBtns = () => {
  intBtn.textContent = `Wnętrza budynków: ${intChk.checked ? 'WŁĄCZONE' : 'WYŁĄCZONE'}`; intBtn.className = intChk.checked ? '' : 'ghost';
  const pc = document.getElementById('perfChk') as HTMLInputElement | null; perfBtn.textContent = `Licznik wydajności: ${pc?.checked ? 'WŁ.' : 'WYŁ.'}`;
};
intBtn.onclick = () => { intChk.checked = !intChk.checked; intChk.dispatchEvent(new Event('change')); };
perfBtn.onclick = () => { const pc = $<HTMLInputElement>('perfChk'); pc.checked = !pc.checked; pc.dispatchEvent(new Event('change')); };
$('perfSave2').onclick = () => $('perfSave').click();
setInterval(showTestBtns, 500);
try { intChk.checked = localStorage.getItem('mm.wnetrza') !== '0'; } catch { /* brak dostępu do pamięci */ }
game.interiorsOn = intChk.checked;
intChk.onchange = () => {
  try { localStorage.setItem('mm.wnetrza', intChk.checked ? '1' : '0'); } catch { /* brak dostępu */ }
  logEvent(`zmiana: wnętrza budynków ${intChk.checked ? 'włączone' : 'wyłączone'}`);
  game.setInteriorsOn(intChk.checked);
  if (game.online) $('status').textContent = 'Zmiana wnętrz wysłana do serwera (działa na serwerze testowym).';
};

// dziennik testu (plik .txt, klawisz L): wiersze pomiarów co sekundę i zdarzenia – każda zmiana ustawień wydajności
const LOG_MAX = 3 * 3600;
const perfLog: string[] = (() => { try { return (localStorage.getItem('mm.perflog') ?? '').split('\n').filter(Boolean); } catch { return []; } })();
function logEvent(text: string): void {
  perfLog.push(`${new Date().toLocaleTimeString('pl-PL')}\t# ${text}`);
  if (perfLog.length > LOG_MAX) perfLog.splice(0, perfLog.length - LOG_MAX);
  try { localStorage.setItem('mm.perflog', perfLog.join('\n')); } catch { /* brak miejsca */ }
}

// wydajność: modele pojazdów proste / szczegółowe (zapamiętane; auta przebudowują się od razu)
const komSel = $<HTMLSelectElement>('komSel');
try { TRANSIT_Q.light = localStorage.getItem('mm.komunikacja') === '1'; } catch { /* brak pamięci przeglądarki */ }
komSel.value = TRANSIT_Q.light ? '1' : '0';
komSel.onchange = () => { TRANSIT_Q.light = komSel.value === '1'; try { localStorage.setItem('mm.komunikacja', komSel.value); } catch { /* */ } logEvent(`zmiana: komunikacja miejska ${TRANSIT_Q.light ? 'lżejsza (zasięg 500 m, szczegóły 70 m)' : 'pełna (zasięg 800 m, szczegóły 150 m)'}`); };
const autaSel = $<HTMLSelectElement>('autaSel');
autaSel.value = VEHICLE_Q.hq ? '1' : '0';
autaSel.onchange = () => { setVehicleQuality(autaSel.value === '1'); logEvent(`zmiana: pojazdy ${autaSel.value === '1' ? 'szczegółowe' : 'proste'}`); };

// wydajność: liczba aut i pieszych NPC (zapamiętana)
const carRng = $<HTMLInputElement>('carRng'), pedRng = $<HTMLInputElement>('pedRng');
const load = (k: string, d: number) => { try { const v = localStorage.getItem(k); return v == null ? d : +v; } catch { return d; } };
const save = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* brak dostępu */ } };
carRng.value = String(load('mm.auta', 70)); pedRng.value = String(load('mm.piesi', 50));
const showRng = () => { $('carVal').textContent = carRng.value; $('pedVal').textContent = pedRng.value; };
showRng(); game.carMax = +carRng.value; game.pedMax = +pedRng.value;
const applyTraffic = () => {
  showRng(); save('mm.auta', carRng.value); save('mm.piesi', pedRng.value);
  game.setTraffic(+carRng.value, +pedRng.value);
  logEvent(`zmiana: auta NPC ${carRng.value}, piesi NPC ${pedRng.value} na gracza${game.online ? ' (wysłane do serwera sieciowego; przyjmuje tylko serwer testowy)' : ' (serwer lokalny)'}`);
  if (game.online) $('status').textContent = 'Limity ruchu wysłane do serwera (działa na serwerze testowym).';
};
carRng.oninput = showRng; pedRng.oninput = showRng; carRng.onchange = applyTraffic; pedRng.onchange = applyTraffic;

// licznik wydajności (P)
// rozdzielczość obrazu (mnożnik gęstości pikseli): na telefonie domyślnie 1,5× – mniej pikseli do liczenia na GPU
const resSel = $<HTMLSelectElement>('resSel'), isTouch = document.body.classList.contains('touch');
const setRes = (v: number, log = true) => { const r = Math.min(devicePixelRatio || 1, v); game.ctx.renderer.setPixelRatio(r); game.ctx.renderer.setSize(innerWidth, innerHeight, false); resSel.value = String(v); save('mm.rozdzielczosc', String(v)); if (log) logEvent(`rozdzielczość obrazu: ${v}× (efektywnie ${r.toFixed(2)}×)`); };
setRes(load('mm.rozdzielczosc', isTouch ? 1.5 : 2), false);
resSel.onchange = () => setRes(+resSel.value);
// zasięg widoczności: promień wczytanych kafli i mgła (na telefonie domyślnie 70%)
const zasSel = $<HTMLSelectElement>('zasSel');
const setZas = (v: number, log = true) => { game.viewScale = v; zasSel.value = String(v); save('mm.zasieg', String(v)); if (log) logEvent(`zasięg widoczności: ${Math.round(v * 100)}%`); };
setZas(load('mm.zasieg', isTouch ? .7 : 1), false);
zasSel.onchange = () => setZas(+zasSel.value);
// minimapa: włączana / wyłączana w menu (wyłączona oszczędza czas klatki – rysowanie mapy na płótnie)
const miniChk = $<HTMLInputElement>('miniChk');
const setMini = (on: boolean, log = true) => { miniOn = on; miniChk.checked = on; mini.style.display = on ? '' : 'none'; save('mm.minimapa', on ? '1' : '0'); if (log) logEvent(`minimapa ${on ? 'włączona' : 'wyłączona'}`); };
setMini(load('mm.minimapa', 1) === 1, false);
miniChk.onchange = () => setMini(miniChk.checked);
const perfChk = $<HTMLInputElement>('perfChk'), perfEl = $('perf');
perfChk.checked = load('mm.licznik', 0) === 1; perfEl.hidden = !perfChk.checked;
const setPerf = (on: boolean) => { perfChk.checked = on; perfEl.hidden = !on; save('mm.licznik', on ? '1' : '0'); game.perf.take(); logEvent(`licznik wydajności ${on ? 'włączony' : 'wyłączony'}`); };
perfChk.onchange = () => setPerf(perfChk.checked);
addEventListener('keydown', e => { if (e.code === 'KeyP' && !(document.activeElement instanceof HTMLInputElement)) setPerf(!perfChk.checked); });
// dziennik wydajności: jedna linia na sekundę, póki licznik jest włączony
const perfLogN = $('perfLogN');
function gpuName(): string {
  try { const gl = game.ctx.renderer.getContext(), x = gl.getExtension('WEBGL_debug_renderer_info'); return x ? String(gl.getParameter(x.UNMASKED_RENDERER_WEBGL)) : String(gl.getParameter(gl.RENDERER)); } catch { return '?'; }
}
function savePerfLog(): void {
  const head = [`Moje miasto – dziennik wydajności, zapisano ${new Date().toLocaleString('pl-PL')}`,
    `Przeglądarka: ${navigator.userAgent}`, `Karta graficzna: ${gpuName()}`, `Ekran: ${innerWidth}x${innerHeight}, skala ${devicePixelRatio}`,
    `Ustawienia: auta ${carRng.value}, piesi ${pedRng.value}, wnętrza ${$<HTMLInputElement>('intChk').checked ? 'tak' : 'nie'}, pojazdy ${VEHICLE_Q.hq ? 'szczegółowe' : 'proste'}, gra ${game.online ? 'sieciowa' : 'lokalna'}`,
    'Wiersze zaczynające się od # to zdarzenia (zmiany ustawień); pozostałe to pomiary co sekundę.', '',
    ['czas', 'fps', 'klatka_ms', 'najgorsza_ms', 'cpu_ms', 'gpu_ms', 'rysowanie_ms', 'interfejs_ms', 'komunikacja_ms', 'auta_ms', 'kafle_ms',
      'wywolania', 'trojkaty', 'auta_npc', 'piesi_npc', 'komunikacja', 'kafle', 'symulacja_ms', 'symulacja_maks_ms', 'tryb', 'x', 'z', 'wysokosc', 'najgorsza_cpu_ms', 'najgorsza_czesci'].join('\t')];
  const a = document.createElement('a'), d = new Date(), p2 = (n: number) => String(n).padStart(2, '0');
  a.href = URL.createObjectURL(new Blob([[...head, ...perfLog].join('\r\n') + '\r\n'], { type: 'text/plain;charset=utf-8' }));
  a.download = `moje-miasto-wydajnosc-${d.getFullYear()}${p2(d.getMonth() + 1)}${p2(d.getDate())}-${p2(d.getHours())}${p2(d.getMinutes())}.txt`;
  a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  perfLog.length = 0; try { localStorage.removeItem('mm.perflog'); } catch { /* */ }
  perfLogN.textContent = 'pobrano plik, dziennik wyczyszczony';
}
$('perfSave').onclick = savePerfLog;
addEventListener('keydown', e => { if (e.code === 'KeyL' && !(document.activeElement instanceof HTMLInputElement)) savePerfLog(); });
const ms = (v: number) => v.toFixed(1).padStart(5) + ' ms', k = (v: number) => v >= 1000 ? Math.round(v / 1000) + ' tys.' : String(v);
setInterval(() => {
  if (perfEl.hidden) return;
  const r = game.perf.take(), s = game.session, d = game.drawInfo;
  let cars = 0, peds = 0; if (s) for (const e of s.entities()) if (e.npc) { if (e.kind === 'car') cars++; else if (e.kind === 'walker') peds++; }
  const lines = [
    `FPS ${r.fps.toFixed(0).padStart(3)}   klatka śr. ${r.frameAvg.toFixed(1)} ms, najgorsza ${r.frameMax.toFixed(0)} ms`,
    `CPU klatki ${r.cpuAvg.toFixed(1)} ms; reszta (GPU, przeglądarka) ok. ${Math.max(0, r.frameAvg - r.cpuAvg).toFixed(1)} ms`,
    `Najgorsza klatka: CPU ${r.worst.cpu.toFixed(0)} ms${r.worst.parts.length ? ' – ' + r.worst.parts.map(([n, v]) => `${n.split(' ')[0]} ${v.toFixed(0)}`).join(', ') : ''}`,
    ...r.parts.filter(([, v]) => v >= .05).map(([n, v]) => `  ${n.padEnd(27)}${ms(v)}`),
    `Rysowanie: ${d.calls} wywołań, ${k(d.tris)} trójkątów, ${k(d.lines)} linii`,
    `Widoczne: ${cars} aut NPC, ${peds} pieszych NPC, ${game.transitVisible} pojazdów komunikacji`,
    `Kafle: ${game.view ? [...game.view.streamer.loadedTiles()].length : 0}, budynki z wnętrzami: ${game.world?.interiors.live.size ?? 0}`,
  ];
  const st = s?.serverStats;
  if (st) lines.push(`Symulacja (wątek gry): krok ${st.tickMs.toFixed(1)} ms, maks. ${st.tickMsMax.toFixed(0)} ms (budżet 33 ms)`, `  aut ${st.cars}, pieszych ${st.peds}, radiowozów ${st.police}, wnętrz ${st.interiors}`);
  else if (game.online) lines.push('Symulacja: na serwerze sieciowym');
  perfEl.textContent = lines.join('\n');
  // zapis co sekundę (dziennik w pamięci i w przeglądarce, do pobrania jako .txt)
  const cam = game.ctx.camera.position, part = (n: string) => (r.parts.find(([p]) => p.startsWith(n))?.[1] ?? 0).toFixed(1);
  perfLog.push([new Date().toLocaleTimeString('pl-PL'), r.fps.toFixed(0), r.frameAvg.toFixed(1), r.frameMax.toFixed(0), r.cpuAvg.toFixed(1),
    Math.max(0, r.frameAvg - r.cpuAvg).toFixed(1), part('rysowanie'), part('interfejs'), part('komunikacja'), part('auta'), part('kafle'),
    d.calls, d.tris, cars, peds, game.transitVisible, game.view ? [...game.view.streamer.loadedTiles()].length : 0,
    st ? st.tickMs.toFixed(1) : '-', st ? st.tickMsMax.toFixed(0) : '-', game.mode, cam.x.toFixed(0), cam.z.toFixed(0), cam.y.toFixed(0),
    r.worst.cpu.toFixed(0), r.worst.parts.map(([n, v]) => `${n.split(' ')[0]}:${v.toFixed(0)}`).join(',')].join('\t'));
  if (perfLog.length > LOG_MAX) perfLog.splice(0, perfLog.length - LOG_MAX);
  if (perfLog.length % 10 === 0) try { localStorage.setItem('mm.perflog', perfLog.join('\n')); } catch { /* brak miejsca */ }
  perfLogN.textContent = `zapisano ${perfLog.length} s`;
}, 1000);

// Wrocław: główna mapa; inne miasto na start: ?miasto=warszawa
const startCity = new URLSearchParams(location.search).get('miasto') ?? '';
game.loadCity((startCity in CITIES ? startCity : 'wroclaw') as CityKey, null); closeMenu();

// uchwyt dla testów i konsoli
(window as unknown as { __game: Game }).__game = game;
// narzędzia deweloperskie (podgląd modeli w testach)
import('./player/vehicles').then(m => import('three').then(T => { (window as unknown as { __dev: unknown }).__dev = { ...m, THREE: T }; }));
