import { HashRng, shuffle } from './rng';
import { GridSize } from './card';
import { bytesToHex, sha256Bytes, sha256Hex } from './hash';

/**
 * Commit–reveal randomness (used for the turn order and tie-breaks).
 * 1. Every player picks a secret 32-byte seed and broadcasts commit = H(domain|room|round|pubkey|seed),
 *    together with a commitment to their (secret) card.
 * 2. Only after every commit is known does anyone reveal their seed. Each reveal carries the hash of the
 *    full commit set, so a player who sent different commits to different peers is detected.
 * 3. The combined seed is H(all seeds ordered by pubkey). No player can choose it.
 * Cards stay secret until a player claims BINGO; the claim reveals the card, and every peer checks it
 * against the card commitment made before the game started.
 */
export function commitFor(seedHex: string, pubkey: string, roomId: string, round: number): string {
  return sha256Hex(`sbingo/commit/v1|${roomId}|${round}|${pubkey}|${seedHex}`);
}

export function cardCommitFor(cells: number[], saltHex: string, pubkey: string, roomId: string, round: number): string {
  return sha256Hex(`sbingo/card/v1|${roomId}|${round}|${pubkey}|${cells.join(',')}|${saltHex}`);
}

/** commits[pk] is "seedCommit:cardCommit". */
export function commitSetHash(commits: Record<string, string>): string {
  const keys = Object.keys(commits).sort();
  return sha256Hex('sbingo/commitset/v2|' + keys.map((k) => `${k}:${commits[k]}`).join(','));
}

export function combineSeeds(reveals: Record<string, string>, roomId: string, round: number): Uint8Array {
  const keys = Object.keys(reveals).sort();
  return sha256Bytes(`sbingo/combined/v1|${roomId}|${round}|` + keys.map((k) => `${k}:${reveals[k]}`).join(','));
}

export interface RoundSettings {
  size: GridSize;
  /** Time each player has to cut a number on their turn. */
  callMs: number;
}

export interface DerivedRound {
  seedHex: string;
  /** Turn order (a fair shuffle of the players). */
  order: string[];
}

export function deriveRound(combined: Uint8Array, players: string[]): DerivedRound {
  const order = shuffle([...players].sort(), new HashRng(combined, 'order'));
  return { seedHex: bytesToHex(combined), order };
}

/** Fair tie-break between players who completed on the same cut: derived from the shared seed, so nobody can bias it. */
export function tieBreak(seedHex: string, slot: number, tied: string[]): string {
  const sorted = [...tied].sort();
  const rng = new HashRng(sha256Bytes(seedHex), `tie:${slot}`);
  return sorted[rng.int(sorted.length)];
}
