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
await A.getByRole('button', { name: /Start game/ }).click();

const shots = new Set();
const deadline = Date.now() + 240000;
let done = [false, false];
const results = [];
while (Date.now() < deadline && !(done[0] && done[1])) {
  for (const [i, p] of [A, B].entries()) {
    await closeAds(p);
    // Fill the grid like a player: tap a few empty boxes (1, 2, 3...), let the app fill the rest, Ready.
    const fillRest = p.getByRole('button', { name: 'Fill the rest for me' });
    if (await fillRest.count()) {
      for (let k = 0; k < 3; k++) await p.getByRole('button', { name: 'Empty box' }).last().click().catch(() => {});
      if (!shots.has('arrange' + i)) {
        shots.add('arrange' + i);
        await shot(p, '04-arrange-' + i);
      }
      await fillRest.click().catch(() => {});
    }
    const ready = p.getByRole('button', { name: 'Ready', exact: true });
    if (await ready.count()) await ready.click().catch(() => {});
    if (await p.getByText(/^Your turn/).count()) {
      // cut the first number that isn't cut yet (cells are labelled with just the number until cut)
      const cell = p.getByRole('button', { name: /^\d+$/ }).first();
      if (await cell.count()) await cell.click().catch(() => {});
      if (!shots.has('play' + i)) {
        shots.add('play' + i);
        await p.waitForTimeout(300);
        await shot(p, '05-playing-' + i);
      }
    }
    const over = await p.getByText(/Game over|You won/).count();
    if (over && !done[i]) {
      done[i] = true;
      await p.waitForTimeout(500);
      await shot(p, '06-result-' + i);
      const w = (await p.getByText(/^Winner:/).first().innerText()).replace(/\n/g, ' ');
      results.push(w);
      console.log(['Alice', 'Bob'][i], 'sees:', w);
    }
  }
  await A.waitForTimeout(400);
}
const agree = results.length === 2 && results[0] === results[1];
console.log('both clients agree on the winner:', agree);
await A.waitForTimeout(3500);
await shot(A, '07-end-ad');
const ok = done[0] && done[1] && agree;
console.log(ok ? 'E2E PASSED' : 'E2E FAILED');
await browser.close();
process.exit(ok ? 0 : 1);
