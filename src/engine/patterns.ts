import { Card, GridSize, FREE } from './card';

export type PatternId = 'line' | 'corners' | 'x' | 'frame' | 'blackout';

export const PATTERNS: { id: PatternId; name: string; description: string }[] = [
  { id: 'line', name: 'Single line', description: 'Any full row, column or diagonal.' },
  { id: 'corners', name: 'Four corners', description: 'All four corner squares.' },
  { id: 'x', name: 'Letter X', description: 'Both diagonals.' },
  { id: 'frame', name: 'Picture frame', description: 'Every square on the outer edge.' },
  { id: 'blackout', name: 'Blackout', description: 'Every square on the card (coverall).' },
];

export function isPatternId(v: unknown): v is PatternId {
  return typeof v === 'string' && PATTERNS.some((p) => p.id === v);
}

/** All cell-index sets that satisfy the pattern; completing any one of them wins. */
export function patternVariants(size: GridSize, id: PatternId): number[][] {
  const idx = (r: number, c: number) => r * size + c;
  const range = [...Array(size).keys()];
  const diag1 = range.map((i) => idx(i, i));
  const diag2 = range.map((i) => idx(i, size - 1 - i));
  switch (id) {
    case 'line':
      return [
        ...range.map((r) => range.map((c) => idx(r, c))),
        ...range.map((c) => range.map((r) => idx(r, c))),
        diag1,
        diag2,
      ];
    case 'corners':
      return [[idx(0, 0), idx(0, size - 1), idx(size - 1, 0), idx(size - 1, size - 1)]];
    case 'x':
      return [[...new Set([...diag1, ...diag2])]];
    case 'frame': {
      const cells: number[] = [];
      for (let r = 0; r < size; r++)
        for (let c = 0; c < size; c++) if (r === 0 || c === 0 || r === size - 1 || c === size - 1) cells.push(idx(r, c));
      return [cells];
    }
    case 'blackout':
      return [[...Array(size * size).keys()]];
  }
}

/**
 * The 0-based index in the call order at which the card first satisfies the pattern.
 * Because every number is eventually called, this is always finite.
 */
export function completionIndex(card: Card, order: readonly number[], id: PatternId): number {
  const pos = new Map<number, number>();
  order.forEach((n, i) => pos.set(n, i));
  let best = Infinity;
  for (const variant of patternVariants(card.size, id)) {
    let worst = -1;
    for (const cell of variant) {
      const n = card.cells[cell];
      if (n === FREE) continue;
      const p = pos.get(n);
      if (p === undefined) {
        worst = Infinity;
        break;
      }
      if (p > worst) worst = p;
    }
    if (worst < best) best = worst;
  }
  return best;
}

/** Whether the card satisfies the pattern given the set of called numbers. */
export function isComplete(card: Card, called: ReadonlySet<number>, id: PatternId): boolean {
  return patternVariants(card.size, id).some((v) => v.every((cell) => card.cells[cell] === FREE || called.has(card.cells[cell])));
}

/** Cells of the first satisfied variant (for highlighting the winning line). */
export function winningCells(card: Card, called: ReadonlySet<number>, id: PatternId): number[] {
  return patternVariants(card.size, id).find((v) => v.every((cell) => card.cells[cell] === FREE || called.has(card.cells[cell]))) ?? [];
}
