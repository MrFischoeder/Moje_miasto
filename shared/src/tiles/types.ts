// Format kafelka świata (500 × 500 m), w metrach w projekcji miasta (X na wschód, Z na południe).
// Płaskie tablice [x0, z0, x1, z1, ...] zaokrąglone do 0,1 m. Wersja formatu: TILE_VERSION.

export const TILE_VERSION = 1;
export const TILE_SIZE = 500;

export type Flat = number[];

export interface TileBuilding {
  id: number;
  /** obrys zewnętrzny */
  o: Flat;
  /** dziury (dziedzińce) */
  i?: Flat[];
  h: number; mh: number;
  /** building=* (apartments, house, ...) */
  t: string;
  lv?: number;
  /** część budynku (building:part) */
  part?: 1;
  /** adres „ulica numer” */
  a?: string;
  name?: string;
  /** wygląd z OSM (shared/osm/look.ts): kształt dachu, wysokość dachu [m], dach w poprzek, kolor dachu, kolor ścian, materiał ścian */
  rs?: string; rh?: number; ro?: 'across'; rc?: string; bc?: string; bm?: string;
  /** Wikidata (landmarki), zabytek */
  wd?: string; hist?: 1;
  /** rok budowy (start_date), styl budynku (shared/world/style.ts, liczony w tools/simplify-tiles.ts) */
  yr?: number; st?: import('../world/style').BStyle;
  /** fasada na podstawie zdjęcia (shared/world/facades.ts, punkt 29): front, tył, okna */
  ph?: import('../world/facades').TilePhoto;
}

export type RoadClass = 'motorway' | 'trunk' | 'primary' | 'secondary' | 'tertiary' | 'residential' | 'service' | 'living' | 'pedestrian' | 'footway' | 'cycleway' | 'path' | 'steps' | 'track';

export interface TileRoad {
  id: number;
  p: Flat;
  k: RoadClass;
  /** szerokość jezdni [m] */
  w: number;
  /** liczba pasów (razem) */
  ln: number;
  /** 1 = jednokierunkowa zgodnie z kierunkiem rysowania, -1 = przeciwnie */
  ow?: 1 | -1;
  n?: string;
  /** most (warstwa) */
  br?: number;
  /**
   * most: końce całego ciągu mostu i położenie kawałka na nim:
   * [xA, zA, xB, zB, s (odległość od A pierwszego wierzchołka), kierunek (1 / -1), długość ciągu, wysokość A, wysokość B]
   * (wysokości końców z terenu po obróbce: tools/lib/waterBanks.ts – ten sam pomost u klienta i na serwerze)
   * (wysokość pomostu = interpolacja terenu między końcami)
   */
  bw?: number[];
  /** tunel / przejście podziemne */
  tu?: 1;
  /** przejazd / przejście bramne przez budynek (tunnel=building_passage, covered=yes): poziom gruntu, otwór w ścianach */
  bp?: 1;
  /** szerokość na początku / końcu (płynne zwężenie do w na ok. 30 m; tools/lib/roads.ts) */
  wa?: number; wb?: number;
  /** pas środkowy [m] (jezdnie dwujezdniowe scalone w jedną ulicę, tools/lib/gameMap.ts): trawa / torowisko w osi; w = cała szerokość między krawężnikami */
  md?: number;
  /** pasy w kierunku rysowania (dwukierunkowa o nierównym podziale; brak = połowa ln w górę) */
  lf?: number;
  /** chodniki: 1 lewy, 2 prawy, 3 oba */
  sw?: number;
  /** szerokość chodnika [m] po stronach [1, 2] (bit 1, bit 2 w sw); brak = 2,5 m. Węższy przy fasadach stojących blisko jezdni (tools/lib/sidewalks.ts) */
  swW?: [number, number];
  /** szerokość chodnika w wierzchołkach drogi [strona bit 1, strona bit 2] (null: stała z swW); zwężenia tylko tam, gdzie fasada podchodzi do jezdni */
  swV?: [number[] | null, number[] | null];
  /** węzły grafu: [indeks wierzchołka, id węzła OSM, ...] */
  j: number[];
}

export type AreaKind = 'park' | 'forest' | 'water' | 'parking' | 'square' | 'cemetery' | 'pitch';
export interface TileArea {
  id: number; k: AreaKind; o: Flat; i?: Flat[];
  /** woda: poziom tafli [m, układ gry] (tools/lib/waterBanks.ts) */
  wl?: number;
  /** woda: wysokość korony brzegu w wierzchołkach pierścieni [zewnętrzny, ...dziury] */
  qt?: number[][];
  /** woda: rodzaj brzegu w wierzchołkach: 0 naturalny (niski), 1 mur nabrzeża z brukiem, 2 skarpa */
  qk?: number[][];
  /** szerokość lądu za brzegiem [m] w wierzchołkach obrysu (do najbliższej wody wzdłuż normalnej, najwyżej 12): pas bruku i skarpa na wąskich groblach nie wychodzą nad wodę po drugiej stronie */
  qw?: number[][];
}

export type RailKind = 'rail' | 'tram' | 'light_rail' | 'subway' | 'narrow_gauge';
export interface TileRail { id: number; k: RailKind; p: Flat; br?: number; bw?: number[] }

