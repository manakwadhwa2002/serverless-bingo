import { describe, expect, it } from 'vitest';
import { HashRng, shuffle } from '../src/engine/rng';
import { allLines, Card, completionIndex, GridSize, hasBingo, isValidCard, lettersFor, lineCount, randomCard, suggestNumber, targetLines } from '../src/engine/card';
import { cardCommitFor, combineSeeds, commitFor, commitSetHash, deriveRound, tieBreak } from '../src/engine/fairness';
import { deriveTurns } from '../src/engine/turns';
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

describe('cards and lines', () => {
  const ident = (size: GridSize): Card => ({ size, cells: [...Array(size * size)].map((_, i) => i + 1) });

  for (const size of [3, 4, 5] as GridSize[]) {
    it(`${size}x${size} random card is a permutation of 1..${size * size}`, () => {
      for (let k = 0; k < 50; k++) {
        const card = randomCard(size, new HashRng(seed('c' + k), 'card'));
        expect([...card.cells].sort((a, b) => a - b)).toEqual(ident(size).cells);
        expect(isValidCard(size, card.cells)).toBe(true);
      }
    });
    it(`${size}x${size} has ${2 * size + 2} lines and needs ${size} to win`, () => {
      expect(allLines(size).length).toBe(2 * size + 2);
      expect(targetLines(size)).toBe(size);
      expect(lettersFor(size)).toBe('BINGO'.slice(0, size));
    });
  }

  it('rejects malformed cards', () => {
    expect(isValidCard(5, [...Array(25)].map(() => 1))).toBe(false);
    expect(isValidCard(5, [...Array(24)].map((_, i) => i + 1))).toBe(false);
    expect(isValidCard(3, [1, 2, 3, 4, 5, 6, 7, 8, 10])).toBe(false);
    expect(isValidCard(3, [1, 2, 3, 4, 5, 6, 7, 8, 9.5])).toBe(false);
    expect(isValidCard(3, 'nope')).toBe(false);
  });

  it('counts rows, columns and diagonals', () => {
    const c = ident(5);
    expect(lineCount(c, new Set([1, 2, 3, 4, 5]))).toBe(1); // top row
    expect(lineCount(c, new Set([1, 6, 11, 16, 21]))).toBe(1); // first column
    expect(lineCount(c, new Set([1, 7, 13, 19, 25]))).toBe(1); // diagonal
    expect(lineCount(c, new Set([5, 9, 13, 17, 21]))).toBe(1); // anti-diagonal
    expect(lineCount(c, new Set([1, 2, 3, 4]))).toBe(0);
    // Row 1 + column 1 + diagonal share cell 1: 3 lines with 13 cuts.
    expect(lineCount(c, new Set([1, 2, 3, 4, 5, 6, 11, 16, 21, 7, 13, 19, 25]))).toBe(3);
    expect(lineCount(c, new Set(c.cells))).toBe(12);
  });

  it('completionIndex matches brute force', () => {
    for (let k = 0; k < 50; k++) {
      const card = randomCard(5, new HashRng(seed('p' + k), 'card'));
      const seq = shuffle(ident(5).cells, new HashRng(seed('p' + k), 'seq'));
      let brute = -1;
      const cut = new Set<number>();
      for (let i = 0; i < seq.length; i++) {
        cut.add(seq[i]);
        if (hasBingo(card, cut)) {
          brute = i;
          break;
        }
      }
      expect(completionIndex(card, seq)).toBe(brute);
    }
  });

  it('5 lines need at least 13 cuts on 5x5', () => {
    for (let k = 0; k < 200; k++) {
      const card = randomCard(5, new HashRng(seed('m' + k), 'card'));
      const seq = shuffle(ident(5).cells, new HashRng(seed('m' + k), 'seq'));
      const i = completionIndex(card, seq);
      expect(i + 1).toBeGreaterThanOrEqual(13);
    }
  });

  it('suggestNumber prefers finishing a line and never repeats a cut', () => {
    const c = ident(5);
    expect(suggestNumber(c, new Set([1, 2, 3, 4]))).toBe(5);
    expect(suggestNumber(c, new Set(c.cells))).toBeNull();
  });
});

