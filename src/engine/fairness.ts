import { HashRng } from './rng';
import { Card, GridSize, generateCard, generateDrawOrder } from './card';
import { PatternId, completionIndex } from './patterns';
import { bytesToHex, sha256Bytes, sha256Hex } from './hash';

/**
 * Commit–reveal randomness.
 * 1. Every player picks a secret 32-byte seed and broadcasts commit = H(domain|room|round|pubkey|seed).
 * 2. Only after every commit is known does anyone reveal. Each reveal carries the hash of the full
 *    commit set, so a player who sent different commits to different peers is detected.
 * 3. The combined seed is H(all seeds ordered by pubkey). No player can choose it, because their
 *    seed was fixed (committed) before they saw anyone else's.
 */
export function commitFor(seedHex: string, pubkey: string, roomId: string, round: number): string {
  return sha256Hex(`sbingo/commit/v1|${roomId}|${round}|${pubkey}|${seedHex}`);
}

export function commitSetHash(commits: Record<string, string>): string {
  const keys = Object.keys(commits).sort();
  return sha256Hex('sbingo/commitset/v1|' + keys.map((k) => `${k}:${commits[k]}`).join(','));
}

export function combineSeeds(reveals: Record<string, string>, roomId: string, round: number): Uint8Array {
  const keys = Object.keys(reveals).sort();
  return sha256Bytes(`sbingo/combined/v1|${roomId}|${round}|` + keys.map((k) => `${k}:${reveals[k]}`).join(','));
}

export interface RoundSettings {
  size: GridSize;
  pattern: PatternId;
  callMs: number;
}

export interface DerivedRound {
  seedHex: string;
  order: number[];
  cards: Record<string, Card>;
  completion: Record<string, number>;
  /** Index in `order` of the call that produces the first bingo. */
  winIndex: number;
  /** Every player whose card completes on that call (ties share the win). */
  winners: string[];
}

export function deriveRound(combined: Uint8Array, settings: RoundSettings, players: string[]): DerivedRound {
  const order = generateDrawOrder(settings.size, new HashRng(combined, 'draw'));
  const cards: Record<string, Card> = {};
  const completion: Record<string, number> = {};
  for (const pk of players) {
    cards[pk] = generateCard(settings.size, new HashRng(combined, 'card:' + pk));
    completion[pk] = completionIndex(cards[pk], order, settings.pattern);
  }
  const winIndex = Math.min(...players.map((pk) => completion[pk]));
  const winners = players.filter((pk) => completion[pk] === winIndex).sort();
  return { seedHex: bytesToHex(combined), order, cards, completion, winIndex, winners };
}
