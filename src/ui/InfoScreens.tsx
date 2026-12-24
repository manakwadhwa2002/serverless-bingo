import React from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { APP_VERSION } from '../config';
import { Section } from './components';
import { colors } from './theme';

function Page({ title, onBack, children }: { title: string; onBack: () => void; children: React.ReactNode }) {
  return (
    <View style={{ flex: 1 }}>
      <View style={s.top}>
        <Pressable onPress={onBack} accessibilityRole="button" accessibilityLabel="Back" hitSlop={10} style={{ minHeight: 44, justifyContent: 'center' }}>
          <Text style={s.back}>‹ Back</Text>
        </Pressable>
        <Text style={s.title} accessibilityRole="header">
          {title}
        </Text>
        <View style={{ width: 60 }} />
      </View>
      <ScrollView contentContainerStyle={s.wrap}>{children}</ScrollView>
    </View>
  );
}

const P = ({ children }: { children: React.ReactNode }) => <Text style={s.p}>{children}</Text>;
const B = ({ children }: { children: React.ReactNode }) => <Text style={{ fontWeight: '800' }}>{children}</Text>;

export function HowToScreen({ onBack }: { onBack: () => void }) {
  return (
    <Page title="How to play" onBack={onBack}>
      <Section title="The basics">
        <P>1. One player creates a game, picks the card size (3×3, 4×4 or classic 5×5), the winning pattern and the calling speed, then shares the invite link.</P>
        <P>2. 2–5 players join from the link — on the app or in any browser. No sign-up.</P>
        <P>3. Everyone gets a different card. Columns follow classic bingo: B 1–15, I 16–30, N 31–45, G 46–60, O 61–75. The 5×5 centre square is FREE.</P>
        <P>4. Numbers are called one at a time. Tap a number on your card when it's called to mark (daub) it, or switch on auto-mark.</P>
        <P>5. Complete the pattern and hit <B>BINGO!</B> Your card is checked automatically — a false bingo is never sent.</P>
      </Section>
      <Section title="Winning patterns">
        <P><B>Single line</B> — any full row, column or diagonal.</P>
        <P><B>Four corners</B> — the four corner squares.</P>
        <P><B>Letter X</B> — both diagonals.</P>
        <P><B>Picture frame</B> — the whole outer edge.</P>
        <P><B>Blackout</B> — every square (coverall).</P>
      </Section>
      <Section title="Who wins?">
        <P>The winner is the player whose card completed the pattern on the earliest call. If two or more cards complete on the same call, they share the win — just like a split pot in a bingo hall.</P>
        <P>If nobody shouts BINGO within {3} calls of a winning card, the app calls it for them, so a slow tap never steals a win.</P>
      </Section>
      <Section title="Why nobody can cheat">
        <P><B>No server, no house.</B> Messages travel over many independent public relays (the Nostr network). The app keeps working if some go down, and none of them can read or change your game.</P>
        <P><B>Fair shuffle.</B> Each phone picks a secret random number and first publishes only its fingerprint (a "commitment"). Once everyone has committed, the secrets are revealed and combined. Nobody can pick the outcome, because nobody knows the others' secrets until theirs is locked in.</P>
        <P><B>Every phone is the referee.</B> Each device independently computes the same cards, call order and winner from the combined secret and checks every message. A modified app can't fake a bingo, change its card, or skip ahead.</P>
        <P><B>Signed and encrypted.</B> Every message is digitally signed (no impersonation) and encrypted with a key that lives only in the invite link.</P>
        <P><B>Walking out doesn't help.</B> A player who stops responding during the shuffle is removed and a fresh shuffle starts without them. A game in progress can't be cancelled, even by the host.</P>
      </Section>
    </Page>
  );
}

export function PrivacyScreen({ onBack }: { onBack: () => void }) {
  return (
    <Page title="Privacy" onBack={onBack}>
      <Section title="Summary">
        <P>Serverless Bingo has no accounts and no servers of its own. We (the developer) don't collect, store or sell any personal data.</P>
        <P><B>What leaves your device:</B> your chosen display name and game moves, sent end-to-end encrypted through public Nostr relays to the other players in your room. Relays see encrypted data, a random per-room identifier and your IP address (as any website does). Room messages ask relays to delete them after 6 hours.</P>
        <P><B>Stored on your device:</B> your display name, a random device key, and settings. Uninstalling the app or clearing site data removes them.</P>
        <P><B>Ads:</B> the app shows ads at the start and end of games. When real ads are enabled, the ad provider (Google AdMob / AdSense) may collect device identifiers as described in Google's privacy policy, and will ask for consent where the law requires it.</P>
        <P><B>Children:</B> the app isn't directed at children under 13.</P>
        <P>Version {APP_VERSION}. Full policy: see privacy.html on the website.</P>
      </Section>
    </Page>
  );
}

const s = StyleSheet.create({
  top: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 12, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: colors.line },
  back: { color: colors.accent, fontSize: 17, fontWeight: '700', width: 60 },
  title: { color: colors.text, fontSize: 17, fontWeight: '800' },
  wrap: { padding: 16, gap: 16, maxWidth: 560, width: '100%', alignSelf: 'center', paddingBottom: 48 },
  p: { color: colors.text, fontSize: 15, lineHeight: 23 },
});
