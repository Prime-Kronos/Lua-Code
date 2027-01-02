# Protected Yupikx Telegram publisher

This API lets a trusted external adapter (for example, a separately deployed MCP server) publish to the configured Yupikx channel. It does **not** by itself connect this Render service to a ChatGPT conversation.

## Render environment

Add a secret environment variable:

- `YUPIKX_PUBLISH_API_KEY`: generate at least 32 random bytes and encode as hex (for example, `openssl rand -hex 32`). Keep it private. Never put it in a browser, Mini App, GitHub commit, prompt, or client-side app.

The existing `BOT_TOKEN` remains the Telegram bot credential. The bot must be an administrator of the channel configured by `YUPIKX_CHANNEL` (currently defaults to `yupikxTg`) with permission to post, edit, and pin messages.

## Authentication

Every request must include:

```http
Authorization: Bearer YOUR_YUPIKX_PUBLISH_API_KEY
Content-Type: application/json
```

Use HTTPS only. Do not expose the key in frontend code. Rotate it immediately if exposed.

## Endpoints

Base URL: `https://yupikx-library.onrender.com`

- `GET /api/integrations/telegram/status` — authenticated status and destination channel.
- `POST /api/integrations/telegram/posts` — publish text or photo.
- `PATCH /api/integrations/telegram/posts/:messageId` — edit a text post or photo caption.
- `POST /api/integrations/telegram/posts/:messageId/pin` — pin a post.

### Publish text

```json
{
  "text": "<b>Yupikx</b> — новое обновление!",
  "parse_mode": "HTML",
  "disable_link_preview": true,
  "silent": false
}
```

### Publish photo

Use a Telegram `file_id` or a publicly reachable photo URL in `photo`.

```json
{
  "photo": "TELEGRAM_FILE_ID_OR_PUBLIC_HTTPS_URL",
  "caption": "<b>Yupikx</b> — новый пост",
  "parse_mode": "HTML",
  "silent": false
}
```

Successful publication returns `message_id`. Save that ID to edit or pin the post later.

### Edit text

```json
{
  "kind": "text",
  "text": "Исправленный текст",
  "parse_mode": "HTML"
}
```

### Edit photo caption

```json
{
  "kind": "photo",
  "caption": "Исправленная подпись",
  "parse_mode": "HTML"
}
```

### Pin

Send an empty JSON object, or `{"silent":true}`, to the pin endpoint.

Only `HTML` and `MarkdownV2` parse modes are accepted. Text posts are limited to 4096 characters; photo captions to 1024. The API returns Telegram errors without exposing the bot token.

## ChatGPT/MCP adapter

A separate adapter must expose these endpoints as authenticated tools and keep the API key in its server-side secret store. ChatGPT can only call the publisher once that adapter is deployed and connected as an app/tool. This repository change alone does not create that ChatGPT connection or grant this conversation direct Telegram access.
