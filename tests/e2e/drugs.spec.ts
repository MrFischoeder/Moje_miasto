// Towar (punkt 40): sprzęt z czarnego rynku, uprawa rozstawiona w budynku (aplikacja Towar w telefonie), stan przy sprzęcie
// (przycisk H), odmowa na ulicy. Budynek: blok przy Złotej 6 (jak w interiors.spec.ts).
import { expect, test } from '@playwright/test';

type G = { __game: any }; // eslint-disable-line @typescript-eslint/no-explicit-any
const ID = 30302703, DOOR = [-61.11, -373.84];
const SHOTS = process.env.SHOTS_DIR;
/** Kliknięcie przycisku w wierszu telefonu (aplikacja odświeża się co chwilę, więc bez czekania na „stabilny” element). */
const tap = (page: import('@playwright/test').Page, text: string) => expect.poll(() => page.evaluate(t => {
  const r = Array.from(document.querySelectorAll('#phone .row')).find(q => q.textContent?.includes(t)), b = r?.querySelector('button') as HTMLButtonElement | null; b?.click(); return !!b;
}, text), { timeout: 5000 }).toBe(true);

test('towar: zakup sprzętu, uprawa w budynku, przycisk przy sprzęcie', async ({ page }) => {
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', e => errors.push(e.message));
  await page.goto('/?miasto=warszawa');
  await expect.poll(() => page.evaluate(() => !!(window as unknown as G).__game.session?.player()), { timeout: 30_000 }).toBe(true);
  await page.evaluate(() => { const s = (window as unknown as G).__game.session; s.setTime(13 * 3600, 0); s.sendCommand({ type: 'dev', money: 5000, noPolice: true }); });
  const go = () => page.evaluate(([x, z]) => (window as unknown as G).__game.session.sendCommand({ type: 'teleport', x, z }), DOOR);
  await go(); await page.waitForTimeout(3000); await go();
  await expect.poll(() => page.evaluate(id => (window as unknown as G).__game.world.interiors.live.has(id), ID), { timeout: 30_000 }).toBe(true);
  // czarny rynek w telefonie (Broń): namiot i nasiona u Wąskiego – od najniższej rangi
  await page.keyboard.press('KeyC');
  await page.locator('#phone .app', { hasText: 'Broń' }).click();
  for (const n of ['Namiot do uprawy', 'Nasiona konopi']) { await tap(page, n); await page.waitForTimeout(600); }
  await expect.poll(() => page.evaluate(() => { const inv = (window as unknown as G).__game.session.me.inv; return (inv['Namiot do uprawy'] ?? 0) + (inv['Nasiona konopi'] ?? 0); }), { timeout: 5000 }).toBe(2);
  // na ulicy: odmowa (tylko w budynku)
  await page.locator('#phone .homebar').click();
  await page.locator('#phone .app', { hasText: 'Towar' }).click();
  await tap(page, 'Namiot do uprawy');
  await expect(page.locator('#chat')).toContainText('tylko w budynku', { timeout: 5000 });
  // do środka: przed pierwsze drzwi z planu budynku i naprzód na klatkę schodową (jak w interiors.spec.ts)
  await page.keyboard.press('KeyC');
  const N = await page.evaluate(id => {
    const g = (window as unknown as G).__game, p = g.world.interiors.live.get(id).plan, e = p.ext[0], f = p.frame;
    const x = f.ox + f.ux * e.x + f.uz * (e.tOut + 1), z = f.oz + f.uz * e.x - f.ux * (e.tOut + 1);
    g.session.sendCommand({ type: 'teleport', x, z }); return [-f.uz, f.ux];
  }, ID);
  await page.waitForTimeout(1500);
  await page.evaluate(([a, b]) => { const g = (window as unknown as G).__game; g.viewYaw = Math.atan2(-a, -b); g.viewPitch = 0; }, N);
  await page.keyboard.down('w');
  await expect(page.locator('#loc')).toContainText('Klatka schodowa', { timeout: 40_000 });
  await page.keyboard.up('w');
  await expect.poll(() => page.evaluate(() => { const g = (window as unknown as G).__game, e = g.controlled(); return g.world.regions.get(e.reg)?.info.b ?? null; }), { timeout: 5_000 }).toBe(ID);
  await page.keyboard.press('KeyC'); // telefon wraca na ostatnią aplikację (Towar)
  await tap(page, 'Namiot do uprawy');
  await expect.poll(() => page.evaluate(() => (window as unknown as G).__game.session.me.labs.length), { timeout: 5000 }).toBe(1);
  await expect(page.locator('#phone .row', { hasText: 'Uprawa' })).toContainText('min', { timeout: 5000 });
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/towar-telefon.png` });
  // przy sprzęcie: przycisk ze stanem uprawy; H – serwer odpowiada, ile jeszcze
  await page.keyboard.press('KeyC');
  await expect(page.locator('#dealBtn')).toBeVisible({ timeout: 5000 });
  await expect(page.locator('#dealBtn')).toContainText('Uprawa');
  await page.keyboard.press('KeyH');
  await expect(page.locator('#chat')).toContainText(/Uprawa: jeszcze \d+ min/, { timeout: 5000 });
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/towar-uprawa.png` });
  expect(errors).toEqual([]);
});
