---
name: integrate-ads
description: Add or switch on real ads in an Expo / React Native (+ web) app - AdMob interstitials on Android/iOS and Google H5 Games Ads (AdSense adBreak) on web - behind a mockable ad abstraction. Use when the user supplies ad unit IDs or asks to add/enable ads.
---
Where the app's ad abstraction, config and placements live is in `AGENTS.md` → Project facts.

**Design rules**
- One interface, e.g. `showInterstitial(placement): Promise<void>`, with mock / real / off modes in one config file. UI code never imports an ad SDK directly.
- The promise always resolves (closed, failed, no fill, timed out). An ad must never block, pause or alter game state, timers or results.
- Frequency cap (e.g. ≥60 s between interstitials) to respect Google policy.
- Use Google's public **test IDs** until the app is approved; never click live ads yourself.

**Native (AdMob)**
1. `npx expo install react-native-google-mobile-ads`; add its config plugin to app.json with `androidAppId` / `iosAppId`.
2. Implement the native adapter with `InterstitialAd.createForAdRequest(unitId)`: preload early, show on placement, resolve on CLOSED or ERROR, preload the next.
3. Consent: the SDK's UMP API (`AdsConsent`) before the first request — required in EEA/UK.
4. Needs a dev/production build (not Expo Go); rebuild with the `android-release-build` skill.

**Web (H5 Games Ads)**
1. Load `adsbygoogle.js` with `data-ad-client="ca-pub-…"` (and `data-adbreak-test="on"` while testing); define `adBreak`/`adConfig`.
2. Call `adBreak({ type: 'start' | 'next', name, beforeAd, afterAd, adBreakDone })` and resolve in `adBreakDone`.
3. Allow the ad domains in any Content-Security-Policy. `ads.txt` must be at the domain root — GitHub Pages project sites need a custom domain for that.

**Compliance**: update the privacy policy (ad SDK, Advertising ID, consent), Play Console "Contains ads" + Data safety, and check the target audience (children's apps need families-certified ad settings).
