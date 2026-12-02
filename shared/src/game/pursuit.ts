// Stopniowe ściganie (docs/ZADANIA.md, punkt 26): policja reaguje z opóźnieniem, gwiazdki rosną po jednej,
// kradzione auto trafia do rejestru dopiero po zgłoszeniu, potrącony pieszy wstaje albo zabiera go karetka.

export const PURSUIT = {
  /** świadek dzwoni na policję: pierwsza gwiazdka po tylu s */
  call: 12,
  /** alarm (sklep, napad na kasę): pierwsza gwiazdka po tylu s */
  alarm: 6,
  /** kolejne gwiazdki z jednego przestępstwa dochodzą co tyle s */
  starStep: 10,
  /** kradzież auta: zgłoszenie po tylu s (zaparkowane – właściciel zauważy później; z kierowcą – kierowca dzwoni od razu) */
  stolenParked: 180, stolenDriver: 40,
  /** auto z rejestru skradzionych: patrol rozpoznaje je co tyle s jazdy (gdy gracz nie jest już poszukiwany) */
  spotEvery: 90,
  /** potrącony pieszy wstaje sam poniżej tej prędkości [km/h], po czasie [od, do] s; mocniej – karetka */
  pedUpKmh: 30, pedUp: [5, 12] as const,
  /** karetka: przyjazd po tylu s od potrącenia, postój przy rannym */
  ambulance: 25, ambulanceStay: 12,
};

/** Wariant pojazdu karetki (VEH: Dostawczak). */
export const AMBULANCE_V = 8;
