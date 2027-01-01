# Шахматы Чингисхана

Cross-platform chess app starter for Android, iOS and web.

## Stack
- Vite + JavaScript + chess.js
- Capacitor 7 for Android/iOS native shells
- FastAPI + WebSocket for online rooms
- Neon PostgreSQL for persistent accounts, matches and ratings
- Render for API and web hosting

## Local web development
```bash
npm install
npm run dev
```

## Native platforms
```bash
npm run build
npx cap add android
npx cap add ios
npx cap sync
```
Android APK builds require Android SDK; iOS builds require macOS and Xcode. The iOS project can be generated from this source, but an iOS binary cannot be built on Android/Linux.

## Current scope
- Working local chess rules and legal moves via chess.js.
- Classic and meme modes in the interface.
- Starter opening catalogue; entries without verified move sequences are marked unverified in the API.
- FastAPI health endpoint and basic WebSocket room relay.
- Neon database connection check.

Online matchmaking, authentication, persistent game state, rating system, and production security remain to be implemented.
