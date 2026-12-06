# Yupikx Library

Official animation library Mini App for the Yupikx Telegram community.

## Stack
- Node.js + Express API
- PostgreSQL (Neon)
- grammY Telegram bot
- HTML / CSS / JavaScript + GSAP
- Responsive mixed light/dark UI with inline SVG icons

## Local setup
1. `cd yupikx-library`
2. `npm install`
3. Configure environment variables (see below).
4. `npm start`

## Required environment
- `DATABASE_URL` — Neon PostgreSQL connection string
- `BOT_TOKEN` — Telegram bot token from BotFather
- `APP_URL` — deployed Mini App URL
- `ADMIN_PASSWORD` — strong admin-console password
- `ADMIN_IDS` — comma-separated Telegram user IDs allowed to submit media to the bot
- `YUPIKX_CHANNEL` — channel username without @ (default: Yupikex_tg)

## Telegram channel import
Add the bot as an administrator to the official channel. New channel posts containing video, animation, document, audio or photo are saved as drafts in Admin → Media imports. Review them before publishing.

An administrator can also send media directly to the bot; it will be saved as an admin import. The bot does not scrape private channels or bypass Telegram access restrictions.

## Admin workflow
1. Open `/admin` and sign in using `ADMIN_PASSWORD`.
2. Create a series.
3. Create a season.
4. Review incoming Telegram media or add an authorized direct video URL.
5. Add an episode using the Telegram file ID or authorized source URL.

## Deployment
Deploy this directory as a Node web service from the repository branch `feature/yupikx-library`. Use:
- Build: `cd yupikx-library && npm install`
- Start: `cd yupikx-library && npm start`

Set all required environment variables in Render. Never commit bot tokens, passwords or database credentials.
