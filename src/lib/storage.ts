import AsyncStorage from '@react-native-async-storage/async-storage';
import { randomBytes } from '@noble/hashes/utils.js';
import { getPublicKey } from 'nostr-tools/pure';
import { bytesToHex, hexToBytes, hmacSha256, isHex64 } from '../engine/hash';
import { inviteCode, parseInvite, RoomInvite } from '../net/links';
import type { SeedStore } from '../session/RoomSession';

const K_SECRET = 'sb.deviceSecret.v1';
const K_NAME = 'sb.name.v1';
const K_LAST = 'sb.lastRoom.v1';
const K_PREFS = 'sb.prefs.v1';
const seedKey = (roomId: string) => `sb.seeds.v1.${roomId}`;

let secretCache: Uint8Array | null = null;

/** A random device secret; never leaves the device. No account, no login. */
export async function deviceSecret(): Promise<Uint8Array> {
  if (secretCache) return secretCache;
  const stored = await AsyncStorage.getItem(K_SECRET);
  if (stored && isHex64(stored)) {
    secretCache = hexToBytes(stored);
  } else {
    secretCache = randomBytes(32);
    await AsyncStorage.setItem(K_SECRET, bytesToHex(secretCache));
  }
  return secretCache;
}

/**
 * A separate signing key per room (derived from the device secret), so a player's games
 * cannot be linked to each other by relays, yet a player keeps the same identity on rejoin.
 */
export async function roomSecretKey(roomId: string): Promise<Uint8Array> {
  return hmacSha256(await deviceSecret(), `sbingo/roomkey/v1|${roomId}`);
}

export async function roomPublicKey(roomId: string): Promise<string> {
  return getPublicKey(await roomSecretKey(roomId));
}

export async function loadName(): Promise<string> {
  return (await AsyncStorage.getItem(K_NAME)) ?? '';
}

export async function saveName(name: string) {
  await AsyncStorage.setItem(K_NAME, name);
}

export interface Prefs {
  autoDaub: boolean;
  haptics: boolean;
}

export async function loadPrefs(): Promise<Prefs> {
  try {
    return { autoDaub: false, haptics: true, ...JSON.parse((await AsyncStorage.getItem(K_PREFS)) ?? '{}') };
  } catch {
    return { autoDaub: false, haptics: true };
  }
}

export async function savePrefs(p: Prefs) {
  await AsyncStorage.setItem(K_PREFS, JSON.stringify(p));
}

export async function saveLastRoom(inv: RoomInvite | null) {
  if (!inv) await AsyncStorage.removeItem(K_LAST);
  else await AsyncStorage.setItem(K_LAST, JSON.stringify({ code: inviteCode(inv), at: Date.now() }));
}

export async function loadLastRoom(maxAgeMs = 6 * 3600 * 1000): Promise<RoomInvite | null> {
  try {
    const v = JSON.parse((await AsyncStorage.getItem(K_LAST)) ?? 'null');
    if (!v || Date.now() - v.at > maxAgeMs) return null;
    return parseInvite(v.code);
  } catch {
    return null;
  }
}

/** Commit-reveal seeds survive an app restart, so a player can still reveal after rejoining. */
export async function loadSeedStore(roomId: string): Promise<SeedStore> {
  let map: Record<string, string> = {};
  try {
    map = JSON.parse((await AsyncStorage.getItem(seedKey(roomId))) ?? '{}');
  } catch {}
  return {
    get: (r) => map[String(r)],
    set: (r, s) => {
      map[String(r)] = s;
      AsyncStorage.setItem(seedKey(roomId), JSON.stringify(map)).catch(() => {});
    },
  };
}
