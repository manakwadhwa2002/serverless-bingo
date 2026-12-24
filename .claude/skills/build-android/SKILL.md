---
name: build-android
description: Produce a signed Android App Bundle (AAB) for Google Play and an installable APK for Serverless Bingo, locally with Gradle. Use when asked to build/release the Android app.
---
Prereqs: JDK 17+ and Android SDK (`ANDROID_HOME=~/Library/Android/sdk`).
1. Bump `expo.version` and `expo.android.versionCode` in app.json for every Play upload.
2. `npm run android:prebuild` (expo prebuild -p android --clean; applies plugins/signing-config.js).
3. Signing: `keystore/upload.keystore` and `keystore/keystore.properties` (storeFile, storePassword, keyAlias, keyPassword). Create once with `npm run android:keystore` if missing. These are gitignored. Back them up — losing the upload key needs a Play support reset.
4. `npm run android:aab` → `android/app/build/outputs/bundle/release/app-release.aab`
5. `npm run android:apk` → `android/app/build/outputs/apk/release/app-release.apk` (for sideload testing: `adb install -r ...`).
Never print the keystore passwords in output.
