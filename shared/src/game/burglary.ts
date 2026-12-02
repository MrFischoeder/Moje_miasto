// Włamania, narzędzia i hałas (docs/ZADANIA.md, punkt 25).
// Wyważanie drzwi nie wzywa policji samo z siebie: robi hałas o zasięgu zależnym od sposobu. Policja przyjeżdża tylko wtedy,
// gdy w zasięgu hałasu jest świadek (przechodzień, inny gracz, policjant). Wytrych: cicho, ale trwa i może pęknąć;
// łom: jedno podważenie zamiast kopniaków, ciszej niż kopanie. Sklep z alarmem wzywa policję niezależnie od świadków.

export const TOOLS = { pick: 'Wytrych', crowbar: 'Łom' } as const;

export const BREAKIN = {
  /** zasięg hałasu [m]: kopniak, podważenie łomem, wytrych */
  noise: { kick: 30, crowbar: 16, pick: 4 },
  /** drzwi wewnątrz budynku (nie w fasadzie): ściany tłumią hałas dla słuchaczy na zewnątrz */
  indoorMul: .5,
  /** słuchacz wyżej / niżej o więcej niż tyle [m] nie słyszy (inne piętro, wiadukt) */
  dy: 6,
  /** kopniaków do wyważenia; uderzenia liczą się, jeśli kolejne padną w ciągu `kickGap` s */
  kicks: 3, kickGap: 8,
  /** wytrych: czas otwierania [s], dopuszczalne odejście od drzwi [m], szansa pęknięcia */
  pickTime: 6, pickMove: .8, pickBreak: .15,
  /** gwiazdki za zgłoszone włamanie i dodatkowo, gdy usłyszał policjant */
  stars: 1, policeExtra: 1,
};

export type ListenerKind = 'ped' | 'player' | 'police';
export interface Listener { kind: ListenerKind; id: number; x: number; y: number; z: number }

/** Słuchacze w zasięgu hałasu ze źródła (x, y, z). */
export function witnesses(x: number, y: number, z: number, r: number, list: Iterable<Listener>): Listener[] {
  const out: Listener[] = [];
  for (const q of list) if (Math.abs(q.y - y) <= BREAKIN.dy && Math.hypot(q.x - x, q.z - z) <= r) out.push(q);
  return out;
}

/** Zasięg hałasu danego sposobu otwierania drzwi. */
export function noiseRange(how: keyof typeof BREAKIN.noise, indoor: boolean): number { return BREAKIN.noise[how] * (indoor ? BREAKIN.indoorMul : 1); }

/** Opis świadków dla gracza („przechodzień”, „2 przechodniów i policjant”). */
export function witnessText(ws: Listener[]): string {
  const n = (k: ListenerKind) => ws.filter(w => w.kind === k).length, parts: string[] = [];
  const ped = n('ped'), pl = n('player'), pol = n('police');
  if (ped) parts.push(ped === 1 ? 'przechodzień' : `${ped} przechodniów`);
  if (pl) parts.push(pl === 1 ? 'inny gracz' : `${pl} graczy`);
  if (pol) parts.push(pol === 1 ? 'policjant' : `${pol} policjantów`);
  return parts.join(' i ');
}
