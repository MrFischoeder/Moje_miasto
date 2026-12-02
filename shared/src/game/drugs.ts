// Narkotyki (docs/ZADANIA.md, punkt 40, pierwszy etap): uprawa i laboratorium we wnętrzu budynku, sprzedaż na ulicy
// (cena wg dzielnicy i popytu) i hurtem u Wąskiego, ryzyko: zapach (nalot policji) i wybuch laboratorium.
// Produkcja celowo umowna – sprzęt i „surowce” z czarnego rynku, czas, porcje. Stan gracza: PlayerState.labs; wywołania: Simulation.drug (sim.ts).
import { rng } from '../util/rng';

/** Towar: nazwa w plecaku, cena porcji na ulicy w centrum [zł]. */
export const PRODUCTS: Record<string, { price: number }> = {
  Marihuana: { price: 40 },
  Amfetamina: { price: 90 },
};
/** Porcje towaru zajmują w plecaku jedno miejsce na rodzaj (jak paczka). */
export const isDrug = (n: string): boolean => n in PRODUCTS;

export type SiteKind = 'grow' | 'lab';
export interface SiteDef {
  name: string; kit: string; feed: string; product: string;
  /** czas produkcji [s gry], ile porcji */
  time: number; yield: number;
  /** szansa wpadki w każdym oknie RISK.every s pracy */
  risk: number;
}
export const SITES: Record<SiteKind, SiteDef> = {
  grow: { name: 'Uprawa', kit: 'Namiot do uprawy', feed: 'Nasiona konopi', product: 'Marihuana', time: 600, yield: 10, risk: .015 },
  lab: { name: 'Laboratorium', kit: 'Sprzęt laboratoryjny', feed: 'Prekursory', product: 'Amfetamina', time: 300, yield: 12, risk: .025 },
};
/** Nielegalne rzeczy związane z towarem (przepadają przy zatrzymaniu, zob. underworld.ts ILLEGAL). */
export const DRUG_ILLEGAL = [...Object.keys(PRODUCTS), 'Nasiona konopi', 'Prekursory'];

/** Liczby rozgrywki. */
export const DRUG = {
  /** najwięcej miejsc produkcji na gracza, zasięg obsługi miejsca [m] */
  maxSites: 3, reach: 3,
  /** nalot na uprawę: gracz bliżej niż [m] – zatrzymanie na miejscu (gwiazdki) */
  raidNear: 30, raidStars: 2,
  /** wybuch: obrażenia w promieniu [m], hałas [m] */
  boomR: 8, boomDmg: 35, boomNoise: 60,
  /** sprzedaż: przechodzień odmawia z szansą, z tego część dzwoni na policję; policjant bliżej niż [m] – handel na jego oczach */
  refuse: .25, snitch: .5, copR: 20, copStars: 2,
  /** hurt u Wąskiego: część ceny ulicznej z centrum */
  bulk: .5,
};
/** Ryzyko liczone w oknach co every s pracy. */
export const RISK = { every: 30 };
/** Popyt w kwadracie mapy (cell m): spada po każdej sprzedaży, wraca z czasem (na s); cena nie niżej niż min. */
export const DEMAND = { cell: 400, drop: .15, recover: 1 / 600, min: .3 };
/** Mnożnik ceny wg odległości od centrum miasta [m]: śródmieście drożej, obrzeża taniej. */
export const DISTRICT: [number, number][] = [[1500, 1.3], [4000, 1], [Infinity, .8]];

export interface DrugSite {
  id: number; k: SiteKind; x: number; y: number; z: number;
  /** budynek (id planu wnętrza) */
  b: number;
  /** początek produkcji [s gry]; null – miejsce stoi puste (sprzęt jest, czeka na surowiec) */
  t0: number | null;
}

/** Postęp produkcji 0..1 (null – pusto). */
export function progress(s: DrugSite, t: number): number | null {
  return s.t0 == null ? null : Math.min(1, Math.max(0, (t - s.t0) / SITES[s.k].time));
}

/** Mnożnik ceny za dzielnicę (odległość od centrum). */
export function districtMul(d: number): number { for (const [r, m] of DISTRICT) if (d < r) return m; return 1; }

/** Wpadka w oknie ryzyka nr slot (ten sam wynik na każdym serwerze dla tego samego gracza i miejsca). */
export function riskHit(pid: number, s: DrugSite, slot: number): boolean {
  return rng(`drug/${pid}/${s.id}/${s.t0}/${slot}`)() < SITES[s.k].risk;
}

/** Popyt na ulicy: kwadraty mapy, kto już kupił. */
export class StreetMarket {
  private cells = new Map<string, { v: number; t: number }>();
  /** przechodnie, którzy już coś kupili albo odmówili (jeden kontakt na przechodnia) */
  readonly asked = new Set<number>();
  private key(x: number, z: number): string { return `${Math.floor(x / DEMAND.cell)},${Math.floor(z / DEMAND.cell)}`; }
  demand(x: number, z: number, t: number): number {
    const c = this.cells.get(this.key(x, z)); return c ? Math.min(1, c.v + (t - c.t) * DEMAND.recover) : 1;
  }
  sold(x: number, z: number, t: number): void { this.cells.set(this.key(x, z), { v: Math.max(0, this.demand(x, z, t) - DEMAND.drop), t }); }
  /** cena porcji n w punkcie (x, z); centrum miasta (cx, cz) */
  price(n: string, x: number, z: number, t: number, cx: number, cz: number, mul = 1): number {
    const base = PRODUCTS[n]?.price ?? 0;
    return Math.round(base * districtMul(Math.hypot(x - cx, z - cz)) * Math.max(DEMAND.min, this.demand(x, z, t)) * mul);
  }
}
