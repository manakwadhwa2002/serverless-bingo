import { SimplePool } from 'nostr-tools/pool';
import { finalizeEvent, getPublicKey, verifyEvent, type Event } from 'nostr-tools/pure';
import type { Envelope } from '../engine/protocol';
import { EVENT_KIND, EVENT_TTL_SECONDS, RELAYS } from '../config';
import { decryptJson, encryptJson, MAX_CIPHERTEXT_CHARS, roomTopic } from './roomCrypto';
import { hmacSha256, bytesToHex } from '../engine/hash';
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
  private synced = false;
  private reopenTimer: ReturnType<typeof setTimeout> | null = null;
  private backoffMs = 2000;
  private opened = 0;
  private health: ReturnType<typeof setInterval> | null = null;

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
    this.health = setInterval(() => {
      if (this.status().connected < this.relays.length) this.scheduleReopen();
      else this.backoffMs = 2000;
    }, 20000);
  }

  private open() {
    if (this.closed) return;
    // First open fetches the room's history; re-opens only need the recent window.
    const lookback = this.opened++ === 0 ? EVENT_TTL_SECONDS : 600;
    const since = Math.floor(Date.now() / 1000) - lookback;
    this.sub = this.pool.subscribeMany(this.relays, { kinds: [EVENT_KIND], '#t': [this.topic], since }, {
      onevent: (ev: Event) => {
        this.backoffMs = 2000;
        this.onEvent(ev);
      },
      // End of stored history: everything the room had (incl. the host's latest presence) is in.
      // maxWait caps it so a slow/dead relay can't hold the "is anyone here?" answer hostage.
      maxWait: 3000,
      oneose: () => {
        this.synced = true;
      },
      // nostr-tools drops relays whose first connection failed; when any relay's subscription
      // closes, re-subscribe to all of them with backoff so a flaky start never leaves us deaf.
      onclose: () => this.scheduleReopen(),
    });
  }

  private scheduleReopen() {
    if (this.closed || this.reopenTimer) return;
    this.reopenTimer = setTimeout(() => {
      this.reopenTimer = null;
      this.reconnect();
    }, this.backoffMs);
    this.backoffMs = Math.min(this.backoffMs * 2, 30000);
  }

  /** Close and re-open the subscription on every relay. Duplicates are filtered by event id. */
  reconnect() {
    if (this.closed) return;
    try {
      this.sub?.close();
    } catch {}
    this.open();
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

  publish(env: Envelope, replaceKey: string): Promise<void> {
    if (this.closed) return Promise.resolve();
    const now = Math.floor(Date.now() / 1000);
    // The replaceable-event key is keyed with the room secret so relays can't read round numbers
    // or message types from it.
    const d = bytesToHex(hmacSha256(this.key, `sbingo/d/v1|${replaceKey}`)).slice(0, 40);
    const ev = finalizeEvent(
      {
        kind: EVENT_KIND,
        created_at: now,
        tags: [
          ['d', d],
          ['t', this.topic],
          ['expiration', String(now + EVENT_TTL_SECONDS)],
        ],
        content: encryptJson(env, this.key, this.topic),
      },
      this.sk,
    );
    this.seen.add(ev.id);
    // Local loopback so our own state never waits on the network. Same (second-granular)
    // timestamp the relays will show everyone else, so all peers compute the same start time.
    queueMicrotask(() => this.emit(this.selfPk, env, now * 1000));
    const sends = this.pool.publish(this.relays, ev).map((p) => p.then(() => undefined));
    for (const p of sends) p.catch(() => {});
    const timeout = new Promise<void>((resolve) => setTimeout(resolve, 2500));
    return Promise.race([Promise.any(sends).catch(() => undefined), timeout]);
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
    return { connected, total: this.relays.length, synced: this.synced };
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.handlers.clear();
    if (this.reopenTimer) clearTimeout(this.reopenTimer);
    if (this.health) clearInterval(this.health);
    try {
      this.sub?.close();
      this.pool.destroy();
    } catch {}
  }
}
