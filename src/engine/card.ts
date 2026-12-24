import { HashRng, shuffle } from './rng';

export type GridSize = 3 | 4 | 5;
export const GRID_SIZES: GridSize[] = [3, 4, 5];
export const NUMBERS_PER_COLUMN = 15;
export const FREE = 0;

export interface Card {
  size: GridSize;
  /** Row-major cells. FREE (0) marks the free centre square on 5x5. */
  cells: number[];
}

export function maxNumber(size: GridSize): number {
  return size * NUMBERS_PER_COLUMN;
}

export function columnLetter(size: GridSize, col: number): string {
  // 5x5 uses the classic B-I-N-G-O headers; smaller grids use the first letters.
  return 'BINGO'[col] ?? '';
}

/** Column index (0-based) a number belongs to: B 1–15, I 16–30, N 31–45, G 46–60, O 61–75. */
export function columnOf(n: number): number {
  return Math.floor((n - 1) / NUMBERS_PER_COLUMN);
}

export function callLabel(n: number): string {
  return `${'BINGO'[columnOf(n)]}-${n}`;
}

export function generateCard(size: GridSize, rng: HashRng): Card {
  const cells = new Array<number>(size * size).fill(FREE);
  for (let c = 0; c < size; c++) {
    const pool: number[] = [];
    for (let k = 1; k <= NUMBERS_PER_COLUMN; k++) pool.push(c * NUMBERS_PER_COLUMN + k);
    const picked = shuffle(pool, rng).slice(0, size);
    for (let r = 0; r < size; r++) cells[r * size + c] = picked[r];
  }
  if (size === 5) cells[12] = FREE; // classic free centre square
  return { size, cells };
}

/** The full call order: a uniform permutation of 1..15*size. */
export function generateDrawOrder(size: GridSize, rng: HashRng): number[] {
  const all: number[] = [];
  for (let n = 1; n <= maxNumber(size); n++) all.push(n);
  return shuffle(all, rng);
}

export function isFreeCell(card: Card, idx: number): boolean {
  return card.cells[idx] === FREE;
}
