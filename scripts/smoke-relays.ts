/**
 * Live smoke test: 3 peers play a full game over the public Nostr relays in src/config.ts.
 * Usage: npm run smoke:relays [-- --relay wss://...]
 */
import { generateSecretKey, getPublicKey, finalizeEvent } from 'nostr-tools/pure';
import { SimplePool, useWebSocketImplementation } from 'nostr-tools/pool';
import WebSocket from 'ws';

// nostr-tools closes sockets that time out while connecting; `ws` then emits an 'error' that
// would crash Node if nobody listens. Browsers/React Native don't have this problem.
class SafeWebSocket extends WebSocket {
  constructor(url: string, ...rest: any[]) {
    super(url, ...rest);
    this.on('error', () => {});
  }
}
useWebSocketImplementation(SafeWebSocket);
import { randomBytes, bytesToHex } from '@noble/hashes/utils.js';
import { RELAYS, EVENT_KIND } from '../src/config';
import { NostrTransport } from '../src/net/nostrTransport';
import { newRoomSecrets } from '../src/net/links';
import { RoomSession } from '../src/session/RoomSession';

const argRelays = process.argv.flatMap((a, i, all) => (a === '--relay' ? [all[i + 1]] : []));
const relays = argRelays.length ? argRelays : RELAYS;

async function probeRelays() {
  console.log('Probing relays (publish + read back kind', EVENT_KIND, ')');
  const sk = generateSecretKey();
  const tag = bytesToHex(randomBytes(10));
  const results: Record<string, string> = {};
  await Promise.all(
    relays.map(async (url) => {
      const pool = new SimplePool();
      try {
        const now = Math.floor(Date.now() / 1000);
        const ev = finalizeEvent({ kind: EVENT_KIND, created_at: now, tags: [['d', tag], ['t', tag], ['expiration', String(now + 600)]], content: 'probe' }, sk);
        await Promise.race([Promise.any(pool.publish([url], ev)), new Promise((_, rej) => setTimeout(() => rej(new Error('publish timeout')), 8000))]);
        const got = await pool.querySync([url], { kinds: [EVENT_KIND], '#t': [tag] }, { maxWait: 6000 });
        results[url] = got.some((g) => g.id === ev.id) ? 'OK' : 'published but not readable';
      } catch (e: any) {
        results[url] = 'FAIL: ' + (e?.errors?.[0]?.message ?? e?.message ?? String(e));
      } finally {
        pool.destroy();
      }
    }),
  );
  for (const [u, r] of Object.entries(results)) console.log(`  ${r === 'OK' ? '✔' : '✘'} ${u}  ${r}`);
  return results;
}

async function playGame() {
  const { roomId, key } = newRoomSecrets();
  const sks = [generateSecretKey(), generateSecretKey(), generateSecretKey()];
  const hostPk = getPublicKey(sks[0]);
  const sessions = sks.map(
    (sk, i) =>
      new RoomSession({
        transport: new NostrTransport(roomId, key, sk, relays),
        roomId,
        hostPk,
        name: ['Host', 'Bea', 'Cal'][i],
        newSeedHex: () => bytesToHex(randomBytes(32)),
      }),
  );
  const t0 = Date.now();
  let started = false;
  return new Promise<boolean>((resolve) => {
    const timer = setInterval(() => {
      for (const s of sessions) s.tick();
      const host = sessions[0];
      if (!started && host.lineup().length === 3) {
        started = host.startGame({ size: 3, callMs: 10000 });
        console.log(`  lobby full after ${Date.now() - t0}ms; host started: ${started}`);
      }
      const views = sessions.map((s) => s.view());
      for (const s of sessions) {
        const v = s.view();
        if (v.phase === 'committing' && v.inRound && !v.myReady) s.ready();
        if (v.myTurn) {
          const n = s.suggest();
          if (n !== null && s.callNumber(n)) console.log(`  ${s.nameOf(s.me)} cut ${n}`);
        }
      }
      if (views.every((v) => v.phase === 'finished')) {
        clearInterval(timer);
        const seeds = new Set(views.map((v) => v.round!.derived!.seedHex));
        const winners = new Set(views.map((v) => `${v.result!.winner}|${v.result!.index}`));
        const cuts = new Set(views.map((v) => v.cuts.map((c) => c.n).join(',')));
        const r = views[0].result!;
        console.log(`  finished after ${Date.now() - t0}ms; winner=${r.winner ? sessions[0].nameOf(r.winner) : '-'} reason=${r.reason} tied=${r.tied.length}`);
        console.log(`  consistent seed: ${seeds.size === 1}; consistent winner: ${winners.size === 1}; consistent cuts: ${cuts.size === 1}`);
        console.log(`  relays connected (host): ${JSON.stringify(views[0].relays)}`);
        for (const s of sessions) s.leave();
        resolve(seeds.size === 1 && winners.size === 1);
      } else if (Date.now() - t0 > 240000) {
        clearInterval(timer);
        console.log('  TIMEOUT. phases:', views.map((v) => v.phase), 'lineup', host.lineup().length);
        resolve(false);
      }
    }, 250);
  });
}

(async () => {
  const probe = await probeRelays();
  const okCount = Object.values(probe).filter((r) => r === 'OK').length;
  console.log(`${okCount}/${relays.length} relays usable`);
  console.log('Playing a 3-player game over the relays...');
  const ok = await playGame();
  console.log(ok ? 'SMOKE TEST PASSED' : 'SMOKE TEST FAILED');
  process.exit(ok ? 0 : 1);
})();
