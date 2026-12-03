import os, json, hmac, hashlib, time, uuid
from urllib.parse import parse_qsl, urlsplit, urlunsplit, urlencode
import asyncpg, httpx
from fastapi import FastAPI, Request, HTTPException
from fastapi.responses import FileResponse, Response
from fastapi.staticfiles import StaticFiles

DATABASE_URL = os.getenv("DATABASE_URL")
BOT_TOKEN = os.getenv("BOT_TOKEN")
WEBHOOK_SECRET = os.getenv("WEBHOOK_SECRET")
RETENTION_DAYS = int(os.getenv("RETENTION_DAYS", "7"))
SETUP_KEY = os.getenv("SETUP_KEY")
pool = None
webhook_registered = False
app = FastAPI(title="TrySpy Business")
app.mount("/static", StaticFiles(directory="static"), name="static")

def clean_dsn(raw):
    parts = urlsplit(raw)
    q = [(k, v) for k, v in parse_qsl(parts.query, keep_blank_values=True)
         if k not in ("sslmode", "channel_binding")]
    return urlunsplit((parts.scheme, parts.netloc, parts.path, urlencode(q), parts.fragment))

@app.on_event("startup")
async def startup():
    global pool
    if not DATABASE_URL:
        return
    pool = await asyncpg.create_pool(clean_dsn(DATABASE_URL), ssl="require", min_size=1, max_size=5)
    async with pool.acquire() as c:
        await c.execute("""
        CREATE TABLE IF NOT EXISTS business_connections(
          connection_id TEXT PRIMARY KEY, owner_user_id BIGINT,
          is_enabled BOOLEAN NOT NULL DEFAULT TRUE, rights JSONB,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
        CREATE TABLE IF NOT EXISTS message_events(
          id BIGSERIAL PRIMARY KEY, connection_id TEXT NOT NULL,
          chat_id BIGINT, message_id BIGINT,
          event_type TEXT NOT NULL CHECK(event_type IN ('new','edited','deleted')),
          text_content TEXT, event_payload JSONB NOT NULL DEFAULT '{}'::jsonb,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
        CREATE INDEX IF NOT EXISTS idx_events_created ON message_events(created_at DESC);
        CREATE INDEX IF NOT EXISTS idx_events_connection ON message_events(connection_id, created_at DESC);
        """)
    global webhook_registered
    if BOT_TOKEN and WEBHOOK_SECRET:
        try:
            result = await telegram_call("setWebhook", {
                "url": "https://tryspy-business.onrender.com/telegram/webhook",
                "secret_token": WEBHOOK_SECRET,
                "allowed_updates": ["message", "business_connection", "business_message",
                                    "edited_business_message", "deleted_business_messages"]
            })
            webhook_registered = bool(result)
            print("Telegram Business webhook registration:", "ok" if webhook_registered else "not confirmed")
        except Exception as exc:
            webhook_registered = False
            print("Telegram webhook setup failed:", type(exc).__name__)

@app.on_event("shutdown")
async def shutdown():
    if pool:
        await pool.close()

@app.get("/health")
async def health():
    return {"status":"ok", "database_configured":bool(DATABASE_URL),
            "database_connected":pool is not None, "bot_configured":bool(BOT_TOKEN),
            "webhook_configured":bool(WEBHOOK_SECRET), "webhook_registered":webhook_registered}

@app.get("/")
async def home():
    return FileResponse("static/index.html")

async def telegram_call(method, payload):
    if not BOT_TOKEN:
        raise HTTPException(503, "BOT_TOKEN is not configured")
    async with httpx.AsyncClient(timeout=15) as client:
        r = await client.post(f"https://api.telegram.org/bot{BOT_TOKEN}/{method}", json=payload)
        r.raise_for_status()
        data = r.json()
        if not data.get("ok"):
            raise HTTPException(502, data.get("description", "Telegram API error"))
        return data.get("result")

def text_of(m):
    return m.get("text") or m.get("caption")

def json_obj(value):
    if isinstance(value, str):
        try:
            value = json.loads(value)
        except (TypeError, ValueError):
            return {}
    return value if isinstance(value, dict) else {}

