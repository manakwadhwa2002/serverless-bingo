import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Card, FREE } from '../engine/card';
import { colors } from './theme';

export function BingoCard({
  card,
  daubed,
  called,
  highlight,
  width,
  onTap,
  disabled,
}: {
  card: Card;
  daubed: ReadonlySet<number>;
  called: ReadonlySet<number>;
  highlight?: ReadonlySet<number>;
  width: number;
  onTap?: (n: number, cellIndex: number) => void;
  disabled?: boolean;
}) {
  const n = card.size;
  const gap = 6;
  const cell = Math.floor((width - 16 - gap * (n - 1)) / n);
  const fontSize = Math.max(16, Math.floor(cell * 0.36));
  return (
    <View style={[styles.card, { width }]} accessibilityLabel="Your bingo card">
      <View style={[styles.row, { gap }]}>
        {[...Array(n)].map((_, c) => (
          <View key={c} style={[styles.head, { width: cell, backgroundColor: colors.cols[c] }]}>
            <Text style={[styles.headText, { fontSize: fontSize * 0.9 }]}>{'BINGO'[c]}</Text>
          </View>
        ))}
      </View>
      {[...Array(n)].map((_, r) => (
        <View key={r} style={[styles.row, { gap, marginTop: gap }]}>
          {[...Array(n)].map((_, c) => {
            const idx = r * n + c;
            const num = card.cells[idx];
            const isFree = num === FREE;
            const marked = isFree || daubed.has(num);
            const isCalled = isFree || called.has(num);
            const win = highlight?.has(idx);
            return (
              <Pressable
                key={c}
                disabled={disabled || isFree || !onTap}
                onPress={() => onTap?.(num, idx)}
                accessibilityRole="button"
                accessibilityLabel={isFree ? 'Free space' : `${'BINGO'[c]} ${num}${marked ? ', marked' : isCalled ? ', called, not marked' : ''}`}
                style={({ pressed }) => [
                  styles.cell,
                  { width: cell, height: cell },
                  marked && { backgroundColor: colors.cols[c] },
                  win && styles.win,
                  pressed && { transform: [{ scale: 0.94 }] },
                ]}
              >
                {isFree ? (
                  <Text style={[styles.free, { fontSize: fontSize * 0.55 }]}>★{'\n'}FREE</Text>
                ) : (
                  <Text style={[styles.num, { fontSize }, marked && { color: '#fff' }]}>{num}</Text>
                )}
                {marked && !isFree && <View style={styles.dot} />}
              </Pressable>
            );
          })}
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { backgroundColor: colors.card, borderRadius: 18, padding: 8, alignSelf: 'center' },
  row: { flexDirection: 'row' },
  head: { borderRadius: 10, alignItems: 'center', paddingVertical: 6 },
  headText: { color: '#fff', fontWeight: '900' },
  cell: { borderRadius: 12, backgroundColor: '#F1EEFF', alignItems: 'center', justifyContent: 'center' },
  num: { fontWeight: '800', color: colors.ink, fontVariant: ['tabular-nums'] },
  free: { fontWeight: '900', color: colors.ink, textAlign: 'center' },
  win: { borderWidth: 4, borderColor: colors.accent },
  dot: { position: 'absolute', top: 6, right: 6, width: 8, height: 8, borderRadius: 4, backgroundColor: 'rgba(255,255,255,0.85)' },
});
