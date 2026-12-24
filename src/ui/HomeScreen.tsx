import React, { useState } from 'react';
import { ScrollView, StyleSheet, Text, TextInput, View, Pressable } from 'react-native';
import { sanitizeName } from '../engine/protocol';
import { parseInvite, RoomInvite } from '../net/links';
import { pasteText } from '../lib/platform';
import { Button, Section } from './components';
import { colors, radius } from './theme';

interface Props {
  name: string;
  onName: (n: string) => void;
  onCreate: () => void;
  onJoin: (inv: RoomInvite) => void;
  onPractice: () => void;
  onHowTo: () => void;
  onPrivacy: () => void;
  lastRoom: RoomInvite | null;
  pendingInvite: RoomInvite | null;
  /** Leave the invite screen without joining (back to the normal menu). */
  onDismissInvite: () => void;
  busy: boolean;
}

export function HomeScreen({ name, onName, onCreate, onJoin, onPractice, onHowTo, onPrivacy, lastRoom, pendingInvite, onDismissInvite, busy }: Props) {
  const [code, setCode] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const validName = !!sanitizeName(name);

  const join = (text: string) => {
    const inv = parseInvite(text);
    if (!inv) {
      setErr("That doesn't look like a Bingo invite link.");
      return;
    }
    setErr(null);
    onJoin(inv);
  };

  return (
    <ScrollView contentContainerStyle={s.wrap} keyboardShouldPersistTaps="handled">
      <View style={s.logoRow} accessibilityRole="header">
        {'BINGO'.split('').map((l, i) => (
          <View key={l} style={[s.logoBall, { backgroundColor: colors.cols[i] }]}>
            <Text style={s.logoText}>{l}</Text>
          </View>
        ))}
      </View>
      <Text style={s.tag}>Turn-by-turn · play with friends · no sign-up</Text>

      <Section title="Your name">
        <TextInput
          value={name}
          onChangeText={onName}
          placeholder="Enter a display name"
          placeholderTextColor={colors.textDim}
          maxLength={20}
          style={s.input}
          autoCorrect={false}
          accessibilityLabel="Your display name"
          returnKeyType="done"
        />
        {!validName && <Text style={s.hint}>Pick a name so friends know who's who.</Text>}
      </Section>

      {pendingInvite ? (
        // Opened from an invite link: the only action is joining that game.
        <Section title="You're invited">
          <Text style={s.body}>Enter your name above, then join your friends' game.</Text>
          <Button title="Join game" disabled={!validName || busy} onPress={() => onJoin(pendingInvite)} />
          <Button title="Not now" kind="ghost" onPress={onDismissInvite} />
        </Section>
      ) : (
        <>
          <Section title="Play with friends">
            <Button title="Create a game" disabled={!validName || busy} onPress={onCreate} />
            <Text style={s.or}>or join with an invite link</Text>
            <TextInput
              value={code}
              onChangeText={(t) => {
                setCode(t);
                setErr(null);
              }}
              placeholder="Paste invite link here"
              placeholderTextColor={colors.textDim}
              style={s.input}
              autoCapitalize="none"
              autoCorrect={false}
              accessibilityLabel="Invite link"
            />
            {err && <Text style={[s.hint, { color: colors.danger }]}>{err}</Text>}
            <View style={{ flexDirection: 'row', gap: 10 }}>
              <Button
                title="Paste"
                kind="secondary"
                onPress={async () => {
                  const t = await pasteText();
                  setCode(t);
                  if (parseInvite(t) && validName) join(t);
                }}
              />
              <Button title="Join" kind="secondary" style={{ flex: 1 }} disabled={!validName || !code || busy} onPress={() => join(code)} />
            </View>
            {lastRoom && <Button title="Rejoin last game" kind="ghost" disabled={!validName || busy} onPress={() => onJoin(lastRoom)} />}
          </Section>

          <Section title="Solo">
            <Button title="Practice against bots" kind="secondary" disabled={!validName} onPress={onPractice} />
          </Section>
        </>
      )}

      <View style={s.links}>
        <Pressable onPress={onHowTo} accessibilityRole="link" hitSlop={8}>
          <Text style={s.link}>How to play & why it's fair</Text>
        </Pressable>
        <Pressable onPress={onPrivacy} accessibilityRole="link" hitSlop={8}>
          <Text style={s.link}>Privacy</Text>
        </Pressable>
      </View>
    </ScrollView>
  );
}

const s = StyleSheet.create({
  wrap: { padding: 16, gap: 16, width: '100%', maxWidth: 480, alignSelf: 'center', paddingBottom: 48 },
  logoRow: { flexDirection: 'row', justifyContent: 'center', gap: 8, marginTop: 24 },
  logoBall: { width: 54, height: 54, borderRadius: 27, alignItems: 'center', justifyContent: 'center', borderWidth: 3, borderColor: '#fff' },
  logoText: { color: '#fff', fontSize: 28, fontWeight: '900' },
  tag: { color: colors.textDim, textAlign: 'center', marginBottom: 8 },
  input: { backgroundColor: colors.bg, color: colors.text, borderRadius: radius.s, paddingHorizontal: 14, paddingVertical: 12, fontSize: 16, borderWidth: 1, borderColor: colors.line, minHeight: 48 },
  hint: { color: colors.textDim, fontSize: 13 },
  body: { color: colors.text, fontSize: 15 },
  or: { color: colors.textDim, textAlign: 'center', fontSize: 13 },
  links: { flexDirection: 'row', justifyContent: 'center', gap: 24, marginTop: 8 },
  link: { color: colors.accent, fontWeight: '700', paddingVertical: 8 },
});
