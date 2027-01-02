# Yupikx security baseline

## Implemented in this branch
- HTTP security headers (HSTS, nosniff, referrer policy, frame policy, restrictive permissions policy).
- Per-IP API throttling with separate lower limits for playback and stream requests.
- Existing Telegram Mini App authentication and routes are intentionally unchanged.
- No catalog, episode, user, Telegram file_id, or Neon data migrations are performed.

## Important remaining security work before calling Android access hardened
The current Android API uses the client-controlled `X-Yupikx-Mobile-App: 1` marker as a guest-mode switch. A custom HTTP client can spoof that header. Rate limiting is only a mitigation; it is not device authentication.

To close this properly, Android needs server-verified Play Integrity attestation (or Firebase App Check backed by Play Integrity), with:
1. A Firebase project and Android app registration for `app.yupikx.cinema`.
2. The matching `google-services.json` and server-side Firebase credentials configured as Render secrets.
3. A one-time server challenge, nonce binding, replay protection, short-lived signed app sessions, and per-session quotas.
4. Playback/download authorization bound to the attested session; never expose Telegram Bot Token, MTProto credentials, or Telegram file_id values to the client.

This branch deliberately does not pretend that a hard-coded APK secret or a public token-mint endpoint is secure. Do not remove the current guest marker until the attestation flow is configured and the APK is updated, or standalone playback will stop working.

## Deployment
This is a backend hardening change for the shared Render service. Review and merge only after staging smoke tests. It does not modify Telegram Mini App frontend code or Neon data.
