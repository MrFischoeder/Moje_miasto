# Ważne zadania na przyszłość

Lista zapisana na prośbę właściciela projektu (26.11.2026). **Jeszcze nie wykonywać.** Kiedy zaczniemy nowy etap pracy, najpierw przypomnieć te punkty i zapytać, od którego zacząć.

## 30. Osobne aplikacje w telefonie i prawdziwa jazda taksówką (ZROBIONE – 01.12.2026; GPS do wybranego auta czeka na punkt 13)

Zgłoszone 26.11.2026. Ma być jednym z pierwszych punktów przy następnej pracy.

**Gry w telefonie i przewijanie (04.12.2026, zgłoszenie właściciela projektu – ZROBIONE).** Ekran główny telefonu przewija się palcem (wcześniej ikony poniżej krawędzi były nieosiągalne; client/src/phone/phone.css), odświeżenie nie przewija do góry. Nowa aplikacja „Gry” (client/src/phone/games.ts, stałe MINI): Wąż (przesuwanie palcem, przyciski, strzałki), „Gołębie nad Rynkiem” (własna strzelanka w stylu kosmicznej: armatka jedzie za palcem i strzela, fale stada coraz szybsze), kółko i krzyżyk z komputerem (minimaks, poziom łatwy / trudny). Dodane 04.12.2026: „Kamienice” (odbijanka – piłka wybija okna w fasadzie, okna z okiennicą na dwa uderzenia, 4 fasady-poziomy, stałe BREAK) i „Wieżowiec” (opadające segmenty budynku 2–4 pól z oknami, pełne piętro znika, poziomy co 8 pięter, stałe TOWER; stuknięcie obraca, przesunięcie w bok przesuwa, szybki ruch w dół zrzuca). Rekordy w pamięci przeglądarki; gry tylko u klienta, bez wpływu na stan gry. Zostaje: kolejne gry (właściciel projektu wymyśli).

**Mapa osobno.** Aplikacja „Mapa” pokazuje tylko mapę i gracza. Nie pokazuje wszystkiego naraz (auta z giełdy, taksówki itd.). Każda aplikacja trzyma swoje znaczniki u siebie.

**Giełda samochodowa.** Lista ogłoszeń bez znaczników na mapie. Dopiero po wybraniu konkretnego ogłoszenia pokazuje się na mapie to jedno auto. Później prowadzi do niego nawigacja i GPS (punkt 13).

**Taksówka jedzie naprawdę.** Dziś po zamówieniu gracz jest teleportowany. Ma być tak:

- taksówka podjeżdża po gracza;
- gracz wsiada jako pasażer;
- taksówka jedzie ulicami (graf dróg, przepisy jak inne auta) i wysadza gracza w wybranym miejscu, także w drugiej części miasta;
- bez teleportacji: gracz widzi całą podróż.

## 1. Drogi i ścieżki bez ślepych końców (ZROBIONE)

Jak najmniej ślepych uliczek, dróg i ścieżek prowadzących donikąd. Każda droga lub ścieżka powinna:

- **prowadzić do budynku:**
  - ścieżka lub chodnik kończy się drzwiami wejściowymi;
  - droga kończy się wjazdem na podwórko (brama przejazdowa);
- **albo łączyć się z inną drogą lub ścieżką**, tworząc sensowne pętle.

Uwagi z obecnego stanu:

- Po uproszczeniu ścieżek część z nich kończy się na trawie kilka metrów od chodnika. Wcześniej łączyły się ze ścieżką biegnącą wzdłuż ulicy, która została usunięta.
- Na zrzucie z ul. Krupniczej (x -376, z 180) widać wąskie przejście między budynkami, które kończy się ścianą.

## 2. Budynki wchodzące jeden w drugi i kolizje witryn (ZROBIONE – 01.12.2026)

Zrobione: części budynków bez własnej wysokości w obrysie budynku głównego są usuwane (424), a budynki dublujące się wewnątrz większych też (28), w potoku kafli (`tools/lib/overlaps.ts`). Witryny: mieszczą się w całości na wolnej ścianie (przed nimi bez innych budynków, wnętrze za szybą w obrysie własnego budynku); jeśli nie na najlepszej ścianie, to na kolejnej (`client/src/world/shopfronts.ts`).

Na ul. Krupniczej (x -420, z 231) budynki się przenikają, a do tego nakładają się na nie witryny sklepów. Wygląda to źle.

Trzeba to uporządkować:

- budynki nie mogą na siebie nachodzić;
- witryny powstają tylko na wolnej, widocznej ścianie;
- całość ma być logiczna i wizualnie akceptowalna.

## 3. Usunąć wiszące w powietrzu tabliczki (ZROBIONE – 01.12.2026: w lokalnej grze 0 unoszących się napisów przy ul. Krupniczej i na Rynku)

Chodzi o tabliczki miejsc, które nie są używane w grze (np. „STX Next Krupnicza 13”, „Kancelaria Adwokacka…”).

Pętla dodająca je w `client/src/world/signs.ts` została usunięta w commicie `afcac576`. Do zrobienia:

- sprawdzić na serwerze, czy po odświeżeniu (wyczyszczeniu pamięci przeglądarki) już ich nie ma;
- jeśli nadal są, znaleźć inne źródło.

## 4. Kluby i bary w piwnicach (ZROBIONE – 01.12.2026: `shared/src/interiors/plan.ts` (`clubPick`, `Club`) – część kamienic (ok. 40% przy Rynku, 14% do 1,3 km, 5% dalej) ma klub albo bar w piwnicy zamiast mieszkania na parterze od ulicy; wejście z ulicy jak do budynku, nad drzwiami duży neon w kolorze klubu (widoczny z ok. 170 m), za drzwiami podest i schody w dół – w głąb budynku albo wzdłuż frontu z dolnym podestem (płytkie kamienice) – sala w całości pod gruntem, poza klatką schodową; w sali bar z kasą (napad: 2 gwiazdki), lodówka z piwem, półka z alkoholem, konsola DJ, loże, stolik. Kamienice bez wolnego wejścia od ulicy klubu nie dostają)

W gęstej zabudowie, zwłaszcza w Rynku:

- wejście do klubu lub baru wygląda jak zwykłe wejście do budynku, ale z dużym neonem (szyldem świetlnym);
- sam klub jest w podziemiu (piwnicy budynku), żeby nie kolidował ze schodami klatki.

## 5. Sklep na parterze, mieszkania od 1. piętra (ZROBIONE – 01.12.2026: `makePlan` w `shared/src/interiors/plan.ts` – budynek mieszkalny (kamienica, blok, budynek korytarzowy) z witryną sklepu/lokalu z OSM albo ze sklepem z planu nie ma mieszkań na parterze, numeracja lokali od 1. piętra; klatka schodowa nadal od ulicy; w centrum Wrocławia dotyczy 234 z 514 budynków. Przy okazji: za witryną nie nakłada się już mieszkanie na wnętrze sklepu)

Jeśli na parterze kamienicy jest sklep, a wejście do klatki jest obok lub z drugiej strony budynku:

- na parterze nie tworzymy mieszkań;
- mieszkania zaczynają się od 1. piętra.

## 6. Pasy dla pieszych w poprzek jezdni (ZROBIONE – 01.12.2026: kierunek pasów z jezdni przechodzącej przez węzeł; poprawione 1704 przejścia leżące wzdłuż ulicy, pominięte 1768 przejść bez jezdni)

Przejścia dla pieszych często generują się wzdłuż drogi zamiast w poprzek, co wygląda absurdalnie. Zebra ma zawsze przecinać jezdnię prostopadle do jej osi.

## 7. Przepisy ruchu drogowego (ZROBIONE – 01.12.2026: `shared/src/game/trafficRules.ts` – limit wg klasy drogi (100/80/60/50/30/20/15 km/h) widoczny na prędkościomierzu w aucie; fotoradary na co piątym odcinku dróg głównych (mandat 100 zł + 100 zł za każde 10 km/h, do 1500 zł), poza nimi ostrzeżenie; kamery na co drugim skrzyżowaniu ze światłami (mandat 500 zł za przejazd linii zatrzymania na czerwonym); w kradzionym aucie zamiast mandatu gwiazdka; auta NPC już wcześniej jeździły z prędkością drogi i stawały na czerwonym)

- ograniczenia prędkości;
- zatrzymywanie się na czerwonym świetle (i kara za przejazd na czerwonym);
- samochody NPC też przestrzegają tych zasad.

## 8. Realistyczne kolizje (ZROBIONE – 01.12.2026: `shared/src/sim/collide.ts` – obrysy pojazdów (prostokąty), `traffic.ts`, `rules.ts`, `sim.ts`. Potrącenia: auta graczy i NPC, radiowozy, tramwaje, autobusy i pociągi (z rozkładu, odcinkami składu) – obrażenia wg prędkości, przewrócenie na 2,5 s i odrzucenie, komunikat; pieszy NPC leży. Zderzenia: auto gracza z autami (NPC jadące i zaparkowane rozbite i pchnięte wg mas, radiowozy i komunikacja jak ściana), obrażenia przy mocnym uderzeniu; auta NPC zderzają się pod kątem na skrzyżowaniach i z pojazdem gracza; rozbite auta suną, stoją, znikają po 40 s (przy graczu 120 s). Kierowcy NPC: czas reakcji 0,5–1,1 s (pieszy tuż przed maską zostanie potrącony), większy odstęp, zwalniają przed skrętem, na skrzyżowaniu bez świateł i przy pieszych, ustępują autom z boku (bez zakleszczeń), traktują tramwaje i autobusy jako przeszkody. Pomiar przy Rynku: ok. 1 zderzenie NPC na 3 min, płynność ruchu jak wcześniej)

- można zostać potrąconym przez samochód lub tramwaj;
- samochody zderzają się ze sobą;
- kierowcy NPC jeżdżą przez to ostrożniej.

## 9. Płynna jazda samochodów w pobliżu gracza (ZROBIONE – 01.12.2026: `shared/src/traffic/traffic.ts` – auta NPC w promieniu ok. 260 m od gracza: położenie jako średnia punktów trasy w oknie ±6 m (poprzednie dwa i następne dwa odcinki, zawracanie wybierane z wyprzedzeniem), więc zakręty, skrzyżowania i zawracanie to łuki; kierunek ze stycznej z ograniczeniem zwrotności (łuk ok. 3,5 m). Dalej – dawny prosty model. Pomiar przy Rynku: największa zmiana kierunku w jednym kroku 2,96 → 0,08 rad, skok położenia 2,3 → 0,6 m)

