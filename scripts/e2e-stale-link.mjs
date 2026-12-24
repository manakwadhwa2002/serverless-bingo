// Stale / dead invite links, against a deployed web build.
// 1. An invite whose host was never online (stands in for an old link) → "Game not found", quickly.
// 2. A host creates a game and leaves → a guest opening the link sees "The host has left the game".
// Also checks that an invite link shows only the join action.
// Usage: node scripts/e2e-stale-link.mjs <baseUrl> [outDir]
import { chromium } from 'playwright-core';
const [base, outDir] = process.argv.slice(2);
const b = await chromium.launch({ channel: 'chrome' });
const page = async () => (await b.newContext()).newPage({ viewport: { width: 390, height: 844 } });
const MAX_MS = 9000;
let ok = true;
const check = (cond, msg) => {
  console.log(`${cond ? '✔' : '✘'} ${msg}`);
  if (!cond) ok = false;
};

async function joinAndWait(link, expectText, label) {
  const q = await page();
  await q.goto(link);
  await q.getByLabel('Your display name').fill('Guest');
  check((await q.getByRole('button', { name: 'Create a game' }).count()) === 0, `${label}: invite shows only Join`);
  const t0 = Date.now();
  await q.getByRole('button', { name: 'Join game' }).click();
  await q.getByText(expectText).waitFor({ timeout: 30000 });
  const ms = Date.now() - t0;
  check(ms < MAX_MS, `${label}: "${expectText}" after ${ms} ms (limit ${MAX_MS})`);
  if (outDir) await q.screenshot({ path: `${outDir}/stale-${label}.png` });
  await q.getByRole('button', { name: 'Back to menu' }).click();
  check((await q.getByRole('button', { name: 'Create a game' }).count()) === 1, `${label}: back to menu works`);
}

await joinAndWait(base + `#j=oldroom000000001.${'A'.repeat(43)}.${'ab'.repeat(32)}`, 'Game not found', 'never-online');

const host = await page();
await host.goto(base);
await host.getByLabel('Your display name').fill('Hosty');
await host.getByRole('button', { name: 'Create a game' }).click();
await host.getByText('Invite friends').waitFor({ timeout: 20000 });
const shown = (await host.locator('text=/#j=/').first().innerText()).trim();
await host.waitForTimeout(3000); // let a heartbeat reach the relays
await host.getByRole('button', { name: 'Leave room' }).click();
await host.waitForTimeout(3000); // let the "leave" reach the relays
await joinAndWait(base + shown.slice(shown.indexOf('#')), 'The host has left the game', 'host-left');

await b.close();
console.log(ok ? 'STALE-LINK E2E PASSED' : 'STALE-LINK E2E FAILED');
process.exit(ok ? 0 : 1);