describe('turn derivation', () => {
  const order = ['A', 'B', 'C'];
  const base = { order, maxN: 9, out: new Set<string>(), skipArmed: () => false };

  it('follows the order and stops at the open turn', () => {
    const t = deriveTurns({ ...base, calls: { 0: { 0: 5 }, 1: { 0: 3 } } });
    expect(t.sequence.map((c) => [c.n, c.by])).toEqual([
      [5, 'A'],
      [3, 'B'],
    ]);
    expect(t.slot).toBe(2);
    expect(t.caller).toBe('C');
  });

  it('a call for a later slot waits for earlier slots', () => {
    const t = deriveTurns({ ...base, calls: { 1: { 0: 3 } } });
    expect(t.sequence).toEqual([]);
    expect(t.caller).toBe('A');
  });

  it('a number already cut is replaced by the next attempt', () => {
    const t = deriveTurns({ ...base, calls: { 0: { 0: 5 }, 1: { 0: 5, 1: 7 } } });
    expect(t.sequence.map((c) => c.n)).toEqual([5, 7]);
  });

  it('skips are only applied when armed, and a real call beats a skip', () => {
    const t1 = deriveTurns({ ...base, calls: { 0: { 0: 1 } }, skipArmed: (s) => s === 1 });
    expect(t1.caller).toBe('C');
    const t2 = deriveTurns({ ...base, calls: { 0: { 0: 1 }, 1: { 0: 2 } }, skipArmed: (s) => s === 1 });
    expect(t2.sequence.map((c) => c.by)).toEqual(['A', 'B']);
  });

  it('players who are out are skipped', () => {
    const t = deriveTurns({ ...base, calls: { 0: { 0: 1 } }, out: new Set(['B']) });
    expect(t.caller).toBe('C');
    expect(t.slot).toBe(2);
  });

  it('is independent of message arrival order', () => {
    const a = deriveTurns({ ...base, calls: { 2: { 0: 4 }, 0: { 1: 9, 0: 1 }, 1: { 0: 2 } } });
    const b = deriveTurns({ ...base, calls: { 0: { 0: 1, 1: 9 }, 1: { 0: 2 }, 2: { 0: 4 } } });
    expect(a).toEqual(b);
    expect(a.sequence.map((c) => c.n)).toEqual([1, 2, 4]);
  });

  it('ends when every number is cut', () => {
    const calls: Record<number, Record<number, number>> = {};
    for (let i = 0; i < 9; i++) calls[i] = { 0: i + 1 };
    const t = deriveTurns({ ...base, calls });
    expect(t.allCut).toBe(true);
    expect(t.caller).toBeNull();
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
    const d1 = deriveRound(s1, ['aa', 'bb']);
    const d2 = deriveRound(s1, ['bb', 'aa']);
    expect(d2.order).toEqual(d1.order);
  });

  it('turn order is a fair shuffle (every player starts ~equally often)', () => {
    const firsts: Record<string, number> = { a: 0, b: 0, c: 0, d: 0 };
    for (let k = 0; k < 4000; k++) firsts[deriveRound(seed('o' + k), ['a', 'b', 'c', 'd']).order[0]]++;
    for (const v of Object.values(firsts)) expect(Math.abs(v - 1000)).toBeLessThan(120);
  });

  it('tie-break is deterministic, order independent, and fair', () => {
    const hex = 'ab'.repeat(32);
    expect(tieBreak(hex, 7, ['x', 'y'])).toBe(tieBreak(hex, 7, ['y', 'x']));
    const wins: Record<string, number> = { x: 0, y: 0 };
    for (let s = 0; s < 4000; s++) wins[tieBreak(hex, s, ['x', 'y'])]++;
    expect(Math.abs(wins.x - 2000)).toBeLessThan(150);
  });

  it('commit binds seed, player, room and round; card commit binds the card', () => {
    const c = commitFor('ab'.repeat(32), 'pk', 'room', 1);
    expect(commitFor('ab'.repeat(32), 'pk', 'room', 1)).toBe(c);
    expect(commitFor('ac'.repeat(32), 'pk', 'room', 1)).not.toBe(c);
    expect(commitFor('ab'.repeat(32), 'pk2', 'room', 1)).not.toBe(c);
    expect(commitFor('ab'.repeat(32), 'pk', 'room', 2)).not.toBe(c);
    expect(commitSetHash({ a: '1', b: '2' })).toBe(commitSetHash({ b: '2', a: '1' }));
    const salt = 'cd'.repeat(32);
    const cc = cardCommitFor([1, 2, 3, 4, 5, 6, 7, 8, 9], salt, 'pk', 'room', 1);
    expect(cardCommitFor([2, 1, 3, 4, 5, 6, 7, 8, 9], salt, 'pk', 'room', 1)).not.toBe(cc);
    expect(cardCommitFor([1, 2, 3, 4, 5, 6, 7, 8, 9], 'ce'.repeat(32), 'pk', 'room', 1)).not.toBe(cc);
  });
});

