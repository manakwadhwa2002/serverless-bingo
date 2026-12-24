# Bingo: architecture

Bingo is a turn-by-turn multiplayer BINGO game for Android and the web with **no login and no game server**. Every
phone or browser runs the same game logic and checks every other player's moves. Messages travel through public
Nostr relays, signed and end-to-end encrypted.

> **What's a relay?** A Nostr relay is a simple public server that anyone can use. It accepts small signed messages
> ("events") over a WebSocket, stores them for a while, and forwards them to anyone subscribed to the same topic.
> It works like a public bulletin board. Thousands of them are run by volunteers and companies, and none belongs to
> this project. Bingo uses them as a **message bus**: each player's app posts its moves to several relays at once, and
> the other players' apps read them back. The relays don't run game logic and can't read the messages (they're
> encrypted with the room key from the invite link). They can't forge messages either, because every message is
> signed. Each device checks the rules itself. If a relay goes down, the others carry the game.

Contents:
1. [System architecture](#1-system-architecture)
2. [Code modules](#2-code-modules)
3. [Flow: create, invite, join, play](#3-flow-create--invite--join--play)
4. [Flow: fairness and anti-cheat](#4-flow-fairness-and-anti-cheat)
5. [Round state machine](#5-round-state-machine)
6. [Technology map: how and why](#6-technology-map-how-and-why)
7. [What is stored where](#7-what-is-stored-where)

---

## 1. System architecture

```mermaid
flowchart LR
  subgraph devices["Players' devices (2-5 per room)"]
    android["Android app<br/>(Expo / React Native)"]
    web["Web app in any browser<br/>(react-native-web)"]
  end

  subgraph relays["Public Nostr relays (no server of ours)"]
    r1["nos.lol"]
    r2["relay.primal.net"]
    r3["nostr.mom · offchain.pub ·<br/>relay.snort.social · relay.nostr.net ·<br/>relay.damus.io"]
  end

  subgraph hosting["Static hosting and distribution"]
    pages["GitHub Pages<br/>gh-pages branch"]
    play["Google Play<br/>signed AAB"]
  end

  subgraph local["On each device"]
    storage["AsyncStorage / localStorage<br/>device key, name, per-round secrets"]
  end

  android <-->|"signed + AES-GCM encrypted<br/>events over WebSocket"| relays
  web <-->|"signed + AES-GCM encrypted<br/>events over WebSocket"| relays
  android --- storage
  web --- storage
  pages -->|"HTML / JS bundle"| web
  play -->|"install"| android
  android -.->|"invite link: room id + key<br/>in the URL #fragment"| web
```

- **Any one relay is enough.** Every message goes to all seven relays and is read from all of them. Duplicates are
  dropped by event id.
- **Invite links** carry the room id, the 256-bit room key and the host's public key in the URL *fragment* (`#j=…`).
  Browsers never send the fragment to a server, so GitHub Pages never sees it.
- **Ads** are behind an abstraction and run in *mock* mode today. Real AdMob / AdSense is **planned** (see
  `src/ads/config.ts`).

---

## 2. Code modules

Arrows point in import direction. The **engine** is pure: no I/O, no clocks, no randomness except what it's given.

```mermaid
flowchart TB
  subgraph ui["UI layer (React Native, also renders on web)"]
    app["App.tsx<br/>screen router + invite links"]
    home["HomeScreen.tsx"]
    room["RoomScreen.tsx<br/>lobby, fill grid, turns, result"]
    card["BingoCard.tsx<br/>grid + strike lines"]
    useRoom["useRoom.ts<br/>owns the session, 250 ms clock,<br/>practice bots"]
    ads["ads/AdProvider.tsx<br/>mock interstitials"]
  end

  subgraph session["Replicated state machine"]
    rs["session/RoomSession.ts<br/>lobby, commit-reveal, turns,<br/>claims, bans, timeouts"]
  end

  subgraph engine["Engine (pure, deterministic)"]
    cardTs["card.ts<br/>grids, lines, BINGO check"]
    turns["turns.ts<br/>turn derivation from the move set"]
    fair["fairness.ts<br/>commitments, turn order, tie-break"]
    proto["protocol.ts<br/>message schema + strict validation"]
    rng["rng.ts / hash.ts<br/>SHA-256 RNG, hashing"]
  end

  subgraph net["Transport"]
    tr["transport.ts<br/>Transport interface"]
    nostr["nostrTransport.ts<br/>relays, signing, encryption"]
    mem["memoryTransport.ts<br/>tests + practice mode"]
    crypto["roomCrypto.ts<br/>AES-256-GCM"]
    links["links.ts<br/>invite links"]
  end

  subgraph lib["Platform"]
    storage["lib/storage.ts"]
    platform["lib/platform.ts<br/>clipboard, share, haptics"]
  end

  app --> home
  app --> room
  room --> card
  room --> useRoom
  room --> ads
  useRoom --> rs
  useRoom --> nostr
  useRoom --> mem
  useRoom --> storage
  rs --> turns
  rs --> fair
  rs --> cardTs
  rs --> proto
  rs --> tr
  fair --> rng
  nostr --> crypto
  nostr --> tr
  mem --> tr
  app --> links
  app --> platform
```

---

## 3. Flow: create → invite → join → play

```mermaid
sequenceDiagram
  autonumber
  actor H as Host
  participant HA as Host app
  participant R as Nostr relays
  participant GA as Guest app
  actor G as Guest

  H->>HA: Create a game
  HA->>HA: new room id + 256-bit key<br/>per-room signing key
  HA->>R: hello (heartbeat every 8 s)
  H-->>G: shares invite link (room id, key, host key in the URL fragment)
  G->>GA: opens link → only "Join game"
  GA->>R: subscribe to room topic
  R-->>GA: stored room history, then EOSE
  alt host heartbeat is live
    GA->>R: hello
    R-->>HA: guest appears in the lobby
  else host left / link is old
    GA-->>G: "The host has left the game" / "Game not found" (about 1-2 s)
  end
  H->>HA: Start game
  HA->>R: roster (players, grid size)
  Note over HA,GA: each player fills a secret grid (tap boxes → 1..n²), taps Ready
  HA->>R: commit (seed hash + grid hash)
  GA->>R: commit (seed hash + grid hash)
  HA->>R: reveal seed
  GA->>R: reveal seed
  Note over HA,GA: every device derives the same fair turn order
  loop until someone completes n lines
    GA->>R: call (slot, number) on their turn (10 s, else auto-cut)
    R-->>HA: number is cut on every grid
  end
  HA->>R: bingo claim (reveals grid + salt)
  Note over HA,GA: every device checks the grid against its commitment and the cuts,<br/>applies the tie rule, shows the same winner
  H->>HA: Play again (same grid size + players) or Exit
```

---

## 4. Flow: fairness and anti-cheat

```mermaid
sequenceDiagram
  autonumber
  participant P as Each player's app
  participant N as Every other app (referee)

  P->>P: pick seed s (32 random bytes) + salt<br/>fill grid g
  P->>N: commit c = H(room|round|pk|s), cc = H(room|round|pk|g|salt)
  Note over N: wait until every player has committed<br/>commit set sealed → ch = H(all commits)
  P->>N: reveal s with ch
  alt ch differs or s doesn't match c
    N->>N: abort round, blame the sender (banned for the room)
  else all reveals valid
    N->>N: combined = H(all seeds) → turn order = shuffle(players)
  end
  loop each turn slot
    P->>N: call(slot, v, n)
    alt not the caller's turn / number already cut
      N->>N: ignore
    else two different numbers for one slot
      N->>N: disqualify the caller (same choice on every device)
    else valid
      N->>N: cut n everywhere
    end
  end
  P->>N: bingo(g, salt)
  alt H(g, salt) ≠ cc
    N->>N: disqualify the claimer, game continues
  else valid
    N->>N: earliest completing cut wins.<br/>Tie: the cutter wins if among the tied,<br/>else a random pick from H(combined, slot)
  end
```

---

## 5. Round state machine

```mermaid
stateDiagram-v2
  [*] --> Lobby
  Lobby --> Committing: host sends roster
  Committing --> Revealing: every player locked in (commit set sealed)
  Committing --> Aborted: player stalls or leaves (re-dealt without them)
  Revealing --> Countdown: every seed revealed and verified
  Revealing --> Aborted: bad / missing reveal (culprit banned)
  Countdown --> Playing: first turn opens
  Playing --> Finished: valid BINGO (after the claim grace window)
  Playing --> Finished: last player standing
  Finished --> Committing: Play again
  Aborted --> Committing: host re-deals without the culprit
  Finished --> [*]: Exit
```

A game in progress can't be cancelled, not even by the host: a new roster waits until the current round is
Finished.

---

## 6. Technology map: how and why

```mermaid
flowchart LR
  subgraph uiT["UI and app shell"]
    rn["React Native 0.88"]
    react["React 19.3"]
    expo["Expo SDK 58"]
    rnw["react-native-web"]
  end
  subgraph netT["Networking (serverless)"]
    nostrT["nostr-tools<br/>SimplePool, NIP-78/40"]
  end
  subgraph cryptoT["Crypto and randomness"]
    hashes["@noble/hashes<br/>SHA-256, HMAC"]
    ciphers["@noble/ciphers<br/>AES-256-GCM"]
    secp["Schnorr / secp256k1<br/>(via nostr-tools)"]
    grv["react-native-get-random-values"]
  end
  subgraph deviceT["Device features"]
    storageT["AsyncStorage"]
    clip["expo-clipboard"]
    hap["expo-haptics"]
  end
  subgraph buildT["Build, test, deploy"]
    ts["TypeScript 6"]
    vitest["Vitest"]
    pw["playwright-core"]
    gh["gh-pages"]
    gradle["Gradle + Expo prebuild"]
    dev["expo-dev-client + Metro"]
  end
  rn --> expo
  rnw --> rn
  nostrT --> secp
  nostrT --> ciphers
  hashes --> nostrT
```

| Technology | Version | Where used | How we use it | Why this choice (alternative rejected) |
|---|---|---|---|---|
| React Native | 0.88.2 | `src/ui/*`, `App.tsx` | All screens and components | One codebase for Android **and** web (rejected: separate native + web apps) |
| React | 19.3.0 | `src/ui/*`, `src/ads/*` | Components, hooks, context for ads | Standard for React Native |
| Expo SDK | ~58.1.5 | `index.ts`, `app.json`, `plugins/` | App config, prebuild, web export, config plugin for release signing | No hand-edited native folders. `android/` is generated (rejected: bare React Native) |
| react-native-web + react-dom | 0.21 / 19.3 | web build (`expo export`) | Renders the same components in the browser | The web app is the same code as the phone app, so behaviour can't drift |
| @expo/metro-runtime | ~58.0 | web bundle | Metro runtime for the web export | Required by Expo's web output |
| expo-dev-client | ~58.0 | debug builds only | Dev app that loads JS from Metro over `adb reverse` | Test on a phone without a 10+ minute release build each time |
| nostr-tools | ^2.26 | `src/net/nostrTransport.ts`, `src/ui/useRoom.ts`, `App.tsx` | Relay pool, event signing/verification, kind 30078 replaceable events, NIP-40 expiry, per-room keys | **No server**: public relays are a free, redundant message bus anyone can use (rejected: own server, Firebase, WebRTC-only, which needs signalling and TURN servers) |
| Schnorr / secp256k1 | via nostr-tools | every message | Every event is signed by a per-room key, HMAC(device secret, room) | Stops impersonation; per-room keys can't be linked across games |
| @noble/ciphers | ^2.5 | `src/net/roomCrypto.ts` | AES-256-GCM payloads, topic as associated data | Relays can't read or alter game messages; audited, pure JS (works on Hermes and web) |
| @noble/hashes | ^2.5 | `src/engine/hash.ts`, `src/lib/storage.ts`, `src/net/links.ts` | SHA-256 commitments, HMAC key derivation, SHA-256 counter-mode RNG | Deterministic and identical on every device; audited, pure JS |
| react-native-get-random-values | ^2.1 | `index.ts` | Secure `crypto.getRandomValues` on Android | Seeds, salts and keys need a CSPRNG |
| AsyncStorage | 2.2.0 | `src/lib/storage.ts` | Device secret, display name, preferences, per-round secrets (seed, grid, salt), last room | Survives app restarts so a player can still reveal/claim; no account needed (rejected: any cloud storage) |
| expo-clipboard | ~58.0 | `src/lib/platform.ts` | Copy / paste invite links | Native clipboard on Android, the same API on web |
| expo-haptics | ~58.0 | `src/lib/platform.ts` | Tap feedback, "your turn" buzz | Native feel (no-op on web) |
| react-native-safe-area-context | ~5.11 | `App.tsx` | Keeps content clear of notches and system bars | Standard for edge-to-edge Android |
| expo-status-bar / expo-system-ui | ~58.0 | `App.tsx` / `app.json` | Light status bar; dark system UI background | Matches the dark theme on Android |
| expo-linking | ~58.0 | — | Installed but **not imported** (React Native's `Linking` handles deep links in `App.tsx`) | Candidate for removal |
| TypeScript | ~6.0 | everywhere | Strict typing, `npm run typecheck` | Catches protocol/schema mistakes at compile time |
| Vitest | ^4.1 | `tests/*.test.ts` | Engine unit tests + multi-peer simulations (fake clock, reordering, duplication, adversarial peers) | Fast and runs TS directly; the whole protocol is tested without a network |
| tsx + ws | ^4.23 / ^8.23 | `scripts/smoke-relays.ts` | 3 Node peers play a real game over the public relays | Proves the live network path, not just the simulation |
| playwright-core | ^1.66 | `scripts/e2e-web.mjs`, `scripts/e2e-stale-link.mjs` | Headless Chrome players: full game, stale and host-left links | Real-browser checks without downloading browsers (uses the system Chrome) |
| gh-pages | ^6.3 | `npm run deploy:web` | Publishes `dist/` to the `gh-pages` branch | Free static hosting for a serverless app (rejected: paid hosting) |
| Gradle (via Expo prebuild) | Expo-managed | `npm run android:*` | Signed AAB/APK with the upload keystore (`plugins/withReleaseSigning.js`) | Local builds, no cloud build account needed (EAS is an alternative) |

---

## 7. What is stored where

| Data | Where | Lifetime | Who can read it |
|---|---|---|---|
| Room id + room key + host public key | Invite link `#fragment` | As long as the link is shared | Anyone with the link |
| Game messages (hello, roster, commit, reveal, call, skip, bingo, resign, leave) | Public Nostr relays, encrypted | Expire after 6 h (NIP-40); presence events are replaceable | Relays see only ciphertext + a random topic |
| Device secret, display name, preferences | AsyncStorage (localStorage on web) | Until the app is uninstalled or site data is cleared | Only this device |
| Per-round secrets (seed, grid, salt) | AsyncStorage | 6 h | Only this device until revealed (seed at start, grid only in a BINGO claim) |
| Web app bundle | GitHub Pages | Until redeployed | Public |

_Keep this document in step with the code: update it when modules, dependencies, messages or flows change._
