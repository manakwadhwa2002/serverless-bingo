import { HashRng, shuffle } from './rng';

/**
 * Turn-based BINGO (the classic pen-and-paper game):
 * every player arranges the numbers 1..n² on their own n×n grid. Players take turns cutting a
 * number; it is cut on every card. Each fully cut row, column or diagonal crosses off one letter
 * of B-I-N-G-O. The first to complete n lines (5 on the classic 5×5) wins.
 */
export type GridSize = 3 | 4 | 5;
export const GRID_SIZES: GridSize[] = [3, 4, 5];

export interface Card {
  size: GridSize;
  /** Row-major permutation of 1..size². */
  cells: number[];
}

export const maxNumber = (size: GridSize) => size * size;
/** Lines needed to win: one per letter, B-I-N-G-O on 5×5 (B-I-N on 3×3, B-I-N-G on 4×4). */
export const targetLines = (size: GridSize) => size;
export const lettersFor = (size: GridSize) => 'BINGO'.slice(0, targetLines(size));

export function randomCard(size: GridSize, rng: HashRng): Card {
  return { size, cells: shuffle([...Array(maxNumber(size))].map((_, i) => i + 1), rng) };
}

export function isValidCard(size: GridSize, cells: unknown): cells is number[] {
  if (!Array.isArray(cells) || cells.length !== maxNumber(size)) return false;
  const seen = new Set<number>();
  for (const n of cells) {
    if (!Number.isInteger(n) || n < 1 || n > maxNumber(size) || seen.has(n)) return false;
    seen.add(n);
  }
  return true;
}

const lineCache = new Map<number, number[][]>();
/** Cell-index sets for every row, column and both diagonals. */
export function allLines(size: GridSize): number[][] {
  const hit = lineCache.get(size);
  if (hit) return hit;
  const r = [...Array(size).keys()];
  const lines = [
    ...r.map((row) => r.map((c) => row * size + c)),
    ...r.map((col) => r.map((row) => row * size + col)),
    r.map((i) => i * size + i),
    r.map((i) => i * size + (size - 1 - i)),
  ];
  lineCache.set(size, lines);
  return lines;
}

/** Fully cut lines (as cell-index arrays) on a card. */
export function completedLines(card: Card, cut: ReadonlySet<number>): number[][] {
  return allLines(card.size).filter((line) => line.every((i) => cut.has(card.cells[i])));
}

export function lineCount(card: Card, cut: ReadonlySet<number>): number {
  return completedLines(card, cut).length;
}

export function hasBingo(card: Card, cut: ReadonlySet<number>): boolean {
  return lineCount(card, cut) >= targetLines(card.size);
}

/** Index in `sequence` of the cut that first gives this card BINGO, or -1. */
export function completionIndex(card: Card, sequence: readonly number[]): number {
  const cut = new Set<number>();
  for (let i = 0; i < sequence.length; i++) {
    cut.add(sequence[i]);
    if (hasBingo(card, cut)) return i;
  }
  return -1;
}

/**
 * A sensible number to cut for this card: the uncut number that most advances the lines that are
 * already furthest along. Used for auto-play on timeout and by practice bots.
 */
export function suggestNumber(card: Card, cut: ReadonlySet<number>): number | null {
  let best: number | null = null;
  let bestScore = -1;
  const lines = allLines(card.size);
  for (let i = 0; i < card.cells.length; i++) {
    const n = card.cells[i];
    if (cut.has(n)) continue;
    let score = 0;
    for (const line of lines) {
      if (!line.includes(i)) continue;
      const done = line.filter((j) => cut.has(card.cells[j])).length;
      score += (done + 1) ** 2;
    }
    if (score > bestScore) {
      bestScore = score;
      best = n;
    }
  }
  return best;
}