- samochody blisko gracza (w zasięgu wzroku) skręcają płynnie po łuku, bez nagłego obrotu o 90°;
- auta daleko (kilkaset metrów, poza zasięgiem wzroku) mogą zachowywać się w uproszczony sposób.

## 10. Ruch postaci i ekwipunek (ZROBIONE – 01.12.2026: skok – spacja / przycisk ⤒ na telefonie, ok. 0,8 m; przedmioty leżące w mieście (12 rodzajów, serwer rozkłada je wokół graczy) do podniesienia – E / przycisk „✋ Podnieś”; plecak 12 rzeczy (także zakupy) – aplikacja „Plecak” w telefonie z wyrzucaniem. Dalej: wartość przedmiotów (lombard), skok przez niskie przeszkody)

- skakanie i podskakiwanie;
- podnoszenie przedmiotów;
- plecak do przechowywania rzeczy.

## 11. Głód (ZROBIONE – 02.12.2026)

Tryb głodu, na razie tylko jako pomysł.

Zrobione (shared/src/game/hunger.ts, rules.ts, sim.ts, shops.ts; HUD i telefon): sytość 0–100 % (pomarańczowy pasek 🍽 obok zdrowia) spada od pełnej do zera w ok. 45 min gry, w biegu 1,6× szybciej. Ostrzeżenia przy 30 %, 10 % i 0 %. Poniżej 20 % zdrowie się nie odnawia, przy 0 % powoli spada (0,25 pkt/s), ale głód nie zabija (zatrzymuje się na 10 zdrowia). Po szpitalu sytość co najmniej 60 %. Jedzenie: w lokalach (restauracja, bar, kawiarnia, fast food, lodziarnia) zamówienie zjada się na miejscu (przycisk „Zamów”, bez miejsca w plecaku); w sklepach (spożywczy, piekarnia, mięsny, monopolowy, apteka) towar trafia do plecaka i zjada się go / używa w telefonie (Plecak: „Zjedz” / „Użyj”, w każdej chwili – także w aucie, tramwaju, windzie). Woda i napoje znalezione w mieście też gaszą głód; przeszukanie lodówki pozwala podjeść. Każdy towar ma wartość sytości (np. bułka 10, kebab 60, schabowy 80). Test: shared/test/rules.test.ts.

Tryb deweloperski (02.12.2026): telefon → Ustawienia → „Deweloper” (tylko gra lokalna i serwer deweloperski, MIASTO_DEV; zwykły serwer odrzuca polecenie): wyłączanie głodu, ustawianie / reset sytości (0, 15, 50, 100 %), wyłączanie policji (przestępstwa bez gwiazdek), ustawianie poziomu poszukiwania 0–5, blokada wygasania gwiazdek, pełne zdrowie, +1000 zł. Dotyczy tylko własnego gracza (polecenie 'dev', sim.ts devSet; test: shared/test/net.test.ts).

Zostaje (do rozważenia): jedzenie we własnym mieszkaniu.

## 12. Czat tylko w telefonie (ZROBIONE)

Usunąć przycisk „Czat” z ekranu gry. Gracze komunikują się w grze przez komunikator w swoim telefonie.

## 13. Nawigacja do wybranych miejsc (ZROBIONE – 01.12.2026)

System punktów nawigacyjnych (waypointów) albo nawigacji, która prowadzi gracza do wybranej lokacji (np. z mapy w telefonie).

## 14. Chodniki na mostach (ZROBIONE – 01.12.2026)

Zrobione: kładki z OSM biegnące równolegle do jezdni mostu zamieniane na chodnik mostu – jeden pomost bez szczeliny (most Krzywoustego nad Widawą: chodnik i pas między jezdniami bez spadku); teren pod pomostem obniżany do 1,5 m pod pomost (2450 punktów), poza 6 m przy końcach. Test przejść: 24 spadki na 3210 przejść (wcześniej 33 na 3747); pozostałe to w większości start testu pod / nad inną konstrukcją. Uwaga: teleport w niewczytany rejon liczy wysokość przed wczytaniem pomostu – postać może trafić do wody pod mostem (dotyczy tylko teleportu).

Dodatkowo: kładka piesza przy x 1185, z -119 – w połowie kładki teren (-4,6 m) jest wyżej niż pomost (-7,2 m), przejście kończy się spadkiem. Test przejść po wszystkich mostach (3747 przejść) pokazuje ok. 30 takich spadków (głównie Mosty Jagiellońskie i kładki).

Przykład: most w ciągu ul. Bolesława Krzywoustego nad Widawą. Po jezdni mostu da się chodzić, ale po zejściu na chodnik postać spada z mostu. Chodniki mostów muszą mieć pomost tak samo jak jezdnia (fizyka i wygląd).

## 15. Bez rowów melioracyjnych (ZROBIONE)

Usunąć z mapy rowy melioracyjne (drobne cieki, ditch/drain). Nie wnoszą wiele do wyglądu, a psują teren.

## 16. Nabrzeża rzek – ważny etap (ZROBIONE W GŁÓWNEJ CZĘŚCI – 01.12.2026)

Uproszczenie nabrzeży (03.12.2026, wskazanie właściciela projektu): brzeg wszystkich rzek z prostych odcinków (Douglas–Peucker 5 m, bez wygładzania w łuki; przy wąskich ciekach dokładniej, gdy powierzchnia zmieniłaby się o ponad 8%), wszędzie jednolity mur z brukiem (bez skarp), teren za murem równo z koroną do 20 m i łagodnie do terenu do 32 m (bez nierównych brył na wyspach i groblach), korona wygładzona w dłuższym oknie (±16 wierzchołków); pas bruku i opaska ścięte pod kątem na narożnikach (shared/src/world/quays.ts ma/mb, rysowanie tileView.ts, fizyka world.ts). Stałe: BANKS w tools/lib/waterBanks.ts. Woda jako jedna całość (03.12.2026, drugie zgłoszenie – nabrzeża przy mostach): wszystkie duże wody kafla (z marginesem z sąsiednich kafli) idą na siatkę 2 m, domknięcie i otwarcie (szczeliny lądu i drzazgi wody do ok. 4 m), wysepki < 400 m² → woda; z siatki jeden obrys uproszczony do prostych odcinków, także przy mostach (pierścienie wody 1403 → 1290); znikły ukośne linie nabrzeża na wodzie (wewnętrzne krawędzie nakładających się obrysów z OSM). Brzeg leżący dokładnie na granicy kafla odsunięty o 0,12 m w głąb kafla (wcześniej brany za linię cięcia – bez muru). Przy mostach oryginalny teren tylko przy końcach (14 m) i pod samym pomostem, obok mostu nabrzeże jak wszędzie; korona najwyżej 5 m nad wodą. Stałe BANKS w tools/lib/waterBanks.ts. Nabrzeża jak klocki (03.12.2026, trzecie zgłoszenie – poszarpany bruk i górki przy mostach): siatka wody 4 m wspólna dla całego świata, obrys po środkach krawędzi komórek (schodki → odcinki 45°), potem scalony w długie proste (Douglas–Peucker 3 m po wierzchołkach siatki) – wierzchołki zawsze na siatce co 2 m, więc odcinki i kafle pasują do siebie same (BANKS.lego, legoDP). Przy mostach bez wyjątków: mur, bruk i równy pas za murem ciągną się pod mostem, dno obniżone także przy końcach mostu (wcześniej surowy teren z LiDAR-u i nasyp nad wodą dawały górki na lądzie i w wodzie); nasyp wjazdu tylko na lądzie poza pasem 20 m nabrzeża; koniec mostu nad wodą lub przy murze na wysokości korony nabrzeża. Równa krawędź bruku (03.12.2026, czwarte zgłoszenie – trawa wchodziła na bruk ząbkami): pola z OSM (trawniki, parki) przycięte do pasa bruku (2168 pól, tools/lib/waterBanks.ts); bruk jako blok 0,2 m nad koroną z krawężnikiem od strony lądu (QUAY_LIFT, fizyka pomostu też wyżej); pas bruku 6,5 m (było 5,5), a teren tuż przy murze tylko 0,5 m pod lustrem wody (było 12 m) – spadek terenu przy murze mieści się pod brukiem, bez ciemnych trójkątów; pod mostami i na wjazdach sam mur z opaską (bez bruku, bez progu w poprzek jezdni). Zostaje: drobne uskoki brzegu na granicy kafla (odsunięcie 0,12 m) i pojedyncze krótkie odcinki muru na styku kafli przy wąskich kanałach; ciemny szew terenu na lądzie przy Osobowickiej (był wcześniej).

Zrobione (`tools/lib/waterBanks.ts`, `shared/src/world/quays.ts`):

- linia brzegu wygładzona: uproszczenie do 2,5 m i uśrednienie, wierzchołek najwyżej 1,5 m od oryginału; bez zmian na granicach kafli i do 15 m od mostów;
- rodzaj brzegu (mur / skarpa) wybierany dla dłuższych odcinków, bez krótkich przeskoków;
- korona wyrównana (mediana ±4, potem średnia ±8 wierzchołków);
- skarpa najwyżej 45° (szerokość ≥ wysokość, 3–10 m), ten sam profil w terenie i w rysowaniu, a pod wodą dalszy równy spadek;
- teren wystający ponad taflę: z 4,1% do 0,9% punktów wody (ochrona dna przy końcach mostów zawężona z 18 do 12 m).

Zostaje: ok. 1% punktów wody z terenem tuż nad taflą (głównie przy mostach).

