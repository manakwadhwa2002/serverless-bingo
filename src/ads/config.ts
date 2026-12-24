/**
 * Ad configuration. Ads are MOCKED until real keys are provided.
 * To go live, follow .claude/skills/integrate-ads/SKILL.md.
 */
export type AdPlacement = 'game_start' | 'game_end';

export const ADS_MODE: 'mock' | 'real' | 'off' = 'real';

export const AD_CONFIG = {
  /** Seconds before the mock interstitial can be closed. */
  mockSkipAfterSec: 3,
  /** Never show more than one interstitial within this window (also Google policy friendly). */
  minIntervalMs: 60_000,
  admob: {
    // Live AdMob app (Android). Dev builds still request Google's TEST ad unit (see realAds.native.ts),
    // so we never load or tap our own live ads while developing — that gets AdMob accounts banned.
    androidAppId: 'ca-app-pub-4423993827357111~5982838731',
    iosAppId: 'ca-app-pub-3940256099942544~1458002511',
    interstitial: {
      android: 'ca-app-pub-4423993827357111/3332624667',
      ios: 'ca-app-pub-3940256099942544/4411468910',
    },
  },
  web: {
    /** AdSense publisher id (ca-pub-XXXXXXXXXXXXXXXX) for H5 Games Ads (adBreak). Empty = no web ads. */
    adsenseClient: 'ca-pub-4423993827357111',
    /** Serve Google's test ad breaks (data-adbreak-test) until the site is approved. */
    testMode: true,
  },
};
