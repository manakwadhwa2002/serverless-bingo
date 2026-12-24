import type { Envelope } from '../engine/protocol';

/**
 * A broadcast channel for one room. Implementations must guarantee that `sender` is
 * authenticated (e.g. a verified signature) — the session trusts nothing else about a message.
 */
export interface Transport {
  readonly selfPk: string;
  publish(env: Envelope, replaceKey: string): void;
  /** `ts` is the sender-signed timestamp in ms, when the transport has one. */
  subscribe(handler: (sender: string, raw: unknown, ts?: number) => void): () => void;
  status(): TransportStatus;
  close(): void;
}

export interface TransportStatus {
  connected: number;
  total: number;
}
