// Collaudo automatico: avvia il gioco in Chromium headless, completa la missione 1 e verifica che non ci siano errori.
// Uso: npm run build && npm run smoke   (la prima volta: npx playwright install chromium)
import { chromium } from 'playwright';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

const html = fileURLToPath(new URL('../dist/index.html', import.meta.url));
// GPU vera: col rendering software il gioco gira a pochi fps e i dialoghi (a tempo di gioco) durano minuti
const browser = await chromium.launch({ args: ['--enable-gpu', '--ignore-gpu-blocklist', ...(process.platform === 'darwin' ? ['--use-angle=metal'] : [])] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
const press = async (key) => (await page.keyboard.down(key), await page.waitForTimeout(100), await page.keyboard.up(key));

await page.goto('file://' + html);
await page.waitForFunction(() => window.__ready, null, { timeout: 120000 });
await page.evaluate(() => (window.__test = true));
await page.click('#menu button'); // Nuova partita
await page.waitForFunction(() => G.mission?.def.id === 'm1', null, { timeout: 10000 });
// Nico raggiunge Giada, sale in auto, l'auto viene portata al rifugio di Lizzana
await page.evaluate(() => {
  const g = G.player.chars.giada.h;
  __dbg.teleport(g.pos.x + 1.2, g.pos.z + 0.5, 0);
});
await page.waitForFunction(() => document.getElementById('objective').textContent.includes('Sali'), null, { timeout: 60000 });
await press('KeyF');
await page.waitForFunction(() => G.player.vehicle && G.mission?.target, null, { timeout: 15000 });
await page.evaluate(() => {
  const v = G.player.vehicle, t = G.mission.target;
  v.pos.set(t.x + 2, v.pos.y + 2, t.z + 2);
  v.vel.set(0, 0, 0);
});
await page.waitForFunction(() => G.flags.done?.includes('m1'), null, { timeout: 90000 });
const s = await page.evaluate(() => ({ money: G.money, giada: G.player.chars.giada.unlocked }));
assert.ok(s.money >= 850, `soldi dopo la missione 1: ${s.money}`);
assert.ok(s.giada, 'Giada non sbloccata');
// cambio personaggio
await press('KeyZ');
await page.waitForFunction(() => G.player.cur === 'giada', null, { timeout: 5000 });
assert.deepEqual(errors, []);
console.log('ok: missione 1 completata, cambio personaggio riuscito, nessun errore');
await browser.close();
