// Domofon (docs/ZADANIA.md, punkt 24): przy zamkniętych drzwiach klatki gracz dzwoni do wybranego mieszkania i mówi, kim jest.
// Czy ktoś jest w domu, zależy od pory dnia; czy wymówka zadziała – od tekstu i godziny. Powodzenie: lokator otwiera drzwi.

/** teksty do wyboru: [tekst gracza, szansa powodzenia wg godziny] */
export const INTERCOM_LINES: { text: string; chance: (h: number) => number; fail: string[] }[] = [
  { text: 'Listonosz, list polecony', chance: h => h >= 8 && h < 17 ? .8 : .15, fail: ['O tej porze? Proszę przyjść jutro.', 'Nic nie czekam. Do widzenia.'] },
  { text: 'Kurier, paczka', chance: h => h >= 8 && h < 21 ? .7 : .2, fail: ['Ja nic nie zamawiałem.', 'Proszę zostawić w paczkomacie.'] },
  { text: 'Mamo, to ja!', chance: () => .15, fail: ['Jaka mama?! Policję wezwę!', 'Pomyłka, tu nie ma żadnych dzieci.', 'Synku? Przecież ja nie mam dzieci!'] },
  { text: 'Do sąsiada, nie działa mu domofon', chance: () => .45, fail: ['Niech pan dzwoni do sąsiada.', 'Nie wpuszczam obcych.'] },
  { text: 'Ulotki', chance: h => h >= 9 && h < 18 ? .35 : .1, fail: ['Nie ma mowy, zaśmiecacie klatkę!', 'Spadaj pan z tymi ulotkami.'] },
];

/** Szansa, że ktoś jest w domu i odbierze domofon o godzinie h (0..24). */
export function answerChance(h: number): number {
  if (h < 6) return .2;          // noc: mało kto odbiera
  if (h < 8) return .55;         // rano przed wyjściem
  if (h < 16) return .35;        // ludzie w pracy
  if (h < 22) return .7;         // wieczór
  return .4;
}

/** Odpowiedź lokatora: odbiera? otwiera? (r1, r2: losowe liczby z [0, 1)). */
export function intercomAnswer(h: number, line: number, r1: number, r2: number): { answered: boolean; opens: boolean; reply: string } {
  const L = INTERCOM_LINES[line] ?? INTERCOM_LINES[0];
  if (r1 >= answerChance(h)) return { answered: false, opens: false, reply: 'Nikt nie odbiera.' };
  const angry = h < 6 && r2 < .5;
  if (angry) return { answered: true, opens: false, reply: 'Jest środek nocy! Zaraz dzwonię na policję!' };
  if (r2 < L.chance(h)) return { answered: true, opens: true, reply: 'Proszę. *bzzz*' };
  return { answered: true, opens: false, reply: L.fail[Math.floor(r2 * 997) % L.fail.length] };
}