def message_metadata(message, event_type):
    chat = message.get("chat") or {}
    sender = message.get("from") or {}
    sender_chat = message.get("sender_chat") or {}
    media_types = ("photo","animation","sticker","video","video_note","voice","audio","document",
                   "location","contact","venue","poll")
    kind = next((name for name in media_types if message.get(name) is not None), "text")
    sender_name = " ".join(str(x) for x in [
        sender.get("first_name") or chat.get("first_name") or sender_chat.get("title"),
        sender.get("last_name") or chat.get("last_name")
    ] if x).strip()
    username = sender.get("username") or chat.get("username") or sender_chat.get("username")
    return {
        "username": username,
        "sender_name": sender_name or chat.get("title") or sender_chat.get("title"),
        "sender_id": sender.get("id") or chat.get("id") or sender_chat.get("id"),
        "chat_title": chat.get("title") or sender_chat.get("title") or sender_name or username,
        "chat_username": chat.get("username") or sender_chat.get("username"),
        "message_kind": kind,
        "special_key": uuid.uuid4().hex[:12].upper() if event_type in ("edited","deleted") else None
    }

async def save_event(c, connection_id, message, event_type, payload=None):
    chat = message.get("chat") or {}
    metadata = message_metadata(message, event_type)
    if payload:
        metadata.update(payload)
    await c.execute("""INSERT INTO message_events
      (connection_id,chat_id,message_id,event_type,text_content,event_payload)
      VALUES($1,$2,$3,$4,$5,$6::jsonb)""",
      connection_id, chat.get("id"), message.get("message_id"),
      event_type, text_of(message), json.dumps(metadata))

@app.post("/telegram/webhook")
async def webhook(request: Request):
    if not pool or not WEBHOOK_SECRET:
        raise HTTPException(503, "Database or webhook secret is not configured")
    if request.headers.get("X-Telegram-Bot-Api-Secret-Token") != WEBHOOK_SECRET:
        raise HTTPException(403, "Invalid webhook secret")
    u = await request.json()
    # Basic Telegram command handler so /start receives a visible reply.
    msg = u.get("message") or {}
    chat_id = (msg.get("chat") or {}).get("id")
    command = (msg.get("text") or "").split("@", 1)[0].strip()
    if chat_id and command == "/start":
        await telegram_call("sendMessage", {
            "chat_id": chat_id,
            "text": "👋 Добро пожаловать в TrySpy Business!\\n\\nТвой центр управления событиями Telegram Business. Здесь удобно просматривать журнал новых, изменённых и удалённых сообщений, полученных ботом после подключения.\\n\\nПодключи TrySpy в настройках Telegram Business, чтобы начать работу.",
            "reply_markup": {
                "inline_keyboard": [[
                    {"text": "🚀 Открыть Mini App", "web_app": {"url": "https://tryspy-business.onrender.com/"}}
                ]]
            }
        })
    elif chat_id and command == "/help":
        await telegram_call("sendMessage", {
            "chat_id": chat_id,
            "text": "ℹ️ Для начала подключи TrySpy в Настройки → Telegram Business → Чат-боты. Затем открой Mini App кнопкой ниже.",
            "reply_markup": {
                "inline_keyboard": [[
                    {"text": "🚀 Открыть Mini App", "web_app": {"url": "https://tryspy-business.onrender.com/"}}
                ]]
            }
        })
    async with pool.acquire() as c:
        bc = u.get("business_connection")
        if bc:
            await c.execute("""INSERT INTO business_connections
              (connection_id,owner_user_id,is_enabled,rights) VALUES($1,$2,$3,$4::jsonb)
              ON CONFLICT(connection_id) DO UPDATE SET owner_user_id=EXCLUDED.owner_user_id,
              is_enabled=EXCLUDED.is_enabled,rights=EXCLUDED.rights,updated_at=NOW()""",
              bc["id"], (bc.get("user") or {}).get("id"),
              bool(bc.get("is_enabled", True)), json.dumps(bc.get("rights") or {}))
        for key, kind in (("business_message","new"),("edited_business_message","edited")):
            m = u.get(key)
            if m and m.get("business_connection_id"):
                await save_event(c, m["business_connection_id"], m, kind)
        d = u.get("deleted_business_messages")
        if d:
            deleted_chat_id = (d.get("chat") or {}).get("id")
            for mid in d.get("message_ids", []):
                previous = await c.fetchrow("""SELECT event_payload FROM message_events
                  WHERE connection_id=$1 AND chat_id=$2 AND message_id=$3
                  ORDER BY created_at DESC LIMIT 1""",
                  d["business_connection_id"], deleted_chat_id, mid)
                metadata = json_obj(previous["event_payload"]) if previous else {}
                metadata.update({"source":"telegram_business_update",
                                 "special_key":uuid.uuid4().hex[:12].upper()})
                await c.execute("""INSERT INTO message_events
                  (connection_id,chat_id,message_id,event_type,event_payload)
                  VALUES($1,$2,$3,'deleted',$4::jsonb)""",
                  d["business_connection_id"], deleted_chat_id, mid, json.dumps(metadata))
    return {"ok":True}

