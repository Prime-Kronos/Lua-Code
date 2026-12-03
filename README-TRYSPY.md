# TrySpy Business
Telegram Business event journal built with Python, FastAPI, PostgreSQL (Neon) and Telegram Mini App.

- Accepts Telegram Business connection, new message, edited message and deleted message updates that Telegram actually sends to the connected bot.
- Stores text/caption and event metadata only; does not download media.
- Mini App access is restricted to the Telegram Business owner via verified Telegram initData.
- Default retention: 7 days; owner can delete stored data.
- This is not a stealth surveillance tool. It cannot access unrelated personal chats or bypass Telegram privacy controls. Disappearing-message capture is not guaranteed.

Deploy with Render using Python runtime, build command: pip install -r requirements.txt
Start command: uvicorn main:app --host 0.0.0.0 --port $PORT
Required environment variables: DATABASE_URL, BOT_TOKEN, WEBHOOK_SECRET, SETUP_KEY, RETENTION_DAYS.
