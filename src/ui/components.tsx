import React from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View, ViewStyle } from 'react-native';
import { colors, radius } from './theme';

export function Button({
  title,
  onPress,
  kind = 'primary',
  disabled,
  style,
  small,
  label,
}: {
  title: string;
  onPress: () => void;
  kind?: 'primary' | 'secondary' | 'ghost' | 'danger';
  disabled?: boolean;
  style?: ViewStyle;
  small?: boolean;
  label?: string;
}) {
  const bg = kind === 'primary' ? colors.accent : kind === 'danger' ? colors.danger : kind === 'secondary' ? colors.raised : 'transparent';
  const fg = kind === 'primary' ? colors.ink : colors.text;
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={label ?? title}
      accessibilityState={{ disabled: !!disabled }}
      style={({ pressed }) => [
        styles.btn,
        small && styles.small,
        { backgroundColor: bg, opacity: disabled ? 0.45 : pressed ? 0.8 : 1 },
        kind === 'ghost' && { borderWidth: 1, borderColor: colors.line },
        style,
      ]}
    >
      <Text style={[styles.btnText, small && { fontSize: 14 }, { color: fg }]}>{title}</Text>
    </Pressable>
  );
}

export function Chip({ text, active, onPress, label }: { text: string; active: boolean; onPress?: () => void; label?: string }) {
  return (
    <Pressable
      onPress={onPress}
      disabled={!onPress}
      accessibilityRole="radio"
      accessibilityState={{ checked: active, disabled: !onPress }}
      accessibilityLabel={label ?? text}
      style={[styles.chip, active && { backgroundColor: colors.accent, borderColor: colors.accent }]}
    >
      <Text style={[styles.chipText, active && { color: colors.ink }]}>{text}</Text>
    </Pressable>
  );
}

export function Section({ title, children, right }: { title: string; children: React.ReactNode; right?: React.ReactNode }) {
  return (
    <View style={styles.section}>
      <View style={styles.sectionHead}>
        <Text style={styles.sectionTitle}>{title}</Text>
        {right}
      </View>
      {children}
    </View>
  );
}

export function Loading({ text }: { text: string }) {
  return (
    <View style={{ alignItems: 'center', gap: 12, padding: 24 }}>
      <ActivityIndicator color={colors.accent} size="large" />
      <Text style={{ color: colors.textDim, textAlign: 'center' }}>{text}</Text>
    </View>
  );
}

export function RelayDot({ connected, total }: { connected: number; total: number }) {
  const color = connected === 0 ? colors.danger : connected < 2 ? colors.accent : colors.ok;
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }} accessibilityLabel={`Connected to ${connected} of ${total} relays`}>
      <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: color }} />
      <Text style={{ color: colors.textDim, fontSize: 12 }}>
        {connected}/{total} relays
      </Text>
    </View>
  );
}

export const styles = StyleSheet.create({
  btn: { paddingVertical: 14, paddingHorizontal: 20, borderRadius: 999, alignItems: 'center', justifyContent: 'center', minHeight: 48 },
  small: { paddingVertical: 8, paddingHorizontal: 14, minHeight: 40 },
  btnText: { fontSize: 17, fontWeight: '800' },
  chip: { paddingVertical: 8, paddingHorizontal: 14, borderRadius: 999, borderWidth: 1, borderColor: colors.line, minHeight: 40, justifyContent: 'center' },
  chipText: { color: colors.text, fontWeight: '700' },
  section: { backgroundColor: colors.bg2, borderRadius: radius.m, padding: 16, gap: 12 },
  sectionHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  sectionTitle: { color: colors.textDim, fontSize: 13, fontWeight: '800', letterSpacing: 1, textTransform: 'uppercase' },
});
