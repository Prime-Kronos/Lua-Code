import os, json, hmac, hashlib, time, uuid, base64, re, ast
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
        CREATE TABLE IF NOT EXISTS bot_users(
          user_id BIGINT PRIMARY KEY, username TEXT, first_name TEXT, last_name TEXT,
          first_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
        CREATE TABLE IF NOT EXISTS required_channels(
          chat_id BIGINT PRIMARY KEY, username TEXT, title TEXT NOT NULL,
          invite_url TEXT, added_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
        CREATE TABLE IF NOT EXISTS plugins(
          id BIGSERIAL PRIMARY KEY, name TEXT NOT NULL, trigger TEXT NOT NULL UNIQUE,
          description TEXT NOT NULL DEFAULT '', filename TEXT NOT NULL, file_data BYTEA NOT NULL,
          enabled BOOLEAN NOT NULL DEFAULT FALSE, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
        CREATE TABLE IF NOT EXISTS user_plugin_settings(
          user_id BIGINT NOT NULL, plugin_id BIGINT NOT NULL REFERENCES plugins(id) ON DELETE CASCADE,
          enabled BOOLEAN NOT NULL DEFAULT TRUE, updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          PRIMARY KEY(user_id,plugin_id));
        """)
        await c.execute("""INSERT INTO bot_users(user_id,username,first_name,last_name)
          SELECT owner_user_id,NULL,NULL,NULL FROM business_connections WHERE owner_user_id IS NOT NULL
          ON CONFLICT(user_id) DO NOTHING""")
        await c.execute("""INSERT INTO bot_users(user_id,username,first_name,last_name)
          SELECT owner_user_id,NULL,NULL,NULL FROM bot_ui_state
          ON CONFLICT(user_id) DO NOTHING""")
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
    return FileResponse("static/index.html", headers={"Cache-Control":"no-store, no-cache, must-revalidate, max-age=0","Pragma":"no-cache"})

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
    # Save incoming text and supported media from chats explicitly connected by the owner.
    # Messages sent by the connected Business account itself are excluded.
    body = message.get("text") or message.get("caption")
    sender_id = (message.get("from") or {}).get("id")
    if not sender_id:
        return None
    connection = await c.fetchrow(
        "SELECT owner_user_id FROM business_connections WHERE connection_id=$1 AND is_enabled=TRUE",
        connection_id
    )
    if not connection or not connection["owner_user_id"]:
        return None
    owner_id = int(connection["owner_user_id"])
    if int(sender_id) == owner_id:
        return None
    chat = message.get("chat") or {}
    metadata = message_metadata(message, event_type)
    if payload:
        metadata.update(payload)
    if not body and metadata.get("message_kind") == "text":
        return None
    previous = None
    if event_type == "edited":
        previous = await c.fetchrow("""SELECT text_content,event_payload FROM message_events
          WHERE connection_id=$1 AND chat_id=$2 AND message_id=$3
            AND event_type IN ('new','edited')
          ORDER BY created_at DESC,id DESC LIMIT 1""",
          connection_id, chat.get("id"), message.get("message_id"))
        previous_meta = json_obj(previous["event_payload"]) if previous else {}
        metadata["previous_text"] = previous["text_content"] if previous else None
        metadata["previous_kind"] = previous_meta.get("message_kind")
        metadata["current_text"] = body
    await c.execute("""INSERT INTO message_events
      (connection_id,chat_id,message_id,event_type,text_content,event_payload)
      VALUES($1,$2,$3,$4,$5,$6::jsonb)""",
      connection_id, chat.get("id"), message.get("message_id"),
      event_type, body, json.dumps(metadata))
    return owner_id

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
            {"text":"🚀 Открыть Mini App","web_app":{"url":"https://tryspy-business.onrender.com/?v=20261206-plugins2"}}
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

ADMIN_USERNAME = "elvarqceo"

def verify_admin_init_data(raw):
    user = verify_init_data(raw)
    if (user.get("username") or "").lower() != ADMIN_USERNAME:
        raise HTTPException(403, "Admin access only")
    return user

async def is_subscribed(user_id):
    if not pool:
        return False, []
    async with pool.acquire() as c:
        channels = await c.fetch("SELECT chat_id,username,title,invite_url FROM required_channels ORDER BY added_at")
    missing = []
    for ch in channels:
        try:
            member = await telegram_call("getChatMember", {"chat_id":ch["chat_id"],"user_id":int(user_id)})
            status = (member or {}).get("status")
            if status not in ("creator","administrator","member") and not (status == "restricted" and (member or {}).get("is_member")):
                missing.append(ch)
        except Exception:
            missing.append(ch)
    return len(missing) == 0, missing

async def replace_status_message(chat_id, text, keyboard, is_connected=None):
    # Remove the previous welcome/connected/gate message before showing the new state.
    async with pool.acquire() as c:
        old = await c.fetchrow("SELECT message_id,is_connected FROM bot_ui_state WHERE owner_user_id=$1", int(chat_id))
    if old and old["message_id"]:
        try:
            await telegram_call("deleteMessage", {"chat_id":int(chat_id),"message_id":old["message_id"]})
        except Exception:
            pass
    result = await telegram_call("sendMessage", {
        "chat_id":int(chat_id), "text":text, "parse_mode":"HTML",
        "reply_markup":keyboard, "disable_web_page_preview":True
    })
    message_id = (result or {}).get("message_id")
    async with pool.acquire() as c:
        await c.execute("""INSERT INTO bot_ui_state(owner_user_id,message_id,is_connected)
          VALUES($1,$2,$3) ON CONFLICT(owner_user_id) DO UPDATE SET
          message_id=EXCLUDED.message_id,is_connected=EXCLUDED.is_connected,updated_at=NOW()""",
          int(chat_id), message_id, bool(old and old["is_connected"]) if is_connected is None else bool(is_connected))
    return message_id

async def send_subscription_gate(chat_id):
    async with pool.acquire() as c:
        channels = await c.fetch("SELECT chat_id,username,title,invite_url FROM required_channels ORDER BY added_at")
    rows=[]
    for ch in channels:
        url=ch["invite_url"] or (("https://t.me/"+ch["username"].lstrip("@")) if ch["username"] else None)
        if url:
            rows.append([{"text":"📢 "+(ch["title"] or "Подписаться"),"url":url}])
    rows.append([{"text":"🔄 Проверить подписку","callback_data":"tryspy_check_subscription"}])
    await replace_status_message(
        chat_id,
        "🔒 <b>Обязательная подписка</b>\\n\\nЧтобы пользоваться TrySpy Business, подпишитесь на канал ниже. После этого нажмите «Проверить подписку».",
        {"inline_keyboard":rows}
    )

async def send_subscription_success(chat_id):
    # Subscription is only the first onboarding step. Mini App stays locked
    # until Telegram confirms an active Business connection.
    async with pool.acquire() as c:
        connected = await c.fetchval(
            "SELECT EXISTS(SELECT 1 FROM business_connections WHERE owner_user_id=$1 AND is_enabled=TRUE)",
            int(chat_id)
        )
    if connected:
        await replace_status_message(
            chat_id,
            "❤️ <b>Спасибо огромное за подписку!</b>\\n\\nПодписка подтверждена, а Telegram Business уже подключён. Теперь можно открыть Mini App 👇",
            {"inline_keyboard":[[
                {"text":"🚀 Открыть Mini App","web_app":{"url":"https://tryspy-business.onrender.com/?v=20261206-plugins2"}}
            ],[
                {"text":"📖 Как это работает","callback_data":"tryspy_tutorial"}
            ]]},
            is_connected=True
        )
    else:
        await replace_status_message(
            chat_id,
            "❤️ <b>Спасибо огромное за подписку!</b>\\n\\nОстался последний шаг — подключите TrySpy в Telegram Business через «Автоматизация чатов». После подключения здесь появится кнопка Mini App.",
            {"inline_keyboard":[[
                {"text":"🔗 Подключить Business","url":"tg://settings/edit"}
            ],[
                {"text":"📖 Туториал","callback_data":"tryspy_tutorial"}
            ]]},
            is_connected=False
        )

async def refresh_users_subscription_gate():
    # When the owner adds a required channel, replace previously sent Mini App menus
    # with the subscription gate for users who have already started the bot.
    async with pool.acquire() as c:
        users = await c.fetch("SELECT user_id FROM bot_users ORDER BY first_seen_at")
    for row in users:
        try:
            await send_subscription_gate(int(row["user_id"]))
        except Exception as exc:
            print("Subscription gate delivery failed:", type(exc).__name__)

async def require_subscription(user_id):
    ok, missing = await is_subscribed(user_id)
    if not ok:
        raise HTTPException(403, "Required channel subscription is missing")
    return True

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

async def send_activity_notice(owner_id, event_type):
    labels = {
        "new": "📩 Кто-то отправил новое сообщение",
        "edited": "✏️ Кто-то изменил сообщение",
        "deleted": "🗑️ Кто-то удалил сообщение"
    }
    text = "🔔 <b>Новая активность в Telegram Business</b>\n\n" + labels.get(event_type, "Зафиксировано новое событие") + ".\n\nЧтобы посмотреть подробности, откройте Mini App."
    try:
        await telegram_call("sendMessage", {
            "chat_id": int(owner_id),
            "text": text,
            "parse_mode": "HTML",
            "reply_markup": {"inline_keyboard": [[
                {"text": "🚀 Открыть Mini App", "web_app": {"url": "https://tryspy-business.onrender.com/?v=20261206-plugins2"}}
            ]]},
            "disable_web_page_preview": True
        })
    except Exception as exc:
        print("Activity notification failed:", type(exc).__name__)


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



def parse_plugin_program(source):
    """Parse a tiny declarative plugin DSL; uploaded Python is never executed."""
    try:
        tree = ast.parse(source, mode="exec")
    except SyntaxError as exc:
        raise ValueError(f"Синтаксическая ошибка в строке {exc.lineno or '?'}")
    if len(tree.body) != 1 or not isinstance(tree.body[0], ast.AsyncFunctionDef):
        raise ValueError("Файл должен содержать только async def run(ctx):")
    fn = tree.body[0]
    if (fn.name != "run" or fn.decorator_list or len(fn.args.args) != 1
        or fn.args.args[0].arg != "ctx" or fn.args.posonlyargs or fn.args.vararg
        or fn.args.kwarg or fn.args.kwonlyargs or fn.args.defaults or fn.args.kw_defaults):
        raise ValueError("Используй точную сигнатуру async def run(ctx):")
    if not fn.body or len(fn.body) > 8:
        raise ValueError("В run(ctx) должно быть от 1 до 8 действий.")
    actions = []
    for stmt in fn.body:
        if not isinstance(stmt, ast.Expr) or not isinstance(stmt.value, ast.Await):
            raise ValueError("Разрешены только await ctx.reply(...) и await ctx.download(ctx.args)")
        call = stmt.value.value
        if not isinstance(call, ast.Call) or not isinstance(call.func, ast.Attribute):
            raise ValueError("Некорректное действие плагина")
        target = call.func
        if not isinstance(target.value, ast.Name) or target.value.id != "ctx" or call.keywords:
            raise ValueError("Разрешены только методы ctx")
        if target.attr == "reply" and len(call.args) == 1:
            try:
                value = ast.literal_eval(call.args[0])
            except Exception:
                raise ValueError("ctx.reply принимает только текст в кавычках")
            if not isinstance(value, str) or not value.strip() or len(value) > 4096:
                raise ValueError("Текст ответа должен быть от 1 до 4096 символов")
            actions.append(("reply", value))
        elif (target.attr == "download" and len(call.args) == 1
              and isinstance(call.args[0], ast.Attribute)
              and isinstance(call.args[0].value, ast.Name)
              and call.args[0].value.id == "ctx" and call.args[0].attr == "args"):
            actions.append(("download", None))
        else:
            raise ValueError("Разрешены только await ctx.reply('текст') и await ctx.download(ctx.args)")
    return actions


async def safe_download_and_send(chat_id, raw_url):
    """Download public videos from supported platforms, enforcing a strict 50 MB cap."""
    import asyncio, glob, ipaddress, os, socket, tempfile
    from urllib.parse import urlsplit
    from yt_dlp import YoutubeDL
    from yt_dlp.utils import DownloadError

    MAX_BYTES = 50_000_000  # Telegram Bot API upload ceiling: 50 MB.
    if not raw_url or len(raw_url) > 2048:
        await telegram_call("sendMessage", {"chat_id":int(chat_id),"text":"Пришли ссылку на видео после команды /dwn."})
        return
    try:
        raw_url = raw_url.strip()
        parsed = urlsplit(raw_url)
        if parsed.scheme not in ("https", "http") or not parsed.hostname or parsed.username or parsed.password:
            raise ValueError("Нужна публичная ссылка на видео.")
        host = parsed.hostname.encode("idna").decode("ascii").lower().rstrip(".")
        allowed_hosts = (
            "youtube.com", "youtu.be", "youtube-nocookie.com",
            "tiktok.com", "pin.it", "pinterest.com",
            "instagram.com", "instagr.am"
        )
        if not any(host == domain or host.endswith("." + domain) for domain in allowed_hosts):
            raise ValueError("Поддерживаются только YouTube, TikTok, Instagram и Pinterest.")
        if host == "localhost" or host.endswith((".localhost", ".local", ".internal")):
            raise ValueError("Этот адрес недоступен.")
        loop = asyncio.get_running_loop()
        infos = await loop.getaddrinfo(host, 443 if parsed.scheme == "https" else 80, type=socket.SOCK_STREAM)
        addresses = {item[4][0] for item in infos}
        if not addresses or any(not ipaddress.ip_address(addr).is_global for addr in addresses):
            raise ValueError("Ссылка ведёт на недоступный или приватный адрес.")

        def download_video(folder):
            output_template = os.path.join(folder, "%(id)s.%(ext)s")

            def enforce_size_limit(progress):
                downloaded = progress.get("downloaded_bytes") or 0
                estimated = progress.get("total_bytes") or progress.get("total_bytes_estimate") or 0
                if downloaded > MAX_BYTES or estimated > MAX_BYTES:
                    raise DownloadError("Файл превышает лимит 50 МБ.")

            options = {
                # Try known-size formats first. If the extractor omits size/height
                # metadata (common on some Pinterest posts), fall back to best.
                "format": "best[filesize<=50000000]/best[filesize_approx<=50000000]/best[height<=720]/best",
                "js_runtimes": {"node": {}},
                "max_filesize": MAX_BYTES,
                "outtmpl": output_template,
                "noplaylist": True,
                "quiet": True,
                "no_warnings": True,
                "ignoreerrors": False,
                "socket_timeout": 20,
                "retries": 2,
                "fragment_retries": 2,
                "concurrent_fragment_downloads": 1,
                "restrictfilenames": True,
                "cachedir": False,
                "overwrites": False,
                "progress_hooks": [enforce_size_limit],
            }
            with YoutubeDL(options) as ydl:
                info = ydl.extract_info(raw_url, download=True)
                if not info:
                    raise ValueError("Платформа не предоставила доступный файл.")
                candidates = [
                    path for path in glob.glob(os.path.join(folder, "*"))
                    if os.path.isfile(path)
                    and not path.endswith((".part", ".ytdl", ".json", ".jpg", ".jpeg", ".png", ".webp", ".vtt", ".srt"))
                ]
                if not candidates:
                    raise ValueError("Не удалось получить видеофайл. Возможно, публикация недоступна.")
                path = max(candidates, key=os.path.getsize)
                size = os.path.getsize(path)
                if size <= 0:
                    raise ValueError("Скачанный файл пуст.")
                if size > MAX_BYTES:
                    raise ValueError("Файл больше лимита 50 МБ. Выбери видео меньшего размера.")
                return path, str(info.get("title") or "Видео")[:900]

        with tempfile.TemporaryDirectory(prefix="tryspy-yt-dlp-") as folder:
            path, title = await asyncio.to_thread(download_video, folder)
            filename = os.path.basename(path)[:120]
            mime = "video/mp4" if path.lower().endswith(".mp4") else "application/octet-stream"
            async with httpx.AsyncClient(timeout=httpx.Timeout(120.0, connect=15.0), trust_env=False) as client:
                with open(path, "rb") as video_file:
                    response = await client.post(
                        f"https://api.telegram.org/bot{BOT_TOKEN}/sendDocument",
                        data={"chat_id":str(int(chat_id)), "caption":title[:1024]},
                        files={"document":(filename, video_file, mime)}
                    )
                response.raise_for_status()
                result = response.json()
                if not result.get("ok"):
                    description = result.get("description", "Telegram не принял видео.")
                    if "too big" in description.lower() or "file is too large" in description.lower():
                        raise ValueError("Telegram отклонил файл: он превышает лимит 50 МБ.")
                    raise ValueError(description)
    except Exception as exc:
        message = str(exc).replace("\n", " ").strip()
        low = message.lower()
        if "превышает лимит" in low or "больше лимита" in low:
            message = "Видео больше 50 МБ. Выбери видео меньшего размера."
        elif "requested format is not available" in low:
            message = "Не удалось подобрать формат видео. Попробуй другую публикацию или ссылку."
        elif not message or ("yt-dlp" in low and len(message) > 250):
            message = "Видео недоступно: платформа могла ограничить доступ, публикация может быть закрытой или требовать авторизации."
        await telegram_call("sendMessage", {
            "chat_id":int(chat_id),
            "text":"Не удалось скачать видео: " + message[:350]
        })

async def execute_plugin_command(chat_id, command, args_text=""):
    async with pool.acquire() as c:
        row = await c.fetchrow(
            """SELECT p.id,p.name,p.file_data FROM plugins p
               LEFT JOIN user_plugin_settings s ON s.plugin_id=p.id AND s.user_id=$2
               WHERE p.trigger=$1 AND p.enabled=TRUE AND COALESCE(s.enabled,TRUE)=TRUE""",
            command, int(chat_id)
        )
    if not row:
        return False
    try:
        source = bytes(row["file_data"]).decode("utf-8")
        actions = parse_plugin_program(source)
        for action, value in actions:
            if action == "reply":
                await telegram_call("sendMessage", {"chat_id":int(chat_id), "text":value})
            elif action == "download":
                await safe_download_and_send(int(chat_id), args_text)
    except Exception as exc:
        print("TrySpy plugin failed:", int(row["id"]), type(exc).__name__)
        await telegram_call("sendMessage", {"chat_id":int(chat_id),
            "text":"⚠️ Плагин временно не выполнился. Проверь его Python-файл в Admin Panel."})
    return True

@app.post("/telegram/webhook")
async def webhook(request: Request):
    if not pool or not WEBHOOK_SECRET:
        raise HTTPException(503, "Database or webhook secret is not configured")
    if request.headers.get("X-Telegram-Bot-Api-Secret-Token") != WEBHOOK_SECRET:
        raise HTTPException(403, "Invalid webhook secret")
    u = await request.json()
    # Privacy-safe diagnostics: update categories only; never log message content,
    # media bytes, usernames, or chat/user identifiers.
    update_kinds = [k for k in ("business_connection", "business_message",
        "edited_business_message", "deleted_business_messages", "message",
        "callback_query") if k in u]
    for update_key in ("business_message", "edited_business_message"):
        item = u.get(update_key)
        if isinstance(item, dict):
            media_kinds = [k for k in ("photo", "video", "animation", "document",
                "sticker", "video_note", "voice", "audio") if k in item]
            print("TrySpy update:", update_key, "media:", ",".join(media_kinds) or "none")
    if not any(k in u for k in ("business_message", "edited_business_message",
                                "deleted_business_messages", "business_connection")):
        print("TrySpy update:", ",".join(update_kinds) or "other")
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
        elif callback_chat_id and data == "tryspy_check_subscription":
            ok, missing = await is_subscribed(callback_chat_id)
            if ok:
                await send_subscription_success(callback_chat_id)
            else:
                await send_subscription_gate(callback_chat_id)

    if chat_id and msg.get("from") and (msg.get("chat") or {}).get("type") == "private":
        sender = msg.get("from") or {}
        async with pool.acquire() as c:
            await c.execute("""INSERT INTO bot_users(user_id,username,first_name,last_name)
              VALUES($1,$2,$3,$4) ON CONFLICT(user_id) DO UPDATE SET
              username=EXCLUDED.username,first_name=EXCLUDED.first_name,last_name=EXCLUDED.last_name,last_seen_at=NOW()""",
              int(sender.get("id")),sender.get("username"),sender.get("first_name"),sender.get("last_name"))
    if chat_id and command == "/admin":
        sender = msg.get("from") or {}
        if (sender.get("username") or "").lower() == ADMIN_USERNAME:
            await telegram_call("sendMessage", {"chat_id":chat_id,"text":"🛠 <b>TrySpy Super Admin</b> — панель управления сервисом.",
              "parse_mode":"HTML","reply_markup":{"inline_keyboard":[[{"text":"Открыть Admin Panel","web_app":{"url":"https://tryspy-business.onrender.com/?v=20261206-plugins2admin"}}]]}})
        else:
            await telegram_call("sendMessage", {"chat_id":chat_id,"text":"Нет доступа."})
    elif chat_id and (msg.get("chat") or {}).get("type") == "private" and command.startswith("/") and command not in ("/start","/help","/admin"):
        handled = await execute_plugin_command(int(chat_id), command, start_arg)
        if not handled:
            await telegram_call("sendMessage", {"chat_id":int(chat_id),"text":"Команда не найдена или плагин отключён."})
    elif chat_id and command == "/start" and start_arg.startswith("media_"):
        ok, missing = await is_subscribed(chat_id)
        if not ok:
            await send_subscription_gate(chat_id)
        else:
            token = start_arg[6:]
            if len(token)==32 and all(ch in "0123456789abcdef" for ch in token):
                await send_saved_media_to_owner(int(chat_id), token)
            else:
                await telegram_call("sendMessage", {"chat_id":chat_id,"text":"Некорректная ссылка на вложение."})
    elif chat_id and command in ("/start","/help"):
        ok, missing = await is_subscribed(chat_id)
        if not ok:
            await send_subscription_gate(chat_id)
        else:
            if start_arg:
                await send_subscription_success(chat_id)
            else:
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
                subscribed, _ = await is_subscribed(int(owner_id))
                if subscribed:
                    await send_status_screen(int(owner_id),bool(bc.get("is_enabled",True)))
                else:
                    await send_subscription_gate(int(owner_id))
        for key, kind in (("business_message","new"),("edited_business_message","edited")):
            m = u.get(key)
            if m and m.get("business_connection_id"):
                owner_id = await save_event(c, m["business_connection_id"], m, kind)
                if owner_id and kind == "edited":
                    await send_activity_notice(owner_id, "edited")
        deleted = u.get("deleted_business_messages")
        if deleted and deleted.get("business_connection_id"):
            deleted_chat_id = (deleted.get("chat") or {}).get("id")
            deleted_owner = await c.fetchval(
                "SELECT owner_user_id FROM business_connections WHERE connection_id=$1 AND is_enabled=TRUE",
                deleted["business_connection_id"]
            )
            saved_deletion = False
            if deleted_chat_id:
                for deleted_id in deleted.get("message_ids", []):
                    previous = await c.fetchrow("""SELECT text_content,event_payload FROM message_events
                      WHERE connection_id=$1 AND chat_id=$2 AND message_id=$3
                        AND event_type IN ('new','edited')
                      ORDER BY created_at DESC,id DESC LIMIT 1""",
                      deleted["business_connection_id"], deleted_chat_id, deleted_id)
                    if previous:
                        metadata = json_obj(previous["event_payload"])
                        previous_text = previous["text_content"]
                        metadata["previous_text"] = previous_text
                    else:
                        # Telegram may report a deletion without the original message
                        # being available in our journal. Record the event, but never
                        # pretend that the deleted media/content was recovered.
                        metadata = {
                            "message_kind": "unknown",
                            "content_unavailable": True,
                            "capture_note": "Telegram сообщила об удалении, но исходное содержимое не было передано боту."
                        }
                        previous_text = None
                    metadata["deleted"] = True
                    metadata["special_key"] = uuid.uuid4().hex[:12].upper()
                    await c.execute("""INSERT INTO message_events
                      (connection_id,chat_id,message_id,event_type,text_content,event_payload)
                      VALUES($1,$2,$3,'deleted',$4,$5::jsonb)""",
                      deleted["business_connection_id"], deleted_chat_id, deleted_id,
                      previous_text, json.dumps(metadata))
                    saved_deletion = True
            if saved_deletion and deleted_owner:
                await send_activity_notice(int(deleted_owner), "deleted")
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
    await require_subscription(int(user["id"]))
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
    await require_subscription(int(owner["id"]))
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
    await require_subscription(int(user["id"]))
    async with pool.acquire() as c:
        rows = await c.fetch("""SELECT e.id,e.event_type,e.chat_id,e.message_id,
          e.text_content,e.event_payload,e.created_at FROM message_events e
          JOIN business_connections b ON b.connection_id=e.connection_id
          WHERE b.owner_user_id=$1 AND b.is_enabled=TRUE
            AND e.event_type IN ('edited','deleted')
            AND (e.event_type='deleted' OR COALESCE(e.event_payload->>'sender_id','') <> b.owner_user_id::text)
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
    await require_subscription(int(user["id"]))
    async with pool.acquire() as c:
        rows = await c.fetch("""WITH ordered AS (
          SELECT e.id,e.event_type,e.chat_id,e.message_id,e.text_content,e.event_payload,e.created_at,
            COALESCE(e.event_payload->>'previous_text',
              LAG(e.text_content) OVER (PARTITION BY e.connection_id,e.chat_id,e.message_id ORDER BY e.created_at,e.id)) AS previous_text
          FROM message_events e
          JOIN business_connections b ON b.connection_id=e.connection_id
          WHERE b.owner_user_id=$1 AND b.is_enabled=TRUE
            AND e.event_type IN ('new','edited') AND e.text_content IS NOT NULL
            AND COALESCE(e.event_payload->>'sender_id','') <> b.owner_user_id::text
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
    await require_subscription(int(user["id"]))
    async with pool.acquire() as c:
        async with c.transaction():
            ids = await c.fetch("SELECT connection_id FROM business_connections WHERE owner_user_id=$1", int(user["id"]))
            for row in ids:
                await c.execute("DELETE FROM message_events WHERE connection_id=$1", row["connection_id"])
            # Keep the Telegram Business connection intact; this action clears the journal only.
    return {"ok":True}

@app.get("/admin")
async def admin_page():
    return FileResponse("static/admin.html")

def admin_user(request: Request):
    return verify_admin_init_data(request.headers.get("X-Telegram-Init-Data",""))

@app.get("/api/admin/overview")
async def admin_overview(request: Request):
    admin_user(request)
    async with pool.acquire() as c:
        users=await c.fetchval("SELECT COUNT(*) FROM bot_users")
        channels=await c.fetchval("SELECT COUNT(*) FROM required_channels")
        connections=await c.fetchval("SELECT COUNT(*) FROM business_connections WHERE is_enabled=TRUE")
        events=await c.fetchval("SELECT COUNT(*) FROM message_events")
    return {"users":users,"channels":channels,"connections":connections,"events":events}

@app.get("/api/admin/users")
async def admin_users(request: Request, q: str = "", limit: int = 100):
    admin_user(request)
    async with pool.acquire() as c:
        rows=await c.fetch("""SELECT u.user_id,u.username,u.first_name,u.last_name,u.first_seen_at,u.last_seen_at,
          EXISTS(SELECT 1 FROM business_connections b WHERE b.owner_user_id=u.user_id AND b.is_enabled=TRUE) AS connected
          FROM bot_users u WHERE ($1='' OR u.username ILIKE '%'||$1||'%' OR u.first_name ILIKE '%'||$1||'%' OR u.user_id::text=$1)
          ORDER BY u.last_seen_at DESC LIMIT $2""",q.strip().lstrip("@"),max(1,min(limit,300)))
    return {"users":[{"id":r["user_id"],"username":r["username"],"first_name":r["first_name"],
      "last_name":r["last_name"],"first_seen":r["first_seen_at"].isoformat(),
      "last_seen":r["last_seen_at"].isoformat(),"connected":r["connected"]} for r in rows]}

@app.get("/api/admin/channels")
async def admin_channels(request: Request):
    admin_user(request)
    async with pool.acquire() as c:
        rows=await c.fetch("SELECT chat_id,username,title,invite_url,added_at FROM required_channels ORDER BY added_at DESC")
    return {"channels":[{"id":r["chat_id"],"username":r["username"],"title":r["title"],
      "invite_url":r["invite_url"],"added_at":r["added_at"].isoformat()} for r in rows]}

@app.post("/api/admin/channels")
async def admin_add_channel(request: Request):
    admin_user(request)
    body=await request.json()
    target=str(body.get("target","")).strip()
    invite_url=str(body.get("invite_url","")).strip() or None
    if not target:
        raise HTTPException(400,"Укажи @username или ID канала")
    chat=await telegram_call("getChat",{"chat_id":target})
    chat_id=int(chat["id"])
    me=await telegram_call("getMe",{})
    bot_member=await telegram_call("getChatMember",{"chat_id":chat_id,"user_id":me["id"]})
    if bot_member.get("status") not in ("administrator","creator"):
        raise HTTPException(400,"Добавь бота администратором канала, затем повтори")
    username=chat.get("username")
    if not username and not invite_url:
        invite_url=await telegram_call("exportChatInviteLink",{"chat_id":chat_id})
    async with pool.acquire() as c:
        await c.execute("""INSERT INTO required_channels(chat_id,username,title,invite_url)
          VALUES($1,$2,$3,$4) ON CONFLICT(chat_id) DO UPDATE SET username=EXCLUDED.username,
          title=EXCLUDED.title,invite_url=EXCLUDED.invite_url""",
          chat_id,username,chat.get("title") or chat.get("first_name") or target,invite_url)
    await refresh_users_subscription_gate()
    return {"ok":True,"id":chat_id,"title":chat.get("title") or chat.get("first_name") or target}

@app.delete("/api/admin/channels/{chat_id}")
async def admin_remove_channel(chat_id: int, request: Request):
    admin_user(request)
    async with pool.acquire() as c:
        await c.execute("DELETE FROM required_channels WHERE chat_id=$1",chat_id)
    return {"ok":True}

@app.get("/api/plugins")
async def list_public_plugins(request: Request):
    user=verify_init_data(request.headers.get("X-Telegram-Init-Data",""))
    await require_subscription(int(user["id"]))
    async with pool.acquire() as c:
        rows=await c.fetch("""SELECT p.id,p.name,p.trigger,p.description,
          COALESCE(s.enabled,TRUE) AS user_enabled FROM plugins p
          LEFT JOIN user_plugin_settings s ON s.plugin_id=p.id AND s.user_id=$1
          WHERE p.enabled=TRUE ORDER BY p.name""",int(user["id"]))
    return {"plugins":[dict(r) for r in rows]}

@app.patch("/api/plugins/{plugin_id}")
async def user_toggle_plugin(plugin_id:int,request:Request):
    user=verify_init_data(request.headers.get("X-Telegram-Init-Data",""))
    await require_subscription(int(user["id"]))
    body=await request.json(); enabled=body.get("enabled")
    if not isinstance(enabled,bool): raise HTTPException(400,"Нужно указать enabled")
    async with pool.acquire() as c:
        exists=await c.fetchval("SELECT EXISTS(SELECT 1 FROM plugins WHERE id=$1 AND enabled=TRUE)",plugin_id)
        if not exists: raise HTTPException(404,"Плагин не найден или выключен владельцем")
        await c.execute("""INSERT INTO user_plugin_settings(user_id,plugin_id,enabled)
          VALUES($1,$2,$3) ON CONFLICT(user_id,plugin_id) DO UPDATE SET
          enabled=EXCLUDED.enabled,updated_at=NOW()""",int(user["id"]),plugin_id,enabled)
    return {"ok":True,"enabled":enabled}

@app.get("/api/admin/plugins")
async def admin_plugins(request: Request):
    admin_user(request)
    async with pool.acquire() as c:
        rows=await c.fetch("SELECT id,name,trigger,description,filename,enabled,octet_length(file_data) AS file_size,created_at FROM plugins ORDER BY created_at DESC")
    return {"plugins":[{"id":r["id"],"name":r["name"],"trigger":r["trigger"],"description":r["description"],"filename":r["filename"],"enabled":r["enabled"],"file_size":r["file_size"],"created_at":r["created_at"].isoformat()} for r in rows]}

@app.post("/api/admin/plugins")
async def admin_add_plugin(request: Request):
    admin_user(request)
    body=await request.json()
    name=str(body.get("name","")).strip(); trigger=str(body.get("trigger","")).strip()
    description=str(body.get("description","")).strip(); filename=str(body.get("filename","")).strip()
    if not name or len(name)>60: raise HTTPException(400,"Название: от 1 до 60 символов")
    if not re.fullmatch(r"/[A-Za-z0-9_]{2,32}",trigger): raise HTTPException(400,"Триггер должен выглядеть как /command")
    if len(description)>500: raise HTTPException(400,"Описание не должно превышать 500 символов")
    if not filename.lower().endswith(".py") or "/" in filename or "\\\\" in filename: raise HTTPException(400,"Разрешены только файлы .py")
    try: data=base64.b64decode(str(body.get("file_base64","")),validate=True)
    except Exception: raise HTTPException(400,"Некорректный файл")
    if not data or len(data)>262144: raise HTTPException(400,"Файл должен быть размером до 256 КБ")
    try: data.decode("utf-8")
    except UnicodeDecodeError: raise HTTPException(400,"Python-файл должен быть в UTF-8")
    try: parse_plugin_program(data.decode("utf-8"))
    except ValueError as exc: raise HTTPException(400,str(exc))
    async with pool.acquire() as c:
        try: row=await c.fetchrow("INSERT INTO plugins(name,trigger,description,filename,file_data) VALUES($1,$2,$3,$4,$5) RETURNING id",name,trigger,description,filename,data)
        except asyncpg.UniqueViolationError: raise HTTPException(409,"Этот триггер уже занят")
    return {"ok":True,"id":row["id"]}

@app.patch("/api/admin/plugins/{plugin_id}")
async def admin_toggle_plugin(plugin_id:int,request:Request):
    admin_user(request); body=await request.json(); enabled=body.get("enabled")
    if not isinstance(enabled,bool): raise HTTPException(400,"Нужно указать enabled")
    async with pool.acquire() as c: result=await c.execute("UPDATE plugins SET enabled=$1,updated_at=NOW() WHERE id=$2",enabled,plugin_id)
    if result.endswith("0"): raise HTTPException(404,"Плагин не найден")
    return {"ok":True,"enabled":enabled}

@app.delete("/api/admin/plugins/{plugin_id}")
async def admin_delete_plugin(plugin_id:int,request:Request):
    admin_user(request)
    async with pool.acquire() as c: result=await c.execute("DELETE FROM plugins WHERE id=$1",plugin_id)
    if result.endswith("0"): raise HTTPException(404,"Плагин не найден")
    return {"ok":True}

@app.post("/api/admin/broadcast")
async def admin_broadcast(request: Request):
    admin_user(request)
    body=await request.json()
    message=str(body.get("text","")).strip()
    if not message or len(message)>4096:
        raise HTTPException(400,"Текст рассылки должен содержать от 1 до 4096 символов")
    async with pool.acquire() as c:
        ids=await c.fetch("SELECT user_id FROM bot_users ORDER BY first_seen_at")
    sent=failed=0
    for row in ids:
        try:
            await telegram_call("sendMessage",{"chat_id":row["user_id"],"text":message,"disable_web_page_preview":True})
            sent+=1
        except Exception:
            failed+=1
    return {"ok":True,"sent":sent,"failed":failed,"total":len(ids)}

@app.get("/api/subscription/status")
async def subscription_status(request: Request):
    user=verify_init_data(request.headers.get("X-Telegram-Init-Data",""))
    ok,missing=await is_subscribed(int(user["id"]))
    return {"subscribed":ok,"missing":[{"title":x["title"],"url":x["invite_url"] or (("https://t.me/"+x["username"]) if x["username"] else None)} for x in missing]}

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
