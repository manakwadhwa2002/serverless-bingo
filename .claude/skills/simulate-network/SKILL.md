---
name: simulate-network
description: Exercise the P2P protocol - in-memory multi-peer simulations with adversarial peers and live games over real public Nostr relays. Use when changing src/session, src/net or src/engine, or when a user reports desync/cheating.
---
- In-memory: `npx vitest run tests/session.test.ts` — honest 2–5 player games, reordering, duplicates, withholding revealer, equivocating commits, forged senders, false/future claims.
- Live relays: `npm run smoke:relays` — spawns 3 Node peers that create/join a room over the relays in src/config.ts and play to a result; prints per-relay connectivity. If a relay keeps failing, replace it in `RELAYS`.
- When adding a new attack, add a failing test first, then fix.
