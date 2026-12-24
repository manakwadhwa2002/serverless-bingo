import { randomBytes } from '@noble/hashes/utils.js';
import { fromBase64Url, isHex64, toBase64Url } from '../engine/hash';
import { APP_SCHEME, PUBLIC_WEB_URL } from '../config';

/**
 * Everything needed to join lives in the URL *fragment* (after '#'), which browsers never send
 * to the web server. The room key never leaves the players' devices except via relays, encrypted.
 */
export interface RoomInvite {
  roomId: string; // 16 base64url chars (96 bits)
  key: Uint8Array; // 32 bytes AES-256 key
  hostPk: string; // host's public key (hex) — only the host may set the roster
}

export function newRoomSecrets(): { roomId: string; key: Uint8Array } {
  return { roomId: toBase64Url(randomBytes(12)), key: randomBytes(32) };
}

export function inviteCode(inv: RoomInvite): string {
  return `${inv.roomId}.${toBase64Url(inv.key)}.${inv.hostPk}`;
}

export function inviteWebLink(inv: RoomInvite): string {
  return `${PUBLIC_WEB_URL}#j=${inviteCode(inv)}`;
}

export function inviteAppLink(inv: RoomInvite): string {
  return `${APP_SCHEME}://join#j=${inviteCode(inv)}`;
}

/** Accepts a full web/app link or a bare invite code. */
export function parseInvite(text: string | null | undefined): RoomInvite | null {
  if (!text) return null;
  const trimmed = text.trim();
  const m = trimmed.match(/(?:#|[?&])j=([A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]{43}\.[0-9a-f]{64})/) ?? trimmed.match(/^([A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]{43}\.[0-9a-f]{64})$/);
  if (!m) return null;
  const [roomId, keyStr, hostPk] = m[1].split('.');
  const key = fromBase64Url(keyStr);
  if (!key || key.length !== 32 || !isHex64(hostPk)) return null;
  return { roomId, key, hostPk };
}
