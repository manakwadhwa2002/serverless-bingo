import { Platform } from 'react-native';
import { AD_CONFIG, AdPlacement } from './config';

/**
 * Real AdMob interstitials (Android/iOS). The SDK is required lazily so a dev build without the
 * native module still runs in mock mode. Every promise resolves: an ad can never block the game.
 */
type Ads = typeof import('react-native-google-mobile-ads');
let ads: Ads | null = null;
let ready: Promise<boolean> | null = null;
let interstitial: import('react-native-google-mobile-ads').InterstitialAd | null = null;
let loaded = false;

function unitId(): string {
  if (__DEV__ && ads) return ads.TestIds.INTERSTITIAL; // dev client: Google's test ads only
  return Platform.OS === 'ios' ? AD_CONFIG.admob.interstitial.ios : AD_CONFIG.admob.interstitial.android;
}

/** Consent (Google UMP, required in EEA/UK) first, then SDK init, then preload the first ad. */
export function initAds(): Promise<boolean> {
  if (ready) return ready;
  ready = (async () => {
    try {
      ads = require('react-native-google-mobile-ads') as Ads;
      const info = await ads.AdsConsent.gatherConsent().catch(() => null);
      if (info && !info.canRequestAds) return false;
      await ads.default().initialize();
      preload();
      return true;
    } catch {
      return false; // native module missing (old dev build) or SDK error: behave as "no ads"
    }
  })();
  return ready;
}

function preload() {
  if (!ads) return;
  loaded = false;
  interstitial = ads.InterstitialAd.createForAdRequest(unitId());
  interstitial.addAdEventListener(ads.AdEventType.LOADED, () => {
    loaded = true;
  });
  interstitial.addAdEventListener(ads.AdEventType.ERROR, () => {
    loaded = false;
  });
  interstitial.load();
}

export async function showRealInterstitial(_placement: AdPlacement): Promise<void> {
  if (!(await initAds()) || !ads || !interstitial || !loaded) {
    if (ads && !loaded) preload();
    return; // not ready / no fill: skip silently rather than make players wait
  }
  const ad = interstitial;
  const A = ads;
  await new Promise<void>((resolve) => {
    const done = () => {
      offClose();
      offErr();
      clearTimeout(t);
      resolve();
    };
    const offClose = ad.addAdEventListener(A.AdEventType.CLOSED, done);
    const offErr = ad.addAdEventListener(A.AdEventType.ERROR, done);
    const t = setTimeout(done, 60_000);
    ad.show().catch(done);
  });
  preload(); // get the next one ready
}
