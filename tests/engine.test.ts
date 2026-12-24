import { describe, expect, it } from 'vitest';
import { HashRng, shuffle } from '../src/engine/rng';
import { columnOf, FREE, generateCard, generateDrawOrder, GridSize, maxNumber } from '../src/engine/card';
import { completionIndex, isComplete, PATTERNS, patternVariants } from '../src/engine/patterns';
import { combineSeeds, commitFor, commitSetHash, deriveRound } from '../src/engine/fairness';
import { parseEnvelope, sanitizeName } from '../src/engine/protocol';
import { fromBase64Url, toBase64Url, utf8ToBytes } from '../src/engine/hash';

const seed = (s: string) => utf8ToBytes(s.padEnd(32, '#'));

describe('rng', () => {
  it('is deterministic per seed and label', () => {
    const a = new HashRng(seed('x'), 'draw');
    const b = new HashRng(seed('x'), 'draw');
    const c = new HashRng(seed('x'), 'card');
    const seqA = [...Array(50)].map(() => a.int(75));
    expect([...Array(50)].map(() => b.int(75))).toEqual(seqA);
    expect([...Array(50)].map(() => c.int(75))).not.toEqual(seqA);
  });

  it('is roughly uniform (no modulo bias)', () => {
    const r = new HashRng(seed('u'), 'u');
    const buckets = new Array(7).fill(0);
    const N = 70000;
    for (let i = 0; i < N; i++) buckets[r.int(7)]++;
    for (const b of buckets) expect(Math.abs(b - N / 7)).toBeLessThan(N / 7 * 0.05);
  });

  it('shuffle is a permutation', () => {
    const items = [...Array(75).keys()];
    const s = shuffle(items, new HashRng(seed('s'), 's'));
    expect([...s].sort((a, b) => a - b)).toEqual(items);
    expect(s).not.toEqual(items);
  });
});

describe('cards', () => {
  for (const size of [3, 4, 5] as GridSize[]) {
    it(`${size}x${size} card follows column ranges, unique numbers`, () => {
      for (let k = 0; k < 200; k++) {
        const card = generateCard(size, new HashRng(seed('c' + k), 'card'));
        expect(card.cells.length).toBe(size * size);
        const nums = card.cells.filter((n) => n !== FREE);
        expect(new Set(nums).size).toBe(nums.length);
        card.cells.forEach((n, idx) => {
          if (n === FREE) {
            expect(size).toBe(5);
            expect(idx).toBe(12);
            return;
          }
          expect(columnOf(n)).toBe(idx % size);
          expect(n).toBeGreaterThanOrEqual(1);
          expect(n).toBeLessThanOrEqual(maxNumber(size));
        });
        if (size === 5) expect(card.cells[12]).toBe(FREE);
      }
    });
    it(`${size}x${size} draw order is a full permutation`, () => {
      const order = generateDrawOrder(size, new HashRng(seed('d'), 'draw'));
      expect([...order].sort((a, b) => a - b)).toEqual([...Array(maxNumber(size))].map((_, i) => i + 1));
    });
  }
});

describe('patterns', () => {
  it('variant counts', () => {
    expect(patternVariants(5, 'line').length).toBe(12);
    expect(patternVariants(3, 'line').length).toBe(8);
    expect(patternVariants(5, 'frame')[0].length).toBe(16);
    expect(patternVariants(5, 'x')[0].length).toBe(9);
    expect(patternVariants(4, 'x')[0].length).toBe(8);
    expect(patternVariants(5, 'blackout')[0].length).toBe(25);
  });

  it('completionIndex matches brute-force simulation for every pattern', () => {
    for (const size of [3, 4, 5] as GridSize[])
      for (const p of PATTERNS)
        for (let k = 0; k < 30; k++) {
          const card = generateCard(size, new HashRng(seed('p' + k), 'card'));
          const order = generateDrawOrder(size, new HashRng(seed('p' + k), 'draw'));
          const ci = completionIndex(card, order, p.id);
          const called = new Set<number>();
          let brute = -1;
          for (let i = 0; i < order.length; i++) {
            called.add(order[i]);
            if (isComplete(card, called, p.id)) {
              brute = i;
              break;
            }
          }
          expect(ci).toBe(brute);
        }
  });

  it('free centre counts toward lines on 5x5', () => {
    const card = { size: 5 as GridSize, cells: [...Array(25)].map((_, i) => (i === 12 ? FREE : (i % 5) * 15 + Math.floor(i / 5) + 1)) };
    const middleRow = [10, 11, 13, 14].map((i) => card.cells[i]);
    expect(isComplete(card, new Set(middleRow), 'line')).toBe(true);
    expect(isComplete(card, new Set(middleRow.slice(1)), 'line')).toBe(false);
  });
});

