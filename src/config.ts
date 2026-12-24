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
  /** Peer counts as offline after this long without any message. */
  offlineAfterMs: 30000,
  /** Re-broadcast own commit/reveal/roster while a round is being set up (covers dropped events). */
  rebroadcastEveryMs: 4000,
  /** Host drops players who have not committed / revealed within this time. */
  commitTimeoutMs: 30000,
  revealTimeoutMs: 30000,
  /** Countdown between the fair seed being known and the first call (also covers the start ad). */
  startDelayMs: 8000,
  /** If nobody calls BINGO, the game ends this many calls after the first card completed. */
  autoEndAfterCalls: 3,
  /** A claim referencing a call this far ahead of our clock is held until we catch up (clock skew). */
  claimSkewCalls: 2,
};

export const APP_VERSION = '1.0.0';