def verify_init_data(raw):
    if not BOT_TOKEN:
        raise HTTPException(503, "BOT_TOKEN is not configured")
    if not raw:
        raise HTTPException(401, "Open this Mini App from Telegram")
    data = dict(parse_qsl(raw, keep_blank_values=True))
    received = data.pop("hash", None)
    if not received:
        raise HTTPException(401, "Missing Telegram signature")
    secret = hmac.new(b"WebAppData", BOT_TOKEN.encode(), hashlib.sha256).digest()
    check = "\n".join(f"{k}={v}" for k,v in sorted(data.items()))
    expected = hmac.new(secret, check.encode(), hashlib.sha256).hexdigest()
    if not hmac.compare_digest(expected, received):
        raise HTTPException(403, "Invalid Telegram signature")
    if time.time() - int(data.get("auth_date","0")) > 86400:
        raise HTTPException(403, "Telegram authorization expired")
    return json.loads(data.get("user","{}"))

@app.get("/api/chats")
async def chats(request: Request):
    if not pool:
        raise HTTPException(503, "DATABASE_URL is not configured")
    user = verify_init_data(request.headers.get("X-Telegram-Init-Data",""))
    async with pool.acquire() as c:
        rows = await c.fetch("""SELECT e.chat_id,
          COALESCE(NULLIF(latest.meta->>'sender_name',''),
                   NULLIF(latest.meta->>'chat_title',''),
                   CASE WHEN COALESCE(latest.meta->>'username',latest.meta->>'chat_username') IS NOT NULL
                        THEN '@' || COALESCE(latest.meta->>'username',latest.meta->>'chat_username') END,
                   'Чат #' || e.chat_id::text) AS display_name,
          COALESCE(latest.meta->>'username',latest.meta->>'chat_username') AS username,
          latest.meta->>'sender_name' AS sender_name,
          COALESCE(latest.meta->>'sender_id', e.chat_id::text) AS user_id,
          COUNT(*)::int AS event_count,
          MAX(e.created_at) AS last_activity,
          (ARRAY_AGG(e.event_type ORDER BY e.created_at DESC))[1] AS last_type
          FROM message_events e
          JOIN business_connections b ON b.connection_id=e.connection_id
          LEFT JOIN LATERAL (
            SELECT x.event_payload AS meta FROM message_events x
            WHERE x.connection_id=e.connection_id AND x.chat_id=e.chat_id
              AND (
                NULLIF(x.event_payload->>'sender_name','') IS NOT NULL
                OR NULLIF(x.event_payload->>'username','') IS NOT NULL
                OR NULLIF(x.event_payload->>'chat_username','') IS NOT NULL
                OR NULLIF(x.event_payload->>'chat_title','') IS NOT NULL
              )
            ORDER BY
              CASE WHEN NULLIF(x.event_payload->>'sender_name','') IS NOT NULL THEN 0 ELSE 1 END,
              x.created_at DESC
            LIMIT 1
          ) latest ON TRUE
          WHERE b.owner_user_id=$1 AND b.is_enabled=TRUE
          GROUP BY e.connection_id,e.chat_id,latest.meta
          ORDER BY last_activity DESC LIMIT 200""", int(user["id"]))
    return {"chats":[{"chat_id":r["chat_id"],"display_name":r["display_name"],
      "username":r["username"],"sender_name":r["sender_name"],"user_id":r["user_id"],
      "event_count":r["event_count"],"last_activity":r["last_activity"].isoformat(),
      "last_type":r["last_type"]} for r in rows]}

