// Walka (punkt 28): zakup u rusznikarza, broń do ręki, celownik, strzał (smuga z serwera), kucanie, gangsterzy z bronią.
import { expect, test } from '@playwright/test';
type Ent = { id: number; kind: string; x: number; y: number; z: number; gun?: number; crouch?: boolean; npc?: boolean; police?: boolean };
type G = { __game: {
  session?: { player(): { walker: number } | null; me: { money: number; inv: Record<string, number>; gun: string | null; mag: number }; sendCommand(c: unknown): void; entities(): Iterable<Ent>; entity(id: number): Ent | undefined; setTime(sec: number, scale: number): void;
    world: { tiles: Map<string, { poi: { id: number; t: string; x: number; z: number }[] }>; fronts: Map<string, { p: { id: number }; c: [number, number]; n: [number, number] }[]> } };
  controlled(): Ent | null; action(a: string): void; mouse(b: number, d: boolean): boolean; viewYaw: number; viewPitch: number; aiming: boolean; crouch: boolean; combat: { group: { children: unknown[] } };
} };
const SHOTS = process.env.SHOTS_DIR;

test('walka: rusznikarz, broń w ręku, strzał, gangsterzy', async ({ page }) => {
  test.setTimeout(150_000);
  const errors: string[] = []; page.on('pageerror', e => errors.push(e.message));
  await page.goto('/');
  await expect.poll(() => page.evaluate(() => !!(window as unknown as G).__game.session?.player()), { timeout: 40_000 }).toBe(true);
  await page.evaluate(() => { const s = (window as unknown as G).__game.session!; s.setTime(13 * 3600, 0); s.sendCommand({ type: 'dev', money: 20000, noPolice: true }); });
  // sklep z bronią (OSM shop=weapons): teleport przed sklep, zakup pistoletu i nabojów
  const shop = await page.evaluate(async () => {
    const s = (window as unknown as G).__game.session!;
    s.sendCommand({ type: 'teleport', x: -1671, z: 1854 });
    for (let i = 0; i < 80; i++) { for (const t of s.world.tiles.values()) { const q = t.poi.find(p => p.t === 'weapons'); if (q) return q; } await new Promise(r => setTimeout(r, 250)); }
    return null;
  });
  expect(shop).not.toBeNull();
  // do wnętrza za witryną (1,8 m za licem ściany), jak po wejściu drzwiami
  await expect.poll(() => page.evaluate(id => [...(window as unknown as G).__game.session!.world.fronts.values()].flat().some(f => f.p.id === id), shop!.id), { timeout: 10_000 }).toBe(true);
  await page.evaluate(id => { const s = (window as unknown as G).__game.session!, f = [...s.world.fronts.values()].flat().find(q => q.p.id === id)!;
    s.sendCommand({ type: 'teleport', x: f.c[0] - f.n[0] * 1.8, z: f.c[1] - f.n[1] * 1.8 }); }, shop!.id);
  await page.waitForTimeout(1500);
  await page.evaluate(q => { const s = (window as unknown as G).__game.session!; s.sendCommand({ type: 'shopBuy', poi: q!.id, item: 0 }); s.sendCommand({ type: 'shopBuy', poi: q!.id, item: 2 }); }, shop);
  await expect.poll(() => page.evaluate(() => (window as unknown as G).__game.session!.me.inv['Pistolet'] ?? 0), { timeout: 8000 }).toBe(1);
  expect(await page.evaluate(() => (window as unknown as G).__game.session!.me.inv['Naboje 9 mm'])).toBe(24);
  // na ulicę, broń do ręki (Q), celownik i amunicja w HUD
  await page.evaluate(() => (window as unknown as G).__game.session!.sendCommand({ type: 'spawnAt', i: 0 }));
  await page.waitForTimeout(2500);
  await page.keyboard.press('KeyQ');
  await expect.poll(() => page.evaluate(() => (window as unknown as G).__game.session!.me.gun), { timeout: 5000 }).toBe('pistol');
  await expect(page.locator('#ammo')).toContainText('12/12', { timeout: 5000 });
  await expect(page.locator('#xhair')).toBeVisible();
  // gangsterzy (tryb deweloperski): broń w ręku widoczna w bytach, strzelają (smugi z serwera)
  await page.evaluate(() => (window as unknown as G).__game.session!.sendCommand({ type: 'dev', noPolice: false, hp: 100 }));
  await page.evaluate(() => (window as unknown as G).__game.session!.sendCommand({ type: 'gang', n: 3 }));
  await expect.poll(() => page.evaluate(() => [...(window as unknown as G).__game.session!.entities()].filter(e => e.kind === 'walker' && (e.gun ?? 0) > 0 && e.npc).length), { timeout: 8000 }).toBeGreaterThan(0);
  // gracz patrzy na najbliższego gangstera i strzela
  await page.evaluate(() => {
    const g = (window as unknown as G).__game, me = g.controlled()!, gs = [...g.session!.entities()].filter(e => e.kind === 'walker' && (e.gun ?? 0) > 0 && e.npc);
    gs.sort((a, b) => Math.hypot(a.x - me.x, a.z - me.z) - Math.hypot(b.x - me.x, b.z - me.z)); const t = gs[0];
    g.viewYaw = Math.atan2(-(t.x - me.x), -(t.z - me.z)); g.viewPitch = Math.atan2(t.y + 1.2 - (me.y + 1.7), Math.hypot(t.x - me.x, t.z - me.z));
  });
  await page.waitForTimeout(300);
  await page.evaluate(() => { const g = (window as unknown as G).__game; g.mouse(2, true); });
  await page.waitForTimeout(400);
  await page.evaluate(() => { const g = (window as unknown as G).__game; g.mouse(0, true); });
  await page.waitForTimeout(80);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/walka-celowanie.png` });
  await page.evaluate(() => { const g = (window as unknown as G).__game; g.mouse(0, false); });
  await expect.poll(() => page.evaluate(() => (window as unknown as G).__game.session!.me.mag), { timeout: 5000 }).toBeLessThan(12);
  await page.evaluate(() => { const g = (window as unknown as G).__game; g.mouse(2, false); });
  // kucanie (Z): niższa kamera, byt kuca
  await page.keyboard.press('KeyZ');
  await expect.poll(() => page.evaluate(() => !!(window as unknown as G).__game.controlled()?.crouch), { timeout: 3000 }).toBe(true);
  await page.waitForTimeout(6000); // gangsterzy szukają osłon i strzelają
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/walka-gangsterzy.png` });
  expect(errors).toEqual([]);
});
