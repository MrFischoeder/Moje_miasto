// Nabrzeża (mury i pas bruku) z obrysów wody w kaflu: krawędzie z koroną (TileArea.qt, tools/lib/waterBanks.ts),
// normalna w stronę lądu. Wspólne dla rysowania (client tileView) i fizyki (pas bruku jako pomost, world.ts).
import { TILE_SIZE, type TileData } from '../tiles/types';

type XZ = [number, number];
/** wall = mur nabrzeża z brukiem (miasto); inaczej skarpa (brzeg poza zabudową) */
export interface QuaySeg { a: XZ; b: XZ; ta: number; tb: number; n: XZ; wl: number; wall: boolean; /** szerokość lądu za brzegiem na końcach [m] (12 = szeroko; w danych ujemna wartość wyłącza odcinek od tego wierzchołka) */ wa: number; wb: number;
  /** kierunek odsunięcia w głąb lądu na końcach a i b (ścięcie pod kątem z sąsiednim odcinkiem nabrzeża: pasy bruku i opaski
   *  stykają się na narożnikach bez zakładek i szczelin); rzut na n = 1 */
  ma: XZ; mb: XZ }
/** szerokość pasa bruku od muru w głąb lądu [m] */
export const QUAY_W = 6.5; // (03.12.2026: było 5,5 – przykrywa cały spadek terenu przy murze, bez ciemnych trójkątów za brukiem)
/** pas bruku jako blok podniesiony o tyle [m] nad koronę (teren za murem równo z koroną): krawężnik od strony lądu zasłania trawę
 *  równą linią – wcześniej teren i bruk na tej samej wysokości przenikały się po trójkątach siatki terenu (poszarpana krawędź) */
export const QUAY_LIFT = .2;
/** skarpa: szerokość [m] od linii wody do korony – nachylenie najwyżej 45° (szerokość ≥ wysokość), 3–10 m */
export const slopeW = (top: number, wl: number): number => Math.max(3, Math.min(10, top - wl + .4));
/** wysokość skarpy w odległości d [m] od linii brzegu (w głąb lądu): równy spadek od lustra wody do korony */
/** Zasięg pasa nabrzeża (bruk, skarpa) w głąb lądu przy szerokości lądu land [m]: na wąskiej grobli do połowy (z drugiej strony
 *  ten sam pas), żeby nic nie wystawało nad wodę po drugiej stronie. */
export const reach = (want: number, land: number): number => land >= 12 ? want : Math.max(.3, Math.min(want, land / 2 - .05));
export const slopeY = (top: number, wl: number, d: number): number => wl - .4 + (top - wl + .4) * Math.max(0, Math.min(1, (d + .3) / (slopeW(top, wl) + .3)));

const pip = (r: XZ[], x: number, z: number) => { let c = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) { const a = r[i], b = r[j]; if ((a[1] > z) !== (b[1] > z) && x < (b[0] - a[0]) * (z - a[1]) / (b[1] - a[1]) + a[0]) c = !c; } return c; };

export function quaySegments(t: TileData): QuaySeg[] {
  const out: QuaySeg[] = [], x0 = t.x * TILE_SIZE, z0 = t.y * TILE_SIZE, x1 = x0 + TILE_SIZE, z1 = z0 + TILE_SIZE, e = .05;
  const box = (p: XZ, q: XZ) => (Math.abs(p[0] - q[0]) < e && (Math.abs(p[0] - x0) < e || Math.abs(p[0] - x1) < e)) || (Math.abs(p[1] - q[1]) < e && (Math.abs(p[1] - z0) < e || Math.abs(p[1] - z1) < e));
  for (const a of t.a) {
    if (a.k !== 'water' || !a.qt || !a.qk || a.wl == null) continue;
    const rings = [a.o, ...(a.i ?? [])].map(f => { const r: XZ[] = []; for (let i = 0; i < f.length; i += 2) r.push([f[i], f[i + 1]]); return r; });
    const wet = (x: number, z: number) => pip(rings[0], x, z) && !rings.slice(1).some(h => pip(h, x, z));
    rings.forEach((R, ri) => { const q = a.qt![ri], kk = a.qk![ri], qw = a.qw?.[ri]; if (!q || !kk) return;
      // normalne odcinków nabrzeża (null: brak nabrzeża na odcinku)
      const N: (XZ | null)[] = R.map((p, i) => {
        const j = (i + 1) % R.length, r = R[j]; if (!kk[i] || !kk[j] || box(p, r) || (qw && qw[i] < 0)) return null; // ujemna szerokość: za odcinkiem woda
        const dx = r[0] - p[0], dz = r[1] - p[1], L = Math.hypot(dx, dz); if (L < .2) return null;
        let n: XZ = [-dz / L, dx / L]; const m: XZ = [(p[0] + r[0]) / 2, (p[1] + r[1]) / 2]; if (wet(m[0] + n[0] * .5, m[1] + n[1] * .5)) n = [-n[0], -n[1]];
        return n;
      });
      const miter = (n: XZ, o: XZ | null): XZ => {
        if (!o) return n; const sx = n[0] + o[0], sz = n[1] + o[1], L = Math.hypot(sx, sz); if (L < 1e-3) return n;
        const ux = sx / L, uz = sz / L, c = Math.max(.5, ux * n[0] + uz * n[1]); return [ux / c, uz / c];
      };
      for (let i = 0; i < R.length; i++) {
        const n = N[i]; if (!n) continue; const j = (i + 1) % R.length, p = R[i], r = R[j];
        out.push({ a: p, b: r, ta: q[i], tb: q[j], n, wl: a.wl!, wall: kk[i] === 1 || kk[j] === 1, wa: Math.abs(qw?.[i] || 12), wb: Math.abs(qw?.[j] || 12),
          ma: miter(n, N[(i - 1 + R.length) % R.length]), mb: miter(n, N[j]) });
      }
    });
  }
  return out;
}