Styk mostów z lądem (04.12.2026, zrzuty z helikoptera: Mosty Uniwersyteckie, Most Pomorski, kładka Słodowa, Kładka Piaskowa): bruk nabrzeża był ucinany przy moście po wierzchołkach obrysu (skośnie), pod nim odsłaniał się obniżony teren (ciemne kliny) i woda na lądzie, a murek krawędzi nabrzeża biegł w poprzek jezdni. Teraz (`tools/lib/waterBanks.ts`) przy każdym końcu mostu jest pas jezdni (25 m w głąb mostu, 10 m na ląd): w obrysie wody wstawione punkty dokładnie na krawędziach pasa (894), w pasie bez muru i bruku (865 odcinków), bruk dochodzi do krawężnika i przedłuża chodniki mostu; teren na całej szerokości mostu równo z koroną nabrzeża, pod samym końcem pomostu też (przyczółek, bez skośnych trójkątów siatki terenu). Zostaje: wąski kanał wody pod najazdem Mostu Pomorskiego (dane OSM) wygląda jak plamy wody między brukiem; siatka terenu 4 m daje jeszcze drobne skosy obok przyczółka.

Poprawki 01.12.2026 (po zrzutach z telefonu, ul. Księcia Witolda, Cieszyńskiego, most Dmowskiego):

- przyczyna ukośnych „drzazg” w rzece: tafla wody była warstwą płaską bez zapisu głębi, a place, ścieżki i tereny z OSM sięgające do koryta (ułożone na obniżonym dnie) rysowały się na niej; tafla ma teraz własną warstwę z zapisem głębi, rysowaną przed innymi warstwami płaskimi (client/src/world/tiles/tileView.ts);
- bez muru i skarpy na styku dwóch obszarów wody (było 149 odcinków, jest 0) i za odcinkiem z wodą za środkiem;
- pas bruku i skarpa na wąskiej grobli najwyżej do połowy szerokości lądu (TileArea.qw; tak samo podłoże do chodzenia);
- mała woda (< 1500 m²) stykająca się z rzeką to część rzeki (97 miejsc), nie fontanna;
- oś rzeki w obrysie wody nie jest rysowana jako wstęga (166 km); rzeki i kanały bez obrysu w OSM jako pas wody (174 pasy);
- płoty z OSM nie wchodzą do wody (rysowanie i kolizje).
Narzędzie: tryb deweloperski „Lot” (klawisz 4, tylko gra lokalna) – pierwsza osoba bez helikoptera, do oglądania i zrzutów.

Nabrzeża nadal wyglądają źle i są popsute, a rzeki powodują najwięcej błędów na mapie. Uprościć je maksymalnie:

- tylko dwa rodzaje brzegu: **pionowy mur** (woda tuż pod nim) albo **równa skarpa** o nachyleniu najwyżej ok. 45°;
- brzeg wyrównany na całej długości, bez poszarpanych krawędzi, dziur i „babolców”;
- obiekty nad wodą (budynki, restauracje) stoją na właściwej wysokości (patrz punkt 22).

## 17. Wejście do sklepu przez drzwi w witrynie (ZROBIONE – 01.12.2026: drzwi w szybie witryny z ościeżnicą; wnętrze za witryną dostępne tylko przez drzwi – pas szyby nieprzechodni; zakupy u ekspedienta tylko w środku – serwer sprawdza, przycisk zakupu pojawia się dopiero w sklepie; rozmieszczenie witryn wspólne dla klienta i serwera: `shared/src/game/shopfronts.ts`. Uwaga: witryna przesunięta przy kolizji z drzwiami do wnętrza budynku (signs.ts) zostaje wizualnie przesunięta, a strefa wejścia nie – rzadki przypadek)

- W fasadzie każdego sklepu są drzwi, przez które da się wejść do środka.
- Zakupy u kasjera tylko po wejściu do sklepu, nie sprzed witryny.

## 18. Płynność gry (zwłaszcza lot helikopterem na telefonie) (W TOKU – 01.12.2026)

Pomiar na telefonie (01.12.2026, Adreno 830, skala ekranu 3,375, auta 360, piesi 300, gra lokalna): w zwykłym ruchu 88–91 kl./s (klatka 11 ms, procesor 5–7 ms, karta 4–6 ms, minimapa 0,2–0,3 ms). Szarpnięcia (2–8 kl./s przez sekundę) pojawiają się prawie wyłącznie przy doczytywaniu kafli w locie i jeździe: „kafle” 20–120 ms na klatkę, równocześnie skoki czasu karty 230–550 ms (wysyłanie nowych brył). Doczytywanie kafli rozłożone na klatki (ZROBIONE – 01.12.2026): kolejka kroków z limitem 4 ms na klatkę (świat: teren i woda, budynki po 60, witryny, pomosty, wnętrza; grunt; zlecenie brył; składanie), elementy nowego kafla odsłaniane po 3 na klatkę (rozłożenie wysyłania do karty), tabliczki i witryny liczone tylko dla nowego kafla zamiast przebudowy wszystkich (wcześniej każdy nowy kafel usuwał i budował od nowa wszystkie witryny w pobliżu), szybsze okna fizyczne i wyszukiwanie dróg przy witrynach. Najdłuższy pojedynczy krok w teście: 140 ms → ok. 10–30 ms. Do sprawdzenia: ponowny pomiar na telefonie w locie.

Etap 02.12.2026 (ZROBIONE): główna przyczyna szarpnięć w locie – scalanie całej siatki gruntu (ok. 1,3 mln wierzchołków z liczeniem normalnych) przy każdym nowym kawałku terenu: 56–91 ms na raz. Teraz kawałki dokładnego terenu (DEM) są osobnymi bryłami budowanymi porcjami (limit 3 ms na klatkę, najbliższe najpierw, normalne liczone raz przy budowie), a scalana jest tylko reszta (ok. 240 tys. wierzchołków, 3–7 ms, najwyżej co 0,4 s). Ponadto: tabliczki i szyldy budowane porcjami (5 ms na klatkę, najbliższe najpierw), plany wnętrz porcjami (4 ms), wnętrza nie są synchronizowane wysoko w locie (> 25 m), nowe modele NPC najwyżej 3 ms na klatkę. Pomiar w teście (ta sama trasa helikopterem): klatek > 50 ms 39 → 9–12, najgorsza klatka 275 → ok. 160 ms (przeglądarka bez karty graficznej; reszta to głównie wysyłanie brył do karty). Panel P i dziennik L pokazują teraz „najgorszą klatkę” z trzema najdroższymi częściami – do sprawdzenia nowy dziennik z telefonu.

Zrobione: minimapa z tłem w pamięci podręcznej (przerysowanie tylko po przesunięciu o ćwierć widoku) – czas minimapy na klatkę 3,6 → 0,3 ms w teście; wybór rozdzielczości obrazu w menu (2× / 1,5× / 1×, na telefonie domyślnie 1,5×); minimapę można wyłączyć. Dodatkowo (01.12.2026): witryny sklepów z poziomem szczegółów (dalej niż 45 m bez wnętrza, półek i ekspedienta) – ok. 14% mniej wywołań rysowania na Rynku; ustawienie „Zasięg widoczności” (100/70/50%, na telefonie 70%) – promień kafli i mgła, rysowanie kończy się tuż za mgłą (efekt głównie wysoko w locie).

Dalej: (1) pomiar na telefonie (licznik P, dziennik L); (2) kafle: ok. 21 osobnych elementów na kafel, ok. 300 wywołań przy 12–16 kaflach – uproszczona wersja dalekich kafli (scalone bryły, bez okien fizycznych i rekwizytów); (3) auta i piesi NPC: wiele elementów na postać / auto – scalenie lub instancje.

Lot helikopterem jest szarpany, szczególnie na telefonie. Zoptymalizować grę jak najlepiej, a w razie potrzeby zmienić sposób wyświetlania i generowania świata (np. wczytywanie kafli, poziomy szczegółów, rozkład pracy na klatki).

Trop z panelu wydajności (PC, 26.11): minimapa zajmuje 9–12 ms na klatkę, prawie tyle co całe rysowanie (10–18 ms). To pierwsze miejsce do optymalizacji.

## 19. Gładkie, ciągłe drogi i ścieżki (W GŁÓWNEJ CZĘŚCI ZROBIONE – 02.12.2026, w całym mieście)

Zrobione 02.12.2026 – kształty skrzyżowań liczone w potoku (tools/lib/junctionShapes.ts, wołane z simplify-tiles; łatka istniejących kafli: `npx tsx tools/junction-shapes.ts --city wroclaw`), zapisane w `TileJunction.sh` i rysowane w client/src/world/tiles/tileView.ts:

- wielokąt asfaltu skrzyżowania na wylotach wszystkich ulic (także dwujezdniowych i przesuniętych skrzyżowań z odcinkami wewnętrznymi), jezdnie i linie pasów ucięte na jego krawędzi;
- zaokrąglone narożniki (łuk krawężnika 4,5 m, chodnik wzdłuż łuku, asfalt dociągnięty do łuku) tam, gdzie krawężnik jednej ulicy trafia w krawężnik sąsiedniej; chodniki ucinane na łukach i w wielokącie;
- Wrocław: 21 056 skrzyżowań z kształtem z 22 502 (wcześniej 16 419), 65 762 narożników; 572 duże węzły mają tylko narożniki (bez wspólnego asfaltu); pominięte: mosty 29, mniej niż 3 wloty 1180, wylot dalej niż 32 m 233;
- testy: shared/test/junctions.test.ts (skrzyżowanie 4 wlotów, przesunięte z jednokierunkową, bez chodnika, most).

Zostaje: wspólny asfalt dużych węzłów (572), wyloty ścieżek, drobne resztki końców chodników przy niektórych narożnikach, sprawdzenie na telefonie.

