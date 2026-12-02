// Głód (docs/ZADANIA.md, punkt 11): sytość gracza 0..100 spada z czasem (szybciej w biegu). Przy niskiej sytości
// zdrowie się nie odnawia, a przy zerowej powoli spada (głód nie zabija – zatrzymuje się na HUNGER.floorHp).
// Jedzenie: w lokalach gastronomicznych na miejscu (zakup = posiłek), ze sklepów i znalezione – do plecaka, zjadane
// z telefonu (polecenie 'eat'). Wartości jedzenia: pole `food` towarów w shops.ts i EXTRA niżej.

export const HUNGER = {
  /** sytość pełna */
  max: 100,
  /** spadek sytości [na s] w zwykłym ruchu: od pełnej do zera w 45 min gry */
  drain: 100 / (45 * 60),
  /** mnożnik spadku w biegu */
  runMul: 1.6,
  /** poniżej tej sytości zdrowie się nie odnawia */
  noRegen: 20,
  /** przy zerowej sytości: utrata zdrowia [na s] i dolna granica zdrowia od głodu */
  starveDmg: .25, floorHp: 10,
  /** progi ostrzeżeń (komunikat raz przy przekroczeniu w dół) */
  warn: [30, 10, 0] as const,
};

/** Rodzaje lokali (shops.ts), w których posiłek zjada się na miejscu, zamiast brać do plecaka. */
export const EAT_HERE = new Set(['kawiarnia', 'bar', 'restauracja', 'fast food', 'lodziarnia']);

/** Jedzenie i leki spoza sklepów (przedmioty znalezione w mieście). */
const EXTRA: Record<string, { food?: number; heal?: number }> = { 'Butelka wody': { food: 6 }, 'Puszka napoju': { food: 5 } };
const CONS = new Map<string, { food?: number; heal?: number }>(Object.entries(EXTRA));

/** Rejestr rzeczy do zjedzenia / użycia (wołany przez shops.ts dla towarów z polem food lub heal). */
export function registerConsumable(n: string, v: { food?: number; heal?: number }): void { if (!CONS.has(n)) CONS.set(n, v); }
/** Wartość rzeczy z plecaka: sytość i zdrowie (null = nie do zjedzenia ani użycia). */
export function consumable(n: string): { food?: number; heal?: number } | null { return CONS.get(n) ?? null; }

/** Słownie stan sytości (HUD, telefon). */
export function hungerText(f: number): string { return f >= 70 ? 'syty' : f >= 30 ? 'lekko głodny' : f > 0 ? 'głodny' : 'wygłodzony'; }

/** Zjedzenie / użycie: zmienia sytość i zdrowie gracza, zwraca opis zmian (np. „+20 sytości, +10 zdrowia”). */
export function consume(p: { food?: number; hp: number }, v: { food?: number; heal?: number }): string {
  const got: string[] = [];
  if (v.food) { const before = p.food ?? HUNGER.max; p.food = Math.min(HUNGER.max, before + v.food); if (p.food - before >= .5) got.push(`+${Math.round(p.food - before)} sytości`); }
  if (v.heal && p.hp < 100) { const before = p.hp; p.hp = Math.min(100, p.hp + v.heal); if (p.hp - before >= .5) got.push(`+${Math.round(p.hp - before)} zdrowia`); }
  return got.join(', ');
}
