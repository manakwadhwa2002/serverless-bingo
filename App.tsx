import React, { useCallback, useEffect, useState } from 'react';
import { StatusBar } from 'expo-status-bar';
import { Linking, StyleSheet, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { generateSecretKey, getPublicKey } from 'nostr-tools/pure';
import { AdProvider } from './src/ads/AdProvider';
import { sanitizeName } from './src/engine/protocol';
import { inviteCode, newRoomSecrets, parseInvite, RoomInvite } from './src/net/links';
import { isWeb, setWebHash, webHash } from './src/lib/platform';
import { loadLastRoom, loadName, loadPrefs, Prefs, roomPublicKey, saveLastRoom, saveName, savePrefs } from './src/lib/storage';
import { HomeScreen } from './src/ui/HomeScreen';
import { HowToScreen, PrivacyScreen } from './src/ui/InfoScreens';
import { RoomScreen } from './src/ui/RoomScreen';
import { colors } from './src/ui/theme';

type Screen = { kind: 'home' } | { kind: 'howto' } | { kind: 'privacy' } | { kind: 'room'; invite: RoomInvite; bots: number };

export default function App() {
  const [screen, setScreen] = useState<Screen>({ kind: 'home' });
  const [name, setName] = useState('');
  const [prefs, setPrefs] = useState<Prefs>({ autoDaub: false, haptics: true });
  const [lastRoom, setLastRoom] = useState<RoomInvite | null>(null);
  const [pending, setPending] = useState<RoomInvite | null>(null);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    (async () => {
      const [n, p, last] = await Promise.all([loadName(), loadPrefs(), loadLastRoom()]);
      setName(n);
      setPrefs(p);
      setLastRoom(last);
      const initial = isWeb ? webHash() : await Linking.getInitialURL();
      const inv = parseInvite(initial);
      if (inv) {
        if (sanitizeName(n)) {
          await saveLastRoom(inv);
          setScreen({ kind: 'room', invite: inv, bots: 0 });
        } else setPending(inv);
      }
      setReady(true);
    })();
    if (isWeb) {
      // A different invite pasted into the address bar only changes the hash.
      const onHash = () => {
        const inv = parseInvite(window.location.hash);
        if (inv) setScreen((cur) => (cur.kind === 'room' && cur.invite.roomId === inv.roomId ? cur : { kind: 'home' }));
        if (inv) setPending(inv);
      };
      window.addEventListener('hashchange', onHash);
      return () => window.removeEventListener('hashchange', onHash);
    }
    const sub = Linking.addEventListener('url', ({ url }) => {
      const inv = parseInvite(url);
      if (inv) setPending(inv);
    });
    return () => sub.remove();
  }, []);

  const onName = (n: string) => {
    setName(n);
    saveName(n);
  };
  const cleanName = sanitizeName(name) ?? 'Player';

  const enterRoom = useCallback(async (invite: RoomInvite) => {
    setPending(null);
    await saveLastRoom(invite);
    setLastRoom(invite);
    setWebHash('#j=' + inviteCode(invite));
    setScreen({ kind: 'room', invite, bots: 0 });
  }, []);

  const createRoom = async () => {
    setBusy(true);
    try {
      const { roomId, key } = newRoomSecrets();
      const hostPk = await roomPublicKey(roomId);
      await enterRoom({ roomId, key, hostPk });
    } finally {
      setBusy(false);
    }
  };

  const practice = () => {
    const { roomId, key } = newRoomSecrets();
    setScreen({ kind: 'room', invite: { roomId, key, hostPk: getPublicKey(generateSecretKey()) }, bots: 3 });
  };

  const exitRoom = () => {
    if (screen.kind === 'room' && screen.bots === 0) {
      saveLastRoom(null);
      setLastRoom(null);
    }
    setWebHash('');
    setScreen({ kind: 'home' });
  };

  const updatePrefs = (p: Prefs) => {
    setPrefs(p);
    savePrefs(p);
  };

  return (
    <SafeAreaProvider>
      <AdProvider>
        <SafeAreaView style={styles.root} edges={['top', 'bottom', 'left', 'right']}>
          <StatusBar style="light" />
          {!ready ? (
            <View />
          ) : screen.kind === 'room' ? (
            <RoomScreen key={screen.invite.roomId} invite={screen.invite} name={cleanName} practiceBots={screen.bots} prefs={prefs} onPrefs={updatePrefs} onExit={exitRoom} />
          ) : screen.kind === 'howto' ? (
            <HowToScreen onBack={() => setScreen({ kind: 'home' })} />
          ) : screen.kind === 'privacy' ? (
            <PrivacyScreen onBack={() => setScreen({ kind: 'home' })} />
          ) : (
            <HomeScreen
              name={name}
              onName={onName}
              onCreate={createRoom}
              onJoin={enterRoom}
              onPractice={practice}
              onHowTo={() => setScreen({ kind: 'howto' })}
              onPrivacy={() => setScreen({ kind: 'privacy' })}
              lastRoom={lastRoom}
              pendingInvite={pending}
              onDismissInvite={() => {
                setPending(null);
                setWebHash('');
              }}
              busy={busy}
            />
          )}
        </SafeAreaView>
      </AdProvider>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },
});