Poprawki 02.12.2026 – igły i kliny na chodnikach i skrzyżowaniach (zgłoszenie: „jakby igły się spawnowały, ostre wystające krawędzie w głąb ulicy”). Zasada: dane z mapy nie są brane wprost – kształt po złożeniu jest sprawdzany i poprawiany:
- **Chodnik (tools/lib/sidewalkPolys.ts, `smooth`)**: na obrysie płyty wierzchołek o kącie < 35° (klin chodnika w jezdni albo klin asfaltu w chodniku – pas chodnika jednej ulicy przecina inną pod małym kątem) ścinany tam, gdzie klin ma 1,2 m szerokości (węższy klin – cały); wąskie paski i szczeliny (< 0,8 m z zawróceniem) usuwane; na końcu porządek wielokąta (bez samoprzecięć). Bez nowych bibliotek, ok. 50 s na całe miasto. Wrocław: ścięte 20,6 tys. klinów, usunięte 2,2 tys. pasków / szczelin; ostre wierzchołki (< 20°, ramię > 0,5 m) w środku kafli: 2239 → 6 (pozostałe ok. 950 to cięcia płyty na granicy kafla, niewidoczne).
- **Narożniki skrzyżowań (tools/lib/junctionShapes.ts)**: łuk tylko przy kącie między krawężnikami ≥ 40° (916 pominiętych); promień zależny od kąta – łuk zaczyna się najwyżej 4,5 m od narożnika (wcześniej przy 45° aż 11 m, a przy 25° ponad 20 m – długi trójkąt asfaltu jak igła w trawie); narożnik pomijany, gdy przecięcie krawężników albo końce łuku nie leżą przy jezdni (np. krótki odcinek jezdni przechodzący w deptak, łącznik kończący się przed narożnikiem – 1830 narożników) albo gdy jego asfalt wychodzi poza ulice z chodnikami (11). Wielokąt asfaltu skrzyżowania przycięty do korytarza ulic (jezdnie z chodnikami lub 2 m pobocza), klient rysuje go triangulacją (bywa wklęsły).
- Wynik: 11 009 skrzyżowań z kształtem, 30 661 narożników. Łatka gotowych kafli: `npx tsx tools/junction-shapes.ts --city wroclaw`, potem `npx tsx tools/sidewalk-polys.ts --city wroclaw`. Testy: shared/test/sidewalksBridges.test.ts (igła i szczelina, granica kafla), shared/test/junctions.test.ts (ulica pod kątem 25° i 45°).
- Zostaje: drobne trójkąty asfaltu na krawędzi torowiska przy skrzyżowaniach z tramwajem; tory i podsypka tramwajowa w łukach bywają postrzępione na końcach; chodniki nie są przeszkodą dla aut (tylko wygląd) – gdyby auta zatrzymywały się na krawędziach, to osobna sprawa (kolizje), do zgłoszenia z miejscem.


Uproszczenie sieci ulic pod grę (02.12.2026, `tools/lib/streetSimplify.ts`, w `tools/simplify-tiles.ts` zaraz po scaleniu jezdni dwujezdniowych; test `shared/test/streetSimplify.test.ts`). Mapa z OSM nie jest brana 1:1 – przed budową jezdni, chodników i skrzyżowań sieć jest upraszczana, każdy wierzchołek przesuwa się najwyżej o 5 m: (1) skrzyżowania połączone łącznikiem krótszym niż 12 m (i bliżej niż 10 m) → jedno skrzyżowanie w środku, łącznik znika (508 scaleń); (2) ostry wlot (< 35°) → końcówka bocznej ulicy (niższa klasa) obrócona wokół skrzyżowania do ok. 55°, płynny powrót na przebieg do ~24 m (751 wlotów); (3) ostre załamania jezdni poza węzłami ścięte (1609). Bez zmian: ulice z torami tramwajowymi wzdłuż (2022 ulic), mosty, tunele, bramy, autostrady i ekspresówki, węzły na granicach kafli. Przejścia, sygnalizacja, przystanki i znaki idą za przesuniętą jezdnią. Pomiar (Wrocław): skrzyżowania z kątem < 35° 1119 → 540, pary skrzyżowań bliżej niż 12 m 1257 → 675, ostre załamania 1826 → 1078, narożniki pominięte z powodu ostrego kąta 916 → 693, skrzyżowania z kształtem nawierzchni 11 009 → 11 142. Korki (traffic-jams, 10 min, 17:00): 0 aut stojących > 45 s, 0 zderzeń.
Zostaje: ostre wloty przy ulicach tramwajowych i dwujezdniowych (ok. 540 skrzyżowań) – celowo bez zmian; ewentualnie wyrównanie szerokości wzdłuż ulicy (dziś robi to normalizeRoads tylko dla krótkich odcinków).
Próba 01.12.2026 (wycofana): dokładne ucięcie chodnika na krawędzi przecinającej jezdni dawało przy skośnych skrzyżowaniach nowe „ząbki”. Właściwe rozwiązanie wymaga przebudowy rysowania skrzyżowań:

1. Wielokąt skrzyżowania (asfalt) liczony w potoku z węzłów `jx` (tools/lib/intersections.ts), a jezdnie przycięte do jego krawędzi, więc kawałki nawierzchni nie nachodzą na siebie.
2. Narożniki chodników jako łuki (zaokrąglone krawężniki) między sąsiednimi wlotami skrzyżowania, zamiast urwanych prostokątów.
3. Jednolita wysokość nawierzchni w skrzyżowaniu (bez schodków między kawałkami jezdni o różnej wysokości).

Drogi i chodniki powinny być ładnymi, gładkimi, ciągłymi pasami. Dziś miejscami nakładają się na siebie kawałki nawierzchni (kafle) z ostrymi krawędziami i schodkami (przykład: ul. Świętego Antoniego, x -373, z 91). Do zrobienia: jednolita siatka nawierzchni na łączeniach, zaokrąglone zakręty, bez zachodzących na siebie płatów.

## 20. Płoty posesji pod kątami prostymi (ZROBIONE – 01.12.2026: granice z sąsiadami i z bocznymi ulicami prawie równoległymi do osi działki przyciągnięte do osi; ok. 15% działek celowo nieregularnych; narożniki z kątem prostym 30% → 60%, narożników ogółem 126 tys. → 47 tys.)

Płoty parceli (tools/lib/plots.ts) układają się dziś w przypadkowe wielokąty, przez co działki wyglądają nienaturalnie. Zasada:

- zwykle działka jest prostokątem lub ma kąty proste, wyrównane do ulicy i do domu;
- tylko niewielki odsetek działek może zachować nieregularny kształt (wielokąt, skośne boki), jak w rzeczywistości.

**Przebudowa 04.12.2026 (wg zrzutów z ul. Śniadeckich, Głogowczyka, Cieszkowskiego):** płoty się przenikały, stały w środku chodnika, a między sąsiadami powstawały korytarze z dwóch równoległych płotów. Teraz (tools/lib/plots.ts) kwartał dzielony jest jak na polskim osiedlu: siatka 0,5 m, ulice z rzeczywistymi płytami chodników zablokowane, każda komórka należy do najbliższego domu w układzie jego ulicy (najpierw odległość w bok, potem w tył) – granice boczne to proste prostopadłe do ulicy, tyły płot w płot; działka spójna z domem, sięga do 20 m w bok i 25 m za dom. Granica dwóch działek to jeden wspólny płot, front stoi na zewnętrznej krawędzi chodnika (liczone drugi raz po zbudowaniu płyt chodników, `makePlots(tiles, true)`), brama i furtka na najdłuższym odcinku frontu. Wynik: 41 668 posesji. Zostaje: domy w głębi kwartału ponad 30 m od ulicy (dojazdy usunięte z mapy gry) nadal bez działki; przy domach o różnie skręconych ulicach zdarzają się drobne uskoki granicy.

## 21. Puste bloki, do których da się zajrzeć (ZROBIONE – 01.12.2026: przejścia bramne kończące się wewnątrz budynku dostają ścianę zamykającą sień – wcześniej przez otwór widać było puste wnętrze bryły i niebo; miejsce przy ul. Pomorskiej po wcześniejszych porządkach brył jest zamknięte)

Bloki (np. przy ul. Pomorskiej, x -103, z -551) często renderują się tak, że brakuje części ścian albo stropów: widać przez nie niebo i pustą przestrzeń w środku. To nie jest pojedynczy przypadek. Każdy budynek ma być zamkniętą bryłą (ściany, dach, ściany przy przejazdach bramnych i przewiązkach).

## 22. Restauracja między mostami zapadnięta w ziemi (ZROBIONE – 01.12.2026: budynki, których obrys zahacza o wodę, stoją na najwyższym punkcie brzegu – `World.baseOf`)

Restauracja nad Odrą między mostami (okolice x -80, z -547) jest wkopana w teren, widać tylko dachy. Budynki przy nabrzeżach muszą stać na poziomie terenu po obróbce brzegów (do zrobienia razem z punktem 16).

## 23. Windy i więcej dostępnych budynków (ZROBIONE – 01.12.2026: windy w blokach i budynkach korytarzowych od 5 kondygnacji – szyb na całą szerokość klatki w głębi podestu na każdym piętrze, drzwi mieszkań nie wypadają za szybem; przy drzwiach windy przycisk „🛗 Winda”, E otwiera wybór piętra, serwer przenosi przed windę na wybranym piętrze (piętro wczytywane od razu). Nowe wnętrza: biura, urzędy, uczelnie i szkoły (od 2 kondygnacji) – układ korytarzowy z lokalami „Biuro” (sekretariat, open space, gabinet, aneks, toaleta), hotele – pokoje hotelowe z łazienką. Zamknięte bramy i klatki: jak dotąd ok. 35% zamkniętych drzwi na klucz (domofony – punkt 24). Narzędzie: teleport deweloperski z wysokością (piętro budynku))

- Windy w wysokich budynkach mieszkalnych (bloki, wieżowce).
- Więcej budynków i mieszkań, do których da się wejść, i więcej bram wejściowych, żeby miasto wyglądało realniej.
- Część bram i klatek jest zamknięta.

## 24. Domofony i dialogi (ZROBIONE – 01.12.2026: przy zamkniętych na klucz drzwiach klatki od ulicy lub holu budynku korytarzowego przycisk „📟 Domofon” (B nadal wyważa). E otwiera okienko: wybór numeru mieszkania z tej klatki, potem tekst – „Listonosz, list polecony”, „Kurier, paczka”, „Mamo, to ja!”, „Do sąsiada, nie działa mu domofon”, „Ulotki”. Czy ktoś jest w domu, zależy od pory (w dzień ok. 35%, wieczorem 70%, w nocy 20% – i lokator bywa wściekły); szansa wymówki zależy od tekstu i godziny (listonosz 8–17, kurier 8–21, „mamo” rzadko). Udana wymówka: lokator otwiera drzwi (zamek zostaje, bez poszukiwania); po rozmowie lokal 20 s się nie odzywa. Kod: `shared/src/game/intercom.ts`, `intercomUnits` w `plan.ts`, komenda `intercom`)

- Przy zamkniętej bramie domofon: wybór mieszkania i przycisk.
- Losowo ktoś jest w domu i odbiera.
- Opcje dialogu, np. „listonosz”, „kurier”, „mamo, to ja”. Przy udanej wymówce lokator otwiera i nie trzeba wyważać drzwi.

