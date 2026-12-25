/**
 * Deterministic turn sequencing. Every peer derives the cut sequence from the same set of signed
 * messages, regardless of the order they arrived in:
 *
 *   slot s belongs to order[s % players]. For each slot, in order:
 *   1. the owner's lowest-numbered attempt (v) whose number hasn't been cut yet is used;
 *   2. otherwise, if the owner resigned or was disqualified, the slot is skipped;
 *   3. otherwise, if a skip for the slot is armed (owner timed out), the slot is skipped;
 *   4. otherwise the sequence stops here: it's the owner's turn.
 *
 * A real cut always beats a skip, so a skip can only take a turn from someone who really
 * didn't play it.
 */
export interface Cut {
  slot: number;
  n: number;
  by: string;
}

export interface TurnInput {
  order: string[];
  maxN: number;
  /** calls[slot][v] = number (only calls sent by the slot's owner are stored). */
  calls: Record<number, Record<number, number>>;
  /** Players who resigned or were disqualified (their empty slots are skipped). */
  out: ReadonlySet<string>;
  skipArmed: (slot: number) => boolean;
}

export interface TurnState {
  sequence: Cut[];
  /** First slot that is still open (the current turn), or -1 if the game can't continue. */
  slot: number;
  caller: string | null;
  allCut: boolean;
}

export const MAX_SLOTS = 500;

export function ownerOf(order: string[], slot: number): string {
  return order[slot % order.length];
}

export function deriveTurns(input: TurnInput): TurnState {
  const { order, maxN, calls, out, skipArmed } = input;
  const sequence: Cut[] = [];
  const cut = new Set<number>();
  const active = order.filter((pk) => !out.has(pk));
  for (let slot = 0; slot < MAX_SLOTS; slot++) {
    if (cut.size >= maxN) return { sequence, slot: -1, caller: null, allCut: true };
    const owner = ownerOf(order, slot);
    const attempts = calls[slot];
    let used = false;
    if (attempts) {
      const vs = Object.keys(attempts)
        .map(Number)
        .sort((a, b) => a - b);
      for (const v of vs) {
        const n = attempts[v];
        if (n >= 1 && n <= maxN && !cut.has(n)) {
          cut.add(n);
          sequence.push({ slot, n, by: owner });
          used = true;
          break;
        }
      }
    }
    if (used) continue;
    if (out.has(owner)) {
      if (active.length === 0) return { sequence, slot: -1, caller: null, allCut: false };
      continue;
    }
    if (skipArmed(slot)) continue;
    return { sequence, slot, caller: owner, allCut: false };
  }
  return { sequence, slot: -1, caller: null, allCut: false };
}
