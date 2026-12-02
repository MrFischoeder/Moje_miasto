// Fasady na podstawie zdjęć właściciela projektu (docs/ZADANIA.md, punkt 29). Zdjęcia (zrzuty Street View z opisem
// położenia kamery) leżą na Google Drive właściciela – do repozytorium trafiają tylko odczytane z nich parametry
// (facades.json, klucz = id budynku OSM), z odnośnikiem do pliku zdjęcia. Potok kafli (tools/simplify-tiles.ts)
// zostawia taki budynek osobno (nie łączy w kwartał) i wpisuje parametry do kafla; gra rysuje front wg zdjęcia,
// a tył (podwórko) w tej samej stylistyce, prościej: tynk jaśniejszy i bardziej szary, te same okna.
import type { RGB } from '../util/rng';
import type { BStyle } from './style';
import data from './facades.json';

export interface PhotoFacade {
  /** zdjęcia źródłowe (ścieżki w folderze właściciela), krótki opis */
  src: string[]; opis?: string;
  /** kierunek na zewnątrz ściany frontowej [x, z] (przeciwny do kierunku patrzenia kamery) */
  fn: [number, number];
  /** kolor ścian frontu, dachu, kształt i wysokość dachu [m], kondygnacje, wysokość [m], styl */
  bc?: string; rc?: string; rs?: string; rh?: number; lv?: number; h?: number; st?: BStyle;
  /** okna: wysokość kondygnacji, rozstaw, szerokość, wysokość okna [m] */
  lh?: number; sp?: number; ww?: number; wh?: number;
  /** materiał ścian (np. 'brick' – cegła licowa) */
  bm?: string;
  /** tył budynku (podwórko): kolor ściany; brak – wyliczony z frontu (backColor) */
  bk?: string;
  /** parter: witryny (shop), podcienia (arcade), zwykły (plain) */
  gf?: 'shop' | 'arcade' | 'plain';
  /** kamienica okapem do ulicy (kalenica wzdłuż frontu, bez szczytu) */
  ev?: 1;
}
/** Wpisy wg id budynku OSM. */
export const PHOTO: Record<string, PhotoFacade> = data as unknown as Record<string, PhotoFacade>;

/** Dane fasady zapisywane w kaflu (TileBuilding.ph). */
export interface TilePhoto { fn: [number, number]; bk?: string; lh?: number; sp?: number; ww?: number; wh?: number; gf?: PhotoFacade['gf']; ev?: 1 }
export function tilePhoto(f: PhotoFacade): TilePhoto {
  const o: TilePhoto = { fn: f.fn };
  for (const k of ['bk', 'lh', 'sp', 'ww', 'wh', 'gf', 'ev'] as const) if (f[k] != null) (o as unknown as Record<string, unknown>)[k] = f[k];
  return o;
}

/** Wysokość budynku [m] zgodna z liczbą kondygnacji ze zdjęcia: kamienica ok. 3,6 m na piętro i dach ponad oknami, blok ok. 3 m.
 *  Wysokość z OSM zostaje, jeśli różni się od tej z kondygnacji najwyżej o 25%. */
export function photoHeight(f: PhotoFacade, mh: number, h: number): number {
  if (f.h != null) return f.h;
  if (f.lv == null) return h;
  const kam = f.st === 'kam', lh = f.lh ?? (kam ? 3.6 : 3), need = Math.round((mh + f.lv * lh + .5 + (f.rh ?? (kam ? 2.5 : 0))) * 10) / 10;
  return f.lh != null || Math.abs(h - mh - (need - mh)) > .25 * (need - mh) ? need : h;
}

/** Tynk podwórka: kolor frontu przybrudzony (w stronę szaro-beżowego) i ciemniejszy. */
export const BACK_MIX = .55, BACK_GREY: RGB = [.74, .71, .66];
export function backColor(front: RGB): RGB { return front.map((v, i) => (v * (1 - BACK_MIX) + BACK_GREY[i] * BACK_MIX) * .94) as RGB; }

/** Czy ściana o normalnej (nx, nz) jest frontem (do 60° od kierunku frontu). */
export function isFront(nx: number, nz: number, fn: [number, number]): boolean { return nx * fn[0] + nz * fn[1] > .5; }

/** Kierunek frontu z ujęć: heading kamery [°, od północy zgodnie z zegarem] → normalna ściany na zewnątrz w układzie gry (x wschód, z południe). */
export function frontFromHeadings(hd: number[]): [number, number] {
  let x = 0, z = 0; for (const h of hd) { const a = h * Math.PI / 180; x -= Math.sin(a); z += Math.cos(a); }
  const L = Math.hypot(x, z) || 1; return [Math.round(x / L * 1000) / 1000, Math.round(z / L * 1000) / 1000];
}
