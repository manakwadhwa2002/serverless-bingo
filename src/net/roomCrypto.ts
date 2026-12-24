import { gcm } from '@noble/ciphers/aes.js';
import { randomBytes, utf8ToBytes } from '@noble/hashes/utils.js';
import { fromBase64Url, sha256Hex, toBase64Url } from '../engine/hash';

const NONCE_LEN = 12;
export const MAX_CIPHERTEXT_CHARS = 6000;

/** Public topic tag for relay filtering. Derived from the secret so outsiders can't guess it. */
export function roomTopic(roomId: string, key: Uint8Array): string {
  return sha256Hex(`sbingo/topic/v1|${roomId}|${toBase64Url(key)}`).slice(0, 40);
}

/** AES-256-GCM. The topic is bound as associated data, so ciphertext can't be moved between rooms. */
export function encryptJson(obj: unknown, key: Uint8Array, aad: string): string {
  const nonce = randomBytes(NONCE_LEN);
  const ct = gcm(key, nonce, utf8ToBytes(aad)).encrypt(utf8ToBytes(JSON.stringify(obj)));
  const out = new Uint8Array(NONCE_LEN + ct.length);
  out.set(nonce, 0);
  out.set(ct, NONCE_LEN);
  return toBase64Url(out);
}

export function decryptJson(content: string, key: Uint8Array, aad: string): unknown | null {
  if (typeof content !== 'string' || content.length > MAX_CIPHERTEXT_CHARS) return null;
  const raw = fromBase64Url(content);
  if (!raw || raw.length < NONCE_LEN + 16) return null;
  try {
    const pt = gcm(key, raw.slice(0, NONCE_LEN), utf8ToBytes(aad)).decrypt(raw.slice(NONCE_LEN));
    return JSON.parse(new TextDecoder().decode(pt));
  } catch {
    return null; // tampered, wrong key, or not JSON
  }
}