## 25. Włamania, narzędzia i hałas (ZROBIONE – 02.12.2026: shared/src/game/burglary.ts, Rules.noise, Sim.force/pick; wytrych i łom w ok. 200 sklepach z narzędziami we Wrocławiu; test shared/test/burglary.test.ts)

Zrobione: każdy kopniak robi hałas o zasięgu 30 m (łom 16 m, wytrych 4 m; drzwi wewnątrz budynku – o połowę mniej, słuchacz na innym piętrze nie słyszy). Policję wzywa tylko świadek w zasięgu: przechodzień (ucieka), inny gracz, policjant (+1 gwiazdka). Bez świadków włamanie uchodzi na sucho. Łom (z plecaka): drzwi puszczają po jednym podważeniu. Wytrych (przycisk / klawisz N): 6 s przy drzwiach, odejście przerywa, 15% szans, że pęknie; zamek zostaje cały. Sklep z alarmem wzywa policję zawsze. Zostaje: dźwięk i widoczny zasięg hałasu, świadkowie zgłaszający z opóźnieniem (telefon), sprawdzenie na telefonie.

- Wytrych i narzędzia ułatwiające otwarcie lub wyważenie drzwi.
- Wyważenie drzwi nie wzywa policji automatycznie. Robi hałas o określonym zasięgu.
- Policja jest wzywana tylko wtedy, gdy w zasięgu hałasu są świadkowie (np. gracz nie poczekał, aż przejdą).

## 26. Stopniowe ściganie (kradzieże aut i potrącenia) (ZROBIONE – 02.12.2026: shared/src/game/pursuit.ts, Rules.crime z opóźnieniem, rejestr skradzionych aut, potrąceni w peds.ts, karetka w kliencie; testy w shared/test/rules.test.ts)

Zrobione: gwiazdki przybywają po jednej co 10 s; gdy dzwoni świadek – pierwsza po 12 s, alarm / napad na kasę – po 6 s, policja na miejscu (potrącony policjant, kradzież radiowozu, policjant słyszy włamanie) – od razu. Kradzież auta bez gwiazdek: auto trafia do rejestru skradzionych po zgłoszeniu (z kierowcą po 40 s, zaparkowane po 3 min); jazda zgłoszonym autem – gwiazdka, potem patrol rozpoznaje je co 90 s; kamery i fotoradary na niezgłoszonym kradzionym aucie – mandat idzie do właściciela, po zgłoszeniu – gwiazdka; przerejestrowanie w dziupli usuwa z rejestru. Pieszy potrącony poniżej 30 km/h wstaje po 5–12 s i idzie dalej, mocniej – po 25 s przyjeżdża karetka (biały furgon z czerwonym pasem i niebieskimi światłami), po 12 s zabiera rannego. Zostaje: karetka pojawia się przy rannym zamiast dojeżdżać ulicami; widoczny w HUD stan „zgłoszenie w drodze”; sprawdzenie na telefonie.

- Kradzież samochodu nie oznacza natychmiastowego aresztowania. Po pewnym czasie auto trafia do rejestru skradzionych i policja zaczyna go szukać.
- Potrącenie pieszego nie zawsze jest śmiertelne: pieszy sam wstaje albo przyjeżdża po niego karetka.
- Policja reaguje z opóźnieniem, a poziom poszukiwania rośnie stopniowo.

## 27. Charakter gry: kariera przestępcza (PIERWSZY ETAP ZROBIONY – 02.12.2026: shared/src/game/jobs.ts, shared/src/game/underworld.ts, Simulation.hit, telefon – aplikacja „Zlecenia”; test shared/test/underworld.test.ts)

Gracz nie jest zwykłym kurierem, tylko bandytą. Przykładowe zajęcia: przewożenie narkotyków i innego nielegalnego towaru, pobicia, zlecenia od półświatka. Wymaga przebudowy systemu zleceń i ich klimatu.

Zrobione (pierwszy etap):

- Kontakty z półświatka zamiast spedycji: Gruby Rysiek (paser), Wąski (towar na dzielni), Profesor (większe interesy), Zbyszek „Hak” (windykacja). Piszą z ofertami w Wiadomościach jak dotąd (przyjmij / odrzuć albo „tak” / „nie”).
- Respekt i rangi: Płotka (0), Chłopak na posyłki (50), Żołnierz (150), Zaufany (400), Boss dzielnicy (1000). Za wykonane zlecenie respekt (+10…15), za zawalone −10 (zgubiona paczka, 15 min bez wykonania). Wyższa ranga – nowe rodzaje roboty i wyższe stawki (+25% na rangę). Ranga z paskiem postępu w aplikacji „Zlecenia”; respekt zapisywany na serwerze przy wyjściu z gry.
- Przerzut towaru (Wąski; od rangi Żołnierz także większe transporty Profesora ×2,5): odbiór – „Paczka z towarem” w plecaku, dostawa – zapłata. Zatrzymanie przez policję: towar skonfiskowany i dodatkowa grzywna 300 zł; po śmierci towar przepada; zgubiona paczka = zawalone zlecenie.
- Kradzież auta na zamówienie (Rysiek, od rangi 1): konkretny model z ulicy (wyżej SUV, dostawczak, motocykl, sportowe) podstawiony do dziupli; własne auto ani inny model się nie liczy; dziupla zabiera auto.
- Windykacja (Hak): dłużnik stoi na chodniku przy adresie; dwa ciosy (B) – oddaje. Nauczka (od rangi 1): trzy ciosy.
- Pobicie jako ogólna mechanika: B przy człowieku przed graczem (przycisk „👊 Uderz”) – przechodzień przewraca się i po chwili wstaje, inny gracz traci 12 zdrowia, policjant – od razu 2 gwiazdki. Bójka robi hałas na 20 m: świadkowie dzwonią na policję (punkty 25–26), bez świadków uchodzi na sucho.

Zostaje: fabuła i postacie z historią (punkt 41), produkcja i handel narkotykami (punkt 40), broń i walka (punkt 28), włamania na zlecenie (konkretne mieszkanie, sejf), reakcja ofiar (ucieczka, oddawanie ciosów), animacja ciosu, sprawdzenie na telefonie.

## 28. Walka i strzelanie (rozszerzone 02.12.2026) (ZROBIONE – 02.12.2026: shared/src/game/combat.ts (broń, pocisk jako promień od oka: teren, budynki, płoty, auta do 1,3 m zatrzymują kulę; kapsuła postaci, kucający 1,12 m, głowa ×2) i shared/src/game/fight.ts (strzał gracza na serwerze: magazynek, odstęp strzałów, przeładowanie, rozrzut wg ruchu, kucania i lunety; hałas: przechodnie w zasięgu uciekają, świadek – zgłoszenie z opóźnieniem PURSUIT.call, policja obok – gwiazdka od razu i gracz „groźny”; NPC z bronią: osłona 16 kierunków × 5 odległości, kucając zasłonięty, wstając widzi cel, nie na linii ognia kolegów i nie jeden przy drugim, flankowanie, wychylanie i strzał tylko przy czystym torze, ranny (<35%) wycofuje się, zabity leży 25 s); policja przy groźnym graczu staje 45 m od niego i walczy (pistolety, od ★★★★ karabiny); sklep „broń” (OSM weapons / hunting / military_surplus: pistolet 3200 zł, snajperka 9800 zł, naboje w paczkach), czarny rynek w telefonie (Wąski – pistolet od rangi 1, Profesor – karabin od rangi 2; karabin i 5,56 nielegalne – konfiskata), naboje nie zajmują plecaka; klient: Q broń, R przeładowanie, Z kucanie, prawy przycisk – celowanie / luneta, lewy – strzał, przyciski dotykowe, celownik i amunicja w HUD, broń w ręku i kucanie na modelach, smugi, błysk, huk z opóźnieniem wg odległości; gangsterzy w trybie deweloperskim (telefon → Ustawienia). Testy: shared/test/combat.test.ts (11), tests/e2e/combat.spec.ts. Zostaje: walka wręcz poza ciosem B, strzelanie z auta, granaty, ranni gracze (leżenie zamiast śmierci), zlecenia z gangsterami (punkt 41), rozrzut i odrzut przy serii widoczne w kamerze)

Mechanika walki wręcz i strzelania (broń, trafienia, obrażenia, reakcja NPC i policji). Podstawa dla punktów 25–27 i 40–41. Ma mieć ręce i nogi:

- broń (pistolet, karabin, karabin snajperski z lunetą – zob. punkt 42), amunicja, trafienia liczone na serwerze;
- osłony: gracz kuca za osłoną (murek, auto, róg budynku), wychyla się do strzału, w ukryciu trudniej go trafić;
- przeciwnicy (policja, gangsterzy NPC) nie wchodzą na linię ognia: szukają osłon, ukrywają się, flankują, wycofują się ranni; przechodnie uciekają od strzałów;
- strzały słychać daleko – hałas i świadkowie jak przy włamaniach (punkt 25), policja reaguje stopniowo (punkt 26).

## 29. Wygląd fasad na podstawie zdjęć właściciela projektu (Google Drive) (ZROBIONE – 02.12.2026: wszystkie zdjęcia z folderu przeczytane, 199 budynków – Rynek i blok śródrynkowy, Plac Solny, Ruska, Św. Antoniego, Kazimierza Wielkiego, Włodkowica / pl. Jana Pawła II, Świdnicka, Oławska, Podwale, Plac Kościuszki, Piłsudskiego, Ks. Piotra Skargi, Wzgórze Partyzantów, Psie Pole (Bierutowska, Krzywoustego), Mirków, Zakrzów i Kowale (domy, bloki); materiał (cegła, pole bm) także trafia do kafla; 03.12.2026: dwa bloki z zakolami na Kowalach (Marynarska 15 i 25) z dachem płaskim (lista budynków w shared/src/world/flatRoofs.json; dach ze zdjęcia ma pierwszeństwo), dach budynków w kształcie podkowy / litery L nie przykrywa już dziedzińca (client/src/world/tiles/roofs.ts); dane w shared/src/world/facades.json (kolor ścian i dachu, kondygnacje, rozstaw i wymiary okien, parter, dach okapem do ulicy ev, kierunek frontu fn, zdjęcie źródłowe i opis), logika w shared/src/world/facades.ts; potok kafli zostawia takie budynki osobno i wpisuje parametry (TileBuilding.ph); front kamienicy (szczyt, okna) wg kierunku ze zdjęcia; tył i boki od podwórza w tym samym stylu: tynk przybrudzony i ciemniejszy (backColor), te same okna; wysokość z kondygnacji, gdy OSM podaje wyraźnie inną (np. 9 m przy 5 piętrach). Przełącznik deweloperski „Foto” (pasek przycisków i telefon → Ustawienia) podświetla budynki zrobione wg zdjęć. Zdjęcia zostają na Drive, w repozytorium tylko parametry. Test: shared/test/facades.test.ts)

