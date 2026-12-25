// Google Play screenshots (phone, 7" and 10" tablet) from a practice game against bots in headless Chrome.
// Usage: node scripts/store-screenshots.mjs [baseUrl]   (serve dist/ first, e.g. on :8765)
// Writes store/screenshots/<device>/<n>-<scene>.png. Ads are blocked so they never appear in a shot.
import { chromium } from 'playwright-core';
import fs from 'fs';

const BASE = process.argv[2] ?? 'http://localhost:8765/serverless-bingo/';
// Play needs 16:9 / 9:16, 320–3840 px per side (10" tablets: at least 1080).
const DEVICES = [
  { name: 'phone', width: 360, height: 640, scale: 3 }, // 1080×1920
  { name: 'tablet-7in', width: 600, height: 1067, scale: 2 }, // 1200×2134
  { name: 'tablet-10in', width: 800, height: 1422, scale: 1.8 }, // 1440×2560 (10" tablets are ~800 dp wide in portrait)
];

const browser = await chromium.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true });

for (const d of DEVICES) {
  const out = `store/screenshots/${d.name}`;
  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(out, { recursive: true });
  const ctx = await browser.newContext({ viewport: { width: d.width, height: d.height }, deviceScaleFactor: d.scale, isMobile: d.name === 'phone', hasTouch: true });
  await ctx.route(/googlesyndication|doubleclick|adtrafficquality|googleads/, (r) => r.abort());
  const p = await ctx.newPage();
  p.on('pageerror', (e) => console.log(`[${d.name} pageerror]`, e.message));
  const shot = async (n) => {
    await p.waitForTimeout(400);
    // RN-web scrolls inside divs, not the window: bring every scroller back to the top.
    await p.evaluate(() => document.querySelectorAll('*').forEach((e) => { if (e.scrollTop) e.scrollTop = 0; }));
    await p.waitForTimeout(150);
    await p.screenshot({ path: `${out}/${n}.png` });
    console.log(`${d.name}: ${n}`);
  };

  await p.goto(BASE);
  await p.getByLabel('Your display name').fill('Manak');
  await shot('1-home');

  await p.getByRole('button', { name: 'Practice against bots' }).click();
  const start = p.getByRole('button', { name: /Start game/ });
  await start.waitFor({ timeout: 20000 });
  await shot('2-lobby');
  await start.click();

  // Fill the grid by tapping boxes one by one: 1, 2, 3, …
  await p.getByRole('button', { name: 'Fill the rest for me' }).waitFor({ timeout: 20000 });
  for (let k = 0; k < 8; k++) await p.getByRole('button', { name: 'Empty box' }).nth(k % 2 ? 2 : 0).click();
  await shot('3-fill-grid');
  await p.getByRole('button', { name: 'Fill the rest for me' }).click();
  await p.getByRole('button', { name: 'Ready', exact: true }).click();

  // Play: cut a number on each of our turns; capture mid-game once 2+ lines are struck, then the result.
  let mid = false;
  const deadline = Date.now() + 300000;
  while (Date.now() < deadline) {
    if (await p.getByText(/Game over|You won/).count()) break;
    if (await p.getByText(/^Your turn/).count()) {
      const cell = p.getByRole('button', { name: /^\d+$/ }).first();
      if (await cell.count()) await cell.click().catch(() => {});
    }
    if (!mid) {
      const label = (await p.getByLabel(/^Your card, \d of 5 lines/).first().getAttribute('aria-label').catch(() => '')) ?? '';
      const lines = Number(label.match(/Your card, (\d)/)?.[1] ?? 0);
      if (lines >= 2 && lines < 5 && !(await p.getByText(/Game over|You won/).count())) {
        await shot('4-playing');
        mid = true;
      }
    }
    await p.waitForTimeout(250);
  }
  await p.waitForTimeout(1200);
  await shot('5-result');
  if (!mid) console.log(`${d.name}: no mid-game shot (game ended before 2 lines)`);
  await ctx.close();
}
await browser.close();
