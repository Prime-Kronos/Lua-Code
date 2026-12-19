# GuessAnimeByPhoto

Telegram quiz bot for guessing anime from still frames and music clips. Telegram Bot API only; no Mini App.

## Features
- Photo and audio quiz rounds with a configurable timer
- Private chats and group play
- Global and per-group leaderboards
- Player profiles and points
- Admin media ingestion through Telegram `file_id`
- PostgreSQL persistence (Neon compatible)
- Basic per-player answer cooldown

## Deploy
1. Revoke any token previously shared in a chat with @BotFather and create a fresh token.
2. Set `BOT_TOKEN`, `DATABASE_URL`, and `ADMIN_IDS` as private environment variables on Render.
3. Set `ROUND_SECONDS` (default 20).
4. Deploy as a Python Background Worker using `pip install -r requirements.txt` and `python main.py`.

## Add questions
Reply to a photo with `/addphoto Anime title | medium | alias one, alias two`.
Reply to an audio clip with `/addaudio Anime title | hard | alias one, alias two`.
Difficulty: `easy`, `medium`, `hard`, `expert`.

## Group commands
- `/game_photo` — start a photo round
- `/game_music` — start a music round
- `/game` — show mode buttons
- `/top` — group leaderboard
- `/stop` — stop current round

Only upload media you own or are licensed to use. The bot stores Telegram file IDs in PostgreSQL. Anti-cheat is best-effort: screenshots and external recognition cannot be fully prevented. Active rounds are held in memory and are lost on restart; persistent matchmaking and full anti-cheat are not implemented in this MVP.
