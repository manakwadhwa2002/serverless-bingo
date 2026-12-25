import { sha256 } from '@noble/hashes/sha2.js';
import { concatBytes, utf8ToBytes } from '@noble/hashes/utils.js';

/**
 * Deterministic, platform-independent RNG: SHA-256 in counter mode over (seed, label).
 * Every peer that knows the combined seed derives exactly the same numbers.
 */
export class HashRng {
  private counter = 0;
  private block: Uint8Array = new Uint8Array(0);
  private pos = 0;
  private readonly prefix: Uint8Array;

  constructor(seed: Uint8Array, label: string) {
    this.prefix = concatBytes(seed, utf8ToBytes('|' + label + '|'));
  }

  private refill() {
    const c = new Uint8Array(4);
    new DataView(c.buffer).setUint32(0, this.counter++);
    this.block = sha256(concatBytes(this.prefix, c));
    this.pos = 0;
  }

  nextU32(): number {
    if (this.pos + 4 > this.block.length) this.refill();
    const b = this.block;
    const p = this.pos;
    this.pos += 4;
    return ((b[p] << 24) | (b[p + 1] << 16) | (b[p + 2] << 8) | b[p + 3]) >>> 0;
  }

  /** Uniform integer in [0, n) using rejection sampling (no modulo bias). */
  int(n: number): number {
    if (!Number.isInteger(n) || n <= 0 || n > 0x100000000) throw new Error('bad range');
    const limit = Math.floor(0x100000000 / n) * n;
    for (;;) {
      const x = this.nextU32();
      if (x < limit) return x % n;
    }
  }
}

/** Fisher–Yates shuffle (returns a new array). */
export function shuffle<T>(items: readonly T[], rng: HashRng): T[] {
  const a = items.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = rng.int(i + 1);
    const t = a[i];
    a[i] = a[j];
    a[j] = t;
  }
  return a;
}
