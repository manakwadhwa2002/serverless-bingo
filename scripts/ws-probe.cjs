// Quick raw WebSocket reachability probe for relays: node scripts/ws-probe.cjs [urls...]
const WebSocket = require('ws');
const urls = process.argv.slice(2).length
  ? process.argv.slice(2)
  : ['wss://relay.damus.io', 'wss://nos.lol', 'wss://relay.primal.net', 'wss://nostr.mom', 'wss://relay.nostr.band', 'wss://offchain.pub', 'wss://relay.snort.social', 'wss://nostr.wine', 'wss://relay.nostr.net', 'wss://nostr.oxtr.dev', 'wss://relay.mostr.pub', 'wss://nostr-pub.wellorder.net'];
Promise.all(
  urls.map(
    (u) =>
      new Promise((res) => {
        const w = new WebSocket(u);
        const t = setTimeout(() => (res(u + ' timeout'), w.terminate()), 8000);
        w.on('open', () => (clearTimeout(t), res(u + ' OPEN'), w.close()));
        w.on('error', (e) => (clearTimeout(t), res(u + ' ' + e.message)));
      }),
  ),
).then((r) => (console.log(r.join('\n')), process.exit(0)));
