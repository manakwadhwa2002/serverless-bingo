// Opens a well-formed invite whose host was never online (stands in for an old link) and checks the
// guest gets "Game not found" instead of an endless lobby. Usage: node scripts/e2e-stale-link.mjs <baseUrl> [screenshot.png]
import { chromium } from 'playwright-core';
const [base, shotPath] = process.argv.slice(2);
const b = await chromium.launch({ channel: 'chrome' });
const q = await b.newPage({ viewport: { width: 390, height: 844 } });
await q.goto(base + `#j=oldroom000000001.${'A'.repeat(43)}.${'ab'.repeat(32)}`);
await q.getByLabel('Your display name').fill('Guest');
const onlyJoin = (await q.getByRole('button', { name: 'Create a game' }).count()) === 0;
await q.getByRole('button', { name: 'Join game' }).click();
await q.getByText('Looking for the game').waitFor({ timeout: 10000 });
await q.getByText('Game not found').waitFor({ timeout: 30000 });
if (shotPath) await q.screenshot({ path: shotPath });
await q.getByRole('button', { name: 'Back to menu' }).click();
const backHome = (await q.getByRole('button', { name: 'Create a game' }).count()) === 1;
await b.close();
const ok = onlyJoin && backHome;
console.log(ok ? 'STALE-LINK E2E PASSED' : `STALE-LINK E2E FAILED (onlyJoin=${onlyJoin} backHome=${backHome})`);
process.exit(ok ? 0 : 1);
