import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Card, completedLines, lettersFor } from '../engine/card';
import { colors } from './theme';

/**
 * A player's grid. Cut numbers are crossed out; every completed row/column/diagonal is
 * highlighted and strikes one letter of the B-I-N-G-O header.
 */
export function BingoCard({
  card,
  cut,
  width,
  onTap,
  disabled,
  selected,
  lastCut,
}: {
  card: Card;
  cut: ReadonlySet<number>;
  width: number;
  onTap?: (n: number, cellIndex: number) => void;
  disabled?: boolean;
  /** Cell index picked for a swap while arranging. */
  selected?: number | null;
  lastCut?: number | null;
}) {
  const n = card.size;
  const gap = 6;
  const cell = Math.floor((width - 16 - gap * (n - 1)) / n);
  const fontSize = Math.max(16, Math.floor(cell * 0.38));
  const lines = completedLines(card, cut);
  const inLine = new Set(lines.flat());
  const letters = lettersFor(card.size);
  const gridW = n * cell + (n - 1) * gap;
  const step = cell + gap;
  const thick = Math.max(4, Math.round(cell * 0.09));
  return (
    <View style={[styles.card, { width }]} accessibilityLabel={`Your card, ${lines.length} of ${letters.length} lines complete`}>
      <View style={[styles.row, { gap, justifyContent: 'center' }]}>
        {letters.split('').map((ch, i) => {
          const struck = i < lines.length;
          return (
            <View key={i} style={[styles.head, { width: cell, backgroundColor: struck ? colors.cols[i] : 'rgba(0,0,0,0.08)' }]}>
              <Text style={[styles.headText, { fontSize: fontSize * 0.9 }, struck ? styles.struck : { color: colors.ink, opacity: 0.45 }]}>{ch}</Text>
            </View>
          );
        })}
      </View>
      <View style={{ position: 'relative' }}>
      {[...Array(n)].map((_, r) => (
        <View key={r} style={[styles.row, { gap, marginTop: gap }]}>
          {[...Array(n)].map((_, c) => {
            const idx = r * n + c;
            const num = card.cells[idx];
            const empty = num === 0;
            const isCut = !empty && cut.has(num);
            const lined = inLine.has(idx);
            const isSel = selected === idx;
            const isLast = lastCut === num;
            return (
              <Pressable
                key={c}
                disabled={disabled || !onTap}
                onPress={() => onTap?.(num, idx)}
                accessibilityRole="button"
                accessibilityLabel={empty ? 'Empty box' : `${num}${isCut ? ', cut' : ''}${lined ? ', in a completed line' : ''}`}
                style={({ pressed }) => [
                  styles.cell,
                  { width: cell, height: cell },
                  isCut && { backgroundColor: lined ? colors.accent : '#B9B1E8' },
                  isSel && styles.sel,
                  isLast && styles.last,
                  pressed && { transform: [{ scale: 0.94 }] },
                ]}
              >
                {!empty && <Text style={[styles.num, { fontSize }, isCut && { color: lined ? colors.ink : '#4B4380' }]}>{num}</Text>}
                {isCut && <Text style={[styles.cross, { fontSize: cell * 0.8, lineHeight: cell }]}>╳</Text>}
              </Pressable>
            );
          })}
        </View>
      ))}
      {/* A strike line through every completed row, column and diagonal. */}
      {lines.map((line, i) => {
        const first = line[0];
        const last = line[line.length - 1];
        const r0 = Math.floor(first / n);
        const c0 = first % n;
        const r1 = Math.floor(last / n);
        const c1 = last % n;
        let style: object;
        if (r0 === r1) style = { left: 0, width: gridW, top: gap + r0 * step + cell / 2 - thick / 2, height: thick };
        else if (c0 === c1) style = { top: gap, height: gridW, left: c0 * step + cell / 2 - thick / 2, width: thick };
        else {
          const len = Math.SQRT2 * gridW;
          style = { width: len, height: thick, left: (gridW - len) / 2, top: gap + gridW / 2 - thick / 2, transform: [{ rotate: c0 === 0 ? '45deg' : '-45deg' }] };
        }
        return <View key={i} pointerEvents="none" style={[styles.strike, style]} />;
      })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { backgroundColor: colors.card, borderRadius: 18, padding: 8, alignSelf: 'center' },
  row: { flexDirection: 'row' },
  head: { borderRadius: 10, alignItems: 'center', paddingVertical: 6 },
  headText: { color: '#fff', fontWeight: '900' },
  struck: { color: '#fff', textDecorationLine: 'line-through' },
  cell: { borderRadius: 12, backgroundColor: '#F1EEFF', alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  num: { fontWeight: '800', color: colors.ink, fontVariant: ['tabular-nums'] },
  cross: { position: 'absolute', color: 'rgba(60,40,140,0.35)', fontWeight: '300', textAlign: 'center' },
  sel: { borderWidth: 4, borderColor: colors.accent },
  strike: { position: 'absolute', backgroundColor: colors.danger, borderRadius: 4, opacity: 0.85 },
  last: { borderWidth: 3, borderColor: colors.danger },
});
