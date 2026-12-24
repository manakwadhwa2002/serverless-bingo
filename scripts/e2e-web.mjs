// Two browser players play a full game against each other over the live relays.
import { chromium } from 'playwright-core';
const BASE = process.argv[2] ?? 'http://localhost:8765/serverless-bingo/';
const OUT = process.argv[3] ?? '.';
const browser = await chromium.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true });
const mk = async () => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  const p = await ctx.newPage();
  p.on('console', (m) => m.type() === 'error' && console.log('[console]', m.text()));
  p.on('pageerror', (e) => console.log('[pageerror]', e.message));
  return p;
};
const shot = (p, n) => p.screenshot({ path: `${OUT}/${n}.png`, fullPage: false });
const closeAds = async (p) => {
  const b = p.getByRole('button', { name: 'Close ad' });
  if (await b.count()) await b.first().click().catch(() => {});
};

const A = await mk();
await A.goto(BASE);
await A.getByLabel('Your display name').fill('Alice');
await shot(A, '01-home');
await A.getByRole('button', { name: 'Create a game' }).click();
await A.getByText('Invite friends').waitFor({ timeout: 20000 });
const link = await A.locator('text=/#j=/').first().innerText();
const local = link.replace('https://manakwadhwa2002.github.io/serverless-bingo/', BASE);
console.log('invite:', link.slice(0, 70) + '…');

const B = await mk();
await B.goto(local);
await B.getByLabel('Your display name').fill('Bob');
await B.getByRole('button', { name: 'Join game' }).click();
const t0 = Date.now();
await A.getByRole('button', { name: /Start game \(2 players\)/ }).waitFor({ timeout: 30000 });
console.log('bob visible to host after', Date.now() - t0, 'ms');
await shot(A, '02-lobby-host');
await shot(B, '03-lobby-guest');
await A.getByRole('radio', { name: /3 by 3/ }).click();
await A.getByRole('radio', { name: /Four corners/ }).click();
await A.getByText('Fast 3s').click();
await A.getByRole('button', { name: /Start game/ }).click();

let shotTaken = false;
const deadline = Date.now() + 240000;
let done = [false, false];
while (Date.now() < deadline && !(done[0] && done[1])) {
  for (const [i, p] of [A, B].entries()) {
    await closeAds(p);
    if (!shotTaken && (await p.getByLabel('Call bingo').count())) {
      await p.waitForTimeout(8000);
      await closeAds(p);
      await shot(p, '04-playing-' + i);
      if (i === 1) shotTaken = true;
    }
    // try BINGO each loop; the app refuses locally if not complete
    if (await p.getByLabel('Call bingo').count()) await p.getByLabel('Call bingo').click().catch(() => {});
    const over = await p.getByText(/Game over|You won|share the win/).count();
    if (over && !done[i]) {
      done[i] = true;
      await p.waitForTimeout(500);
      await shot(p, '05-result-' + i);
      console.log(['Alice', 'Bob'][i], 'sees:', (await p.getByText(/Winner:|Shared win:/).first().innerText()).replace(/\n/g, ' '));
    }
  }
  await A.waitForTimeout(700);
}
await A.waitForTimeout(3500);
await shot(A, '06-end-ad');
console.log(done[0] && done[1] ? 'E2E PASSED' : 'E2E FAILED (timeout)');
await browser.close();
process.exit(done[0] && done[1] ? 0 : 1);
