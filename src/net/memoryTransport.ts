import type { Envelope } from '../engine/protocol';
import type { Transport, TransportStatus } from './transport';

type Handler = (sender: string, raw: unknown) => void;

/**
 * In-process broadcast bus used by tests and solo practice. Sender identity is attached by the
 * bus (equivalent to a verified signature). Delivery can be delayed, reordered, duplicated or
 * filtered per recipient to simulate hostile networks.
 */
export class MemoryBus {
  private peers = new Map<string, Set<Handler>>();
  queue: { from: string; to: string; payload: unknown }[] = [];
  /** Return false to drop a delivery; used to simulate partitions and equivocation. */
  filter: (from: string, to: string, payload: any) => boolean = () => true;
  manual = false;

  join(pk: string): MemoryTransport {
    this.peers.set(pk, new Set());
    return new MemoryTransport(pk, this);
  }

  _handlers(pk: string) {
    return this.peers.get(pk)!;
  }

  /** Deliver to one specific peer (used by tests to equivocate). */
  sendTo(from: string, to: string, payload: unknown) {
    for (const h of this.peers.get(to) ?? []) h(from, JSON.parse(JSON.stringify(payload)));
  }

  broadcast(from: string, payload: unknown) {
    for (const to of this.peers.keys()) {
      if (!this.filter(from, to, payload)) continue;
      if (this.manual) this.queue.push({ from, to, payload });
      else queueMicrotask(() => this.sendTo(from, to, payload));
    }
  }

  /** Flush queued deliveries, optionally shuffled and duplicated. */
  flush(opts: { shuffle?: () => number; duplicate?: boolean } = {}) {
    let guard = 0;
    while (this.queue.length && guard++ < 10000) {
      const q = this.queue.splice(0);
      if (opts.shuffle) q.sort(() => opts.shuffle!() - 0.5);
      for (const d of q) {
        this.sendTo(d.from, d.to, d.payload);
        if (opts.duplicate) this.sendTo(d.from, d.to, d.payload);
      }
    }
  }

  leave(pk: string) {
    this.peers.delete(pk);
  }
}

export class MemoryTransport implements Transport {
  constructor(readonly selfPk: string, private bus: MemoryBus) {}

  publish(env: Envelope): Promise<void> {
    this.bus.broadcast(this.selfPk, env);
    return Promise.resolve();
  }

  subscribe(handler: Handler): () => void {
    const hs = this.bus._handlers(this.selfPk);
    hs.add(handler);
    return () => hs.delete(handler);
  }

  status(): TransportStatus {
    return { connected: 1, total: 1, synced: true };
  }

  close(): void {
    this.bus.leave(this.selfPk);
  }
}
