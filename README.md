# Serverless Bingo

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
| Rigged numbers or cards | **Commit–reveal**: each player commits to `H(secret)`, then all reveal. Cards and the call order come from `H(all secrets)`. Nobody can steer the result, not even the host. |
| Sending different data to different players | Reveals carry the hash of the full commit set, so any mismatch cancels the round before any number is drawn. |
| Fake BINGO / changed card / jumping ahead | Every peer derives every card and the call order itself and checks each claim. Claims that run ahead of the shared clock are held back. |
| Who wins | Deterministic: the card(s) that complete the pattern on the earliest call. Ties share the win. If nobody taps BINGO within 3 calls, the app calls it. |
| Quitting to dodge a loss | A player who stops responding during the shuffle is removed and a new shuffle starts. A game in progress can't be cancelled, even by the host. |
| Spam / DoS | Strict schema validation, size limits, per-sender rate limits, max 5 players, host can remove people. |
| Reconnects | Room events stay on relays for 6 hours (NIP-40 expiry), and commit seeds are saved locally, so a restarted app rebuilds its state. |

Rules: 75-ball American bingo. Columns B 1–15, I 16–30, N 31–45, G 46–60, O 61–75, with a free centre on 5×5. Smaller 3×3 and 4×4 cards use the first 3 or 4 columns.
Patterns: single line, four corners, X, picture frame, blackout.

## Project layout

```
src/engine/    pure deterministic logic (cards, patterns, RNG, commit-reveal, protocol validation)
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
