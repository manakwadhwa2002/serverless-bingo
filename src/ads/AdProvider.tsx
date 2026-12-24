import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { AD_CONFIG, ADS_MODE, AdPlacement } from './config';
import { initAds, showRealInterstitial } from './realAds';
import { colors } from '../ui/theme';

interface AdApi {
  /** Shows an interstitial. Always resolves (even if the ad fails) — never blocks the game. */
  showInterstitial(placement: AdPlacement): Promise<void>;
}

const AdContext = createContext<AdApi>({ showInterstitial: async () => {} });
export const useAds = () => useContext(AdContext);

/**
 * Ads run beside the game, never inside it: the game clock and results are computed from
 * the shared seed and wall-clock time, so an ad on screen can't change or delay an outcome.
 */
export function AdProvider({ children }: { children: React.ReactNode }) {
  const [current, setCurrent] = useState<{ placement: AdPlacement; resolve: () => void } | null>(null);
  const lastShown = useRef(0);
  useEffect(() => {
    if (ADS_MODE === 'real') initAds().catch(() => {}); // consent + preload early, off the game's critical path
  }, []);

  const showInterstitial = useCallback(async (placement: AdPlacement) => {
    if (ADS_MODE === 'off') return;
    if (Date.now() - lastShown.current < AD_CONFIG.minIntervalMs && placement === 'game_start') return;
    lastShown.current = Date.now();
    if (ADS_MODE === 'real') return showRealInterstitial(placement).catch(() => {});
    await new Promise<void>((resolve) => setCurrent({ placement, resolve }));
  }, []);

  const close = () => {
    current?.resolve();
    setCurrent(null);
  };

  return (
    <AdContext.Provider value={{ showInterstitial }}>
      {children}
      {current && <MockInterstitial placement={current.placement} onClose={close} />}
    </AdContext.Provider>
  );
}

function MockInterstitial({ placement, onClose }: { placement: AdPlacement; onClose: () => void }) {
  const [left, setLeft] = useState(AD_CONFIG.mockSkipAfterSec);
  useEffect(() => {
    const t = setInterval(() => setLeft((l) => Math.max(0, l - 1)), 1000);
    return () => clearInterval(t);
  }, []);
  return (
    <Modal visible transparent animationType="fade" onRequestClose={() => { if (left === 0) onClose(); }}>
      <View style={styles.backdrop}>
        <View style={styles.box} accessibilityRole="summary" accessibilityLabel="Advertisement">
          <Text style={styles.tag}>AD · TEST</Text>
          <Text style={styles.title}>Your ad here</Text>
          <Text style={styles.body}>
            Mock interstitial ({placement === 'game_start' ? 'game start' : 'game end'}).{'\n'}Real AdMob / AdSense ads plug in here.
          </Text>
          <Text style={styles.note}>The game keeps running fairly in the background.</Text>
          <Pressable
            onPress={onClose}
            disabled={left > 0}
            style={[styles.close, left > 0 && { opacity: 0.5 }]}
            accessibilityRole="button"
            accessibilityLabel={left > 0 ? `Close ad in ${left} seconds` : 'Close ad'}
          >
            <Text style={styles.closeText}>{left > 0 ? `Close in ${left}` : 'Close ✕'}</Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.85)', alignItems: 'center', justifyContent: 'center', padding: 24 },
  box: { width: '100%', maxWidth: 420, backgroundColor: '#fff', borderRadius: 16, padding: 24, alignItems: 'center', gap: 12 },
  tag: { fontSize: 12, fontWeight: '800', color: '#555', letterSpacing: 1, alignSelf: 'flex-start', backgroundColor: '#FFE08A', paddingHorizontal: 8, paddingVertical: 2, borderRadius: 4 },
  title: { fontSize: 26, fontWeight: '800', color: '#111' },
  body: { fontSize: 15, color: '#333', textAlign: 'center', lineHeight: 22 },
  note: { fontSize: 12, color: '#666' },
  close: { marginTop: 8, backgroundColor: colors.bg, paddingHorizontal: 24, paddingVertical: 12, borderRadius: 999, minWidth: 140, alignItems: 'center' },
  closeText: { color: '#fff', fontWeight: '700', fontSize: 16 },
});
