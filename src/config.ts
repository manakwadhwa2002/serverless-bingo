/** Public URL of the web build (GitHub Pages). Share links point here so they open on any device. */
export const PUBLIC_WEB_URL = 'https://manakwadhwa2002.github.io/serverless-bingo/';

/** Custom scheme registered by the Android/iOS app (see app.json `scheme`). */
export const APP_SCHEME = 'serverlessbingo';

/**
 * Public Nostr relays used as a decentralized message bus. Nobody runs a server for this app:
 * every message is signed by the player's key, encrypted with the room key, and published to
 * all relays at once. Any one relay staying up is enough for a game to work.
 */
export const RELAYS = [
  'wss://nos.lol',
  'wss://relay.primal.net',
  'wss://nostr.mom',
  'wss://offchain.pub',
  'wss://relay.snort.social',
  'wss://relay.nostr.net',
  'wss://relay.damus.io',
];

/** NIP-78 application-specific data (parameterised replaceable). Widely accepted by relays. */
export const EVENT_KIND = 30078;

/** Relays are asked to delete room events after this long (NIP-40). */
export const EVENT_TTL_SECONDS = 6 * 60 * 60;

export const TIMING = {
  /** Presence heartbeat. */
  helloEveryMs: 8000,
  /** A guest who hasn't heard a live host heartbeat this long after joining is told the game isn't there. */
  hostSearchMs: 15000,
  /** Peer counts as offline after this long without any message. */
  offlineAfterMs: 30000,
  /** Re-broadcast own messages for the current round (covers events a relay dropped). */
  rebroadcastEveryMs: 4000,
  /** Time to arrange your card before the app locks it in automatically. */
  arrangeMs: 45000,
  /** Host drops players who have not locked in / revealed within these times. */
  commitTimeoutMs: 75000,
  revealTimeoutMs: 30000,
  /** Pause after the turn order is known before the first turn (also covers the start ad). */
  firstTurnDelayMs: 4000,
  /** After a turn times out, the next player may skip a silent player after this extra grace. */
  skipGraceMs: 10000,
  /** After the first valid BINGO, wait this long for other claims on the same cut (ties). */
  claimGraceMs: 5000,
};

export const APP_VERSION = '1.1.0';
