# Юпикс — Android + iOS

The native shell loads the existing Yupikx website at https://yupikx-library.onrender.com. It reuses the live Render API, Neon catalog, Telegram file IDs, player, favorites and history. No second catalog or video database is created.

## Native shell features
- App display name: Юпикс.
- Dark splash screen with automatic dismissal.
- Dark status bar styling and non-overlay WebView layout.
- Android launcher icon generated as a native adaptive icon.
- Android system Back navigates browser history; exits only when there is no page history.
- iOS uses the native WKWebView navigation stack and standard edge-swipe back navigation.
- Capacitor App, Splash Screen and Status Bar plugins installed.

## Android APK
GitHub Actions workflow: **Yupikx Android APK**. Run it manually from Actions or push a change under this directory. The debug APK is uploaded as an artifact named `yupikx-android-debug-apk`.

Local build:
```bash
npm install
npx cap add android
npm run prepare:native
npx cap sync android
cd android && ./gradlew assembleDebug
```

## iOS
GitHub Actions produces an unsigned iOS Simulator app artifact. For installation on a physical iPhone or App Store distribution, open the generated project in Xcode on macOS and configure Apple Developer signing and provisioning.

## Player validation
The native builds verify that the WebView shell and plugins compile. Actual video playback still needs device testing on Android and iOS with real catalog entries and Telegram media, because CI cannot verify device-specific codecs, autoplay rules or Telegram delivery.


The local `web/index.html` is a minimal Capacitor webDir fallback used during native project generation; production runtime still loads the live Yupikx website from Render.

Capacitor TypeScript configuration is compiled with the TypeScript dev dependency in this workspace.
