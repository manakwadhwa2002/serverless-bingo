/**
 * Ad configuration. Ads are MOCKED until real keys are provided.
 * To go live, follow .claude/skills/integrate-ads/SKILL.md.
 */
export type AdPlacement = 'game_start' | 'game_end';

export const ADS_MODE: 'mock' | 'real' | 'off' = 'mock';

export const AD_CONFIG = {
  /** Seconds before the mock interstitial can be closed. */
  mockSkipAfterSec: 3,
  /** Never show more than one interstitial within this window (also Google policy friendly). */
  minIntervalMs: 60_000,
  admob: {
    // Google's public TEST ids — replace with your own from the AdMob console.
    androidAppId: 'ca-app-pub-3940256099942544~3347511713',
    iosAppId: 'ca-app-pub-3940256099942544~1458002511',
    interstitial: {
      android: 'ca-app-pub-3940256099942544/1033173712',
      ios: 'ca-app-pub-3940256099942544/4411468910',
    },
  },
  web: {
    /** AdSense publisher id (ca-pub-XXXXXXXXXXXXXXXX) for H5 Games Ads (adBreak). Empty = no web ads. */
    adsenseClient: '',
    /** Serve Google's test ad breaks (data-adbreak-test) until the site is approved. */
    testMode: true,
  },
};
