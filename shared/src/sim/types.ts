// Stan dynamiczny gry: byty (piesi, pojazdy, w przyszłości NPC i pociągi) i gracze.
// Tylko proste dane (JSON), żeby dało się je zapisać, odczytać i wysłać przez sieć.

export type EntityKind = 'walker' | 'car' | 'heli';
/** fly: lot deweloperski (widok z pierwszej osoby, bez helikoptera; byt heli z wariantem v = 1) */
export type Mode = 'walk' | 'car' | 'heli' | 'fly';

export interface Entity {
  id: number;
  kind: EntityKind;
  x: number; y: number; z: number;
  yaw: number; pitch: number;
  /** prędkość wzdłużna auta */
  speed: number;
  vx: number; vy: number; vz: number;
  /** pieszy: uniesienie skoku nad podłożem [m] (y = podłoże + jy) */
  jy?: number;
  /** pieszy: czas od początku przeskoku przez płot [s] (0 / brak = nie skacze); vx, vz = przesunięcie całego przeskoku, vy = wysokość uniesienia */
  vault?: number;
  roll: number; tilt: number;
  /** region chodzenia (indeks w World.regions.list), -1 = powierzchnia */
  reg: number;
  /** helikopter w powietrzu */
  air: boolean;
  /** ostatnie polecenie wznoszenia (-1..1), do animacji wirnika */
  lift: number;
  /** gracz prowadzący pojazd */
  driver: number | null;
  /** pasażerowie (id graczy) */
  pass: number[];
  /** ukryty (pieszy siedzący w pojeździe) */
  hide: boolean;
  /** pojazd z kierowcą NPC (ruch uliczny) */
  npc?: boolean;
  /** policja (radiowóz albo policjant) */
  police?: boolean;
  /** karetka (punkt 26) */
  amb?: boolean;
  /** auto zarejestrowane legalnie na gracza (id); brak = kradzione / bez papierów */
  legal?: number;
  /** auto zaparkowane przy ulicy / na parkingu (bez kierowcy; NPC może do niego wsiąść i odjechać) */
  parked?: boolean;
  /** właściciel (pojazd przywoływany przez gracza) */
  owner: number | null;
  /** wariant pojazdu naziemnego (VEH w sim/vehicles.ts): model, długość, osiągi */
  v?: number;
  /** pieszy kuca (punkt 28: osłona, niższa sylwetka) */
  crouch?: boolean;
  /** pieszy: wychylenie z kucania do strzału do chwili [s zegara gry] (wtedy pełna wysokość) */
  peekT?: number;
  /** broń w ręku (GUN_CODE w shared/src/game/combat.ts; 0 / brak = bez broni) */
  gun?: number;
}

/** Przełączniki deweloperskie gracza (Ustawienia → Deweloper w telefonie). */
export interface DevFlags { noHunger?: boolean; noPolice?: boolean; lockWanted?: boolean }

export interface PlayerState {
  id: number;
  name: string;
  /** byt pieszego gracza */
  walker: number;
  /** pojazd, w którym gracz siedzi */
  vehicle: number | null;
  /** siedzi jako pasażer (nie steruje) */
  passenger: boolean;
  /** jedzie komunikacją miejską: klucz kursu (wzorzec:kurs:dzień) */
  ride: string | null;
  /** jazda komunikacją: przystanek (indeks we wzorcu), na którym gracz wysiądzie (zatrzymanie na żądanie, punkt 37) */
  rideOff?: number | null;
  /** jedzie windą (punkt 36): id kabiny „plan/klatka” */
  inLift?: string | null;
  /** kolor gracza (#rrggbb) */
  color: string;
  /** zdrowie 0..100 */
  hp: number;
  /** sytość 0..100 (głód, punkt 11; brak = pełna) */
  food?: number;
  /** tryb deweloperski (tylko gra lokalna / serwer deweloperski): głód wyłączony, policja wyłączona, poziom poszukiwania zablokowany */
  dev?: DevFlags;
  /** pieniądze (w walucie miasta) */
  money: number;
  /** poziom poszukiwania 0..5 */
  wanted: number;
  /** czas zegara gry [s], gdy policja ostatnio widziała gracza */
  seenAt: number;
  /** respekt w półświatku (punkt 27, rangi: shared/src/game/underworld.ts) */
  rep?: number;
  /** punkt 26: gwiazdki w drodze (zgłoszenia) i czas następnej */
  heat?: number; heatAt?: number;
  /** czas ostatniego obrażenia [s] (regeneracja po przerwie) */
  hurtAt: number;
  /** odliczanie do odrodzenia po śmierci [s] (0 = żyje) */
  dead: number;
  /**
   * Rośnie, gdy symulacja sama ustawia kierunek patrzenia pieszego
   * (teleport, wyjście z pojazdu). Klient przejmuje wtedy yaw/pitch z bytu.
   */
  /** kupione rzeczy: nazwa -> liczba */
  inv?: Record<string, number>;
  /** punkt 28: broń w ręku (klucz WEAPONS) i naboje w magazynkach (klucz broni -> sztuk) */
  gun?: string | null;
  mag?: Record<string, number>;
  /** chwila [s zegara gry], od której wolno strzelić (odstęp strzałów, przeładowanie) */
  shotAt?: number;
  /** przeładowanie do chwili [s] (0 / brak = nie przeładowuje) */
  reloadAt?: number;
  /** warianty aut posiadane legalnie (kupione albo przerejestrowane) */
  owned?: number[];
  /** punkt 40: uprawy i laboratoria gracza (shared/src/game/drugs.ts) */
  labs?: import('../game/drugs').DrugSite[];
  viewSeq: number;
  /** kierunek patrzenia ustawiony przez symulację przy zmianie viewSeq */
  viewYaw?: number; viewPitch?: number;
}