describe('fairness', () => {
  it('combined seed depends on every reveal; derivation is deterministic', () => {
    const reveals = { aa: '01'.repeat(32), bb: '02'.repeat(32) };
    const s1 = combineSeeds(reveals, 'room', 1);
    expect(combineSeeds({ bb: reveals.bb, aa: reveals.aa }, 'room', 1)).toEqual(s1); // order independent
    expect(combineSeeds({ ...reveals, bb: '03'.repeat(32) }, 'room', 1)).not.toEqual(s1);
    expect(combineSeeds(reveals, 'room', 2)).not.toEqual(s1);
    expect(combineSeeds(reveals, 'other', 1)).not.toEqual(s1);
    const settings = { size: 5 as const, pattern: 'line' as const, callMs: 5000 };
    const d1 = deriveRound(s1, settings, ['aa', 'bb']);
    const d2 = deriveRound(s1, settings, ['bb', 'aa']);
    expect(d2.order).toEqual(d1.order);
    expect(d2.cards).toEqual(d1.cards);
    expect(d2.winners).toEqual(d1.winners);
    expect(d1.winners.every((w) => d1.completion[w] === d1.winIndex)).toBe(true);
  });

  it('commit binds seed, player, room and round', () => {
    const c = commitFor('ab'.repeat(32), 'pk', 'room', 1);
    expect(commitFor('ab'.repeat(32), 'pk', 'room', 1)).toBe(c);
    expect(commitFor('ac'.repeat(32), 'pk', 'room', 1)).not.toBe(c);
    expect(commitFor('ab'.repeat(32), 'pk2', 'room', 1)).not.toBe(c);
    expect(commitFor('ab'.repeat(32), 'pk', 'room', 2)).not.toBe(c);
    expect(commitSetHash({ a: '1', b: '2' })).toBe(commitSetHash({ b: '2', a: '1' }));
  });
});

describe('protocol validation', () => {
  const pk = 'a'.repeat(64);
  it('rejects wrong room/version and malformed fields', () => {
    expect(parseEnvelope({ v: 1, room: 'r', m: { t: 'hello', name: 'Ann' } }, 'r')).toEqual({ t: 'hello', name: 'Ann' });
    expect(parseEnvelope({ v: 1, room: 'x', m: { t: 'hello', name: 'Ann' } }, 'r')).toBeNull();
    expect(parseEnvelope({ v: 2, room: 'r', m: { t: 'hello', name: 'Ann' } }, 'r')).toBeNull();
    expect(parseEnvelope({ v: 1, room: 'r', m: { t: 'claim', round: 1, i: -1 } }, 'r')).toBeNull();
    expect(parseEnvelope({ v: 1, room: 'r', m: { t: 'claim', round: 1.5, i: 1 } }, 'r')).toBeNull();
    expect(parseEnvelope({ v: 1, room: 'r', m: { t: 'commit', round: 1, rh: 'zz', c: pk } }, 'r')).toBeNull();
    expect(parseEnvelope({ v: 1, room: 'r', m: { t: 'nuke' } }, 'r')).toBeNull();
    expect(parseEnvelope(null, 'r')).toBeNull();
    const roster = (players: any[], settings: any = { size: 5, pattern: 'line', callMs: 5000 }) =>
      parseEnvelope({ v: 1, room: 'r', m: { t: 'roster', round: 1, players, settings, removed: [] } }, 'r');
    expect(roster([{ pk, name: 'A' }])).not.toBeNull();
    expect(roster([{ pk, name: 'A' }, { pk, name: 'B' }])).toBeNull(); // duplicate
    expect(roster([...Array(6)].map((_, i) => ({ pk: String(i).repeat(64), name: 'P' })))).toBeNull(); // > 5
    expect(roster([{ pk, name: 'A' }], { size: 6, pattern: 'line', callMs: 5000 })).toBeNull();
    expect(roster([{ pk, name: 'A' }], { size: 5, pattern: 'line', callMs: 1 })).toBeNull();
  });

  it('sanitizes names', () => {
    expect(sanitizeName('  Bob‮​  the\nbuilder ')).toBe('Bob the builder');
    expect(sanitizeName('x'.repeat(50))!.length).toBe(20);
    expect(sanitizeName('​')).toBeNull();
    expect(sanitizeName(42)).toBeNull();
  });

  it('base64url roundtrip', () => {
    for (let n = 0; n < 40; n++) {
      const b = new Uint8Array([...Array(n)].map((_, i) => (i * 37 + n) & 255));
      expect(fromBase64Url(toBase64Url(b))).toEqual(b);
    }
    expect(fromBase64Url('a+b')).toBeNull();
  });
});
