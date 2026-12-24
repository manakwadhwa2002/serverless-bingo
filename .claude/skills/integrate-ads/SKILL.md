---
name: integrate-ads
description: Replace the mock ads with real AdMob (Android/iOS) and Google H5 Games Ads / AdSense (web) once the user supplies keys. Use when the user provides ad unit IDs or asks to enable real ads.
---
Ads are behind `src/ads/` with one interface: `showInterstitial(placement: 'game_start' | 'game_end')`. Mock implementation lives in `src/ads/MockAd.tsx`; IDs in `src/ads/config.ts`.
Native (AdMob):
1. `npx expo install react-native-google-mobile-ads` and add its config plugin to app.json with `androidAppId` / `iosAppId`.
2. Implement `src/ads/adapter.native.ts` using `InterstitialAd.createForAdRequest(unitId)`; load early, show on placement, resolve on CLOSED/ERROR.
3. Add UMP consent (the library's `AdsConsent`) before the first request — required in EEA/UK.
4. Requires a dev/production build (not Expo Go). Use Google test IDs until the app is approved.
Web (H5 Games Ads, the AdSense product meant for game interstitials):
1. Put the `ca-pub-...` client in `src/ads/config.ts`; `adapter.web.ts` injects adsbygoogle.js with `data-ad-frequency-hint` and calls `adBreak({type:'start'|'next', name, beforeAd, afterAd, adBreakDone})`.
2. Add `ads.txt` to the site root (GitHub Pages project sites can't serve root ads.txt — needs a custom domain).
Rules: an ad must never block or alter the game clock or results; always resolve the promise even if the ad fails. Set `ADS_MODE` to 'real' in config.ts only after keys are set. Update the privacy policy (docs/privacy-policy.md) and Play "Data safety" (Ads: yes; Advertising ID).