/** Ciek (rzeka, strumień, kanał, rów) jako linia osi z szerokością koryta [m]; woda leży w korycie z modelu terenu */
export type WaterwayKind = 'river' | 'stream' | 'canal' | 'ditch';
export interface TileWaterway { id: number; k: WaterwayKind; p: Flat; wd: number; n?: string }

/**
 * Ogrodzenie jednej posesji: s = odcinki płotu [x0, z0, x1, z1, ...] (bez otworów bram i bez odcinków wspólnych
 * z sąsiednią posesją, które ma już sąsiad); g = bramy [x0, z0, x1, z1, rodzaj (0 furtka, 1 brama wjazdowa), ...],
 * działka po lewej stronie kierunku 0→1; k = rodzaj płotu (0 sztachety, 1 pręty na podmurówce, 2 siatka, 3 mur).
 */
export interface TileFence { s: Flat; g: Flat; k: number }
/** Wysokość płotu nad gruntem [m] wg rodzaju k (z podmurówką; rysowanie: client/src/world/tiles/props.ts, przeskok: World.fenceAhead). */
/** stała szerokość chodnika wzdłuż ulicy [m] (mapa gry, punkt 31); węższy tylko tam, gdzie budynek wchodzi głębiej (swW / swV) */
export const SW_W = 3;
export const FENCE_H = [1.25, 1.5, 1.52, 1.55];

export type NodeKind = 'signals' | 'crossing' | 'stop' | 'give_way' | 'lamp' | 'tram_stop' | 'entrance' | 'station';
export interface TileNode {
  id: number; k: NodeKind; x: number; z: number;
  /** kierunek drogi w węźle (rad), np. dla pasów przejścia */
  d?: number;
  n?: string;
}

/** Węzeł grafu drogowego (skrzyżowanie, koniec drogi, granica kafelka). */
/** jn = skrzyżowanie (węzeł wspólny dla kilku dróg), sig = sygnalizacja, cr = przejście */
/**
 * Skrzyżowanie: kilka węzłów grafu OSM (np. dwie jezdnie ulic dwujezdniowych) jako jedno miejsce z jedną sygnalizacją
 * i jednymi przepisami. k: 'sig' sygnalizacja świetlna, 'pri' droga z pierwszeństwem (główna), 'eq' równorzędne
 * (pierwszeństwo z prawej), 'cross' sygnalizacja na przejściu dla pieszych poza skrzyżowaniem.
 * ax: kierunek osi głównej [rad] (faza 1 świateł / droga z pierwszeństwem), r: promień obszaru skrzyżowania [m].
 * a: wloty po 5 liczb: [id węzła na brzegu, kierunek jazdy przy wjeździe [rad, atan2(z, x)], główny (1) / podporządkowany (0),
 *    szerokość jezdni wlotu [m], jednokierunkowa (1)] ...
 */
export interface TileJunction {
  id: number; c: [number, number]; r: number; k: 'sig' | 'pri' | 'eq' | 'cross'; ax: number; n: number[]; a: number[];
  /**
   * kształt nawierzchni (tools/lib/junctionShapes.ts): p = wielokąt asfaltu (wypukły; jezdnie przycięte do niego),
   * c = narożniki [Px, Pz (przecięcie krawężników), Ox, Oz, R (środek i promień łuku), a0, da (kąty łuku), szerokość chodnika (0 = bez), ...]
   */
  sh?: { p: Flat; c: number[]; /** duży węzeł: bez wspólnego asfaltu, wielokąt tylko usuwa chodniki w środku */ b?: 1 };
}

export interface GraphNode { id: number; x: number; z: number; jn?: 1; sig?: 1; cr?: 1 }

export interface TilePoi {
  id: number;
  /** shop | amenity | ... */
  c: string;
  /** wartość tagu (supermarket, convenience, pharmacy, ...) */
  t: string;
  x: number; z: number;
  n?: string; brand?: string; wd?: string;
  /** wysokość [m] (pomniki) */
  h?: number;
  /** budynek, w którym leży punkt */
  b?: number;
  a?: string;
}

export interface TileData {
  v: number; city: string; x: number; y: number; size: number;
  /** teren w wysokiej rozdzielczości dla tego kafla (dołączany przy wczytaniu, nie w pliku JSON) */
  dem?: import('../world/terrain').DemTile;
  b: TileBuilding[];
  r: TileRoad[];
  a: TileArea[];
  l: TileRail[];
  /** cieki (linie osi) */
  w?: TileWaterway[];
  /** skrzyżowania (węzły grafu połączone w jedno skrzyżowanie: tools/lib/intersections.ts); w każdym kaflu z jego węzłem */
  jx?: TileJunction[];
  /** ogrodzenia posesji z domami jednorodzinnymi (tools/lib/plots.ts) */
  fe?: TileFence[];
  /** chodniki jako jedna płyta: wielokąty [obrys, dziury...] przycięte do kafla (tools/lib/sidewalkPolys.ts) */
  swp?: Flat[][];
  /** torowiska tramwajowe jako jedna płyta (jak swp; poza mostami) */
  tbp?: Flat[][];
  n: TileNode[];
  g: GraphNode[];
  poi: TilePoi[];
}

export interface TileIndex {
  v: number; city: string; size: number;
  /** [x, y, bajty] */
  tiles: [number, number, number][];
  generated: string;
  source: string;
}

export const tileKey = (x: number, y: number) => x + '_' + y;
export const tileOf = (x: number, z: number): [number, number] => [Math.floor(x / TILE_SIZE), Math.floor(z / TILE_SIZE)];
