import type { Envelope } from '../engine/protocol';

/**
 * A broadcast channel for one room. Implementations must guarantee that `sender` is
 * authenticated (e.g. a verified signature) — the session trusts nothing else about a message.
 */
export interface Transport {
  readonly selfPk: string;
  /** Resolves once at least one relay accepted the event (or after a short timeout). */
  publish(env: Envelope, replaceKey: string): Promise<void>;
  /** Re-open subscriptions (e.g. when the app returns to the foreground). */
  reconnect?(): void;
  /** `ts` is the sender-signed timestamp in ms, when the transport has one. */
  subscribe(handler: (sender: string, raw: unknown, ts?: number) => void): () => void;
  status(): TransportStatus;
  close(): void;
}

export interface TransportStatus {
  connected: number;
  total: number;
  /** True once stored history has been delivered (relays sent EOSE, or a short wait passed). */
  synced?: boolean;
}
