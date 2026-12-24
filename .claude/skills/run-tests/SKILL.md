---
name: run-tests
description: Run the full Serverless Bingo verification suite (typecheck, unit + multi-peer simulation tests, web build). Use before committing or declaring any change done.
---
Run from the repo root, in order, and stop at the first failure:
1. `npx tsc --noEmit`
2. `npm test` (vitest: engine, crypto, protocol, honest + malicious peer simulations)
3. `npm run build:web` and confirm `dist/index.html` exists and references `/serverless-bingo/`.
Optional (needs internet): `npm run smoke:relays` — 3 real peers play a full game over public Nostr relays.
Report each step's result with the relevant output lines.