describe('protocol validation', () => {
  const pk = 'a'.repeat(64);
  it('rejects wrong room/version and malformed fields', () => {
    const env = (m: any, v = 2, room = 'r') => parseEnvelope({ v, room, m }, 'r');
    expect(env({ t: 'hello', name: 'Ann' })).toEqual({ t: 'hello', name: 'Ann' });
    expect(env({ t: 'hello', name: 'Ann' }, 2, 'x')).toBeNull();
    expect(env({ t: 'hello', name: 'Ann' }, 1)).toBeNull();
    expect(env({ t: 'call', round: 1, slot: 0, v: 0, n: 5 })).toEqual({ t: 'call', round: 1, slot: 0, v: 0, n: 5 });
    expect(env({ t: 'call', round: 1, slot: -1, v: 0, n: 5 })).toBeNull();
    expect(env({ t: 'call', round: 1, slot: 0, v: 0, n: 26 })).toBeNull();
    expect(env({ t: 'call', round: 1, slot: 0, v: 0, n: 0 })).toBeNull();
    expect(env({ t: 'call', round: 1.5, slot: 0, v: 0, n: 1 })).toBeNull();
    expect(env({ t: 'bingo', round: 1, cells: [1, 2, 'x'], salt: pk })).toBeNull();
    expect(env({ t: 'bingo', round: 1, cells: [...Array(30)].map(() => 1), salt: pk })).toBeNull();
    expect(env({ t: 'commit', round: 1, rh: pk, c: pk })).toBeNull(); // missing card commitment
    expect(env({ t: 'commit', round: 1, rh: 'zz', c: pk, cc: pk })).toBeNull();
    expect(env({ t: 'nuke' })).toBeNull();
    expect(parseEnvelope(null, 'r')).toBeNull();
    const roster = (players: any[], settings: any = { size: 5, callMs: 20000 }) => env({ t: 'roster', round: 1, players, settings, removed: [] });
    expect(roster([{ pk, name: 'A' }])).not.toBeNull();
    expect(roster([{ pk, name: 'A' }, { pk, name: 'B' }])).toBeNull(); // duplicate
    expect(roster([...Array(6)].map((_, i) => ({ pk: String(i).repeat(64), name: 'P' })))).toBeNull(); // > 5
    expect(roster([{ pk, name: 'A' }], { size: 6, callMs: 20000 })).toBeNull();
    expect(roster([{ pk, name: 'A' }], { size: 5, callMs: 1 })).toBeNull();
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
