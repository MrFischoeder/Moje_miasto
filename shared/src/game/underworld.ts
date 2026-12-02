// Kariera przestępcza (docs/ZADANIA.md, punkt 27): kontakty z półświatka, respekt i rangi, towar, pobicia.
// Zlecenia: shared/src/game/jobs.ts; pobicie: Simulation.hit (sim.ts).
import { DRUG_ILLEGAL } from './drugs';

export interface NpcContact { id: number; name: string; color: string; /** czym się zajmuje (telefon) */ role: string }
/** Kontakty NPC (identyfikatory ujemne, żeby nie myliły się z graczami). */
export const NPCS: NpcContact[] = [
  { id: -1, name: 'Gruby Rysiek', color: '#f4a261', role: 'paser – auta na zamówienie' },
  { id: -2, name: 'Wąski', color: '#e76f51', role: 'towar na dzielni' },
  { id: -3, name: 'Profesor', color: '#2a9d8f', role: 'większe interesy' },
  { id: -4, name: 'Zbyszek „Hak”', color: '#e9c46a', role: 'windykacja' },
];

/** Rangi wg respektu (próg, nazwa). */
export const RANKS: [number, string][] = [[0, 'Płotka'], [50, 'Chłopak na posyłki'], [150, 'Żołnierz'], [400, 'Zaufany'], [1000, 'Boss dzielnicy']];
export function rankOf(rep: number): { i: number; name: string; next: number | null } {
  let i = 0; for (let k = 0; k < RANKS.length; k++) if (rep >= RANKS[k][0]) i = k;
  return { i, name: RANKS[i][1], next: RANKS[i + 1]?.[0] ?? null };
}

/** Nielegalny towar w plecaku: przepada przy zatrzymaniu (dodatkowa grzywna) i po śmierci. */
export const TOWAR = 'Paczka z towarem';
/** Karabin szturmowy i amunicja do niego (czarny rynek, punkt 28) oraz narkotyki i ich surowce (punkt 40) też są nielegalne. */
export const ILLEGAL = new Set([TOWAR, 'Karabin', 'Naboje 5,56 mm', ...DRUG_ILLEGAL]);
/** dodatkowa grzywna za nielegalny towar przy zatrzymaniu [zł] */
export const TOWAR_FINE = 300;

/** Pobicie (B przy człowieku): zasięg ręki [m], hałas bójki [m], ile ciosów do powalenia, przerwa między zgłoszeniami tej samej bójki [s]. */
export const HIT = { reach: 1.8, noise: 20, knockdown: 3, report: 15 };

/** Respekt za zlecenia i kara za porażkę. */
export const REP = { towar: 12, auto: 15, dlug: 10, nauczka: 14, fail: -10 };