@app.get("/api/avatar/{user_id}")
async def avatar(user_id: int, request: Request):
    if not pool:
        raise HTTPException(503, "Database is not configured")
    owner = verify_init_data(request.headers.get("X-Telegram-Init-Data",""))
    async with pool.acquire() as c:
        allowed = await c.fetchval("""SELECT EXISTS(
          SELECT 1 FROM message_events e JOIN business_connections b
          ON b.connection_id=e.connection_id
          WHERE b.owner_user_id=$1 AND b.is_enabled=TRUE
          AND (e.event_payload->>'sender_id'=$2 OR e.chat_id=$3))""",
          int(owner["id"]), str(user_id), user_id)
    if not allowed:
        raise HTTPException(404, "Avatar unavailable")
    try:
        photos = await telegram_call("getUserProfilePhotos", {"user_id":user_id,"limit":1})
        photo_sizes = (photos or {}).get("photos") or []
        if not photo_sizes:
            raise HTTPException(404, "No profile photo")
        file_id = photo_sizes[0][-1]["file_id"]
        file_info = await telegram_call("getFile", {"file_id":file_id})
        file_path = file_info.get("file_path")
        async with httpx.AsyncClient(timeout=15) as client:
            response = await client.get("https://api.telegram.org/file/bot" + BOT_TOKEN + "/" + file_path)
            response.raise_for_status()
        media = "image/png" if file_path.lower().endswith(".png") else "image/jpeg"
        return Response(response.content, media_type=media,
                        headers={"Cache-Control":"private, max-age=3600"})
    except HTTPException:
        raise
    except Exception:
        raise HTTPException(404, "Profile photo unavailable")

@app.get("/api/events")
async def events(request: Request, chat_id: int = None, limit: int = 100):
    if not pool:
        raise HTTPException(503, "DATABASE_URL is not configured")
    user = verify_init_data(request.headers.get("X-Telegram-Init-Data",""))
    async with pool.acquire() as c:
        rows = await c.fetch("""SELECT e.id,e.event_type,e.chat_id,e.message_id,
          e.text_content,e.event_payload,e.created_at FROM message_events e
          JOIN business_connections b ON b.connection_id=e.connection_id
          WHERE b.owner_user_id=$1 AND b.is_enabled=TRUE
            AND ($2::bigint IS NULL OR e.chat_id=$2)
          ORDER BY e.created_at DESC LIMIT $3""",
          int(user["id"]), chat_id, max(1,min(limit,200)))
    return {"events":[{"id":r["id"],"type":r["event_type"],"chat_id":r["chat_id"],
      "message_id":r["message_id"],"text":r["text_content"],
      "meta":json_obj(r["event_payload"]),
      "created_at":r["created_at"].isoformat()} for r in rows]}

@app.post("/api/delete-my-data")
async def delete_my_data(request: Request):
    if not pool:
        raise HTTPException(503, "DATABASE_URL is not configured")
    user = verify_init_data(request.headers.get("X-Telegram-Init-Data",""))
    async with pool.acquire() as c:
        async with c.transaction():
            ids = await c.fetch("SELECT connection_id FROM business_connections WHERE owner_user_id=$1", int(user["id"]))
            for row in ids:
                await c.execute("DELETE FROM message_events WHERE connection_id=$1", row["connection_id"])
            await c.execute("DELETE FROM business_connections WHERE owner_user_id=$1", int(user["id"]))
    return {"ok":True}

def require_setup(request):
    if not SETUP_KEY or request.headers.get("X-Setup-Key") != SETUP_KEY:
        raise HTTPException(403, "Forbidden")

@app.post("/internal/telegram/set-webhook")
async def set_webhook(request: Request):
    require_setup(request)
    if not WEBHOOK_SECRET:
        raise HTTPException(503, "WEBHOOK_SECRET is not configured")
    body = await request.json()
    url = body.get("url","")
    if not url.startswith("https://"):
        raise HTTPException(400, "A public HTTPS URL is required")
    result = await telegram_call("setWebhook", {"url":url.rstrip("/")+"/telegram/webhook",
      "secret_token":WEBHOOK_SECRET, "allowed_updates":["message","business_connection","business_message",
      "edited_business_message","deleted_business_messages"]})
    return {"ok":True,"telegram":result}

@app.post("/internal/maintenance/retention")
async def retention(request: Request):
    require_setup(request)
    if not pool:
        raise HTTPException(503, "DATABASE_URL is not configured")
    async with pool.acquire() as c:
        result = await c.execute("DELETE FROM message_events WHERE created_at < NOW() - ($1 * INTERVAL '1 day')", RETENTION_DAYS)
    return {"ok":True,"deleted":result}
