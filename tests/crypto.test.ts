import { describe, expect, it } from 'vitest';
import { decryptJson, encryptJson, roomTopic } from '../src/net/roomCrypto';
import { inviteCode, inviteWebLink, newRoomSecrets, parseInvite, inviteAppLink } from '../src/net/links';
import { finalizeEvent, generateSecretKey, getPublicKey, verifyEvent } from 'nostr-tools/pure';

describe('room crypto', () => {
  const { roomId, key } = newRoomSecrets();
  const topic = roomTopic(roomId, key);

  it('roundtrips and authenticates', () => {
    const c = encryptJson({ hello: 'world' }, key, topic);
    expect(decryptJson(c, key, topic)).toEqual({ hello: 'world' });
    expect(encryptJson({ a: 1 }, key, topic)).not.toBe(encryptJson({ a: 1 }, key, topic)); // random nonce
  });

  it('rejects tampering, wrong key, and cross-room replay', () => {
    const c = encryptJson({ x: 1 }, key, topic);
    const flipped = c.slice(0, 20) + (c[20] === 'A' ? 'B' : 'A') + c.slice(21);
    expect(decryptJson(flipped, key, topic)).toBeNull();
    expect(decryptJson(c, newRoomSecrets().key, topic)).toBeNull();
    expect(decryptJson(c, key, 'other-topic')).toBeNull();
    expect(decryptJson('', key, topic)).toBeNull();
    expect(decryptJson('x'.repeat(10000), key, topic)).toBeNull();
  });

  it('topic does not reveal the key or room id', () => {
    expect(topic).toMatch(/^[0-9a-f]{40}$/);
    expect(topic).not.toContain(roomId);
  });
});

describe('invite links', () => {
  const { roomId, key } = newRoomSecrets();
  const hostPk = getPublicKey(generateSecretKey());
  const inv = { roomId, key, hostPk };

  it('keeps all secrets in the fragment', () => {
    const link = inviteWebLink(inv);
    const [beforeHash] = link.split('#');
    expect(beforeHash).not.toContain(roomId);
    expect(link).toContain('#j=');
  });

  it('parses web links, app links and bare codes', () => {
    for (const t of [inviteWebLink(inv), inviteAppLink(inv), inviteCode(inv), `Join my game! ${inviteWebLink(inv)} see you`]) {
      const p = parseInvite(t);
      expect(p?.roomId).toBe(roomId);
      expect(p?.hostPk).toBe(hostPk);
      expect(p?.key).toEqual(key);
    }
  });

  it('rejects garbage', () => {
    expect(parseInvite('https://example.com/#j=abc')).toBeNull();
    expect(parseInvite('')).toBeNull();
    expect(parseInvite(inviteCode(inv).replace(hostPk, 'Z'.repeat(64)))).toBeNull();
  });
});

describe('signatures', () => {
  it('forged sender or content fails verification', () => {
    const sk = generateSecretKey();
    // JSON roundtrip = what arrives from a relay (drops nostr-tools' cached "verified" symbol)
    const ev = JSON.parse(JSON.stringify(finalizeEvent({ kind: 30078, created_at: 1, tags: [], content: 'hi' }, sk)));
    expect(verifyEvent({ ...ev })).toBe(true);
    expect(verifyEvent({ ...ev, content: 'bye' })).toBe(false);
    expect(verifyEvent({ ...ev, pubkey: getPublicKey(generateSecretKey()) })).toBe(false);
  });
});
