---
name: store-release-checklist
description: Pre-release checklist for shipping an Expo / React Native app to Google Play (and its web build). Use before any store submission or public launch.
---
Fill project values from `AGENTS.md` → Project facts.

- [ ] `verify` skill passes; live smoke/e2e tests pass if the project has them
- [ ] `expo.version` and `expo.android.versionCode` bumped
- [ ] Signed AAB built with the upload key (`android-release-build`); key backed up outside the repo
- [ ] Ads: real IDs set, or mock/off intentionally — the "Contains ads" declaration matches
- [ ] Privacy policy published at a public URL and linked in the listing; it matches actual data flows (incl. any third-party networks/SDKs)
- [ ] Data safety form: what is collected/shared, by whom (developer vs SDKs vs third-party networks), encryption in transit, deletion
- [ ] Target audience & content rating questionnaire completed; not "designed for children" unless ads/SDKs are families-compliant
- [ ] Permissions minimal (check the merged manifest; block unneeded ones via app.json `blockedPermissions`)
- [ ] Store assets: icon 512×512, feature graphic 1024×500, ≥2 phone screenshots, short + full description
- [ ] Web build deployed (`deploy-github-pages`) and links shared from the app open correctly
- [ ] Tested on at least one physical device (install via adb) — cold start, offline/poor network, background/resume