Zostaje: 13 ujęć pominiętych (rozmazane, kadr z samą zielenią albo kadr niezgodny z dopasowaniem – kamera Street View przesunięta), m.in. 3 na Rynku i 1 w Kowalach (Okulickiego / Marynarska 15) – do ponownego zrobienia ujęcia; ratusz i kościoły mają własne modele, więc z ich zdjęć wzięto tylko kolor; parter wg pola gf (witryny / podcienia) jeszcze nie zmienia modelu; ozdoby szczytów (schodkowy, wolutowy) z szablonu, nie ze zdjęcia.

Zmiana z 01.12.2026: zamiast Mapillary źródłem są zdjęcia, które dostarcza właściciel projektu: własne fotografie i zrzuty ekranu z różnych stron. Leżą w folderze na Google Drive razem z małymi plikami HTML, w których opisane są lokalizacje budynków (np. adres albo dokładne współrzędne). Celem są fasady wyglądające bardziej jak prawdziwe.

Na podstawie zdjęć dobieramy parametry fasady konkretnego budynku (albo stylu okolicy):

- kolor ścian, dachu i stolarki;
- liczba pięter, rozstaw i kształt okien;
- typ dachu, balkony, gzymsy;
- parter: witryny, bramy.

Kroki:

1. Właściciel projektu podaje nazwę lub link folderu na Google Drive. Format pliku HTML ustalamy razem (np. dla każdego budynku: lokalizacja, opcjonalnie adres i opis, odnośniki do zdjęć w tym samym folderze).
2. Claude czyta folder przez połączenie z Google Drive: pliki HTML z lokalizacjami i dołączone zdjęcia.
3. Każdą lokalizację dopasowujemy do budynku w kaflach (obrys z OSM pod współrzędnymi albo adresem).
4. Ze zdjęć odczytujemy parametry fasady i zapisujemy je w danych budynku (plik z nadpisaniami w repozytorium, użyty w potoku kafli), z odnośnikiem do źródła.
5. Gra rysuje budynek wg tych parametrów (kolory, okna, dach, parter). Same zdjęcia nie trafiają do gry ani do repozytorium (zrzuty z cudzych stron mogą być chronione prawem autorskim), tylko odczytane z nich parametry.
6. Nowe zdjęcia w folderze: ponowny odczyt dodaje lub aktualizuje budynki.

## 31. Hierarchia warstw: woda → ulice → budynki (przebudowa potoku kafli) (ZROBIONE – 02.12.2026: „mapa gry” zamiast wiernej kopii OSM, tools/lib/gameMap.ts na początku potoku tools/simplify-tiles.ts: dojazdy (service) tylko do parkingów i stacji paliw (26,8 tys. → 7,8 tys. odcinków), ścieżki tylko w parkach, lasach, na cmentarzach, placach, deptakach i kładkach (79,7 tys. → 14,5 tys.), długość dróg 8509 → 4123 km; jezdnie dwujezdniowe jednej ulicy scalone w jedną drogę w osi z pasem środkowym (pole md, 1031 par, 96 km, np. Legnicka; ruch: liczba pasów w każdą stronę lf, odsunięcie pasów o md/2 – shared/src/traffic/graph.ts laneOff; trawnik z krawężnikiem w osi, pod torowiskiem bez trawnika – tileView.ts); ulica miejska zawsze z chodnikiem 3 m po obu stronach (SW_W w shared/src/tiles/types.ts); budynek wchodzący w chodnik przycięty do korytarza ulicy (2434 budynki, 31 tys. m²), wchodzący aż na jezdnię zostaje, a chodnik tam się zwęża (533); losowe przedmioty na ulicach wyłączone (LOOT_SPAWN = 0). Kafle Wrocławia 24,8 → 20,6 MB. Test: shared/test/gameMap.test.ts; korki na Legnickiej (17:00, 6 min) – 0 aut stojących ponad 45 s)

Uproszczenie ulic (03.12.2026, wskazanie właściciela projektu): na mapie tylko ulice główne i osiedlowe (autostrady, główne, drugo- i trzeciorzędne, osiedlowe, strefy zamieszkania) oraz deptaki i kładki – bez dojazdów, ścieżek, chodników-dróg, rowerowych i schodów (MAIN_ONLY w tools/lib/gameMap.ts); ulice według mapy: wyłączone obracanie ostrych wlotów i ścinanie załamań (STREET_STEPS w tools/lib/streetSimplify.ts), przebieg upraszczany z tolerancją 2 m zamiast 1 m (ROAD_DP w tools/simplify-tiles.ts). Długość dróg 4123 → 2567 km, kafle 20,6 → 18,7 MB. Zostaje: później wrócić do większych ścieżek i chodników (osobny etap); dojazdy do parkingów i stacji paliw na razie brak.

Poprawki po zgłoszeniu (02.12.2026): przejście pod Sukiennicami bez „ściany” w otworze (ściana zamykająca sień tylko, gdy przejście naprawdę kończy się w budynku – tileView.ts); zamknięte drzwi witryny blokują pieszego (wcześniej World.support wpuszczał przez strefę drzwi niezależnie od ich stanu); ruch pieszego w krokach do 0,2 m (w biegu krok 0,45 m przeskakiwał szybę 0,4 m – vehicles.ts WALK_STEP); drzwi witryny rysowane po tej samej stronie co przejście w fasadzie (przy odbitym modelu były po przeciwnej, a po stronie przejścia zostawało „wcięcie” – client/src/world/shopfronts.ts). Próba na 3979 ścianach w 9 kaflach centrum: przejście tylko przez bramy (34) i przez 1 witrynę (prawdopodobnie sklep narożny). Test: shared/test/walls.test.ts.

Zostaje: przejścia dla pieszych z obu dawnych jezdni stoją teraz obok siebie (podwójne pasy); budynki bez dojazdu (usunięte dojazdy pod bloki – auto gracza zostaje na ulicy); scalenie tylko dla par z tą samą nazwą (bez nazwy i ronda – jak w OSM); 32 punkty sklepów i lokali więcej niż przedtem poza obrysem przyciętego budynku (witryna i tak na najbliższej ścianie); płoty posesji bez zmian.


Pomysł właściciela projektu (01.12.2026): każda warstwa dopasowuje się do poprzedniej, zamiast łatać konflikty po fakcie.

1. **Woda najpierw:** linia brzegu, rodzaj brzegu (mur / skarpa), mosty. Obróbka terenu nad wodą zostaje na końcu, bo potrzebuje gotowych dróg i mostów.
2. **Ulice do wody:** jezdnia nie wchodzi do wody poza mostami, drogi wzdłuż nabrzeży w stałej odległości od muru, standardowe szerokości, skrzyżowania jako jedna nawierzchnia, chodniki z zaokrąglonymi narożnikami (punkt 19).
3. **Budynki do ulic:** bryła nie wchodzi na jezdnię ani chodnik (przycięcie), równe pierzeje; na końcu witryny, bramy i płoty (punkt 20).

Zasada: przesunięcia i przycięcia ograniczone do kilku metrów, żeby Wrocław pozostał rozpoznawalny. Po każdym etapie pomiar konfliktów.

Kroki:

1. Pomiar obecnych konfliktów (ZROBIONE – 01.12.2026, narzędzie `npx tsx tools/conflicts.ts`):
   - jezdnie w wodzie poza mostami: 0 km, chodniki w wodzie: 0 km, ścieżki w wodzie: 0,7 km;
   - jezdnie w budynkach: 17,1 km (0,39%), prawie wyłącznie dojazdy (service 15 km – wjazdy do garaży, przez bramy, na podwórka);
   - chodniki w budynkach: 12,1 km (0,34%), głównie przy ulicach osiedlowych (residential 11 km) – chodniki dodane przez grę wchodzą pod fasady;
   - ścieżki w budynkach (bez bram): 7,5 km;
   - budynki dotknięte przez jezdnię lub chodnik: 2084; budynki z obrysem wchodzącym w wodę: 47.
   Wniosek: woda i drogi są już zgodne; główny konflikt to budynki i chodniki (krok 3: budynki do ulic, chodnik węższy albo przycięty przy fasadzie).
   - Chodniki przy fasadach (ZROBIONE – 01.12.2026, `tools/lib/sidewalks.ts`): chodnik węższy, gdy fasada stoi bliżej niż 2,5 m od jezdni (304 strony ulic), albo bez chodnika, gdy bliżej niż 1 m (147); chodniki w budynkach 12,1 → 5,1 km, budynki z konfliktem 2084 → 1790. Szerokość zmienna wzdłuż ulicy (ZROBIONE – 01.12.2026, swV): pomiar co 1 m, płynne przejścia; chodniki w budynkach 5,1 → 0,0 km, budynki z konfliktem 1790 → 1244. Dojazdy (ZROBIONE – 01.12.2026, `tools/lib/driveways.ts`): wiaty i zadaszenia (roof / carport, 111) jako daszki – bloki grubości ≥ 1 m (nigdy cienka płyta), pod które da się wjechać; ślepe końcówki jezdni w budynkach przycięte do ściany (19). Jezdnie w budynkach 17,0 → 14,8 km, ścieżki 7,5 → 5,9 km, budynki z konfliktem 1244 → 1213.
   Zostaje: jezdnie przy ścianach (pomiar łapie krawędź jezdni muskającą budynek), przejazdy na wylot przez handel i usługi (drive-through, rampy), 45 budynków z obrysem w wodzie; 29 części budynków typu wiata (building:part) bez zmian.
2. Zmiana kolejności potoku.
3. Reguły dopasowania kolejnych warstw.

