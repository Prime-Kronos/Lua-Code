# YUPIGRAM — architecture and implementation roadmap

## Product boundary

YUPIGRAM is an unofficial Android Telegram client based on the public Telegram Android source. It is not a Mini App, web wrapper, or a replacement Telegram server.

The first CI workflow deliberately builds an upstream standalone baseline. This confirms the upstream toolchain and artifact path before any invasive client changes. It does **not** yet produce a branded YUPIGRAM release.

## Upstream baseline

- Source: https://github.com/DrKLO/Telegram
- Build module: `:TMessagesProj_AppStandalone`
- Baseline task: `:TMessagesProj_AppStandalone:assembleAfatStandalone`
- Upstream build guide currently specifies Android SDK 36, NDK 27.2.12479018, Android Studio 2025.1.4, and Java 17-compatible app compilation.
- CI installs SDK 36, NDK 27.2.12479018 and CMake 3.22.1, checks out upstream recursively, builds, then uploads the APK as a workflow artifact.

## Planned modules

| Module | Responsibility |
| --- | --- |
| Privacy | Ghost Mode controls and local privacy preferences |
| Message archive | Preserve already-delivered deleted/edited message snapshots where technically possible |
| Interface | AMOLED theme, transparency, custom themes and toolbar layout |
| Chat organization | Hidden folders, extra filters, improved search |
| Media | Download queue/manager, built-in playback and sorting |
| AI (optional) | Translation, summaries and reply suggestions, user-triggered only |
| App security | Local PIN, biometric unlock and auto-lock |

## Feature constraints

- Anti-Delete and Anti-Edit cannot recover content the device never received or retained.
- Hiding typing/recording indicators is best-effort and may depend on protocol/server behavior.
- Ghost Mode is not a guarantee of invisibility; server-side read receipts, presence and other events have limits.
- Extra local pins must not be represented as removing Telegram server-side pin limits.
- AI must be disabled by default and send content only after an explicit user action. Provider secrets must stay server-side, never inside the APK.

## Credentials and release hygiene

- Obtain a dedicated Telegram API ID for this client: https://core.telegram.org/api/obtaining_api_id
- Do not commit API credentials, Firebase configuration, signing keystores or passwords.
- Use GitHub Actions secrets for release signing and private configuration when the release pipeline is implemented.
- The upstream README asks third-party clients to use their own API ID, clearly identify themselves as unofficial, avoid Telegram's standard logo, follow security guidance and publish their modified source code.

## Next implementation gates

1. Run the baseline workflow and inspect its APK artifact.
2. Create a YUPIGRAM app identity (application ID, display name, icon and signing setup) without misrepresenting it as official Telegram.
3. Make a small branding-only patch and build again.
4. Add privacy and UI features incrementally with tests and explicit behavior documentation.
5. Add optional AI integration only after the local client is stable.