/** Polecenie wejścia wysyłane co krok (klient nigdy nie wysyła pozycji). */
export interface InputCmd {
  /** przód / tył (-1..1) */
  f: number;
  /** prawo / lewo (-1..1) */
  s: number;
  run: boolean;
  /** hamulec ręczny */
  brake: boolean;
  /** wznoszenie helikoptera (-1..1) */
  lift: number;
  /** kierunek patrzenia pieszego */
  yaw: number; pitch: number;
  /** pieszy kuca (punkt 28) */
  crouch?: boolean;
}

export const NO_INPUT: InputCmd = { f: 0, s: 0, run: false, brake: false, lift: 0, yaw: 0, pitch: 0 };

/** Polecenia jednorazowe. */
export type Command =
  | { type: 'mode'; mode: Mode; /** wariant własnego pojazdu (VEH) */ v?: number }
  | { type: 'enter' }
  /** kopniak w najbliższe drzwi (wyważanie zamkniętych na klucz) */
  | { type: 'kick' }
  /** otwieranie zamka wytrychem (punkt 25) */
  | { type: 'pick' }
  /** taksówka: zamówienie do celu (x, z) albo odwołanie */
  | { type: 'taxi'; x?: number; z?: number; cancel?: boolean }
  /** salon: kupno auta (wariant VEH); dziupla: przerejestrowanie auta, którym gracz jedzie; praca kierowcy taksówki */
  | { type: 'buyCar'; v: number }
  | { type: 'rereg' }
  | { type: 'cab'; on: boolean }
  /** giełda: kupno auta z ogłoszenia (przy sprzedającym) */
  | { type: 'marketBuy'; id: string }
  /** sklep / lokal (punkt OSM): kupno towaru u ekspedienta */
  | { type: 'shopBuy'; poi: number; item: number }
  | { type: 'alight' }
  /** domofon (punkt 24): dzwonek do lokalu (idx lokalu w planie) z tekstem line (INTERCOM_LINES) przy zamkniętych drzwiach wejściowych */
  | { type: 'intercom'; unit: number; line: number }
  /** winda (punkt 23): przejazd na piętro (0 = parter) z drzwi windy, przy których stoi gracz */
  | { type: 'lift'; floor: number }
  /** tylko gra jednoosobowa (testy): przeniesienie pieszego w punkt */
  | { type: 'teleport'; x: number; z: number; /** wysokość (piętro budynku) – stanie na podłodze w tym miejscu */ y?: number }
  | { type: 'goStation'; station: number; street: boolean }
  /** start w jednym z miejsc startu miasta (shared/src/game/spawns.ts); tylko bez poszukiwania przez policję */
  | { type: 'spawnAt'; i: number }
  /** przedmioty: podniesienie najbliższego, wyrzucenie z plecaka */
  | { type: 'pickup' }
  | { type: 'drop'; n: string }
  /** głód (punkt 11): zjedzenie / użycie rzeczy z plecaka */
  | { type: 'eat'; n: string }
  /** punkt 28: broń do ręki (nazwa z plecaka; null = schowaj), strzał w kierunku (yaw, pitch) – aim: celowanie (luneta), przeładowanie */
  | { type: 'gun'; n: string | null }
  | { type: 'shoot'; yaw: number; pitch: number; aim?: boolean }
  | { type: 'reload' }
  /** czarny rynek (punkt 28): kupno u kontaktu z półświatka (towar nr item z BLACK_MARKET) */
  | { type: 'black'; item: number }
  /** punkt 40: set – uruchom uprawę / laboratorium k tutaj (albo dosyp surowca), take – zbierz gotowy towar, deal – sprzedaj porcję przechodniowi przed sobą, bulk – sprzedaj cały towar n hurtem (telefon) */
  | { type: 'drug'; a: 'set' | 'take' | 'deal' | 'bulk'; k?: 'grow' | 'lab'; n?: string }
  /** tryb deweloperski: gangsterzy z bronią atakują gracza (test walki) */
  | { type: 'gang'; n?: number }
  /** tryb deweloperski (Room przepuszcza tylko w grze lokalnej / na serwerze deweloperskim): przełączniki i ustawienie stanu gracza */
  | { type: 'dev'; noHunger?: boolean; noPolice?: boolean; lockWanted?: boolean; food?: number; wanted?: number; hp?: number; money?: number };

export const PLAYER_COLORS = ['#7dffb0', '#ffcc33', '#66e0ff', '#ff6b9a', '#b18cff', '#ff8a3d', '#3dffea', '#e8ff5a'];
/** Miejsca dla pasażerów w pojeździe. */
export const SEATS: Record<EntityKind, number> = { walker: 0, car: 3, heli: 3 };

export interface SaveState {
  v: 1;
  city: string;
  tick: number;
  nextId: number;
  entities: Entity[];
  players: PlayerState[];
}
