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
        CREATE TABLE IF NOT EXISTS bot_ui_state(
          owner_user_id BIGINT PRIMARY KEY, message_id BIGINT,
          is_connected BOOLEAN NOT NULL DEFAULT FALSE, updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
        """)
    global webhook_registered
    if BOT_TOKEN and WEBHOOK_SECRET:
        try:
            result = await telegram_call("setWebhook", {
                "url": "https://tryspy-business.onrender.com/telegram/webhook",
                "secret_token": WEBHOOK_SECRET,
                "allowed_updates": ["message", "callback_query", "business_connection", "business_message",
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
    media = message.get(kind) if kind != "text" else None
    file_id = None
    if kind == "photo" and isinstance(media, list) and media:
        file_id = media[-1].get("file_id")
    elif isinstance(media, dict):
        file_id = media.get("file_id")
    sender_name = " ".join(str(x) for x in [
        sender.get("first_name") or chat.get("first_name") or sender_chat.get("title"),
        sender.get("last_name") or chat.get("last_name")
    ] if x).strip()
    username = sender.get("username") or chat.get("username") or sender_chat.get("username")
    result = {
        "username": username,
        "sender_name": sender_name or chat.get("title") or sender_chat.get("title"),
        "sender_id": sender.get("id") or chat.get("id") or sender_chat.get("id"),
        "chat_title": chat.get("title") or sender_chat.get("title") or sender_name or username,
        "chat_username": chat.get("username") or sender_chat.get("username"),
        "message_kind": kind,
        "special_key": uuid.uuid4().hex[:12].upper() if event_type in ("edited","deleted") else None
    }
    if file_id:
        result.update({"media_file_id":file_id, "media_token":uuid.uuid4().hex,
                       "media_caption":message.get("caption")})
    elif kind == "location" and isinstance(media, dict):
        result.update({"media_token":uuid.uuid4().hex,"media_location":media})
    elif kind == "contact" and isinstance(media, dict):
        result.update({"media_token":uuid.uuid4().hex,"media_contact":media})
    elif kind == "venue" and isinstance(media, dict):
        result.update({"media_token":uuid.uuid4().hex,"media_venue":media})
    elif kind == "poll" and isinstance(media, dict):
        result.update({"media_token":uuid.uuid4().hex,"media_poll":media})
    return result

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

WELCOME_TEXT = (
    "👋 <b>Добро пожаловать в TrySpy Business</b>\n"
    "<i>Ваш центр контроля событий Telegram Business.</i>\n\n"
    "Подключите бота к своему Business-аккаунту, чтобы получать журнал новых, "
    "изменённых и удалённых сообщений, которые Telegram передаёт боту.\n\n"
    "🔐 <b>Подключение настраивается вами.</b> Вы сами выбираете, к каким чатам "
    "предоставить доступ."
)
CONNECTED_TEXT = (
    "✅ <b>Business-аккаунт успешно подключён!</b>\n\n"
    "TrySpy активирован и готов принимать доступные события Telegram Business.\n"
    "Теперь можете открыть панель управления и посмотреть историю."
)
DISCONNECTED_TEXT = (
    "🔌 <b>Business-аккаунт отключён</b>\n\n"
    "Связь с TrySpy завершена. Новые события больше не поступают, "
    "а кнопка Mini App скрыта.\n\n"
    "Если захотите продолжить — подключите Business снова."
)

def onboarding_keyboard(connected=False):
    if connected:
        return {"inline_keyboard":[[
            {"text":"🚀 Открыть Mini App","web_app":{"url":"https://tryspy-business.onrender.com/"}}
        ],[
            {"text":"📖 Как это работает","callback_data":"tryspy_tutorial"}
        ]]}
    return {"inline_keyboard":[[
        {"text":"🔗 Подключить Business","url":"tg://settings/edit"}
    ],[
        {"text":"📖 Туториал","callback_data":"tryspy_tutorial"}
    ]]}

async def send_status_screen(owner_id, connected):
    if not pool or not owner_id:
        return
    async with pool.acquire() as c:
        old = await c.fetchrow("SELECT message_id FROM bot_ui_state WHERE owner_user_id=$1", owner_id)
    if old and old["message_id"]:
        try:
            await telegram_call("deleteMessage",{"chat_id":owner_id,"message_id":old["message_id"]})
        except Exception:
            pass
    text = CONNECTED_TEXT if connected else WELCOME_TEXT
    result = await telegram_call("sendMessage",{
        "chat_id":owner_id,"text":text,"parse_mode":"HTML",
        "reply_markup":onboarding_keyboard(connected),
        "disable_web_page_preview":True
    })
    message_id = (result or {}).get("message_id")
    async with pool.acquire() as c:
        await c.execute("""INSERT INTO bot_ui_state(owner_user_id,message_id,is_connected)
          VALUES($1,$2,$3) ON CONFLICT(owner_user_id) DO UPDATE SET
          message_id=EXCLUDED.message_id,is_connected=EXCLUDED.is_connected,updated_at=NOW()""",
          owner_id,message_id,connected)

async def send_tutorial(chat_id):
    text = (
        "📖 <b>Как подключить TrySpy Business</b>\n\n"
        "<b>1.</b> Нажмите «Подключить Business».\n"
        "<b>2.</b> Откроется страница <b>«Аккаунт»</b>, как на вашем скриншоте.\n"
        "<b>3.</b> Внизу найдите пункт <b>«Автоматизация чатов»</b> и нажмите его.\n"
        "<b>4.</b> Выберите <b>TrySpy bot</b>, настройте доступ к чатам и подтвердите подключение.\n\n"
        "После подтверждения Telegram пришлёт событие подключения. Бот автоматически обновит сообщение и покажет кнопку Mini App.\n\n"
        "Если отключите TrySpy в настройках Telegram, бот вернёт стартовое приветствие.\n\n"
        "ℹ️ Названия пунктов могут немного отличаться в зависимости от версии Telegram."
    )
    await telegram_call("sendMessage",{
        "chat_id":chat_id,"text":text,"parse_mode":"HTML",
        "reply_markup":{"inline_keyboard":[[
            {"text":"🔗 Перейти в Telegram Business","url":"tg://settings/edit"}
        ],[
            {"text":"↩️ Вернуться к меню","callback_data":"tryspy_home"}
        ]]}
    })

async def send_saved_media_to_owner(owner_chat_id, token):
    if not pool:
        return False
    async with pool.acquire() as c:
        row = await c.fetchrow("""SELECT e.event_payload
          FROM message_events e JOIN business_connections b ON b.connection_id=e.connection_id
          WHERE b.owner_user_id=$1 AND b.is_enabled=TRUE
            AND e.event_payload->>'media_token'=$2
          ORDER BY e.created_at DESC LIMIT 1""", owner_chat_id, token)
    if not row:
        await telegram_call("sendMessage", {"chat_id":owner_chat_id,
            "text":"Не удалось найти это вложение. Возможно, оно уже удалено из журнала."})
        return False
    meta = json_obj(row["event_payload"])
    kind = meta.get("message_kind")
    file_id = meta.get("media_file_id")
    methods = {"photo":"sendPhoto","animation":"sendAnimation","sticker":"sendSticker",
               "video":"sendVideo","video_note":"sendVideoNote","voice":"sendVoice",
               "audio":"sendAudio","document":"sendDocument"}
    if kind in methods and file_id:
        field = {"photo":"photo","animation":"animation","sticker":"sticker","video":"video",
                 "video_note":"video_note","voice":"voice","audio":"audio","document":"document"}[kind]
        payload = {"chat_id":owner_chat_id,field:file_id}
        if kind != "sticker" and kind != "video_note" and meta.get("media_caption"):
            payload["caption"] = meta["media_caption"][:1024]
        await telegram_call(methods[kind], payload)
        return True
    if kind == "location" and meta.get("media_location"):
        loc=meta["media_location"]
        await telegram_call("sendLocation",{"chat_id":owner_chat_id,
            "latitude":loc.get("latitude"),"longitude":loc.get("longitude")})
        return True
    if kind == "contact" and meta.get("media_contact"):
        c=meta["media_contact"]
        await telegram_call("sendContact",{"chat_id":owner_chat_id,
            "phone_number":c.get("phone_number",""),"first_name":c.get("first_name","Contact"),
            "last_name":c.get("last_name",""),"vcard":c.get("vcard")})
        return True
    if kind == "venue" and meta.get("media_venue"):
        v=meta["media_venue"]
        await telegram_call("sendVenue",{"chat_id":owner_chat_id,"latitude":v.get("location",{}).get("latitude"),
            "longitude":v.get("location",{}).get("longitude"),"title":v.get("title","Место"),
            "address":v.get("address","")})
        return True
    if kind == "poll" and meta.get("media_poll"):
        p=meta["media_poll"]
        opts=[{"text":o.get("text","")} for o in p.get("options",[])]
        if p.get("question") and len(opts)>=2:
            await telegram_call("sendPoll",{"chat_id":owner_chat_id,"question":p["question"],
                "options":opts,"is_anonymous":p.get("is_anonymous",True)})
            return True
    await telegram_call("sendMessage",{"chat_id":owner_chat_id,
        "text":"Telegram не передал боту файл этого типа. В журнале сохранена информация о вложении."})
    return False


@app.post("/telegram/webhook")
async def webhook(request: Request):
    if not pool or not WEBHOOK_SECRET:
        raise HTTPException(503, "Database or webhook secret is not configured")
    if request.headers.get("X-Telegram-Bot-Api-Secret-Token") != WEBHOOK_SECRET:
        raise HTTPException(403, "Invalid webhook secret")
    u = await request.json()
    # Bot onboarding and tutorial callbacks.
    msg = u.get("message") or {}
    chat_id = (msg.get("chat") or {}).get("id")
    command_text = (msg.get("text") or "").strip()
    command_parts = command_text.split(maxsplit=1)
    command = command_parts[0].split("@", 1)[0] if command_parts else ""
    start_arg = command_parts[1] if len(command_parts)>1 else ""

    callback = u.get("callback_query") or {}
    if callback:
        data = callback.get("data","")
        callback_chat_id = ((callback.get("message") or {}).get("chat") or {}).get("id")
        await telegram_call("answerCallbackQuery",{"callback_query_id":callback.get("id")})
        if callback_chat_id and data == "tryspy_tutorial":
            await send_tutorial(callback_chat_id)
        elif callback_chat_id and data == "tryspy_home":
            async with pool.acquire() as c:
                active = await c.fetchval("SELECT EXISTS(SELECT 1 FROM business_connections WHERE owner_user_id=$1 AND is_enabled=TRUE)",callback_chat_id)
            await send_status_screen(callback_chat_id,bool(active))

    if chat_id and command == "/start" and start_arg.startswith("media_"):
        token = start_arg[6:]
        if len(token)==32 and all(ch in "0123456789abcdef" for ch in token):
            await send_saved_media_to_owner(int(chat_id), token)
        else:
            await telegram_call("sendMessage", {"chat_id":chat_id,"text":"Некорректная ссылка на вложение."})
    elif chat_id and command in ("/start","/help"):
        async with pool.acquire() as c:
            active = await c.fetchval("SELECT EXISTS(SELECT 1 FROM business_connections WHERE owner_user_id=$1 AND is_enabled=TRUE)",chat_id)
        await send_status_screen(chat_id,bool(active))
    async with pool.acquire() as c:
        bc = u.get("business_connection")
        if bc:
            await c.execute("""INSERT INTO business_connections
              (connection_id,owner_user_id,is_enabled,rights) VALUES($1,$2,$3,$4::jsonb)
              ON CONFLICT(connection_id) DO UPDATE SET owner_user_id=EXCLUDED.owner_user_id,
              is_enabled=EXCLUDED.is_enabled,rights=EXCLUDED.rights,updated_at=NOW()""",
              bc["id"], (bc.get("user") or {}).get("id"),
              bool(bc.get("is_enabled", True)), json.dumps(bc.get("rights") or {}))
            owner_id = (bc.get("user") or {}).get("id") or bc.get("user_chat_id")
            if owner_id:
                await send_status_screen(int(owner_id),bool(bc.get("is_enabled",True)))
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
          COUNT(*) FILTER (WHERE e.event_type='new')::int AS messages_count,
          COUNT(*) FILTER (WHERE e.event_type='new' AND COALESCE(e.event_payload->>'message_kind','text')='text')::int AS text_count,
          COUNT(*) FILTER (WHERE e.event_type='new' AND e.event_payload->>'message_kind'='photo')::int AS photo_count,
          COUNT(*) FILTER (WHERE e.event_type='new' AND e.event_payload->>'message_kind'='animation')::int AS gif_count,
          COUNT(*) FILTER (WHERE e.event_type='new' AND e.event_payload->>'message_kind'='sticker')::int AS sticker_count,
          COUNT(*) FILTER (WHERE e.event_type='new' AND e.event_payload->>'message_kind' IN ('video','video_note'))::int AS video_count,
          COUNT(*) FILTER (WHERE e.event_type='new' AND e.event_payload->>'message_kind'='voice')::int AS voice_count,
          COUNT(*) FILTER (WHERE e.event_type='new' AND e.event_payload->>'message_kind'='audio')::int AS audio_count,
          COUNT(*) FILTER (WHERE e.event_type='new' AND e.event_payload->>'message_kind'='document')::int AS document_count,
          COUNT(*) FILTER (WHERE e.event_type='edited')::int AS edited_count,
          COUNT(*) FILTER (WHERE e.event_type='deleted')::int AS deleted_count,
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
      "event_count":r["event_count"],"messages_count":r["messages_count"],
      "text_count":r["text_count"],"photo_count":r["photo_count"],"gif_count":r["gif_count"],
      "sticker_count":r["sticker_count"],"video_count":r["video_count"],"voice_count":r["voice_count"],
      "audio_count":r["audio_count"],"document_count":r["document_count"],
      "edited_count":r["edited_count"],"deleted_count":r["deleted_count"],
      "last_activity":r["last_activity"].isoformat(),"last_type":r["last_type"]} for r in rows]}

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
          int(user["id"]), chat_id, max(1,min(limit,1000)))
    return {"events":[{"id":r["id"],"type":r["event_type"],"chat_id":r["chat_id"],
      "message_id":r["message_id"],"text":r["text_content"],
      "meta":json_obj(r["event_payload"]),
      "created_at":r["created_at"].isoformat()} for r in rows]}


@app.get("/api/changes")
async def changes(request: Request, limit: int = 200):
    if not pool:
        raise HTTPException(503, "DATABASE_URL is not configured")
    user = verify_init_data(request.headers.get("X-Telegram-Init-Data",""))
    async with pool.acquire() as c:
        rows = await c.fetch("""WITH ordered AS (
          SELECT e.id,e.event_type,e.chat_id,e.message_id,e.text_content,e.event_payload,e.created_at,
            LAG(e.text_content) OVER (PARTITION BY e.connection_id,e.chat_id,e.message_id ORDER BY e.created_at) AS previous_text
          FROM message_events e
          JOIN business_connections b ON b.connection_id=e.connection_id
          WHERE b.owner_user_id=$1 AND b.is_enabled=TRUE
        )
        SELECT id,event_type,chat_id,message_id,text_content,event_payload,created_at,previous_text
        FROM ordered WHERE event_type='edited'
        ORDER BY created_at DESC LIMIT $2""", int(user["id"]), max(1,min(limit,500)))
    return {"changes":[{"id":r["id"],"type":r["event_type"],"chat_id":r["chat_id"],
      "message_id":r["message_id"],"text":r["text_content"],"previous_text":r["previous_text"],
      "meta":json_obj(r["event_payload"]),"created_at":r["created_at"].isoformat()} for r in rows]}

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
