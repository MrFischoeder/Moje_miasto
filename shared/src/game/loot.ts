// Przedmioty leżące w mieście do podniesienia (docs/ZADANIA.md, punkt 10): serwer rozkłada drobne rzeczy wokół graczy
// (na wolnym gruncie, nie w budynkach ani w wodzie), gracz podnosi je do plecaka (E / przycisk), może je wyrzucić
// (aplikacja „Plecak” w telefonie). Plecak ma ograniczoną pojemność (liczba sztuk, także zakupy w sklepach).
import type { World } from '../world/world';
import { isDrug } from './drugs';

export interface LootItem { id: number; x: number; y: number; z: number; n: string }

/** rodzaje przedmiotów i ich częstość (waga losowania) */
export const LOOT: { n: string; w: number; c: string }[] = [
  { n: 'Portfel', w: 3, c: '#5b3a24' }, { n: 'Klucze', w: 3, c: '#c9c9c9' }, { n: 'Butelka wody', w: 4, c: '#5fb6ff' },
  { n: 'Telefon', w: 1, c: '#222831' }, { n: 'Zapalniczka', w: 3, c: '#ff5a36' }, { n: 'Okulary', w: 2, c: '#2b2b2b' },
  { n: 'Paczka papierosów', w: 2, c: '#e8e2d0' }, { n: 'Zegarek', w: 1, c: '#d4af37' }, { n: 'Słuchawki', w: 1, c: '#f2f2f2' },
  { n: 'Książka', w: 2, c: '#7a2e3a' }, { n: 'Puszka napoju', w: 3, c: '#d62828' }, { n: 'Rękawiczki', w: 2, c: '#3b5b3b' },
];
export const lootColor = (n: string): string => LOOT.find(q => q.n === n)?.c ?? '#999999';
/** pojemność plecaka [sztuk], zasięg podnoszenia [m] */
export const BACKPACK = 12, PICK_R = 1.8;
/** losowe przedmioty rozkładane wokół gracza (na gracza); 0 = wyłączone (02.12.2026: bez „gadżetów” leżących na ulicach) – leżą tylko rzeczy wyrzucone przez graczy */
export const LOOT_SPAWN = 0;
/** Amunicja liczona w nabojach (punkt 28): nie zajmuje miejsc w plecaku jak przedmioty. */
export const isAmmo = (n: string): boolean => n.startsWith('Naboje ');
/** Zajęte miejsca w plecaku: amunicja nie liczy się wcale, porcje narkotyku (punkt 40) – jedno miejsce na rodzaj. */
export const invCount = (inv: Record<string, number> | undefined): number => { let s = 0; for (const [n, v] of Object.entries(inv ?? {})) if (!isAmmo(n)) s += isDrug(n) ? (v > 0 ? 1 : 0) : v; return s; };

export class LootService {
  readonly items = new Map<number, LootItem>();
  private next = 1; private t = 0;
  constructor(private world: World, private perPlayer = LOOT_SPAWN) {}

  /** Co ~2 s: przedmioty w promieniu 20–110 m od każdego pieszego gracza (do perPlayer w pobliżu), dalsze niż 250 m znikają. */
  step(dt: number, players: { x: number; z: number }[]): void {
    this.t += dt; if (this.t < 2) return; this.t = 0;
    for (const [id, q] of this.items) if (!players.some(p => Math.hypot(p.x - q.x, p.z - q.z) < 250)) this.items.delete(id);
    for (const p of players) {
      let near = 0; for (const q of this.items.values()) if (Math.hypot(p.x - q.x, p.z - q.z) < 120) near++;
      for (let k = 0; k < 6 && near < this.perPlayer; k++) {
        const a = Math.random() * Math.PI * 2, d = 20 + Math.random() * 90, x = p.x + Math.cos(a) * d, z = p.z + Math.sin(a) * d;
        if (!this.world.tiles.size || this.world.blocked(x, z) || this.world.water.hit(x, z)) continue;
        const g = this.world.ground(x, z), y = this.world.surfaceAt(x, z, g + .5);
        this.items.set(this.next, { id: this.next, x: Math.round(x * 10) / 10, y: Math.round(y * 100) / 100, z: Math.round(z * 10) / 10, n: pick() }); this.next++; near++;
      }
    }
  }
  /** Najbliższy przedmiot w zasięgu podnoszenia. */
  nearest(x: number, z: number, y: number): LootItem | null {
    let best: LootItem | null = null, bd = PICK_R;
    for (const q of this.items.values()) { const d = Math.hypot(q.x - x, q.z - z); if (d < bd && Math.abs(q.y - y) < 2) { bd = d; best = q; } }
    return best;
  }
  drop(n: string, x: number, y: number, z: number): LootItem { const q = { id: this.next++, x, y, z, n }; this.items.set(q.id, q); return q; }
  /** Przedmioty w promieniu r od punktu (do wysłania graczowi). */
  around(x: number, z: number, r = 150): LootItem[] { const out: LootItem[] = []; for (const q of this.items.values()) if (Math.hypot(q.x - x, q.z - z) < r) out.push(q); return out; }
}

function pick(): string { let s = 0; for (const q of LOOT) s += q.w; let r = Math.random() * s; for (const q of LOOT) { r -= q.w; if (r <= 0) return q.n; } return LOOT[0].n; }
