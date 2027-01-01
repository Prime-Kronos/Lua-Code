# Юпикс — Android + iOS

This is the first cross-platform native shell for the existing Yupikx website.

## Design and backend strategy

The app loads the existing production site at `https://yupikx-library.onrender.com` inside Capacitor. This keeps the first mobile release pixel-identical to the current website and reuses the existing Render API, Neon catalog, Telegram file IDs, player, favorites and history. No catalog or video records are copied into a second database.

Changes deployed to the website are reflected in the app automatically. This first version requires an internet connection.

## Android debug APK

From this directory:

```bash
npm install
npx cap add android
npx cap sync android
cd android
./gradlew assembleDebug
```

APK output: `android/app/build/outputs/apk/debug/app-debug.apk`.

## iOS

Generate the native project on macOS:

```bash
npm install
npx cap add ios
npx cap sync ios
```

Open `ios/App/App.xcworkspace` in Xcode. A device/App Store build needs an Apple Developer account, signing certificate and provisioning profile. The CI workflow can build an unsigned iOS Simulator app, not a signed installable iPhone IPA.

## App identity

- Display name: Юпикс
- Bundle ID: app.yupikx.cinema