## 32. Woda pod mostami (przerwy w obrysie rzeki) (ZROBIONE – 01.12.2026: tools/lib/waterBanks.ts – przyczyną były wąskie pasy lądu między dwoma obrysami wody z OSM (np. ok. 3 m ukośnie przez Odrę pod mostem przy Galla Anonima): woda kafla jako raster 1 m, ląd do ok. 6 m szerokości z wodą po obu stronach (bez budynków) wypełniany pasami wody z zakładką 0,75 m – tafla, obniżone dno, bez brzegów na styku z wodą; w mieście 18 429 m²)

Zgłoszone 01.12.2026 (ul. Galla Anonima, x ok. 1890, z ok. −2314): pod mostem z wody wystaje ukośny pas terenu. Prawdopodobna przyczyna: w OSM obrys rzeki ma pod mostem przerwę, a model terenu (LiDAR) w tym miejscu ma wysokość pomostu; potok obniża teren tylko do 1,5 m pod pomost, więc zostaje ponad taflą.

- wykryć przerwy w obrysie wody pod mostami (po obu stronach mostu, wzdłuż biegu rzeki, jest woda);
- dorobić tam taflę wody (wielokąt wody łączący oba brzegi przerwy) i obniżyć teren do dna jak w reszcie koryta;
- sprawdzić w trybie „Lot” przy kilku mostach na Odrze.

## 33. Drzewa za blisko budynków i w budynkach (ZROBIONE – 01.12.2026: client/src/world/tiles/props.ts – przed posadzeniem drzewa pomiar wolnego miejsca wokół pnia (8 kierunków, pierścienie co 0,8 m do 5,6 m); korona pomniejszana do wolnego miejsca z zapasem 0,4 m, przy samej ścianie drzewa nie ma. Cztery kafle przy Rynku: korony w budynkach 40 ze 189 → 0 ze 153. Pojedyncze drzewa z OSM nie są rysowane – dotyczy drzew w parkach i szpalerów przy ulicach)

Zgłoszone 01.12.2026 (ul. Szewska, x ok. 226, z ok. −160 i x ok. 253, z ok. −260): drzewa pojawiają się tuż przy ścianach, a czasem korona albo pień wchodzi w budynek.

- przy rozmieszczaniu drzew sprawdzać odległość pnia od obrysów budynków z uwzględnieniem promienia korony (korona nie może wchodzić w ścianę);
- dotyczy drzew losowanych i drzew z OSM (pojedyncze drzewa z OSM przesunąć od ściany albo pominąć);
- sprawdzić w trybie „Lot” na kilku ulicach Starego Miasta.

## 34. Drzwi do sklepów: otwieranie, zamknięte sklepy, włamania i alarmy (ZROBIONE – 01.12.2026: drzwi w witrynie mają stan jak drzwi w budynkach (id „sklep/<id>”, synchronizacja z serwera); zamknięte blokują wejście (world.blocked), E otwiera i zamyka; poza godzinami otwarcia drzwi zatrzaśnięte – B: 3 kopniaki wyważają; ok. 60% sklepów ma alarm: wyważenie = 2 gwiazdki („włączył się alarm”), bez alarmu 1 gwiazdka; w grze szklane skrzydło w ramie otwierane do środka, podpowiedź z godzinami otwarcia)

Zgłoszone 01.12.2026:

- wejście do sklepu tylko przez drzwi, które trzeba otworzyć (jak drzwi w budynkach), zamiast wchodzenia przez witrynę;
- sklep zamknięty (poza godzinami otwarcia): drzwi zatrzaśnięte, nie da się ich otworzyć – tylko włamanie (wyważenie);
- część sklepów ma alarm: włamanie od razu wzywa policję (gwiazdki), bez alarmu – jak włamanie do mieszkania;
- powiązane z punktami 17 (drzwi w witrynie) i 25 (włamania, narzędzia, hałas).

## 35. Mniej przycisków na ekranie telefonu (ZROBIONE – 01.12.2026: na telefonie na ekranie tylko ikona smartfona (z licznikiem wiadomości); tryby i menu w telefonie: aplikacja „Ustawienia” (koło zębate) – Pieszo, Samochód, Helikopter, Lot (gra lokalna), Kamera (w aucie i helikopterze), Prześwietlanie, „Wszystkie ustawienia” (pełne menu gry); wybór trybu zamyka telefon. Na komputerze przyciski i klawisze bez zmian, aplikacja „Ustawienia” działa tak samo)

Zgłoszone 01.12.2026: na telefonie przyciski zasłaniają za dużo ekranu.

- przyciski trybów (Pieszo, Auto, Heli, Lot) i „Prześwietl” chowane w rozwijanym menu: widoczne dopiero po stuknięciu przycisku menu, wybór trybu zamyka menu;
- przycisk telefonu jako ikona telefonu komórkowego (bez napisu „Telefon”), z licznikiem nieprzeczytanych wiadomości;
- na ekranie zostają tylko: joystick, przyciski akcji zależne od trybu (skok, góra/dół, wejdź, wyważ), ikona telefonu i przycisk menu;
- na komputerze bez zmian albo podobnie (do ustalenia).

## 36. Kabina windy jeździ naprawdę (ZROBIONE – 02.12.2026: kabina w szybie (podłoga i strop o widocznej grubości, ściany jak laminat drewnopodobny, lampa) jeździ 1,5 m/s; stan kabiny trzyma serwer (`Interiors.lifts`, `Simulation.stepLifts`), gra dostaje zmiany jak stan drzwi i przewiduje ruch między korektami. Na podeście: „🛗 Wezwij windę (jest: 3)” – kabina przyjeżdża, rozsuwa drzwi kabiny i szybu (otwarte 6 s); „🛗 Winda · wsiądź” – wybór piętra, gracz wchodzi do kabiny i jedzie razem z nią, piętra wczytują się w trakcie jazdy; wyjście: krok naprzód, E albo „🚪 Wyjdź” w okienku (przy zamkniętej, stojącej kabinie drzwi się otwierają). Szyb bez stropów między piętrami, od strony podestu ściana szybu z ościeżnicą. Winda ma pierwszeństwo przed drzwiami mieszkań obok. Sprawdzone w grze o 13:00 – Kotlarska 24: parter → 3. piętro, wezwanie z 2. piętra)

Zgłoszone 02.12.2026. Dziś wybór piętra przenosi gracza (teleport) przed windę na wybranym piętrze. Ma być:

- kabina jako bryła w szybie (ściany, podłoga i strop o widocznej grubości), drzwi kabiny i drzwi szybu na każdym piętrze otwierane, gdy kabina stoi na tym piętrze;
- gracz wchodzi do kabiny, wybiera piętro, kabina jedzie w górę lub w dół ok. 1–1,5 m/s, a gracz jedzie razem z nią (serwer przesuwa kabinę i postać);
- wezwanie windy z piętra, na którym jej nie ma (przycisk przy drzwiach) – kabina przyjeżdża;
- kolejne piętra wczytywane w trakcie jazdy (dziś wczytywane jest tylko docelowe).

Ocena (02.12.2026): średnio trudne – większość to „ruchoma podłoga” po stronie serwera i stan kabiny synchronizowany jak drzwi; trudniejsze jest wczytywanie pięter w trakcie jazdy i rysowanie kabiny w szybie.

## 37. Wsiadanie do komunikacji miejskiej z przycisku (także na telefonie) (ZROBIONE – 02.12.2026: przy tramwaju lub autobusie stojącym na przystanku przycisk „🚋 Wsiądź: Tramwaj 3 → Księże Małe” (🚌 autobus), podpowiedź z ceną biletu; w trakcie jazdy przycisk „🔔 Wysiądź na następnym: <przystanek>” – zatrzymanie na żądanie, serwer wysadza gracza obok pojazdu na tym przystanku (`p.rideOff`); na przystanku „Wysiądź” od razu; w pasku u góry linia, kierunek i następny przystanek; widok z okna pojazdu. Przy okazji: `setTime(…, 0)` naprawdę zatrzymuje zegar gry (wcześniej skala 0 zamieniała się na 1). Sprawdzone w grze o 13:00 – tramwaj 3 z pl. Zgody do Na Niskich Łąkach)

Zgłoszone 02.12.2026. Serwer już umie wsadzić gracza do tramwaju lub autobusu stojącego na przystanku (E obok pojazdu, opłata za bilet, wysiadanie na kolejnym przystanku), ale gra tego nie pokazuje: przy pojeździe na przystanku nie ma przycisku „Wsiądź”, więc na telefonie nie da się wsiąść wcale, a na komputerze trzeba wiedzieć o klawiszu E. Do zrobienia:

- przycisk „🚋 Wsiądź do tramwaju 33” / „🚌 Wsiądź do autobusu 145” przy stojącym na przystanku pojeździe (linia i kierunek), podpowiedź z ceną biletu;
- w trakcie jazdy: następny przystanek, przycisk „Wysiądź na następnym” (kierowca zatrzyma się i otworzy drzwi), widok z wnętrza lub zza pojazdu;
- sprawdzić w grze na telefonie i komputerze o 13:00.

Ocena (02.12.2026): łatwe – głównie interfejs, logika jest w `sim.board` / `sim.alight` i `TransitSystem.boardable`.

## 38. Przeskakiwanie przez płoty (ZROBIONE – 02.12.2026: przy płocie posesji, na który pieszy patrzy (do 1,2 m, do ok. 55° od prostopadłej), przycisk „🤸 Przeskocz płot” (E, dotyk; spacja przy płocie działa tak samo) – postać wybija się, przechodzi ok. 0,3 m nad płotem (sztachety 1,25 m, pręty 1,5 m, siatka 1,52 m, mur 1,55 m) i ląduje 0,9 m za nim, całość ok. 0,7 s; poza ręce do przodu, nogi podkulone. Przeskok tylko gdy za płotem jest wolne miejsce (bez budynku, wody, drugiego płotu). Liczy to wspólny krok pieszego (shared/src/sim/vehicles.ts vaultStep, World.fenceAhead), więc działa sieciowo z przewidywaniem ruchu; migawka przenosi stan skoku pieszego (protokół v5). Test: shared/test/vault.test.ts; sprawdzone w grze o 13:00 – sztachety przy x 2603 z 2301)

Zostaje: przeskakiwanie innych niskich przeszkód (barierki, murki bez danych o płocie).

