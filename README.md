# Bingo

**Architecture, flows and technology choices (with diagrams): [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)**

Multiplayer bingo for **Android and the web** with **no server, no login and no way to rig the game**.
2–5 players join from a shared link and play over the decentralized [Nostr](https://nostr.com) relay network.
Every phone is a full referee.

**Web:** https://manakwadhwa2002.github.io/serverless-bingo/

## How it works

| Concern | Solution |
|---|---|
| No central server | Messages go through ~7 independent public Nostr relays at once. Any one relay staying up is enough. |
| No login | Each device creates a random secret on first launch and derives a separate signing key per room. |
| Joining | The host shares a link. The room id, its 256-bit encryption key and the host's public key sit in the URL **fragment** (`#j=…`), which browsers never send to any server. |
| Impersonation | Every message is Schnorr-signed (secp256k1). Forged or altered messages are dropped. |
| Eavesdropping / tampering | Payloads are AES-256-GCM encrypted with the room key, with the room topic as associated data. Ciphertext can't be read, edited or replayed into another room. |
| Rigged turn order or tie-breaks | **Commit–reveal**: each player commits to `H(secret)`, then all reveal. The turn order and any random tie-break come from `H(all secrets)`. Nobody can steer them, not even the host. |
| Hidden grids | Each player's grid is secret. Only `H(room, round, player, grid, salt)` is published when they tap Ready. A BINGO claim reveals the grid, and every phone checks it against that commitment and the cuts. |
| Sending different data to different players | Reveals carry the hash of the full commit set (seed and grid commitments), so any mismatch cancels the round before play starts. Two different cuts for one turn disqualify the sender. |
| Fake BINGO / changed grid / moving out of turn | Every peer derives the cut sequence itself from the signed moves, independent of arrival order. Only the player whose turn it is can cut, and a number can't be cut twice. A claim with a grid other than the committed one disqualifies the claimer. |
| Who wins | The first grid to complete n lines (5 on 5×5). If one cut completes several grids: the player who cut it wins if they're among them, otherwise a random pick from the shared seed. Claims are sent automatically. |
| Quitting / stalling | A player who stops responding during setup is removed and setup restarts. In a game, a slow player's own app cuts for them when the turn time runs out. A disconnected player is skipped, and leaving forfeits. A game in progress can't be cancelled, even by the host. |
| Spam / DoS | Strict schema validation, size limits, per-sender rate limits, max 5 players, host can remove people. |
| Reconnects | Room events stay on relays for 6 hours (NIP-40 expiry), and commit seeds are saved locally, so a restarted app rebuilds its state. |

Rules: the classic turn-by-turn BINGO. Each player fills their own 5×5 grid with 1–25 by tapping boxes in the order they choose (or 1–16 / 1–9 on 4×4 / 3×3). Players take turns cutting a number, and it's cut on every grid. Each completed row, column or diagonal strikes a letter of B-I-N-G-O. Five lines win.

## Project layout

```
src/engine/    pure deterministic logic (grids & lines, turn derivation, RNG, commit-reveal, protocol validation)
src/session/   RoomSession – the replicated state machine every peer runs
src/net/       NostrTransport (relays), MemoryTransport (tests + practice mode), crypto, invite links
src/ui/        React Native screens (shared with web through react-native-web)
src/ads/       ad abstraction – MOCK ads for now (see "Ads")
tests/         vitest: engine, crypto, honest + adversarial multi-peer simulations
scripts/       live relay smoke test, web post-build, keystore + asset generators
.claude/       generic agents + skills (verify, deploy-github-pages, android-release-build, p2p-protocol-testing, integrate-ads, store-release-checklist)
```

## Develop

```bash
npm install
npm run web            # dev server in the browser
npm run android        # native dev build on emulator/device (expo run:android)
npm test               # unit + simulation tests
npm run typecheck
npm run smoke:relays   # 3 real peers play a full game over the public relays
```

## Release

**Web (GitHub Pages)**
```bash
npm run build:web      # expo export + CSP + 404.html + privacy.html
npm run deploy:web     # pushes dist/ to the gh-pages branch
```
One-time step: in GitHub, go to Settings → Pages and set Source to the `gh-pages` branch, `/ (root)`.

**Android (Google Play)**
```bash
npm run android:keystore   # once: creates keystore/ (gitignored) – BACK IT UP
npm run android:prebuild
npm run android:aab        # android/app/build/outputs/bundle/release/app-release.aab
npm run android:apk        # android/app/build/outputs/apk/release/app-release.apk
```
Bump `expo.version` and `expo.android.versionCode` in `app.json` before every upload.
Store assets are in `store/`. The privacy policy is at `/privacy.html` on the web build.

## Ads

Ads are **mocked**: a test interstitial appears when a game starts and when it ends. To switch to real ads,
supply AdMob IDs (Android) and an AdSense publisher ID (web) and follow the `integrate-ads` skill.
Ads never pause or alter the game. The clock and results come from the shared seed.

## Limitations

- Relies on public relays; if all of them block or go down at once, nobody can play until one comes back.
- If the host disappears before starting, the room can't start. Create a new one.
- A player can refuse to reveal and force a re-shuffle. That only removes them; it can't hand them a win.
