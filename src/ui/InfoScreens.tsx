import React from 'react';
import { Linking, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { APP_VERSION } from '../config';

export const PRIVACY_URL = 'https://manakwadhwa2002.github.io/serverless-bingo/privacy.html';
export const TERMS_URL = 'https://manakwadhwa2002.github.io/serverless-bingo/terms.html';

function DocLink({ title, url }: { title: string; url: string }) {
  return (
    <Pressable onPress={() => Linking.openURL(url).catch(() => {})} accessibilityRole="link" accessibilityLabel={title} style={{ minHeight: 44, justifyContent: 'center' }}>
      <Text style={{ color: colors.accent, fontWeight: '700', fontSize: 16 }}>{title} ›</Text>
    </Pressable>
  );
}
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
        <P>1. One player creates a game, shares the invite link. Every game uses the classic 5×5 grid.</P>
        <P>2. 2–5 players join from the link — on the app or in any browser. No sign-up.</P>
        <P>3. Everyone fills their own grid: tap the boxes in any order and they fill 1, 2, 3… up to 25. Then tap <B>Ready</B>. Your grid stays secret.</P>
        <P>4. Players take turns, in a random order. On your turn (7 seconds), tap any number that isn't cut yet. It's cut on <B>every</B> player's grid at once.</P>
        <P>5. Every complete row, column or diagonal crosses off one letter of B-I-N-G-O. A completed line gets a strike through it. Complete 5 lines and you win — the app shouts BINGO for you.</P>
        <P>If you don't pick in time, the app cuts a number for you. If a player disconnects, the game skips their turn.</P>
      </Section>
      <Section title="Who wins a tie?">
        <P>One cut can complete BINGO for more than one player at the same moment.</P>
        <P><B>If the player who cut that number is one of them, they win.</B></P>
        <P>Otherwise the winner is picked at random from the tied players, using the game's shared fair randomness, so nobody can steer it.</P>
      </Section>
      <Section title="Why nobody can cheat">
        <P><B>No server, no house.</B> Messages travel over many independent public relays (the Nostr network). The app keeps working if some go down, and none of them can read or change your game.</P>
        <P><B>Sealed grids.</B> When you tap Ready, your phone publishes only a fingerprint of your grid (a cryptographic commitment). A BINGO claim reveals the grid, and every phone checks it against the fingerprint and the cuts. A modified app can't rearrange its grid mid-game or fake a win.</P>
        <P><B>Fair turn order and tie-breaks.</B> Each phone adds a secret random number; the turn order and any random tie-break come from all of them combined, so nobody — not even the host — can rig them.</P>
        <P><B>Every phone is the referee.</B> Each device checks every message itself: only the player whose turn it is can cut, a number can't be cut twice, and sending different cuts to different players gets you disqualified.</P>
        <P><B>Signed and encrypted.</B> Every message is digitally signed (no impersonation) and encrypted with a key that lives only in the invite link.</P>
        <P><B>Walking out doesn't help.</B> Leaving a game forfeits it. A game in progress can't be cancelled, even by the host.</P>
      </Section>
    </Page>
  );
}

export function PrivacyScreen({ onBack }: { onBack: () => void }) {
  return (
    <Page title="Privacy" onBack={onBack}>
      <Section title="Summary">
        <P>Bingo has no accounts and no servers of its own. We (the developer) don't collect, store or sell any personal data.</P>
        <P><B>What leaves your device:</B> your chosen display name and game moves, sent end-to-end encrypted through public Nostr relays to the other players in your room. Relays see encrypted data, a random per-room identifier and your IP address (as any website does). Room messages ask relays to delete them after 6 hours.</P>
        <P><B>Stored on your device:</B> your display name, a random device key, and settings. Uninstalling the app or clearing site data removes them.</P>
        <P><B>Ads:</B> the app shows ads at the start and end of games. The ad provider (Google AdMob / AdSense) may collect device identifiers as described in Google's privacy policy, and will ask for consent where the law requires it.</P>
        <P><B>Children:</B> the app isn't directed at children under 13.</P>
        <P>Version {APP_VERSION}.</P>
        <DocLink title="Full privacy policy" url={PRIVACY_URL} />
        <DocLink title="Terms and conditions" url={TERMS_URL} />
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
