This is an Expo/React Native mobile application. Prioritize mobile-first patterns, performance, and cross-platform compatibility.

## Expo has changed — do not trust your training data

Expo ships breaking changes every SDK release. APIs you remember are likely renamed, moved, or removed. Before writing any code that touches an Expo, EAS, or React Native API:

1. Read the major version of the `expo` package in `package.json`.
2. Fetch the matching versioned docs: `https://docs.expo.dev/versions/v<major>.0.0/`
3. For anything else, fetch https://docs.expo.dev/llms.txt — an index of all Expo docs with corrections to common LLM misconceptions. Follow its links to the specific page you need; never answer from memory.

## Commands

Use `bunx` instead of `npx` if the project uses bun (`bun.lock` present).

```bash
npx expo install <package>  # ALWAYS use instead of npm/yarn/pnpm/bun add — resolves SDK-compatible versions
npx expo start              # start the dev server
npx expo lint               # lint
npx tsc --noEmit            # typecheck
npx expo-doctor             # diagnose dependency and config issues
npx expo install --fix      # fix incompatible package versions
```

Run lint and typecheck before declaring any task done.

## Navigation & Routing

- Deliberately **no Expo Router**: the app has 4 screens switched by state in `App.tsx`. Invite links carry
  the room secret in the URL *fragment* (`#j=...`) and the web build is a single-page export on GitHub Pages
  under `/serverless-bingo/`; file-based routes would add 404 handling and leak nothing useful. Keep it that way
  unless the screen count grows a lot.

## Architecture (read before changing game logic)

- Game: turn-based BINGO. Each player arranges 1..n² on a secret n×n grid (committed by hash+salt before play); players
  cut one number per turn in a fair random order; each completed row/column/diagonal strikes a letter of B-I-N-G-O;
  n lines win. Tie on one cut → the player who cut it wins if among the tied, else a shared-seed random pick.
- `src/engine/` — pure, deterministic game logic (`card.ts` grids/lines, `turns.ts` turn derivation from the message set,
  `fairness.ts` commit-reveal + turn order + tie-break, `protocol.ts` validation). No I/O.
- `src/session/RoomSession.ts` — replicated state machine every peer runs; trusts nothing from the network.
- `src/net/` — transports: `NostrTransport` (public relays, signed + AES-GCM encrypted), `MemoryTransport` (tests, practice).
- `src/ui/`, `App.tsx` — React Native UI (also web via react-native-web). `src/ads/` — ad abstraction (AdMob on Android; web ads off until an AdSense id is set).
- Tests: `npm test` (unit + adversarial multi-peer simulations). Live relays: `npm run smoke:relays` (needs network;
  the Claude sandbox blocks WebSockets, so run it unsandboxed).
- Agents and skills are **generic** (any Expo/RN + web app) and shared across projects: they live one level up, in
  `Manak Projects/.claude/agents/` and `Manak Projects/.claude/skills/` (start Claude Code in `Manak Projects/` so they load);
  everything specific to this project lives in "Project facts" below. Update this list, not the skills.

## Project facts (read by the generic agents and skills)

| Fact | Value |
|---|---|
| Android package | `com.bingo.free` |
| Public web URL | https://manakwadhwa2002.github.io/serverless-bingo/ (base path `/serverless-bingo`) |
| Test / typecheck | `npm test` · `npm run typecheck` |
| Web build / deploy | `npm run build:web` (adds CSP, 404.html, .nojekyll, privacy.html) · `npm run deploy:web` |
| Android | `npm run android:keystore` (once) · `android:prebuild` · `android:aab` · `android:apk`; copies kept in `release/` (gitignored) |
| Device testing | dev client (`expo-dev-client`): debug APK once, then `adb reverse tcp:8081 tcp:8081` + `npx expo start --dev-client`. **No release builds unless the user asks.** |
| Signing | `keystore/upload.keystore` + `keystore/keystore.properties` (gitignored), wired by `plugins/withReleaseSigning.js` |
| Live network tests | `npm run smoke:relays` (3 Node peers over public Nostr relays) · `npm run e2e:web -- <baseUrl> <outDir>` (2 headless Chrome players) · `node scripts/e2e-stale-link.mjs <baseUrl>` (old invite → "Game not found") |
| Game rules | engine `src/engine/card.ts` + `turns.ts`, tie-break `fairness.ts`, game phase in `RoomSession.ts` (`onGame`/`recompute`/`maybeFinish`/`autoPlay`), rules text `src/ui/InfoScreens.tsx`, bots in `src/ui/useRoom.ts` |
| P2P code | transport `src/net/`, replicated state machine `src/session/RoomSession.ts`, fairness `src/engine/fairness.ts`, simulations `tests/session.test.ts` (in-memory bus: `src/net/memoryTransport.ts`) |
| Ads | abstraction `src/ads/AdProvider.tsx`, adapters `src/ads/realAds.native.ts` (AdMob, test unit in `__DEV__`) / `realAds.ts` (web adBreak, needs `adsenseClient`), config/IDs `src/ads/config.ts` (`ADS_MODE` = real), placements `game_start` / `game_end`. app-ads.txt goes in the user-site repo `manakwadhwa2002.github.io` |
| UI | screens in `src/ui/`, state router in `App.tsx` |
| Architecture doc | `docs/ARCHITECTURE.md` (Mermaid). Update it when modules, dependencies, messages or flows change |
| Privacy & terms | `docs/privacy.html`, `docs/terms.html` → https://manakwadhwa2002.github.io/serverless-bingo/privacy.html and /terms.html (copied by postbuild; linked in-app from the Privacy screen) |
| Store assets | `store/` |

## Building with EAS

Use EAS to build, sign, and submit the app in the cloud (`eas build`, `eas submit`) and to ship over-the-air updates (`eas update`) — no local Xcode or Android Studio required. Run EAS CLI as `bunx eas-cli <command>` in Bun projects, or `npx eas-cli@latest <command>` otherwise; substitute that for bare `eas` in docs examples.
Docs: https://docs.expo.dev/eas/index.md

## Rules

- If `ios/` and `android/` directories do not exist, they are generated (Continuous Native Generation). Never create or edit them by hand — configure native behavior in `app.json` and config plugins.
- Expo Go only includes its bundled native modules. After adding a library with native code, the app needs a development build: `npx expo run:ios|android` locally, or `eas build --profile development`.
- Prefer recommended Expo modules over third-party libraries, and check your available skills before adding dependencies. Docs: https://docs.expo.dev/versions/latest/index.md
