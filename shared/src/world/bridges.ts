// Wysokość pomostu mostu: interpolacja terenu między końcami całego ciągu mostu.
// Ciąg nad drogą / torami na gruncie ma po bw[8] profil [s, h, s, h, ...] (tools/lib/bridgeProfiles.ts): pomost wznosi się
// nad przeszkodę i schodzi do końców (kładka nad ulicą, wiadukt); między punktami liniowo.
export function deckY(bw: number[] | undefined, localArc: number, ground: (x: number, z: number) => number): number {
  if (!bw) return 0;
  const [ax, az, bx, bz, s0, dir, total] = bw, L = total || 1, s = Math.max(0, Math.min(L, s0 + dir * localArc));
  // końce pomostu na wysokości gruntu (drogi dojazdowej) – z modelem terenu z LiDAR-u (wały, nasypy) bez uskoków; między nimi równy spadek
  // wysokości końców zapisane w danych (tools/lib/waterBanks.ts), inaczej z gruntu (zależnie od wczytanych kafli)
  const ha = bw.length >= 9 ? bw[7] : ground(ax, az), hb = bw.length >= 9 ? bw[8] : ground(bx, bz);
  let s1 = 0, h1 = ha;
  for (let i = 9; i + 1 < bw.length; i += 2) { const s2 = bw[i], h2 = bw[i + 1]; if (s <= s2) return h1 + (h2 - h1) * (s - s1) / (s2 - s1 || 1); s1 = s2; h1 = h2; }
  return h1 + (hb - h1) * (s - s1) / (L - s1 || 1);
}
