---
name: release-checklist
description: Pre-release checklist for shipping Serverless Bingo to Google Play and GitHub Pages. Use before any store submission.
---
- [ ] run-tests skill passes; `npm run smoke:relays` passes on >=2 relays
- [ ] version + versionCode bumped
- [ ] Real ad IDs set (or mock intentionally kept) — Play "Contains ads" declaration matches
- [ ] Privacy policy published (docs/privacy-policy.md is served at https://manakwadhwa2002.github.io/serverless-bingo/privacy.html) and linked in store listing
- [ ] Data safety form: no account, no personal data collected by the developer; game messages are end-to-end encrypted and pass through public Nostr relays; ads SDK collects Advertising ID (when real ads enabled)
- [ ] Target audience: not "designed for children" unless ads are switched to families-certified config
- [ ] Store assets: icon 512x512, feature graphic 1024x500, >=2 phone screenshots (see store/ folder)
- [ ] Signed AAB built with the upload key (build-android skill); key backed up
- [ ] Web deployed (deploy-web skill) and a join link from the Android app opens on web