## 39. Korki na ulicach – auta NPC blokują się (ZROBIONE – 02.12.2026: shared/src/traffic/traffic.ts – omijanie przeszkód, stłuczki, `JAM`; shared/src/traffic/graph.ts – naprawa ślepych końców; pomiar tools/traffic-jams.ts; test shared/test/trafficJam.test.ts)

Przyczyny korków znalezione pomiarem (10 min ruchu, auta stojące ponad 45 s, czyli dłużej niż czerwone światło):

1. Ślepe końce w grafie dróg – główna przyczyna. 31 z 6925 odcinków w centrum kończyło się bez wyjazdu (rozjechane węzły – dalsza jezdnia metr obok – albo koniec jednokierunkowej, np. Rzeźnicza). Auta stawały tam na zawsze, a za nimi rosła kolejka. Teraz łącznik do najbliższego węzła z wyjazdem w podobnym kierunku (do 25 m); odcinki prowadzące tylko w ślepy koniec są oznaczone jako pułapki – auta w nie nie skręcają i się na nich nie pojawiają.
2. Przeszkoda w poprzek pasa (rozbite auto, auto gracza): kolejka stała, aż przeszkoda zniknęła (do 2 min). Teraz po 2,5 s kierowca omija ją bokiem – sąsiednim pasem albo pasem przeciwnym, gdy z naprzeciwka nic nie jedzie (auta z naprzeciwka ustępują), i wraca na swój pas. W ostateczności wrak blokujący ruch ponad 30 s jest odholowany, a auto stojące w zatorze ponad 60 s znika – oba tylko wtedy, gdy gracz jest dalej niż 45 m.
3. Stłuczki: zderzenie dwóch aut NPC poniżej ok. 22 km/h nie robi już wraku – auta stają na chwilę i się rozjeżdżają (wcześniej wrak od ok. 11 km/h i wzajemne blokowanie po stłuczce).

Pomiar przed → po (auta stojące ponad 45 s / najdłuższy postój):

- ul. Kazimierza Wielkiego (x -358, z 13), 8:00: 19 aut, średnio 8 w zatorze, 487 s → 1 auto, 49 s; z wrakiem co minutę: 23 auta, 486 s → 0, 38 s;
- ul. Kazimierza Wielkiego (x 150, z 282), 17:00, z wrakiem co minutę: 10 aut, 154 s → 0, 33 s;
- ul. św. Mikołaja (x -334, z -147), 13:00, z wrakiem: 4 auta, 393 s → 0, 31 s.

Usuwanie aut i holowanie w tych pomiarach nie było potrzebne ani razu. Szerokości jezdni nie zmieniałem – nie były przyczyną. Zostaje: sprawdzenie w grze na żywo (auto gracza w poprzek ulicy), zderzenia aut NPC na skrzyżowaniach z drogami dojazdowymi (kilka na 10 min w godzinach szczytu, bez korków).

## 40. Narkotyki: produkcja, przemyt i handel (PIERWSZY ETAP ZROBIONY – 02.12.2026: shared/src/game/drugs.ts, Simulation.drug / stepDrugs w sim.ts, polecenie `drug` w Room, aplikacja Towar w telefonie i klawisz H. Sprzęt i surowce na czarnym rynku: namiot do uprawy i nasiona u Wąskiego (od początku), sprzęt laboratoryjny i prekursory u Profesora (od rangi Żołnierz). Uprawa i laboratorium tylko w budynku (mieszkanie, klatka, piwnica), najwyżej 3 miejsca: marihuana 10 porcji w 10 min, amfetamina 12 porcji w 5 min, potem dosypanie surowca i od nowa. Ryzyko co 30 s pracy (z ziarnem): uprawa 1,5% – zapach, nalot policji (gracz w promieniu 30 m: 2 gwiazdki), laboratorium 2,5% – wybuch (35 obrażeń do 8 m, hałas – świadkowie dzwonią), w sumie ok. 1/4 partii przepada. Sprzedaż H przechodniowi przed sobą: cena porcji 40 / 90 zł × dzielnica (śródmieście do 1,5 km ×1,3, obrzeża za 4 km ×0,8) × popyt w kwadracie 400 m (−15% po każdej sprzedaży, wraca w 10 min, nie niżej niż 30%); co czwarty odmawia, połowa z nich dzwoni na policję; policjant w promieniu 20 m albo sprzedaż policjantowi – 2 gwiazdki; każdy przechodzień tylko raz. Hurt u Wąskiego przez telefon za 50% ceny. Towar, nasiona i prekursory przepadają przy zatrzymaniu i śmierci; porcje zajmują jedno miejsce w plecaku na rodzaj. Test: shared/test/drugs.test.ts, tests/e2e/drugs.spec.ts)

- Uprawy (marihuana – hodowla w mieszkaniu, piwnicy, szklarni) i laboratoria (metamfetamina, amfetamina i inne substancje popularne obecnie na rynku): zakup lub zajęcie lokalu, wyposażenie, surowce, czas produkcji, ryzyko (zapach, wybuch, nalot policji).
- Przemyt i dystrybucja: przewóz towaru autem, ukrywanie przed kontrolą, dilerzy na ulicach, ceny zależne od dzielnicy, popytu i konkurencji.
- Rozwój: większe laboratoria, ludzie do pracy, pranie pieniędzy.
- Zostaje: przemyt autem i kontrole (ukrywanie towaru), dilerzy NPC pracujący dla gracza, konkurencja gangów (punkt 41), zakup / wynajem lokalu, większe laboratoria, pranie pieniędzy, inne substancje; uprawy i laboratoria nie przetrwają wyjścia z gry (zapis tylko pieniędzy i respektu); sprzęt nie ma jeszcze modelu w świecie (widać go tylko w telefonie i na przycisku); sprawdzenie na telefonie i z kilkoma graczami.

## 41. Gangi, walka o wpływy i fabuła (do zrobienia – zgłoszone 02.12.2026)

- Gangi NPC z różnych dzielnic Wrocławia, każdy ze swoim terenem i rynkiem.
- Wejście na cudzy rynek wywołuje odpowiedź: groźby, napady na dilerów i laboratoria, strzelaniny (punkt 28).
- Przejmowanie terenów i obrona swoich; mapa wpływów w telefonie.
- Fabuła prowadząca gracza: postacie, zlecenia, kolejne rozdziały od drobnego przestępcy do szefa (zob. punkt 27).

## 42. Wejścia na dachy wysokich budynków (do zrobienia – zgłoszone 02.12.2026)

W wysokich biurowcach (i innych wysokich budynkach) wyjście na dach: klatka schodowa lub winda do ostatniego piętra, drzwi na dach (maszynownia / wyjście na dach już są w modelach dachów), płaski dach z attyką, po którym da się chodzić – miejsce m.in. do strzelania z karabinu snajperskiego (punkt 28).

## 43. Chodniki, torowiska, kładki i wiadukty na całej mapie (ZROBIONE – 02.12.2026, zgłoszone 02.12.2026: chodniki jak wystające, nachodzące na siebie płytki z klinami – np. Ruska / Białoskórnicza; torowiska tramwajowe, które się nie łączą; kładka nad al. Jana III Sobieskiego przy Psim Polu jako pasek na jezdni; wiadukty z dziurami)

- **Chodniki jako jedna płyta** (tools/lib/sidewalkPolys.ts, pole kafla `swp`): zamiast osobnych pasów wzdłuż każdej ulicy (nakładały się, wchodziły na jezdnie i torowiska, kończyły się klinami) wielokąt na kafel: suma pasów chodnika i chodników w łukach narożników minus jezdnie, nawierzchnie skrzyżowań z zaokrąglonymi narożnikami i torowiska; bez okruchów. W grze jedna bryła o wysokości krawężnika z krawężnikiem po obrysie (client/src/world/tiles/tileView.ts). Na mostach chodnik jak dotąd wzdłuż jezdni. Wrocław: 1607 kafli, 45 tys. wielokątów, 8,8 km² chodników.
- **Torowiska tramwajowe jako jedna płyta** (pole `tbp`): podsypka wszystkich torów razem, szersza o tyle, że tory w parze nie mają szpary, a rozjazdy nie nachodzą na siebie; szyny bez zmian na wierzchu.
- **Prześwit pod mostami** (tools/lib/bridgeProfiles.ts): pomost liczony był liniowo między końcami, a teren pod mostem leżał prawie na jego wysokości – droga lub tory pod wiaduktem przechodziły przez pomost, kładka leżała na jezdni. Teraz nad drogą wierzch pomostu ≥ 5,9 m, nad torami ≥ 6,8 m nad nimi: kładki wznoszą się (krótkie stromo, jak schody), mosty drogowe i kolejowe tylko łagodnie (do 10 % / 3,5 %), resztę daje obniżenie drogi lub torów pod spodem (zjazd 7 % / 2,5 %, bez ruszania końców mostów i innych dróg). Profil w `bw` po wysokościach końców (shared/src/world/bridges.ts deckY – ten sam u klienta i na serwerze), obniżenia w kaflach terenu; znacznik `.mosty` chroni przed podwójnym obniżeniem. Wrocław: pomost podniesiony w 261 ciągach mostów, 583 obniżenia w 141 kaflach terenu.
- **Pomost jako bryła**: boki i spód na grubość 1 m, podpory co ok. 25 m tam, gdzie pomost wisi wyżej nad gruntem (nie na jezdni ani torach pod spodem).
- Przeliczenie w gotowych kaflach: `npx tsx tools/sidewalk-polys.ts`, `npx tsx tools/bridge-profiles.ts`; pełny potok robi to w tools/simplify-tiles.ts. Test: shared/test/sidewalksBridges.test.ts. Sprawdzone na zrzutach o 13:00: Ruska / Białoskórnicza, kładka nad Sobieskiego (x 5410, z −4222), Estakada Gądowianka, Strzegomska nad torami, Kosmonautów nad Szczecińską, Trasa Powstańców Wielkopolskich; ruch aut na podniesionym wiadukcie i pod nim bez korków (tools/traffic-jams.ts).
- Zostaje: kładki z prawdziwymi schodami (stopnie) zamiast stromej pochylni; teren przy obniżeniach na siatce 4 m bywa kanciasty; sprawdzenie na telefonie.
