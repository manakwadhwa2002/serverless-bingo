import { SimplePool } from 'nostr-tools/pool';
import { finalizeEvent, getPublicKey, verifyEvent, type Event } from 'nostr-tools/pure';
import type { Envelope } from '../engine/protocol';
import { EVENT_KIND, EVENT_TTL_SECONDS, RELAYS } from '../config';
import { decryptJson, encryptJson, MAX_CIPHERTEXT_CHARS, roomTopic } from './roomCrypto';
import type { Transport, TransportStatus } from './transport';

type Handler = (sender: string, raw: unknown, ts?: number) => void;

/**
 * Room channel over public Nostr relays. No relay is trusted: events are Schnorr-signed
 * (sender authenticity), AES-GCM encrypted with the room key (secrecy + integrity), and
 * published to every relay so the game survives individual relay outages.
 */
export class NostrTransport implements Transport {
  readonly selfPk: string;
  private pool: SimplePool;
  private topic: string;
  private handlers = new Set<Handler>();
  private seen = new Set<string>();
  private sub: { close: () => void } | null = null;
  private closed = false;
  private connected = new Set<string>();

  constructor(
    private readonly roomId: string,
    private readonly key: Uint8Array,
    private readonly sk: Uint8Array,
    private readonly relays: string[] = RELAYS,
  ) {
    this.selfPk = getPublicKey(sk);
    this.topic = roomTopic(roomId, key);
    this.pool = new SimplePool({ enablePing: true, enableReconnect: true });
    this.pool.onRelayConnectionSuccess = (url) => this.connected.add(url);
    this.pool.onRelayConnectionFailure = (url) => this.connected.delete(url);
    this.open();
  }

  private open() {
    const since = Math.floor(Date.now() / 1000) - EVENT_TTL_SECONDS;
    this.sub = this.pool.subscribeMany(this.relays, { kinds: [EVENT_KIND], '#t': [this.topic], since }, {
      onevent: (ev: Event) => this.onEvent(ev),
    });
  }

  private onEvent(ev: Event) {
    if (this.closed || this.seen.has(ev.id)) return;
    this.seen.add(ev.id);
    if (this.seen.size > 5000) this.seen.clear();
    if (ev.kind !== EVENT_KIND || typeof ev.content !== 'string' || ev.content.length > MAX_CIPHERTEXT_CHARS) return;
    if (!ev.tags.some((t) => t[0] === 't' && t[1] === this.topic)) return;
    if (!verifyEvent(ev)) return; // pool verifies too; never rely on a single check
    const payload = decryptJson(ev.content, this.key, this.topic);
    if (payload === null) return;
    this.emit(ev.pubkey, payload, ev.created_at * 1000);
  }

  private emit(sender: string, payload: unknown, ts?: number) {
    for (const h of this.handlers) {
      try {
        h(sender, payload, ts);
      } catch (e) {
        console.warn('handler error', e);
      }
    }
  }

  publish(env: Envelope, replaceKey: string): void {
    if (this.closed) return;
    const now = Math.floor(Date.now() / 1000);
    const ev = finalizeEvent(
      {
        kind: EVENT_KIND,
        created_at: now,
        tags: [
          ['d', `${this.topic}:${replaceKey}`],
          ['t', this.topic],
          ['expiration', String(now + EVENT_TTL_SECONDS)],
        ],
        content: encryptJson(env, this.key, this.topic),
      },
      this.sk,
    );
    this.seen.add(ev.id);
    // Local loopback so our own state never waits on the network.
    queueMicrotask(() => this.emit(this.selfPk, env));
    for (const p of this.pool.publish(this.relays, ev)) p.catch(() => {});
  }

  subscribe(handler: Handler): () => void {
    this.handlers.add(handler);
    return () => this.handlers.delete(handler);
  }

  status(): TransportStatus {
    let connected = 0;
    try {
      for (const [, ok] of this.pool.listConnectionStatus()) if (ok) connected++;
    } catch {
      connected = this.connected.size;
    }
    return { connected, total: this.relays.length };
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.handlers.clear();
    try {
      this.sub?.close();
      this.pool.destroy();
    } catch {}
  }
}
