import os, json, logging, hmac, hashlib, re, secrets
from datetime import datetime, timezone, timedelta
from pathlib import Path
from urllib.parse import parse_qsl
from fastapi import FastAPI, Request, HTTPException
from fastapi.responses import HTMLResponse
from fastapi.staticfiles import StaticFiles
from sqlalchemy import create_engine, text
from sqlalchemy.exc import SQLAlchemyError
import httpx
from cryptography.fernet import Fernet, InvalidToken
import base64

logging.basicConfig(level=logging.INFO)
logging.getLogger("httpx").setLevel(logging.WARNING)  # prevent Telegram API URLs (and token) from appearing in logs
log=logging.getLogger("avtoxabar")
APP_NAME="AvtoXabar Agent"
BOT_USERNAME="AvtoXabarApp_bot"
BOT_TOKEN=os.getenv("BOT_TOKEN","").strip()
WEBHOOK_SECRET=os.getenv("WEBHOOK_SECRET","").strip()
DATABASE_URL=os.getenv("DATABASE_URL","").strip()
PUBLIC_URL=os.getenv("PUBLIC_URL","").rstrip("/")
engine=None
if DATABASE_URL:
    DATABASE_URL=DATABASE_URL.replace("postgres://","postgresql://",1)
    if DATABASE_URL.startswith("postgresql://") and "psycopg" not in DATABASE_URL:
        DATABASE_URL=DATABASE_URL.replace("postgresql://","postgresql+psycopg://",1)
    engine=create_engine(DATABASE_URL,pool_pre_ping=True,pool_size=3,max_overflow=2)

app=FastAPI(title=APP_NAME,version="1.0.0")
app.mount("/static",StaticFiles(directory="static"),name="static")

def init_db():
    if not engine: return
    with engine.begin() as c:
        c.execute(text("""CREATE TABLE IF NOT EXISTS users(
          telegram_id BIGINT PRIMARY KEY, username TEXT, first_name TEXT, language_code TEXT,
          created_at TIMESTAMPTZ DEFAULT NOW(), updated_at TIMESTAMPTZ DEFAULT NOW())"""))
        c.execute(text("""CREATE TABLE IF NOT EXISTS user_settings(
          telegram_id BIGINT PRIMARY KEY REFERENCES users(telegram_id) ON DELETE CASCADE,
          auto_reply_enabled BOOLEAN NOT NULL DEFAULT FALSE, welcome_enabled BOOLEAN NOT NULL DEFAULT TRUE,
          business_hours_enabled BOOLEAN NOT NULL DEFAULT FALSE, reply_language TEXT NOT NULL DEFAULT 'auto',
          greeting_text TEXT NOT NULL DEFAULT 'Здравствуйте! Спасибо за сообщение. Мы скоро ответим.',
          welcome_sequence JSONB NOT NULL DEFAULT '[]'::jsonb,
          welcome_sequence_name TEXT NOT NULL DEFAULT 'Моя последовательность',
          away_text TEXT NOT NULL DEFAULT 'Спасибо за сообщение! Сейчас мы не на связи. Ответим в рабочее время.',
                    knowledge_text TEXT NOT NULL DEFAULT '', business_name TEXT NOT NULL DEFAULT '',
          work_days TEXT NOT NULL DEFAULT '1,2,3,4,5,6,7', work_start TEXT NOT NULL DEFAULT '09:00', work_end TEXT NOT NULL DEFAULT '18:00', timezone TEXT NOT NULL DEFAULT 'Asia/Tashkent',
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW())"""))
        c.execute(text("""ALTER TABLE user_settings ADD COLUMN IF NOT EXISTS ai_enabled BOOLEAN NOT NULL DEFAULT FALSE"""))
        c.execute(text("""ALTER TABLE user_settings ADD COLUMN IF NOT EXISTS ai_mode TEXT NOT NULL DEFAULT 'approve'"""))
        c.execute(text("""ALTER TABLE user_settings ADD COLUMN IF NOT EXISTS ai_mood TEXT NOT NULL DEFAULT 'friendly'"""))
        c.execute(text("""ALTER TABLE user_settings ADD COLUMN IF NOT EXISTS ai_style TEXT NOT NULL DEFAULT 'balanced'"""))
        c.execute(text("""ALTER TABLE user_settings ADD COLUMN IF NOT EXISTS ai_instructions TEXT NOT NULL DEFAULT ''"""))
        c.execute(text("""ALTER TABLE user_settings ADD COLUMN IF NOT EXISTS ai_api_key_enc TEXT NOT NULL DEFAULT ''"""))
        c.execute(text("""CREATE TABLE IF NOT EXISTS ai_usage_monthly(telegram_id BIGINT NOT NULL REFERENCES users(telegram_id) ON DELETE CASCADE,month_key TEXT NOT NULL,used INTEGER NOT NULL DEFAULT 0,PRIMARY KEY(telegram_id,month_key))"""))
        c.execute(text("""CREATE TABLE IF NOT EXISTS ai_reply_drafts(id BIGSERIAL PRIMARY KEY,telegram_id BIGINT NOT NULL REFERENCES users(telegram_id) ON DELETE CASCADE,connection_id TEXT NOT NULL,chat_id BIGINT NOT NULL,customer_text TEXT NOT NULL,reply_text TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'pending',created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),reviewed_at TIMESTAMPTZ)"""))
        c.execute(text("""CREATE INDEX IF NOT EXISTS ai_reply_drafts_owner_status ON ai_reply_drafts(telegram_id,status,created_at DESC)"""))
        c.execute(text("""CREATE TABLE IF NOT EXISTS business_connections(
          connection_id TEXT PRIMARY KEY, telegram_id BIGINT NOT NULL REFERENCES users(telegram_id) ON DELETE CASCADE,
          is_enabled BOOLEAN NOT NULL DEFAULT FALSE, connected_at TIMESTAMPTZ NOT NULL DEFAULT NOW())"""))
        c.execute(text("""CREATE TABLE IF NOT EXISTS user_business_setup(
          telegram_id BIGINT PRIMARY KEY REFERENCES users(telegram_id) ON DELETE CASCADE,
          setup_key TEXT NOT NULL UNIQUE,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW())"""))
        c.execute(text("""CREATE TABLE IF NOT EXISTS message_events(
          id BIGSERIAL PRIMARY KEY, telegram_id BIGINT, event_type TEXT NOT NULL,
          details JSONB NOT NULL DEFAULT '{}'::jsonb, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW())"""))
        c.execute(text("""CREATE TABLE IF NOT EXISTS processed_business_messages(
          connection_id TEXT NOT NULL, chat_id BIGINT NOT NULL, message_id BIGINT NOT NULL,
          processed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          PRIMARY KEY(connection_id,chat_id,message_id))"""))
        c.execute(text("""CREATE TABLE IF NOT EXISTS auto_reply_greetings(
          connection_id TEXT NOT NULL, chat_id BIGINT NOT NULL,
          sent_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          PRIMARY KEY(connection_id,chat_id))"""))
        c.execute(text("""CREATE TABLE IF NOT EXISTS business_auto_reply_limits(
          connection_id TEXT NOT NULL, chat_id BIGINT NOT NULL, reply_count INTEGER NOT NULL DEFAULT 0,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), PRIMARY KEY(connection_id,chat_id))"""))
        c.execute(text("""CREATE TABLE IF NOT EXISTS away_reply_log(
          connection_id TEXT NOT NULL, chat_id BIGINT NOT NULL, reply_date DATE NOT NULL,
          sent_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), PRIMARY KEY(connection_id,chat_id,reply_date))"""))
        c.execute(text("""CREATE TABLE IF NOT EXISTS automation_rules(
          id BIGSERIAL PRIMARY KEY, telegram_id BIGINT NOT NULL REFERENCES users(telegram_id) ON DELETE CASCADE,
          kind TEXT NOT NULL CHECK(kind IN ('command','keyword','scenario')),
          title TEXT NOT NULL DEFAULT '', trigger_text TEXT NOT NULL, response_text TEXT NOT NULL,
          match_mode TEXT NOT NULL DEFAULT 'contains', enabled BOOLEAN NOT NULL DEFAULT TRUE,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW())"""))
        c.execute(text("""CREATE TABLE IF NOT EXISTS automation_flows(
          id BIGSERIAL PRIMARY KEY, telegram_id BIGINT NOT NULL REFERENCES users(telegram_id) ON DELETE CASCADE,
          name TEXT NOT NULL DEFAULT 'Automation', trigger_type TEXT NOT NULL DEFAULT 'keyword',
          trigger_text TEXT NOT NULL, match_mode TEXT NOT NULL DEFAULT 'contains',
          nodes JSONB NOT NULL DEFAULT '[]'::jsonb, priority INTEGER NOT NULL DEFAULT 0,
          enabled BOOLEAN NOT NULL DEFAULT TRUE, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW())"""))
        c.execute(text("""CREATE TABLE IF NOT EXISTS media_assets(
          id BIGSERIAL PRIMARY KEY,telegram_id BIGINT NOT NULL REFERENCES users(telegram_id) ON DELETE CASCADE,
          kind TEXT NOT NULL CHECK(kind IN ('photo','gif')),mime_type TEXT NOT NULL DEFAULT 'image/jpeg',
          file_name TEXT NOT NULL DEFAULT '',file_data BYTEA,file_id TEXT,created_at TIMESTAMPTZ NOT NULL DEFAULT NOW())"""))
        c.execute(text("""CREATE TABLE IF NOT EXISTS pending_gif_uploads(
          telegram_id BIGINT PRIMARY KEY REFERENCES users(telegram_id) ON DELETE CASCADE,
          requested_at TIMESTAMPTZ NOT NULL DEFAULT NOW())"""))
        c.execute(text("CREATE INDEX IF NOT EXISTS automation_rules_owner_kind ON automation_rules(telegram_id,kind)"))
        c.execute(text("ALTER TABLE automation_rules ADD COLUMN IF NOT EXISTS priority INTEGER NOT NULL DEFAULT 0"))
        c.execute(text("""CREATE TABLE IF NOT EXISTS business_customers(
          telegram_id BIGINT NOT NULL REFERENCES users(telegram_id) ON DELETE CASCADE,
          chat_id BIGINT NOT NULL, customer_user_id BIGINT, username TEXT, first_name TEXT,
          message_count INTEGER NOT NULL DEFAULT 0, first_seen TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          last_seen TIMESTAMPTZ NOT NULL DEFAULT NOW(), tags TEXT NOT NULL DEFAULT '',
          notes TEXT NOT NULL DEFAULT '', PRIMARY KEY(telegram_id,chat_id))"""))
        c.execute(text("""CREATE TABLE IF NOT EXISTS broadcast_optins(
          telegram_id BIGINT NOT NULL REFERENCES users(telegram_id) ON DELETE CASCADE,
          chat_id BIGINT NOT NULL, customer_user_id BIGINT, opted_in_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          PRIMARY KEY(telegram_id,chat_id))"""))
        c.execute(text("""CREATE TABLE IF NOT EXISTS automation_notify_cooldowns(
          telegram_id BIGINT NOT NULL, chat_id BIGINT NOT NULL, last_notified TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          PRIMARY KEY(telegram_id,chat_id))"""))


        c.execute(text("""CREATE TABLE IF NOT EXISTS admin_bans(
          telegram_id BIGINT PRIMARY KEY, reason TEXT NOT NULL DEFAULT '', expires_at TIMESTAMPTZ, banned_by BIGINT, created_at TIMESTAMPTZ DEFAULT NOW())"""))
        c.execute(text("""CREATE TABLE IF NOT EXISTS admin_grants(
          telegram_id BIGINT PRIMARY KEY, plan_key TEXT NOT NULL DEFAULT 'FREE', expires_at TIMESTAMPTZ, granted_by BIGINT, updated_at TIMESTAMPTZ DEFAULT NOW())"""))
        c.execute(text("""CREATE TABLE IF NOT EXISTS admin_roles(
          telegram_id BIGINT PRIMARY KEY, role TEXT NOT NULL, permissions JSONB NOT NULL DEFAULT '{}'::jsonb, expires_at TIMESTAMPTZ, granted_by BIGINT, created_at TIMESTAMPTZ DEFAULT NOW())"""))
        c.execute(text("""CREATE TABLE IF NOT EXISTS admin_settings(
          key TEXT PRIMARY KEY, value JSONB NOT NULL DEFAULT '{}'::jsonb, updated_at TIMESTAMPTZ DEFAULT NOW())"""))
        c.execute(text("""CREATE TABLE IF NOT EXISTS required_subscriptions(
          channel TEXT PRIMARY KEY, enabled BOOLEAN NOT NULL DEFAULT TRUE, created_at TIMESTAMPTZ DEFAULT NOW())"""))
        c.execute(text("""CREATE TABLE IF NOT EXISTS tariff_overrides(
          plan_key TEXT PRIMARY KEY, price_uzs BIGINT, discount_percent INTEGER NOT NULL DEFAULT 0, updated_at TIMESTAMPTZ DEFAULT NOW())"""))
        c.execute(text("""CREATE TABLE IF NOT EXISTS admin_feature_flags(
          key TEXT PRIMARY KEY, enabled BOOLEAN NOT NULL DEFAULT TRUE, description TEXT NOT NULL DEFAULT '', updated_by BIGINT, updated_at TIMESTAMPTZ DEFAULT NOW())"""))
        c.execute(text("""CREATE TABLE IF NOT EXISTS admin_audit_logs(
          id BIGSERIAL PRIMARY KEY, actor_id BIGINT, action TEXT NOT NULL, target TEXT NOT NULL DEFAULT '', details JSONB NOT NULL DEFAULT '{}'::jsonb, created_at TIMESTAMPTZ DEFAULT NOW())"""))
        c.execute(text("""CREATE TABLE IF NOT EXISTS support_tickets(
          id BIGSERIAL PRIMARY KEY, telegram_id BIGINT NOT NULL REFERENCES users(telegram_id) ON DELETE CASCADE, subject TEXT NOT NULL, message TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'open', priority TEXT NOT NULL DEFAULT 'normal', created_at TIMESTAMPTZ DEFAULT NOW(), updated_at TIMESTAMPTZ DEFAULT NOW())"""))
        c.execute(text("""CREATE TABLE IF NOT EXISTS admin_announcements(
          id BIGSERIAL PRIMARY KEY, title TEXT NOT NULL, message TEXT NOT NULL, audience TEXT NOT NULL DEFAULT 'all', status TEXT NOT NULL DEFAULT 'draft', created_by BIGINT, created_at TIMESTAMPTZ DEFAULT NOW())"""))
        c.execute(text("""INSERT INTO admin_feature_flags(key,enabled,description) VALUES
          ('auto_replies',TRUE,'Автоответы'),('sequences',TRUE,'Последовательности'),('flow_builder',TRUE,'Flow Builder'),('media_library',TRUE,'Медиатека'),('broadcasts',TRUE,'Рассылки'),('faq',TRUE,'FAQ / база знаний')
          ON CONFLICT(key) DO NOTHING"""))

        # Upgrade old dedupe schema to chat-scoped keys without losing rows.
        c.execute(text("ALTER TABLE processed_business_messages ADD COLUMN IF NOT EXISTS chat_id BIGINT NOT NULL DEFAULT 0"))
        c.execute(text("ALTER TABLE processed_business_messages DROP CONSTRAINT IF EXISTS processed_business_messages_pkey"))
        c.execute(text("ALTER TABLE processed_business_messages ADD CONSTRAINT processed_business_messages_pkey PRIMARY KEY(connection_id,chat_id,message_id)"))

        # Safe additive migrations for existing installs.
        for sql in [
          "ALTER TABLE user_settings ADD COLUMN IF NOT EXISTS greeting_text TEXT NOT NULL DEFAULT 'Здравствуйте! Спасибо за сообщение. Мы скоро ответим.'",
          "ALTER TABLE user_settings ADD COLUMN IF NOT EXISTS welcome_sequence JSONB NOT NULL DEFAULT '[]'::jsonb",
          "ALTER TABLE user_settings ADD COLUMN IF NOT EXISTS welcome_sequence_name TEXT NOT NULL DEFAULT 'Моя последовательность'",
          "ALTER TABLE user_settings ADD COLUMN IF NOT EXISTS away_text TEXT NOT NULL DEFAULT 'Спасибо за сообщение! Сейчас мы не на связи. Ответим в рабочее время.'",
          "ALTER TABLE user_settings ADD COLUMN IF NOT EXISTS knowledge_text TEXT NOT NULL DEFAULT ''",
          "ALTER TABLE user_settings ADD COLUMN IF NOT EXISTS business_name TEXT NOT NULL DEFAULT ''",
          "ALTER TABLE user_settings ADD COLUMN IF NOT EXISTS plan_key TEXT NOT NULL DEFAULT 'FREE'",
          "ALTER TABLE user_settings ADD COLUMN IF NOT EXISTS work_days TEXT NOT NULL DEFAULT '1,2,3,4,5,6,7'",
          "ALTER TABLE user_settings ADD COLUMN IF NOT EXISTS work_start TEXT NOT NULL DEFAULT '09:00'",
          "ALTER TABLE user_settings ADD COLUMN IF NOT EXISTS work_end TEXT NOT NULL DEFAULT '18:00'",
          "ALTER TABLE user_settings ADD COLUMN IF NOT EXISTS timezone TEXT NOT NULL DEFAULT 'Asia/Tashkent'",
        ]: c.execute(text(sql))

@app.on_event("startup")
async def startup():
    if engine:
        try: init_db(); log.info("DB ready")
        except Exception: log.exception("Database initialization failed")
    if BOT_TOKEN and PUBLIC_URL and WEBHOOK_SECRET:
        try:
            async with httpx.AsyncClient(timeout=15) as client:
                me=await client.get(f"https://api.telegram.org/bot{BOT_TOKEN}/getMe")
                log.info("Configured Telegram bot identity: %s", me.json().get("result",{}).get("username","UNKNOWN"))
                r=await client.post(f"https://api.telegram.org/bot{BOT_TOKEN}/setWebhook",
                  json={"url":f"{PUBLIC_URL}/telegram/webhook","secret_token":WEBHOOK_SECRET,
                        "allowed_updates":["message","business_message","business_connection"]})
                log.info("Webhook setup status %s: %s",r.status_code,r.text[:300])
        except Exception: log.exception("Webhook setup failed")

PLANS={"FREE":{"command":2,"keyword":10,"scenario":1},"PRO":{"command":5,"keyword":50,"scenario":5},"PREMIUM":{"command":10,"keyword":100,"scenario":20}}
def require_flow_access(uid):
    p=plan_for(uid)
    if p not in ("PRO","PREMIUM"):
        raise HTTPException(403,"Flow Builder is available on PRO and PREMIUM plans.")
    return p

def get_rules(uid):
    if not engine:return []
    with engine.begin() as db:
        return [dict(r) for r in db.execute(text("SELECT id,kind,title,trigger_text,response_text,match_mode,enabled,priority FROM automation_rules WHERE telegram_id=:uid ORDER BY priority DESC,id DESC"),{"uid":uid}).mappings().all()]
def plan_for(uid):
    if not engine:return "FREE"
    with engine.begin() as db:
        g=db.execute(text("SELECT plan_key FROM admin_grants WHERE telegram_id=:u AND (expires_at IS NULL OR expires_at>NOW())"),{"u":uid}).scalar()
        p=g or db.execute(text("SELECT plan_key FROM user_settings WHERE telegram_id=:uid"),{"uid":uid}).scalar()
    return p if p in PLANS else "FREE"
@app.get("/api/app/rules")
def get_rules_api(request:Request):
    u=require_user(request);persist_user(u);p=plan_for(u["id"])
    return {"rules":get_rules(u["id"]),"plan":p,"limits":PLANS[p]}
@app.post("/api/app/rules")
async def add_rule_api(request:Request):
    u=require_user(request);persist_user(u);d=await request.json()
    kind=d.get("kind");trigger=(d.get("trigger_text") or "").strip();answer=(d.get("response_text") or "").strip()
    if kind not in PLANS["FREE"] or not trigger or not answer:raise HTTPException(400,"Type, trigger and answer are required")
    mode=d.get("match_mode","contains");title=(d.get("title") or "").strip()[:80]
    if kind=="command":
        if not re.fullmatch(r"/[a-zA-Z0-9_]{2,32}",trigger):raise HTTPException(400,"Command format should be /delivery")
        mode="exact"
    if mode not in ("exact","contains"):raise HTTPException(400,"Invalid match mode")
    if len(trigger)>300 or len(answer)>4000:raise HTTPException(400,"Text too long")
    plan=plan_for(u["id"]);limit=PLANS[plan][kind]
    with engine.begin() as db:
        count=db.execute(text("SELECT COUNT(*) FROM automation_rules WHERE telegram_id=:u AND kind=:k"),{"u":u["id"],"k":kind}).scalar()
        if count>=limit:raise HTTPException(403,"Tariff limit reached; upgrade plan.")
        rid=db.execute(text("INSERT INTO automation_rules(telegram_id,kind,title,trigger_text,response_text,match_mode) VALUES(:u,:k,:t,:tr,:a,:m) RETURNING id"),{"u":u["id"],"k":kind,"t":title,"tr":trigger,"a":answer,"m":mode}).scalar()
    return {"ok":True,"id":rid}
@app.put("/api/app/rules/{rid}")
async def edit_rule_api(rid:int,request:Request):
    u=require_user(request);d=await request.json();allowed={"title","trigger_text","response_text","match_mode","enabled","priority"};v={k:d[k] for k in allowed if k in d}
    if "priority" in v:
        try:
            v["priority"] = max(0, min(100, int(v["priority"])))
        except Exception:
            raise HTTPException(400, "Priority must be 0-100")
    if not v:return {"ok":True}
    v.update({"id":rid,"uid":u["id"]});sets=", ".join(k+"=:"+k for k in v if k not in ("id","uid"))
    with engine.begin() as db:
        z=db.execute(text("UPDATE automation_rules SET "+sets+",updated_at=NOW() WHERE id=:id AND telegram_id=:uid"),v)
        if z.rowcount<1:raise HTTPException(404,"Rule not found")
    return {"ok":True}
@app.delete("/api/app/rules/{rid}")
def remove_rule_api(rid:int,request:Request):
    u=require_user(request)
    with engine.begin() as db:
        z=db.execute(text("DELETE FROM automation_rules WHERE id=:id AND telegram_id=:uid"),{"id":rid,"uid":u["id"]})
        if z.rowcount<1:raise HTTPException(404,"Rule not found")
    return {"ok":True}

@app.get("/api/app/flows")
def list_flows_api(request:Request):
    u=require_user(request);persist_user(u);require_flow_access(u["id"])
    with engine.begin() as db:
        rows=db.execute(text("SELECT id,name,trigger_type,trigger_text,match_mode,nodes,priority,enabled,created_at,updated_at FROM automation_flows WHERE telegram_id=:u ORDER BY priority DESC,id DESC"),{"u":u["id"]}).mappings().all()
    return {"flows":[dict(x) for x in rows]}

def validate_flow_payload(d):
    name=(d.get("name") or "Automation").strip()[:80]
    trigger_type=d.get("trigger_type","keyword")
    trigger=(d.get("trigger_text") or "").strip()
    mode=d.get("match_mode","contains")
    priority=max(0,min(100,int(d.get("priority",0))))
    nodes=d.get("nodes")
    if trigger_type not in {"keyword","command"}:raise HTTPException(400,"Invalid trigger type")
    if not trigger or len(trigger)>300:raise HTTPException(400,"Trigger required (max 300)")
    if trigger_type=="command" and not re.fullmatch(r"/[a-zA-Z0-9_]{2,32}",trigger):raise HTTPException(400,"Command format should be /delivery")
    if mode not in {"contains","exact"}:raise HTTPException(400,"Invalid match mode")
    if not isinstance(nodes,list) or not nodes or len(nodes)>20:raise HTTPException(400,"Add 1-20 action nodes")
    clean=[]
    for n in nodes:
        typ=n.get("type")
        if typ=="reply":
            t=(n.get("text") or "").strip()
            if not t or len(t)>4000:raise HTTPException(400,"Reply node text required (max 4000)")
            clean.append({"type":"reply","text":t})
        elif typ=="condition":
            needle=(n.get("contains") or "").strip()
            yes=(n.get("yes_reply") or "").strip();no=(n.get("no_reply") or "").strip()
            if not needle or len(needle)>200 or not yes or len(yes)>4000 or len(no)>4000:raise HTTPException(400,"Condition requires phrase and YES reply; optional NO reply")
            clean.append({"type":"condition","contains":needle,"yes_reply":yes,"no_reply":no})
        else:raise HTTPException(400,"Unsupported node type")
    return {"name":name,"trigger_type":trigger_type,"trigger_text":trigger,"match_mode":mode,"priority":priority,"nodes":clean,"enabled":bool(d.get("enabled",True))}

@app.post("/api/app/flows")
async def create_flow_api(request:Request):
    u=require_user(request);require_flow_access(u["id"]);d=validate_flow_payload(await request.json())
    with engine.begin() as db:
        count=db.execute(text("SELECT COUNT(*) FROM automation_flows WHERE telegram_id=:u"),{"u":u["id"]}).scalar()
        if count>=20:raise HTTPException(403,"Flow limit reached (20)")
        rid=db.execute(text("""INSERT INTO automation_flows(telegram_id,name,trigger_type,trigger_text,match_mode,nodes,priority,enabled)
          VALUES(:u,:n,:tt,:tr,:m,CAST(:nodes AS JSONB),:p,:enabled) RETURNING id"""),
          {"u":u["id"],"n":d["name"],"tt":d["trigger_type"],"tr":d["trigger_text"],"m":d["match_mode"],"nodes":json.dumps(d["nodes"]),"p":d["priority"],"enabled":d["enabled"]}).scalar()
    return {"ok":True,"id":rid}

@app.put("/api/app/flows/{fid}")
async def update_flow_api(fid:int,request:Request):
    u=require_user(request);require_flow_access(u["id"]);d=validate_flow_payload(await request.json())
    with engine.begin() as db:
        z=db.execute(text("""UPDATE automation_flows SET name=:n,trigger_type=:tt,trigger_text=:tr,match_mode=:m,
          nodes=CAST(:nodes AS JSONB),priority=:p,enabled=:enabled,updated_at=NOW() WHERE id=:id AND telegram_id=:u"""),
          {"n":d["name"],"tt":d["trigger_type"],"tr":d["trigger_text"],"m":d["match_mode"],"nodes":json.dumps(d["nodes"]),"p":d["priority"],"enabled":d["enabled"],"id":fid,"u":u["id"]})
        if z.rowcount<1:raise HTTPException(404,"Flow not found")
    return {"ok":True}

@app.delete("/api/app/flows/{fid}")
def delete_flow_api(fid:int,request:Request):
    u=require_user(request);require_flow_access(u["id"])
    with engine.begin() as db:
        z=db.execute(text("DELETE FROM automation_flows WHERE id=:id AND telegram_id=:u"),{"id":fid,"u":u["id"]})
        if z.rowcount<1:raise HTTPException(404,"Flow not found")
    return {"ok":True}

@app.post("/api/app/test")
async def trigger_test_api(request:Request):
    u=require_user(request);d=await request.json();msg=(d.get("message") or "").strip()
    if not msg:raise HTTPException(400,"Test message required")
    if len(msg)>4000:raise HTTPException(400,"Message too long")
    with engine.begin() as db:
        rules=db.execute(text("SELECT id,kind,title,trigger_text,response_text,match_mode,enabled,priority FROM automation_rules WHERE telegram_id=:u AND enabled=TRUE ORDER BY priority DESC,CASE kind WHEN 'command' THEN 0 WHEN 'scenario' THEN 1 ELSE 2 END,id ASC"),{"u":u["id"]}).mappings().all()
        settings=db.execute(text("SELECT knowledge_text,greeting_text,away_text FROM user_settings WHERE telegram_id=:u"),{"u":u["id"]}).mappings().first()
    normalized=normalize_trigger(msg);matched=None
    for rule in rules:
        if rule["kind"]=="command":
            incoming=re.match(r"^(/[^\s@]+)(?:@[A-Za-z0-9_]+)?(?:\s|$)",normalized)
            if incoming and incoming.group(1)==re.sub(r"@[A-Za-z0-9_]+$","",normalize_trigger(rule["trigger_text"])):
                matched=rule;break
    if not matched:
        for kind in ("scenario","keyword"):
            for rule in rules:
                if rule["kind"]!=kind:continue
                triggers=[normalize_trigger(x) for x in rule["trigger_text"].replace(",", ";").replace(chr(10), ";").split(";") if normalize_trigger(x)]
                hit=any(normalized==t for t in triggers) if rule["match_mode"]=="exact" else any(t in normalized for t in triggers)
                if hit:matched=rule;break
            if matched:break
    if not matched and settings and settings["knowledge_text"]:
        for line in settings["knowledge_text"].splitlines():
            if ":" in line:
                key,ans=line.split(":",1)
                if key.strip() and key.strip().lower() in normalized and ans.strip():
                    return {"match":"faq","trigger":key.strip(),"response":ans.strip(),"simulation":True}
    return {"match":matched["kind"] if matched else "none","rule_id":matched["id"] if matched else None,"title":matched["title"] if matched else None,"trigger":matched["trigger_text"] if matched else None,"response":matched["response_text"] if matched else (settings["away_text"] if settings else ""),"simulation":True}
@app.get("/api/app/logs")
def automation_logs_api(request:Request,limit:int=50):
    u=require_user(request);limit=max(1,min(limit,100))
    with engine.begin() as db:
        rows=db.execute(text("SELECT event_type,details,created_at FROM message_events WHERE telegram_id=:u ORDER BY id DESC LIMIT :lim"),{"u":u["id"],"lim":limit}).mappings().all()
    return {"logs":[{"type":x["event_type"],"details":x["details"],"created_at":x["created_at"].isoformat()} for x in rows]}
@app.get("/api/app/clients")
def crm_clients_api(request:Request,limit:int=100):
    u=require_user(request);limit=max(1,min(limit,200))
    with engine.begin() as db:
        rows=db.execute(text("SELECT chat_id,customer_user_id,username,first_name,message_count,first_seen,last_seen,tags,notes FROM business_customers WHERE telegram_id=:u ORDER BY last_seen DESC LIMIT :lim"),{"u":u["id"],"lim":limit}).mappings().all()
    return {"clients":[dict(x) for x in rows]}
@app.put("/api/app/clients/{chat_id}")
async def crm_update_api(chat_id:int,request:Request):
    u=require_user(request);d=await request.json();tags=str(d.get("tags",""))[:250];notes=str(d.get("notes",""))[:1000]
    with engine.begin() as db:
        z=db.execute(text("UPDATE business_customers SET tags=:tags,notes=:notes WHERE telegram_id=:u AND chat_id=:chat"),{"tags":tags,"notes":notes,"u":u["id"],"chat":chat_id})
    if not z.rowcount:raise HTTPException(404,"Client not found")
    return {"ok":True}
@app.get("/api/app/analytics")
def analytics_api(request:Request):
    u=require_user(request)
    with engine.begin() as db:
        counts=db.execute(text("""SELECT COUNT(*) FILTER(WHERE event_type='incoming_business_message') incoming,
          COUNT(*) FILTER(WHERE event_type='auto_reply_sent') replies,
          COUNT(*) FILTER(WHERE event_type='unmatched_message') unmatched
          FROM message_events WHERE telegram_id=:u AND created_at>=NOW()-INTERVAL '30 days'"""),{"u":u["id"]}).mappings().first()
        popular=db.execute(text("SELECT details->>'matched_rule' rule,COUNT(*) n FROM message_events WHERE telegram_id=:u AND event_type='auto_reply_sent' AND created_at>=NOW()-INTERVAL '30 days' GROUP BY 1 ORDER BY n DESC LIMIT 10"),{"u":u["id"]}).mappings().all()
    return {"period_days":30,"counts":dict(counts),"popular": [dict(x) for x in popular]}
@app.post("/api/app/broadcast")
async def broadcast_api(request:Request):
    u=require_user(request);d=await request.json()
    messages=d.get("messages")
    if not isinstance(messages,list):
        legacy=(d.get("message") or "").strip()
        messages=[legacy] if legacy else []
    messages=[str(x).strip() for x in messages if str(x).strip()]
    if not messages:raise HTTPException(400,"Enter at least one message")
    if len(messages)>5:raise HTTPException(400,"Maximum 5 messages per sequence")
    if any(len(m)>3500 for m in messages):raise HTTPException(400,"Each message must be 3500 characters or less")
    try:delay=int(d.get("delay_seconds",3))
    except Exception:delay=3
    delay=max(1,min(delay,15))
    confirm=d.get("confirm") is True
    with engine.begin() as db:
        subs=db.execute(text("SELECT chat_id FROM broadcast_optins WHERE telegram_id=:u ORDER BY opted_in_at ASC"),{"u":u["id"]}).scalars().all()
        connection=db.execute(text("SELECT connection_id FROM business_connections WHERE telegram_id=:u AND is_enabled=TRUE ORDER BY connected_at DESC LIMIT 1"),{"u":u["id"]}).scalar()
    if not confirm:return {"preview":True,"opted_in":len(subs),"messages":messages,"delay_seconds":delay}
    if not connection:raise HTTPException(409,"Connect Telegram Business first")
    if len(subs)>500:raise HTTPException(403,"Batch limit 500; contact support for compliant delivery")
    import asyncio
    sent=0;failed=0;message_sends=0;total_sends=len(subs)*len(messages)
    for chat in subs:
        recipient_ok=True
        for i,message in enumerate(messages):
            if i>0:await asyncio.sleep(delay)
            res=await tg("sendMessage",{"chat_id":chat,"business_connection_id":connection,"text":message})
            if res.get("ok"):
                message_sends+=1
            else:
                recipient_ok=False;failed+=1
        if recipient_ok:sent+=1
    with engine.begin() as db:
        db.execute(text("INSERT INTO message_events(telegram_id,event_type,details) VALUES(:u,'broadcast_sent',CAST(:d AS JSONB))"),{"u":u["id"],"d":json.dumps({"sent":sent,"failed":failed,"total":len(subs),"message_sends":message_sends,"total_sends":total_sends,"sequence_count":len(messages),"delay_seconds":delay})})
    return {"ok":True,"sent":sent,"failed":failed,"total":len(subs),"message_sends":message_sends,"total_sends":total_sends,"sequence_count":len(messages),"delay_seconds":delay}

@app.get("/api/access/status")
async def access_status(request:Request):
    user=require_user(request)
    if not engine:raise HTTPException(503,detail="Database is not configured")
    uid=int(user["id"])
    with engine.begin() as db:
        channels=db.execute(text("SELECT channel FROM required_subscriptions WHERE enabled=TRUE ORDER BY channel")).scalars().all()
        grant=db.execute(text("SELECT plan_key,expires_at FROM admin_grants WHERE telegram_id=:u AND (expires_at IS NULL OR expires_at>NOW())"),{"u":uid}).mappings().first()
        ban=db.execute(text("SELECT reason,expires_at FROM admin_bans WHERE telegram_id=:u AND (expires_at IS NULL OR expires_at>NOW())"),{"u":uid}).mappings().first()
    checks=[]
    for ch in channels:
        raw=ch.strip();handle=raw
        if raw.startswith("https://t.me/"):handle="@"+raw.split("t.me/",1)[1].split("/",1)[0].replace("+","")
        member=await tg("getChatMember",{"chat_id":handle,"user_id":uid})
        ismember=bool(member.get("ok") and (member.get("result",{}).get("status") in ("creator","administrator","member") or member.get("result",{}).get("is_member",False)))
        checks.append({"channel":raw,"link":raw if raw.startswith("http") else "https://t.me/"+raw.lstrip("@"),"subscribed":ismember,"check_error":not member.get("ok")})
    return {"owner":uid==6771500349,"ban":dict(ban) if ban else None,"grant":dict(grant) if grant else None,"channels":checks,"needs_subscription":any(not x["subscribed"] for x in checks)}
# Owner-only Admin Panel APIs. Root owner ID is hard-locked server-side.
ADMIN_OWNER_ID=6771500349
ADMIN_ACTIONS={"stats","broadcast","subscription","tariffs","grant","ban","roles"}
def admin_context(user, action=None):
    uid=int(user.get("id") or 0)
    if uid==ADMIN_OWNER_ID:return {"role":"owner","permissions":{a:True for a in ADMIN_ACTIONS}}
    with engine.begin() as db:
        row=db.execute(text("SELECT role,permissions,expires_at FROM admin_roles WHERE telegram_id=:u"),{"u":uid}).mappings().first()
    if not row or (row["expires_at"] and row["expires_at"]<=datetime.now(timezone.utc)):raise HTTPException(403,"Admin access denied")
    perms=dict(row["permissions"] or {})
    if action and not perms.get(action,False):raise HTTPException(403,"Permission denied")
    return {"role":row["role"],"permissions":perms}
def parse_duration_admin(value):
    v=str(value or "infinity").strip().lower()
    if v in ("infinity","inf","бесконечно","бессрочно"):return None
    m=re.fullmatch(r"(\d+)(s|m|h|d)",v)
    if not m or int(m.group(1))<1:raise HTTPException(400,"Duration examples: 24s, 30m, 1h, 7d, infinity")
    n=int(m.group(1));unit=m.group(2)
    return datetime.now(timezone.utc)+timedelta(seconds=n*(1 if unit=="s" else 60 if unit=="m" else 3600 if unit=="h" else 86400))
def find_admin_user(db, value):
    q=str(value or "").strip().lstrip("@")
    if q.isdigit():return int(q)
    row=db.execute(text("SELECT telegram_id FROM users WHERE lower(username)=lower(:u)"),{"u":q}).first()
    if not row:raise HTTPException(404,"User not found. User must have opened the bot at least once.")
    return int(row[0])
@app.get("/api/admin")
def admin_panel_data(request:Request):
    u=require_user(request);admin_context(u)
    with engine.begin() as db:
        total=db.execute(text("SELECT COUNT(*) FROM users")).scalar() or 0
        active=db.execute(text("SELECT COUNT(*) FROM users WHERE updated_at>=NOW()-INTERVAL '7 days'")).scalar() or 0
        counts=db.execute(text("SELECT event_type,COUNT(*) n FROM message_events GROUP BY event_type ORDER BY n DESC")).mappings().all()
        users=db.execute(text("SELECT telegram_id,username,first_name,created_at FROM users ORDER BY created_at DESC LIMIT 30")).mappings().all()
        bans=db.execute(text("SELECT b.telegram_id,u.username,b.reason,b.expires_at FROM admin_bans b LEFT JOIN users u USING(telegram_id) WHERE b.expires_at IS NULL OR b.expires_at>NOW() ORDER BY b.created_at DESC LIMIT 30")).mappings().all()
        roles=db.execute(text("SELECT r.telegram_id,u.username,r.role,r.permissions,r.expires_at FROM admin_roles r LEFT JOIN users u USING(telegram_id) ORDER BY r.created_at DESC")).mappings().all()
        subs=db.execute(text("SELECT channel,enabled FROM required_subscriptions ORDER BY channel")).mappings().all()
        grants=db.execute(text("SELECT g.telegram_id,u.username,g.plan_key,g.expires_at FROM admin_grants g LEFT JOIN users u USING(telegram_id) ORDER BY g.updated_at DESC LIMIT 50")).mappings().all()
        tariffs=db.execute(text("SELECT plan_key,price_uzs,discount_percent FROM tariff_overrides ORDER BY plan_key")).mappings().all()
    return {"stats":{"users":total,"active_7d":active,"events":counts},"users":[dict(x) for x in users],"bans":[dict(x) for x in bans],"roles":[dict(x) for x in roles],"subscriptions":[dict(x) for x in subs],"grants":[dict(x) for x in grants],"tariffs":[dict(x) for x in tariffs],"permissions":sorted(ADMIN_ACTIONS)}
@app.post("/api/admin/grant")
async def admin_grant(request:Request):
    u=require_user(request);admin_context(u,"grant");d=await request.json();plan=str(d.get("plan","PRO")).upper()
    if plan not in ("FREE","PRO","PREMIUM"):raise HTTPException(400,"Invalid plan")
    expires=parse_duration_admin(d.get("duration","30d"))
    with engine.begin() as db:
        uid=find_admin_user(db,d.get("user"))
        db.execute(text("INSERT INTO admin_grants(telegram_id,plan_key,expires_at,granted_by) VALUES(:u,:p,:e,:b) ON CONFLICT(telegram_id) DO UPDATE SET plan_key=:p,expires_at=:e,granted_by=:b,updated_at=NOW()"),{"u":uid,"p":plan,"e":expires,"b":u["id"]})
        # Admin grant is time-bound; do not overwrite the user's underlying subscription plan.
    return {"ok":True,"telegram_id":uid,"plan":plan,"expires_at":expires.isoformat() if expires else "infinity"}
@app.post("/api/admin/ban")
async def admin_ban(request:Request):
    u=require_user(request);admin_context(u,"ban");d=await request.json();expires=parse_duration_admin(d.get("duration","infinity"));reason=str(d.get("reason",""))[:1000]
    with engine.begin() as db:
        uid=find_admin_user(db,d.get("user"))
        if uid==ADMIN_OWNER_ID:raise HTTPException(400,"Owner cannot be banned")
        db.execute(text("INSERT INTO admin_bans(telegram_id,reason,expires_at,banned_by) VALUES(:u,:r,:e,:b) ON CONFLICT(telegram_id) DO UPDATE SET reason=:r,expires_at=:e,banned_by=:b,created_at=NOW()"),{"u":uid,"r":reason,"e":expires,"b":u["id"]})
    return {"ok":True,"telegram_id":uid}
@app.post("/api/admin/unban")
async def admin_unban(request:Request):
    u=require_user(request);admin_context(u,"ban");d=await request.json()
    with engine.begin() as db:
        uid=find_admin_user(db,d.get("user"));db.execute(text("DELETE FROM admin_bans WHERE telegram_id=:u"),{"u":uid})
    return {"ok":True}
@app.post("/api/admin/role")
async def admin_role(request:Request):
    u=require_user(request);admin_context(u,"roles");d=await request.json();role=str(d.get("role","moderator")).lower()
    if role not in ("moderator","admin"):raise HTTPException(400,"Role must be moderator or admin")
    expires=parse_duration_admin(d.get("duration","infinity"));perms={k:bool(v) for k,v in (d.get("permissions") or {}).items() if k in ADMIN_ACTIONS}
    with engine.begin() as db:
        uid=find_admin_user(db,d.get("user"))
        if uid==ADMIN_OWNER_ID:raise HTTPException(400,"Cannot assign role to owner")
        db.execute(text("INSERT INTO admin_roles(telegram_id,role,permissions,expires_at,granted_by) VALUES(:u,:r,CAST(:p AS JSONB),:e,:b) ON CONFLICT(telegram_id) DO UPDATE SET role=:r,permissions=CAST(:p AS JSONB),expires_at=:e,granted_by=:b"),{"u":uid,"r":role,"p":json.dumps(perms),"e":expires,"b":u["id"]})
    return {"ok":True,"telegram_id":uid}
@app.post("/api/admin/role/remove")
async def admin_role_remove(request:Request):
    u=require_user(request);admin_context(u,"roles");d=await request.json()
    with engine.begin() as db:
        uid=find_admin_user(db,d.get("user"));db.execute(text("DELETE FROM admin_roles WHERE telegram_id=:u"),{"u":uid})
    return {"ok":True}
@app.post("/api/admin/subscription")
async def admin_required_subscription(request:Request):
    u=require_user(request);admin_context(u,"subscription");d=await request.json();channel=str(d.get("channel","")).strip()
    if not channel:raise HTTPException(400,"Enter channel username or invite URL")
    with engine.begin() as db:
        if d.get("remove"):db.execute(text("DELETE FROM required_subscriptions WHERE channel=:c"),{"c":channel})
        else:db.execute(text("INSERT INTO required_subscriptions(channel,enabled) VALUES(:c,TRUE) ON CONFLICT(channel) DO UPDATE SET enabled=TRUE"),{"c":channel})
    return {"ok":True}
@app.post("/api/admin/tariff")
async def admin_tariff(request:Request):
    u=require_user(request);admin_context(u,"tariffs");d=await request.json();p=str(d.get("plan","")).upper()
    if p not in ("FREE","PRO","PREMIUM"):raise HTTPException(400,"Invalid tariff")
    price=int(d.get("price",0));discount=int(d.get("discount",0))
    if price<0 or not 0<=discount<=100:raise HTTPException(400,"Invalid price/discount")
    with engine.begin() as db:db.execute(text("INSERT INTO tariff_overrides(plan_key,price_uzs,discount_percent) VALUES(:p,:v,:d) ON CONFLICT(plan_key) DO UPDATE SET price_uzs=:v,discount_percent=:d,updated_at=NOW()"),{"p":p,"v":price,"d":discount})
    return {"ok":True}
@app.post("/api/admin/broadcast")
async def admin_broadcast(request:Request):
    u=require_user(request);admin_context(u,"broadcast");d=await request.json();msg=str(d.get("message","")).strip()
    if not msg or len(msg)>4000:raise HTTPException(400,"Message required (max 4000 characters)")
    if not d.get("confirm"):return {"preview":True,"users":(engine and engine.connect().execute(text("SELECT COUNT(*) FROM users")).scalar() or 0),"message":msg}
    with engine.begin() as db:uids=db.execute(text("SELECT telegram_id FROM users ORDER BY created_at")).scalars().all()
    sent=failed=0
    for uid in uids:
        r=await tg("sendMessage",{"chat_id":uid,"text":msg})
        if r.get("ok"):sent+=1
        else:failed+=1
    return {"ok":True,"sent":sent,"failed":failed,"total":len(uids)}
@app.get("/api/admin/system")
def admin_system(request:Request):
    u=require_user(request);admin_context(u,"stats")
    started=datetime.now(timezone.utc)
    with engine.begin() as db:
        db.execute(text("SELECT 1"))
        db_ok=True
        counts=db.execute(text("SELECT event_type,COUNT(*) n FROM message_events WHERE created_at>=NOW()-INTERVAL '24 hours' GROUP BY event_type ORDER BY n DESC")).mappings().all()
        recent=db.execute(text("SELECT id,telegram_id,event_type,details,created_at FROM message_events ORDER BY created_at DESC LIMIT 60")).mappings().all()
        flags=db.execute(text("SELECT key,enabled,description,updated_at FROM admin_feature_flags ORDER BY key")).mappings().all()
        tickets=db.execute(text("SELECT id,telegram_id,subject,status,priority,created_at FROM support_tickets ORDER BY created_at DESC LIMIT 40")).mappings().all()
        audit=db.execute(text("SELECT id,actor_id,action,target,details,created_at FROM admin_audit_logs ORDER BY created_at DESC LIMIT 40")).mappings().all()
        bans=db.execute(text("SELECT telegram_id,reason,expires_at,created_at FROM admin_bans ORDER BY created_at DESC LIMIT 30")).mappings().all()
    return {"ok":True,"database":db_ok,"api":True,"bot_configured":bool(BOT_TOKEN),"events_24h":[dict(x) for x in counts],"events":[dict(x) for x in recent],"flags":[dict(x) for x in flags],"tickets":[dict(x) for x in tickets],"audit":[dict(x) for x in audit],"security_bans":[dict(x) for x in bans]}
@app.post("/api/admin/feature")
async def admin_feature(request:Request):
    u=require_user(request);admin_context(u,"stats");d=await request.json()
    key=str(d.get("key","")).strip()[:64];enabled=bool(d.get("enabled"))
    if not key:raise HTTPException(400,"Feature key required")
    with engine.begin() as db:
        z=db.execute(text("UPDATE admin_feature_flags SET enabled=:e,updated_by=:u,updated_at=NOW() WHERE key=:k"),{"e":enabled,"u":u["id"],"k":key})
        if z.rowcount<1:raise HTTPException(404,"Feature flag not found")
        db.execute(text("INSERT INTO admin_audit_logs(actor_id,action,target,details) VALUES(:a,'feature_toggle',:t,CAST(:d AS JSONB))"),{"a":u["id"],"t":key,"d":json.dumps({"enabled":enabled})})
    return {"ok":True,"key":key,"enabled":enabled}
@app.get("/api/admin/users/search")
def admin_user_search(request:Request,q:str=""):
    u=require_user(request);admin_context(u,"stats");q=q.strip()[:100]
    if not q:return {"users":[]}
    with engine.begin() as db:
        rows=db.execute(text("""SELECT u.telegram_id,u.username,u.first_name,u.created_at,u.updated_at,
          (SELECT plan_key FROM admin_grants g WHERE g.telegram_id=u.telegram_id AND (g.expires_at IS NULL OR g.expires_at>NOW())) grant_plan,
          (SELECT expires_at FROM admin_grants g WHERE g.telegram_id=u.telegram_id) grant_expiry,
          EXISTS(SELECT 1 FROM admin_bans b WHERE b.telegram_id=u.telegram_id AND (b.expires_at IS NULL OR b.expires_at>NOW())) banned
          FROM users u WHERE CAST(u.telegram_id AS TEXT) LIKE :q OR lower(COALESCE(u.username,'')) LIKE :q OR lower(COALESCE(u.first_name,'')) LIKE :q ORDER BY u.created_at DESC LIMIT 50"""),{"q":"%"+q.lower()+"%"}).mappings().all()
    return {"users":[dict(x) for x in rows]}
@app.post("/api/admin/tickets")
async def admin_ticket_update(request:Request):
    u=require_user(request);admin_context(u,"stats");d=await request.json();tid=int(d.get("id",0));status=str(d.get("status","open")).lower()
    if status not in {"open","in_progress","resolved"}:raise HTTPException(400,"Invalid ticket status")
    with engine.begin() as db:
        z=db.execute(text("UPDATE support_tickets SET status=:s,updated_at=NOW() WHERE id=:i"),{"s":status,"i":tid})
        if z.rowcount<1:raise HTTPException(404,"Ticket not found")
        db.execute(text("INSERT INTO admin_audit_logs(actor_id,action,target,details) VALUES(:a,'ticket_status',:t,CAST(:d AS JSONB))"),{"a":u["id"],"t":str(tid),"d":json.dumps({"status":status})})
    return {"ok":True}
@app.post("/api/admin/announcement")
async def admin_announcement(request:Request):
    u=require_user(request);admin_context(u,"broadcast");d=await request.json()
    title=str(d.get("title","")).strip()[:120];message=str(d.get("message","")).strip()[:4000];audience=str(d.get("audience","all"))
    if not title or not message:raise HTTPException(400,"Title and message required")
    if audience not in {"all","free","pro","premium"}:raise HTTPException(400,"Invalid audience")
    with engine.begin() as db:
        rid=db.execute(text("INSERT INTO admin_announcements(title,message,audience,status,created_by) VALUES(:t,:m,:a,'draft',:u) RETURNING id"),{"t":title,"m":message,"a":audience,"u":u["id"]}).scalar()
        db.execute(text("INSERT INTO admin_audit_logs(actor_id,action,target,details) VALUES(:a,'announcement_draft',:t,CAST(:d AS JSONB))"),{"a":u["id"],"t":str(rid),"d":json.dumps({"audience":audience})})
    return {"ok":True,"id":rid,"status":"draft"}
@app.get("/health")
def health(): return {"ok":True,"service":"avtoxabar-agent","bot_configured":bool(BOT_TOKEN),"database_configured":bool(engine)}
@app.get("/api/config")
def config(): return {"product":APP_NAME,"telegram_bot":"@"+BOT_USERNAME,"bot_ready":bool(BOT_TOKEN),"database_ready":bool(engine)}
@app.get("/",response_class=HTMLResponse)
def home(): return Path("static/index.html").read_text(encoding="utf-8")
@app.get("/app",response_class=HTMLResponse)
def miniapp():
    response=HTMLResponse(Path("static/miniapp.html").read_text(encoding="utf-8"))
    response.headers["Cache-Control"]="no-store, no-cache, must-revalidate, max-age=0"
    response.headers["Pragma"]="no-cache"
    return response

async def tg(method,payload):
    if not BOT_TOKEN: return {"ok":False,"description":"Bot token is not configured"}
    async with httpx.AsyncClient(timeout=20) as client:
        resp=await client.post(f"https://api.telegram.org/bot{BOT_TOKEN}/{method}",json=payload)
        return resp.json()

def valid_webapp_initdata(init_data:str):
    if not BOT_TOKEN or not init_data: return None
    try:
        values=dict(parse_qsl(init_data,keep_blank_values=True))
        supplied=values.pop("hash",None)
        if not supplied: return None
        auth_date=int(values.get("auth_date","0"))
        if abs(datetime.now(timezone.utc).timestamp()-auth_date)>86400: return None
        data_check="\n".join(f"{k}={v}" for k,v in sorted(values.items()))
        secret=hmac.new(b"WebAppData",BOT_TOKEN.encode(),hashlib.sha256).digest()
        expected=hmac.new(secret,data_check.encode(),hashlib.sha256).hexdigest()
        if not hmac.compare_digest(expected,supplied): return None
        user=json.loads(values.get("user","{}"))
        if not user.get("id"): return None
        return user
    except Exception: return None

def require_user(request:Request):
    user=valid_webapp_initdata(request.headers.get("X-Telegram-Init-Data",""))
    if not user: raise HTTPException(status_code=401,detail="Open this app from Telegram to authenticate.")
    if engine:
        with engine.begin() as db:
            ban=db.execute(text("SELECT reason FROM admin_bans WHERE telegram_id=:u AND (expires_at IS NULL OR expires_at>NOW())"),{"u":user["id"]}).first()
        if ban:raise HTTPException(403,detail="Account blocked: "+(ban[0] or "no reason provided"))
    return user

def persist_user(user):
    if not engine or not user.get("id"): return
    with engine.begin() as c:
        c.execute(text("""INSERT INTO users(telegram_id,username,first_name,language_code)
          VALUES(:id,:username,:first_name,:language) ON CONFLICT(telegram_id) DO UPDATE SET
          username=EXCLUDED.username,first_name=EXCLUDED.first_name,language_code=EXCLUDED.language_code,updated_at=NOW()"""),
          {"id":user["id"],"username":user.get("username"),"first_name":user.get("first_name"),"language":user.get("language_code")})
        c.execute(text("INSERT INTO user_settings(telegram_id) VALUES(:id) ON CONFLICT DO NOTHING"),{"id":user["id"]})

@app.get("/api/app/business-status")
def app_business_status(request:Request):
    user=require_user(request);persist_user(user)
    if not engine: raise HTTPException(503,detail="Database is not configured")
    with engine.begin() as db:
        row=db.execute(text("SELECT setup_key FROM user_business_setup WHERE telegram_id=:u"),{"u":user["id"]}).first()
        if not row:
            key=secrets.token_urlsafe(32)
            db.execute(text("INSERT INTO user_business_setup(telegram_id,setup_key) VALUES(:u,:k) ON CONFLICT(telegram_id) DO NOTHING"),{"u":user["id"],"k":key})
            row=db.execute(text("SELECT setup_key FROM user_business_setup WHERE telegram_id=:u"),{"u":user["id"]}).first()
        connections=db.execute(text("SELECT COUNT(*) FROM business_connections WHERE telegram_id=:u AND is_enabled=TRUE"),{"u":user["id"]}).scalar() or 0
    return {"connected":connections>0,"connections":int(connections),"setup_key_hint":str(row[0])[-6:],"settings_url":"tg://settings/business","bot_username":BOT_USERNAME}

@app.get("/api/app/settings")
async def get_settings(request:Request):
    user=require_user(request); persist_user(user)
    if not engine: raise HTTPException(503,detail="Database is not configured")
    with engine.begin() as c:
        row=c.execute(text("SELECT * FROM user_settings WHERE telegram_id=:id"),{"id":user["id"]}).mappings().first()
        connections=c.execute(text("SELECT COUNT(*) FROM business_connections WHERE telegram_id=:id AND is_enabled=TRUE"),{"id":user["id"]}).scalar()
    plan=plan_for(user["id"]);limits=PLANS[plan]
    with engine.begin() as c:
        stats=c.execute(text("SELECT COUNT(*) FILTER(WHERE event_type='incoming_business_message') incoming, COUNT(*) FILTER(WHERE event_type='auto_reply_sent') replied FROM message_events WHERE telegram_id=:id"),{"id":user["id"]}).mappings().first()
    with engine.begin() as c:
        tariffs=c.execute(text("SELECT plan_key,price_uzs,discount_percent FROM tariff_overrides ORDER BY plan_key")).mappings().all()
    return {"user":{"id":user["id"],"first_name":user.get("first_name","")},"settings":dict(row) if row else {},"business_connections":connections or 0,"plan":plan,"limits":limits,"rules":get_rules(user["id"]),"stats":dict(stats) if stats else {"incoming":0,"replied":0},"tariffs":[dict(x) for x in tariffs]}

@app.post("/api/app/settings")
async def update_settings(request:Request):
    user=require_user(request); persist_user(user)
    if not engine: raise HTTPException(503,detail="Database is not configured")
    data=await request.json()
    allowed={"auto_reply_enabled","welcome_enabled","business_hours_enabled","reply_language","greeting_text","welcome_sequence","welcome_sequence_name","away_text","knowledge_text","business_name","work_days","work_start","work_end","timezone","ai_enabled","ai_mode","ai_mood","ai_style","ai_instructions"}
    vals={k:data[k] for k in allowed if k in data}
    if "reply_language" in vals and vals["reply_language"] not in {"auto","ru","uz","en"}: raise HTTPException(400,"Invalid language")
    if any(k in vals for k in ("ai_enabled","ai_mode","ai_mood","ai_style","ai_instructions")) and plan_for(user["id"]) not in ("PRO","PREMIUM"): raise HTTPException(403,"AvtoXabar AI доступен только на PRO и PREMIUM.")
    if "ai_mode" in vals and vals["ai_mode"] not in {"approve","auto"}: raise HTTPException(400,"Invalid AI mode")
    if "ai_mood" in vals and vals["ai_mood"] not in {"friendly","business","neutral","energetic"}: raise HTTPException(400,"Invalid AI mood")
    if "ai_style" in vals and vals["ai_style"] not in {"short","balanced","detailed"}: raise HTTPException(400,"Invalid AI style")
    if "ai_instructions" in vals and len(str(vals["ai_instructions"]))>2000: raise HTTPException(400,"AI instructions too long")

    if "work_days" in vals:
        try:
            days={int(x) for x in str(vals["work_days"]).split(",") if x}
            if not days or not days.issubset(set(range(1,8))): raise ValueError()
            vals["work_days"]=",".join(str(x) for x in sorted(days))
        except Exception: raise HTTPException(400,"Invalid working days")
    for key in ("work_start","work_end"):
        if key in vals and not re.fullmatch(r"(?:[01]\d|2[0-3]):[0-5]\d",str(vals[key])): raise HTTPException(400,"Invalid time format")
    if "timezone" in vals and vals["timezone"] not in {"Asia/Tashkent","Europe/Moscow","UTC"}: raise HTTPException(400,"Unsupported timezone")
    if "welcome_sequence_name" in vals:
        vals["welcome_sequence_name"]=str(vals["welcome_sequence_name"])[:100]
    if "welcome_sequence" in vals:
        seq=vals["welcome_sequence"]
        if not isinstance(seq,list) or len(seq)>5: raise HTTPException(400,"Welcome sequence must contain 1-5 steps")
        clean=[]
        with engine.begin() as db:
            for step in seq:
                if not isinstance(step,dict): raise HTTPException(400,"Invalid sequence step")
                typ=step.get("type","text"); txt=str(step.get("text","")).strip()[:1000]; aid=step.get("media_id")
                if typ=="text":
                    if not txt: raise HTTPException(400,"Text step cannot be empty")
                    clean.append({"type":"text","text":txt})
                elif typ in ("photo","gif"):
                    if not aid: raise HTTPException(400,"Choose a media item")
                    asset=db.execute(text("SELECT id,kind FROM media_assets WHERE id=:id AND telegram_id=:u"),{"id":aid,"u":user["id"]}).mappings().first()
                    if not asset or asset["kind"]!=typ: raise HTTPException(400,"Selected media does not match step type")
                    clean.append({"type":typ,"media_id":int(aid),"text":txt})
                else: raise HTTPException(400,"Unsupported sequence step type")
        vals["welcome_sequence"]=json.dumps(clean)
    for k in ("greeting_text","away_text","knowledge_text","business_name"):
        if k in vals and len(str(vals[k]))>5000: raise HTTPException(400,f"{k} too long")
    if not vals: return {"ok":True}
    vals["telegram_id"]=user["id"]
    assignments=", ".join((f"{k}=CAST(:{k} AS JSONB)" if k=="welcome_sequence" else f"{k}=:{k}") for k in vals if k!="telegram_id")
    with engine.begin() as c:
        c.execute(text(f"UPDATE user_settings SET {assignments},updated_at=NOW() WHERE telegram_id=:telegram_id"),vals)
    return {"ok":True}


AI_MODEL=os.getenv("GROQ_MODEL","llama-3.3-70b-versatile").strip()
def ai_month_key(): return datetime.now(timezone.utc).strftime("%Y-%m")
def ai_usage(uid):
    with engine.begin() as db:
        used=db.execute(text("SELECT used FROM ai_usage_monthly WHERE telegram_id=:u AND month_key=:m"),{"u":uid,"m":ai_month_key()}).scalar() or 0
        pending=db.execute(text("SELECT COUNT(*) FROM ai_reply_drafts WHERE telegram_id=:u AND status='pending'"),{"u":uid}).scalar() or 0
    return int(used),int(pending)
def ai_fernet():
    if not BOT_TOKEN: raise HTTPException(503,"Cloud key vault is unavailable.")
    seed=hashlib.sha256(("avtoxabar-ai-vault-v1:"+BOT_TOKEN).encode()).digest()
    return Fernet(base64.urlsafe_b64encode(seed))
def ai_user_key(uid):
    with engine.begin() as db:
        enc=db.execute(text("SELECT ai_api_key_enc FROM user_settings WHERE telegram_id=:u"),{"u":uid}).scalar() or ""
    if enc:
        try: return ai_fernet().decrypt(enc.encode()).decode()
        except (InvalidToken,ValueError): raise HTTPException(503,"Saved API key cannot be decrypted. Please add it again.")
    return os.getenv("GROQ_API_KEY","").strip()
async def groq_completion(messages,uid=None):
    key=(ai_user_key(uid) if uid is not None else os.getenv("GROQ_API_KEY","").strip())
    if not key: raise HTTPException(503,"Добавьте API Key в настройках AvtoXabar AI.")
    try:
        async with httpx.AsyncClient(timeout=35) as client:
            resp=await client.post("https://api.groq.com/openai/v1/chat/completions",headers={"Authorization":"Bearer "+key},json={"model":AI_MODEL,"messages":messages,"temperature":0.65,"max_tokens":450})
        if resp.status_code>=400:
            try: detail=(resp.json().get("error") or {}).get("message") or "Groq API error "+str(resp.status_code)
            except Exception: detail="Groq API error "+str(resp.status_code)
            raise HTTPException(502,str(detail)[:300])
        answer=((resp.json().get("choices") or [{}])[0].get("message") or {}).get("content","").strip()
        if not answer: raise HTTPException(502,"AI returned an empty response.")
        return answer[:3500]
    except httpx.TimeoutException: raise HTTPException(504,"Groq API timeout.")
    except HTTPException: raise
    except Exception: log.exception("Groq request failed"); raise HTTPException(502,"Could not reach Groq API.")
def ai_system_prompt(settings):
    moods={"friendly":"Дружелюбный, вежливый и естественный тон.","business":"Деловой, профессиональный и конкретный тон.","neutral":"Спокойный, нейтральный и уважительный тон.","energetic":"Энергичный, позитивный, но без навязчивости."}
    styles={"short":"Отвечай кратко, 1-3 предложения.","balanced":"Давай сбалансированные ответы с полезными деталями.","detailed":"Отвечай подробно, но по существу."}
    return ("Ты — помощник компании в Telegram Business. Отвечай на языке клиента. Не выдумывай цены, наличие, сроки, адреса или условия. Если данных не хватает, скажи, что уточнишь у сотрудника. Не обещай действий, которые не можешь выполнить. "
      +moods.get(settings.get("ai_mood"),moods["friendly"])+" "+styles.get(settings.get("ai_style"),styles["balanced"])
      +"\nБизнес: "+str(settings.get("business_name") or "не указан")[:120]+"\nБаза знаний:\n"+str(settings.get("knowledge_text") or "")[:2500]
      +"\nИнструкции владельца:\n"+str(settings.get("ai_instructions") or "")[:2000])
@app.get("/api/app/ai")
def ai_status_api(request:Request):
    u=require_user(request);persist_user(u);p=plan_for(u["id"])
    if p not in ("PRO","PREMIUM"): return {"available":False,"plan":p,"limit":30,"used":0,"pending":0,"api_configured":False}
    used,pending=ai_usage(u["id"])
    with engine.begin() as db: row=db.execute(text("SELECT ai_enabled,ai_mode,ai_mood,ai_style,ai_instructions FROM user_settings WHERE telegram_id=:u"),{"u":u["id"]}).mappings().first()
    return {"available":True,"plan":p,"limit":30,"used":used,"pending":pending,"api_configured":bool(ai_user_key(u["id"])),"model":AI_MODEL,"settings":dict(row or {})}
@app.post("/api/app/ai/key")
async def save_ai_key_api(request:Request):
    u=require_user(request)
    if plan_for(u["id"]) not in ("PRO","PREMIUM"): raise HTTPException(403,"AvtoXabar AI доступен только на PRO и PREMIUM.")
    data=await request.json(); key=str(data.get("api_key") or "").strip()
    if not key or len(key)<20 or len(key)>300 or any(ch.isspace() for ch in key): raise HTTPException(400,"Проверьте API Key.")
    encrypted=ai_fernet().encrypt(key.encode()).decode()
    with engine.begin() as db:
        db.execute(text("UPDATE user_settings SET ai_api_key_enc=:k,updated_at=NOW() WHERE telegram_id=:u"),{"k":encrypted,"u":u["id"]})
    return {"ok":True,"configured":True}
@app.delete("/api/app/ai/key")
def delete_ai_key_api(request:Request):
    u=require_user(request)
    if plan_for(u["id"]) not in ("PRO","PREMIUM"): raise HTTPException(403,"AvtoXabar AI доступен только на PRO и PREMIUM.")
    with engine.begin() as db:
        db.execute(text("UPDATE user_settings SET ai_api_key_enc='',updated_at=NOW() WHERE telegram_id=:u"),{"u":u["id"]})
    return {"ok":True,"configured":bool(os.getenv("GROQ_API_KEY","").strip())}
@app.post("/api/app/ai/test")
async def ai_test_api(request:Request):
    u=require_user(request)
    if plan_for(u["id"]) not in ("PRO","PREMIUM"): raise HTTPException(403,"AvtoXabar AI доступен только на PRO и PREMIUM.")
    answer=await groq_completion([{"role":"system","content":"Ответь коротко по-русски: AvtoXabar AI подключён и готов к работе."},{"role":"user","content":"Проведи тест подключения."}],u["id"])
    return {"ok":True,"model":AI_MODEL,"answer":answer}
@app.get("/api/app/ai/drafts")
def ai_drafts_api(request:Request):
    u=require_user(request)
    if plan_for(u["id"]) not in ("PRO","PREMIUM"): raise HTTPException(403,"AvtoXabar AI доступен только на PRO и PREMIUM.")
    with engine.begin() as db: rows=db.execute(text("SELECT id,chat_id,customer_text,reply_text,created_at FROM ai_reply_drafts WHERE telegram_id=:u AND status='pending' ORDER BY created_at DESC LIMIT 30"),{"u":u["id"]}).mappings().all()
    return {"drafts":[dict(x) for x in rows]}
@app.post("/api/app/ai/drafts/{draft_id}/review")
async def ai_review_draft_api(draft_id:int,request:Request):
    u=require_user(request);d=await request.json();action=d.get("action")
    if action not in {"approve","reject"}: raise HTTPException(400,"Invalid review action")
    with engine.begin() as db: row=db.execute(text("SELECT * FROM ai_reply_drafts WHERE id=:id AND telegram_id=:u AND status='pending' FOR UPDATE"),{"id":draft_id,"u":u["id"]}).mappings().first()
    if not row: raise HTTPException(404,"Draft not found or already reviewed")
    if action=="approve":
        result=await tg("sendMessage",{"chat_id":row["chat_id"],"business_connection_id":row["connection_id"],"text":row["reply_text"]})
        if not result.get("ok"): raise HTTPException(502,"Telegram send failed: "+str(result.get("description","unknown"))[:180])
    with engine.begin() as db: db.execute(text("UPDATE ai_reply_drafts SET status=:s,reviewed_at=NOW() WHERE id=:id AND telegram_id=:u AND status='pending'"),{"s":"sent" if action=="approve" else "rejected","id":draft_id,"u":u["id"]})
    return {"ok":True,"status":"sent" if action=="approve" else "rejected"}

def media_quota(p):
    return {"FREE":3,"PRO":10,"PREMIUM":25}.get(p,3)

@app.get("/api/app/media")
def list_media(request:Request):
    u=require_user(request);p=plan_for(u["id"]);quota=media_quota(p)
    with engine.begin() as db:
        rows=db.execute(text("SELECT id,kind,mime_type,file_name,file_data,created_at FROM media_assets WHERE telegram_id=:u ORDER BY id DESC"),{"u":u["id"]}).mappings().all()
        pending=db.execute(text("SELECT requested_at FROM pending_gif_uploads WHERE telegram_id=:u"),{"u":u["id"]}).first()
    import base64
    items=[]
    for row in rows:
        raw=bytes(row["file_data"] or b"")
        items.append({"id":row["id"],"kind":row["kind"],"mime_type":row["mime_type"],"file_name":row["file_name"],"preview":"data:"+row["mime_type"]+";base64,"+base64.b64encode(raw).decode() if raw else None,"created_at":str(row["created_at"])})
    return {"media":items,"plan":p,"quota":quota,"pending_gif":bool(pending)}

@app.post("/api/app/media/photo")
async def upload_media_photo(request:Request):
    u=require_user(request);quota=media_quota(plan_for(u["id"]));form=await request.form();file=form.get("file")
    if not file or not hasattr(file,"read"):raise HTTPException(400,"Select an image file")
    mime=(getattr(file,"content_type","") or "").lower()
    if mime not in ("image/jpeg","image/png","image/webp"):raise HTTPException(400,"Supported formats: JPG, PNG, WEBP")
    data=await file.read(8*1024*1024+1)
    if len(data)>8*1024*1024:raise HTTPException(413,"Image must be 8 MB or smaller")
    if not data:raise HTTPException(400,"Empty image")
    signatures={"image/jpeg":data.startswith(b"\xff\xd8\xff"),"image/png":data.startswith(b"\x89PNG\r\n\x1a\n"),"image/webp":len(data)>=12 and data[:4]==b"RIFF" and data[8:12]==b"WEBP"}
    if not signatures.get(mime,False):raise HTTPException(400,"File content does not match image type")
    with engine.begin() as db:
        count=db.execute(text("SELECT COUNT(*) FROM media_assets WHERE telegram_id=:u"),{"u":u["id"]}).scalar()
        if count>=quota:raise HTTPException(403,"Media quota reached")
        aid=db.execute(text("INSERT INTO media_assets(telegram_id,kind,mime_type,file_name,file_data) VALUES(:u,'photo',:m,:n,:d) RETURNING id"),{"u":u["id"],"m":mime,"n":getattr(file,"filename","")[:180],"d":data}).scalar()
    return {"ok":True,"id":aid}

@app.delete("/api/app/media/{asset_id}")
def delete_media_asset(asset_id:int,request:Request):
    u=require_user(request)
    with engine.begin() as db:
        z=db.execute(text("DELETE FROM media_assets WHERE id=:id AND telegram_id=:u"),{"id":asset_id,"u":u["id"]})
        if z.rowcount<1:raise HTTPException(404,"Media item not found")
    return {"ok":True}

@app.post("/api/app/media/gif-request")
async def request_gif_upload(request:Request):
    u=require_user(request);quota=media_quota(plan_for(u["id"]))
    with engine.begin() as db:
        count=db.execute(text("SELECT COUNT(*) FROM media_assets WHERE telegram_id=:u"),{"u":u["id"]}).scalar()
        if count>=quota:raise HTTPException(403,"Media quota reached")
        db.execute(text("INSERT INTO pending_gif_uploads(telegram_id,requested_at) VALUES(:u,NOW()) ON CONFLICT(telegram_id) DO UPDATE SET requested_at=NOW()"),{"u":u["id"]})
    return {"ok":True,"bot_url":"https://t.me/"+BOT_USERNAME+"?start=uploadgif"}

async def save_user_gif(msg,user_id):
    anim=msg.get("animation") or msg.get("document")
    if not anim:return False
    if msg.get("document") and anim.get("mime_type") not in ("image/gif","video/mp4"):return False
    fid=anim.get("file_id");p=plan_for(user_id);quota=media_quota(p)
    with engine.begin() as db:
        pending=db.execute(text("SELECT requested_at FROM pending_gif_uploads WHERE telegram_id=:u"),{"u":user_id}).first()
        count=db.execute(text("SELECT COUNT(*) FROM media_assets WHERE telegram_id=:u"),{"u":user_id}).scalar()
    if not pending:return False
    if count>=quota:
        await tg("sendMessage",{"chat_id":user_id,"text":"Медиатека достигла лимита тарифа ("+str(quota)+"). Удалите файл или обновите тариф."})
        with engine.begin() as db:db.execute(text("DELETE FROM pending_gif_uploads WHERE telegram_id=:u"),{"u":user_id})
        return True
    try:
        meta=await tg("getFile",{"file_id":fid})
        if not meta.get("ok"):return False
        fp=meta["result"].get("file_path","")
        async with httpx.AsyncClient(timeout=30) as client:
            res=await client.get("https://api.telegram.org/file/bot"+BOT_TOKEN+"/"+fp);res.raise_for_status();raw=res.content
        if len(raw)>8*1024*1024:
            await tg("sendMessage",{"chat_id":user_id,"text":"GIF слишком большой (лимит 8 MB). Отправьте другой."});return True
        with engine.begin() as db:
            db.execute(text("INSERT INTO media_assets(telegram_id,kind,mime_type,file_name,file_data,file_id) VALUES(:u,'gif',:m,:n,:d,:fid)"),{"u":user_id,"m":anim.get("mime_type") or ("video/mp4" if msg.get("animation") else "image/gif"),"n":msg.get("document",{}).get("file_name") or anim.get("file_name") or "GIF from Telegram","d":raw,"fid":fid})
            db.execute(text("DELETE FROM pending_gif_uploads WHERE telegram_id=:u"),{"u":user_id})
        await tg("sendMessage",{"chat_id":user_id,"text":"GIF сохранён в медиатеке. Вернитесь в Mini App."});return True
    except Exception:
        log.exception("GIF upload failed")
        await tg("sendMessage",{"chat_id":user_id,"text":"Не удалось сохранить GIF. Отправьте его ещё раз."});return True

async def start_user(chat_id,user,start_param=""):
    persist_user(user)
    if start_param=="uploadgif":
        with engine.begin() as db:db.execute(text("INSERT INTO pending_gif_uploads(telegram_id,requested_at) VALUES(:u,NOW()) ON CONFLICT(telegram_id) DO UPDATE SET requested_at=NOW()"),{"u":user["id"]})
        await tg("sendMessage",{"chat_id":chat_id,"text":"Отправьте GIF-анимацию сюда одним сообщением. Она сохранится в медиатеке Mini App. Размер до 8 MB."})
        return
    name=user.get("first_name") or "друг"
    keyboard={"inline_keyboard":[[{"text":"🌐 Открыть AvtoXabar","web_app":{"url":PUBLIC_URL+"/app?v=20261126-2"}}]]} if PUBLIC_URL else None
    message=f"Привет, {name}! 👋\n\nAvtoXabar Agent помогает настроить ответы для Telegram Business. Открой мини-приложение и настрой автоответы, приветствие, расписание и базу знаний.\n\nПодключи Business через настройки Telegram, затем включи автоответы."
    payload={"chat_id":chat_id,"text":message}
    if keyboard: payload["reply_markup"]=keyboard
    await tg("sendMessage",payload)

def business_settings(uid):
    if not engine: return None
    with engine.begin() as c:
        return c.execute(text("""SELECT s.*,b.connection_id FROM user_settings s
          JOIN business_connections b ON b.telegram_id=s.telegram_id AND b.is_enabled=TRUE
          WHERE s.telegram_id=:uid ORDER BY b.connected_at DESC LIMIT 1"""),{"uid":uid}).mappings().first()

def normalize_trigger(value):
    return re.sub(r"\s+"," ",(value or "").lower()).strip()
async def send_welcome_sequence_step(chat_id,connection_id,owner_id,step):
    typ=step.get("type","text");caption=(step.get("text") or "").strip()
    if typ=="text":
        if not caption:return {"ok":False,"description":"Empty sequence text"}
        return await tg("sendMessage",{"chat_id":chat_id,"business_connection_id":connection_id,"text":caption})
    aid=step.get("media_id")
    with engine.begin() as db:
        asset=db.execute(text("SELECT kind,mime_type,file_name,file_data FROM media_assets WHERE id=:id AND telegram_id=:u"),{"id":aid,"u":owner_id}).mappings().first()
    if not asset or asset["kind"]!=typ or not asset["file_data"]:
        return {"ok":False,"description":"Sequence media unavailable"}
    method="sendPhoto" if typ=="photo" else "sendAnimation"
    field="photo" if typ=="photo" else "animation"
    data={"chat_id":str(chat_id),"business_connection_id":connection_id}
    if caption:data["caption"]=caption[:1000]
    raw=bytes(asset["file_data"])
    async with httpx.AsyncClient(timeout=30) as client:
        resp=await client.post(f"https://api.telegram.org/bot{BOT_TOKEN}/{method}",data=data,
            files={field:(asset["file_name"] or ("sequence.jpg" if typ=="photo" else "sequence.gif"),raw,asset["mime_type"])})
        try:return resp.json()
        except Exception:return {"ok":False,"description":f"Telegram HTTP {resp.status_code}"}

async def handle_business_message(msg):
    bc_id=msg.get("business_connection_id");sender=msg.get("from",{});body=(msg.get("text") or msg.get("caption") or "").strip()
    if not bc_id or not body or sender.get("is_bot") or not engine:return
    log.info("Business message received: connection=%s chat=%s sender=%s text_len=%s",bc_id,msg.get("chat",{}).get("id"),sender.get("id"),len(body))
    with engine.begin() as db:
        conn=db.execute(text("SELECT telegram_id,is_enabled FROM business_connections WHERE connection_id=:cid"),{"cid":bc_id}).mappings().first()
    # Recover owner mapping if the Business Connection update was missed during webhook
    # setup/redeployment. Telegram can resolve the connection id directly.
    if not conn:
        try:
            recovered=await tg("getBusinessConnection",{"business_connection_id":bc_id})
            bc_data=(recovered.get("result") or {}) if recovered.get("ok") else {}
            owner=bc_data.get("user") or {}
            if owner.get("id"):
                persist_user(owner)
                with engine.begin() as db:
                    db.execute(text("""INSERT INTO business_connections(connection_id,telegram_id,is_enabled)
                      VALUES(:cid,:uid,:enabled) ON CONFLICT(connection_id) DO UPDATE SET
                      telegram_id=EXCLUDED.telegram_id,is_enabled=EXCLUDED.is_enabled"""),
                      {"cid":bc_id,"uid":owner["id"],"enabled":bc_data.get("is_enabled",False)})
                    conn=db.execute(text("SELECT telegram_id,is_enabled FROM business_connections WHERE connection_id=:cid"),{"cid":bc_id}).mappings().first()
                log.warning("Recovered missing Business Connection mapping for owner=%s",owner.get("id"))
            else:
                log.warning("Business connection recovery failed: %s",recovered.get("description","no owner in response"))
        except Exception:
            log.exception("Business connection recovery API call failed")
    if not conn or not conn["is_enabled"]:
        log.warning("Business message ignored: connection missing/disabled (%s)",bc_id);return
    with engine.begin() as db:
        if sender.get("id")==conn["telegram_id"]:
            log.info("Business message ignored: owner sent message (%s)",bc_id);return
        mid=msg.get("message_id")
        if mid is not None:
            added=db.execute(text("INSERT INTO processed_business_messages(connection_id,chat_id,message_id) VALUES(:cid,:chat,:mid) ON CONFLICT DO NOTHING RETURNING message_id"),{"cid":bc_id,"chat":msg.get("chat",{}).get("id"),"mid":mid}).scalar()
            if added is None:return
        settings=db.execute(text("SELECT * FROM user_settings WHERE telegram_id=:uid"),{"uid":conn["telegram_id"]}).mappings().first()
        rules=db.execute(text("SELECT * FROM automation_rules WHERE telegram_id=:uid AND enabled=TRUE ORDER BY priority DESC,CASE kind WHEN 'command' THEN 0 WHEN 'scenario' THEN 1 ELSE 2 END,id ASC"),{"uid":conn["telegram_id"]}).mappings().all()
        db.execute(text("INSERT INTO message_events(telegram_id,event_type,details) VALUES(:uid,'incoming_business_message',CAST(:details AS JSONB))"),{"uid":conn["telegram_id"],"details":json.dumps({"text_preview":body[:120]})})
    # CRM upsert + voluntary broadcast subscription controls, handled before normal rules.
    chat_id=msg.get("chat",{}).get("id"); customer_id=sender.get("id")
    with engine.begin() as db:
        db.execute(text("""INSERT INTO business_customers(telegram_id,chat_id,customer_user_id,username,first_name,message_count,last_seen)
          VALUES(:owner,:chat,:cid,:username,:name,1,NOW()) ON CONFLICT(telegram_id,chat_id) DO UPDATE SET
          customer_user_id=EXCLUDED.customer_user_id,username=EXCLUDED.username,first_name=EXCLUDED.first_name,
          message_count=business_customers.message_count+1,last_seen=NOW()"""),
          {"owner":conn["telegram_id"],"chat":chat_id,"cid":customer_id,"username":sender.get("username"),"name":sender.get("first_name")})
    command_text=body.lower().strip()
    if command_text in {"/subscribe","subscribe","подписаться","обновления"}:
        with engine.begin() as db:
            db.execute(text("INSERT INTO broadcast_optins(telegram_id,chat_id,customer_user_id) VALUES(:owner,:chat,:cid) ON CONFLICT DO NOTHING"),{"owner":conn["telegram_id"],"chat":chat_id,"cid":customer_id})
        await tg("sendMessage",{"chat_id":chat_id,"business_connection_id":bc_id,"text":"Вы подписаны на новости и обновления. Для отказа отправьте /unsubscribe."})
        return
    if command_text in {"/unsubscribe","unsubscribe","отписаться"}:
        with engine.begin() as db:db.execute(text("DELETE FROM broadcast_optins WHERE telegram_id=:owner AND chat_id=:chat"),{"owner":conn["telegram_id"],"chat":chat_id})
        await tg("sendMessage",{"chat_id":chat_id,"business_connection_id":bc_id,"text":"Вы отписались от рассылок."})
        return
    if not settings:
        log.info("Settings missing for owner=%s",conn["telegram_id"]);return
    auto_enabled=bool(settings["auto_reply_enabled"])
    if not auto_enabled and not settings["welcome_enabled"]:
        log.info("Auto-reply and welcome disabled for owner=%s",conn["telegram_id"]);return
    if not auto_enabled:
        rules=[]
    # Welcome sequence always takes precedence on a customer's first message.
    if settings["welcome_enabled"]:
        with engine.begin() as db:
            first_welcome=db.execute(text("INSERT INTO auto_reply_greetings(connection_id,chat_id) VALUES(:cid,:chat) ON CONFLICT DO NOTHING RETURNING chat_id"),{"cid":bc_id,"chat":chat_id}).scalar()
        if first_welcome:
            seq=settings.get("welcome_sequence") or []
            if isinstance(seq,str):
                try: seq=json.loads(seq)
                except Exception: seq=[]
            steps=seq if isinstance(seq,list) and seq else [{"type":"text","text":settings["greeting_text"] or "Спасибо за сообщение! Мы скоро ответим."}]
            import asyncio
            for n,step in enumerate(steps[:3]):
                if n: await asyncio.sleep(1.2)
                with engine.begin() as db:
                    count=db.execute(text("""INSERT INTO business_auto_reply_limits(connection_id,chat_id,reply_count)
                      VALUES(:cid,:chat,1) ON CONFLICT(connection_id,chat_id) DO UPDATE SET
                      reply_count=business_auto_reply_limits.reply_count+1,updated_at=NOW()
                      WHERE business_auto_reply_limits.reply_count<3 RETURNING reply_count"""),{"cid":bc_id,"chat":chat_id}).scalar()
                if count is None: break
                result=await send_welcome_sequence_step(chat_id,bc_id,conn["telegram_id"],step)
                if not result.get("ok"): log.warning("Welcome sequence step failed: %s",result.get("description"))
                else:
                    with engine.begin() as db:
                        db.execute(text("INSERT INTO message_events(telegram_id,event_type,details) VALUES(:uid,'auto_reply_sent',CAST(:details AS JSONB))"),{"uid":conn["telegram_id"],"details":json.dumps({"matched_rule":"welcome_sequence","step":n+1})})
            return
    # Calculate schedule status, but do not let Away Reply block matching commands/keywords.
    within_hours=True
    if settings.get("business_hours_enabled"):
        from zoneinfo import ZoneInfo
        try:
            now=datetime.now(ZoneInfo(settings.get("timezone") or "Asia/Tashkent"))
            days=set(str(settings.get("work_days") or "1,2,3,4,5,6,7").split(","))
            start=(settings.get("work_start") or "09:00").split(":")
            end=(settings.get("work_end") or "18:00").split(":")
            minute=now.hour*60+now.minute
            start_min=int(start[0])*60+int(start[1]);end_min=int(end[0])*60+int(end[1])
            within_hours=(str(now.isoweekday()) in days and ((start_min<=minute<end_min) if start_min<=end_min else (minute>=start_min or minute<end_min)))
        except Exception:
            log.exception("Working-hours calculation failed; allowing rules to run")
            within_hours=True
    textnorm=normalize_trigger(body);reply=None;matched_kind=None
    # Rules are checked first: commands and keywords must work even outside business hours.
    for rule in rules:
        if rule["kind"]!="command":continue
        expected=normalize_trigger(rule["trigger_text"])
        expected=re.sub(r"@[A-Za-z0-9_]+$","",expected)
        incoming_match=re.match(r"^(/[^\s@]+)(?:@[A-Za-z0-9_]+)?(?:\s|$)",textnorm)
        incoming_cmd=incoming_match.group(1) if incoming_match else ""
        if incoming_cmd==expected:
            reply=rule["response_text"];matched_kind="command";break
    if not reply:
        for kind in ("scenario","keyword"):
            for rule in rules:
                if rule["kind"]!=kind:continue
                triggers=[normalize_trigger(x) for x in rule["trigger_text"].replace(",", ";").replace(chr(10), ";").split(";") if normalize_trigger(x)]
                matched=any(textnorm==tr for tr in triggers) if rule["match_mode"]=="exact" else any(tr in textnorm for tr in triggers)
                if matched:reply=rule["response_text"];matched_kind=kind;break
            if reply:break
    if not reply:
        legacy=(settings["knowledge_text"] or "").strip()
        for line in legacy.splitlines():
            if ":" in line:
                key,answer=line.split(":",1)
                if key.strip() and key.strip().lower() in textnorm and answer.strip():reply=answer.strip()[:4000];matched_kind="faq";break
    # Flow Builder automations run after classic rules and legacy FAQ; higher priority wins.
    if not reply:
        flows=[]
        if plan_for(conn["telegram_id"]) in ("PRO","PREMIUM"):
            with engine.begin() as db:
                flows=db.execute(text("SELECT id,name,trigger_type,trigger_text,match_mode,nodes,priority FROM automation_flows WHERE telegram_id=:u AND enabled=TRUE ORDER BY priority DESC,id ASC"),{"u":conn["telegram_id"]}).mappings().all()
        for flow in flows:
            ft=normalize_trigger(flow["trigger_text"])
            if flow["trigger_type"]=="command":
                im=re.match(r"^(/[^\s@]+)(?:@[A-Za-z0-9_]+)?(?:\s|$)",textnorm)
                hit=bool(im and im.group(1)==ft)
            else:
                hit=(textnorm==ft) if flow["match_mode"]=="exact" else (ft in textnorm)
            if not hit:continue
            flow_replies=[]
            for node in flow["nodes"]:
                if node["type"]=="reply":
                    if node["text"].strip():flow_replies.append(node["text"])
                elif node["type"]=="condition":
                    branch=node["yes_reply"] if normalize_trigger(node["contains"]) in textnorm else node.get("no_reply","")
                    if branch and branch.strip():flow_replies.append(branch)
            if flow_replies:
                with engine.begin() as db:
                    db.execute(text("INSERT INTO message_events(telegram_id,event_type,details) VALUES(:uid,'flow_matched',CAST(:details AS JSONB))"),{"uid":conn["telegram_id"],"details":json.dumps({"flow_id":flow["id"],"flow_name":flow["name"],"steps":len(flow_replies)})})
                for flow_message in flow_replies:
                    with engine.begin() as db:
                        count=db.execute(text("""INSERT INTO business_auto_reply_limits(connection_id,chat_id,reply_count)
                          VALUES(:cid,:chat,1) ON CONFLICT(connection_id,chat_id) DO UPDATE SET
                          reply_count=business_auto_reply_limits.reply_count+1,updated_at=NOW()
                          WHERE business_auto_reply_limits.reply_count<3 RETURNING reply_count"""),
                          {"cid":bc_id,"chat":chat_id}).scalar()
                    if count is None:
                        log.info("Auto-reply limit reached (3) connection=%s chat=%s",bc_id,chat_id);break
                    sent=await tg("sendMessage",{"chat_id":chat_id,"business_connection_id":bc_id,"text":flow_message})
                    if sent.get("ok"): 
                        with engine.begin() as db:db.execute(text("INSERT INTO message_events(telegram_id,event_type,details) VALUES(:uid,'auto_reply_sent',CAST(:details AS JSONB))"),{"uid":conn["telegram_id"],"details":json.dumps({"matched_rule":"flow","flow_id":flow["id"]})})
                    else:log.warning("Flow reply failed: %s",sent.get("description"))
                return
            break

    if not reply and plan_for(conn["telegram_id"]) in ("PRO","PREMIUM") and bool(settings.get("ai_enabled")) and bool(ai_user_key(conn["telegram_id"])):
        used,_pending=ai_usage(conn["telegram_id"])
        if used<30:
            try:
                answer=await groq_completion([{"role":"system","content":ai_system_prompt(settings)},{"role":"user","content":body[:3500]}],conn["telegram_id"])
                with engine.begin() as db:
                    db.execute(text("""INSERT INTO ai_usage_monthly(telegram_id,month_key,used) VALUES(:u,:m,1)
                      ON CONFLICT(telegram_id,month_key) DO UPDATE SET used=ai_usage_monthly.used+1 WHERE ai_usage_monthly.used<30"""),{"u":conn["telegram_id"],"m":ai_month_key()})
                    current=db.execute(text("SELECT used FROM ai_usage_monthly WHERE telegram_id=:u AND month_key=:m"),{"u":conn["telegram_id"],"m":ai_month_key()}).scalar() or 0
                if current<=30:
                    if settings.get("ai_mode")=="auto":
                        reply=answer;matched_kind="ai"
                    else:
                        with engine.begin() as db:
                            db.execute(text("INSERT INTO ai_reply_drafts(telegram_id,connection_id,chat_id,customer_text,reply_text) VALUES(:u,:c,:chat,:q,:a)"),{"u":conn["telegram_id"],"c":bc_id,"chat":chat_id,"q":body[:3500],"a":answer})
                        await tg("sendMessage",{"chat_id":conn["telegram_id"],"text":"🤖 AvtoXabar AI подготовил ответ. Проверьте его в Mini App: "+(PUBLIC_URL+"/app" if PUBLIC_URL else "/app")})
                        return
            except Exception:
                log.exception("AvtoXabar AI failed for owner=%s",conn["telegram_id"])

    if not reply:
        with engine.begin() as db:
            db.execute(text("INSERT INTO message_events(telegram_id,event_type,details) VALUES(:uid,'unmatched_message',CAST(:details AS JSONB))"),{"uid":conn["telegram_id"],"details":json.dumps({"chat_id":chat_id,"preview":body[:120]})})
            should_notify=db.execute(text("INSERT INTO automation_notify_cooldowns(telegram_id,chat_id,last_notified) VALUES(:u,:c,NOW()) ON CONFLICT(telegram_id,chat_id) DO UPDATE SET last_notified=NOW() WHERE automation_notify_cooldowns.last_notified<NOW()-INTERVAL '12 hours' RETURNING chat_id"),{"u":conn["telegram_id"],"c":chat_id}).scalar()
        if should_notify:
            notify_text="AvtoXabar: необработанное обращение.\n"+body[:500]+"\nСоздайте триггер или FAQ в панели."
            await tg("sendMessage",{"chat_id":conn["telegram_id"],"text":notify_text})
    # Outside-hours reply is fallback, not an override of a matched trigger.
    if not reply and not within_hours:
        away=(settings.get("away_text") or "").strip()
        if away:
            from zoneinfo import ZoneInfo
            away_day=datetime.now(ZoneInfo(settings.get("timezone") or "Asia/Tashkent")).date()
            with engine.begin() as db:
                first_away=db.execute(text("INSERT INTO away_reply_log(connection_id,chat_id,reply_date) VALUES(:cid,:chat,:day) ON CONFLICT DO NOTHING RETURNING reply_date"),{"cid":bc_id,"chat":msg.get("chat",{}).get("id"),"day":away_day}).scalar()
            if first_away:
                result=await tg("sendMessage",{"chat_id":msg.get("chat",{}).get("id"),"business_connection_id":bc_id,"text":away})
                if result.get("ok"):
                    with engine.begin() as db: db.execute(text("INSERT INTO message_events(telegram_id,event_type,details) VALUES(:uid,'auto_reply_sent',CAST(:details AS JSONB))"),{"uid":conn["telegram_id"],"details":json.dumps({"away":True})})
        return
    if reply:
        with engine.begin() as db:
            count=db.execute(text("""INSERT INTO business_auto_reply_limits(connection_id,chat_id,reply_count)
              VALUES(:cid,:chat,1) ON CONFLICT(connection_id,chat_id) DO UPDATE SET
              reply_count=business_auto_reply_limits.reply_count+1,updated_at=NOW()
              WHERE business_auto_reply_limits.reply_count<3 RETURNING reply_count"""),
              {"cid":bc_id,"chat":chat_id}).scalar()
        if count is None:
            log.info("Auto-reply limit reached (3) connection=%s chat=%s",bc_id,chat_id);return
        log.info("Auto-reply matched kind=%s owner=%s chat=%s",matched_kind or "welcome",conn["telegram_id"],chat_id)
        result=await tg("sendMessage",{"chat_id":msg.get("chat",{}).get("id"),"business_connection_id":bc_id,"text":reply})
        if result.get("ok"):
            with engine.begin() as db:db.execute(text("INSERT INTO message_events(telegram_id,event_type,details) VALUES(:uid,'auto_reply_sent',CAST(:details AS JSONB))"),{"uid":conn["telegram_id"],"details":json.dumps({"matched_rule":matched_kind or "welcome"})})
        else:log.error("Business reply send failed owner=%s chat=%s: %s",conn["telegram_id"],chat_id,result.get("description"))
@app.post("/telegram/webhook")
async def webhook(request:Request):
    if WEBHOOK_SECRET:
        if request.headers.get("X-Telegram-Bot-Api-Secret-Token","")!=WEBHOOK_SECRET: raise HTTPException(403,"Webhook secret rejected")
    update=await request.json()
    try:
        if update.get("business_connection") and engine:
            bc=update["business_connection"]; u=bc.get("user") or {}
            log.info("Business connection update: owner=%s enabled=%s",u.get("id"),bc.get("is_enabled"))
            persist_user(u)
            with engine.begin() as c:
                c.execute(text("""INSERT INTO business_connections(connection_id,telegram_id,is_enabled)
                VALUES(:cid,:uid,:enabled) ON CONFLICT(connection_id) DO UPDATE SET telegram_id=EXCLUDED.telegram_id,is_enabled=EXCLUDED.is_enabled,connected_at=NOW()"""),
                {"cid":bc.get("id"),"uid":u.get("id"),"enabled":bc.get("is_enabled",False)})
        msg=update.get("message")
        if msg:
            chat_id=msg.get("chat",{}).get("id"); user=msg.get("from",{}); txt=(msg.get("text") or "").strip()
            if txt.startswith("/start") and chat_id: await start_user(chat_id,user,txt.split(maxsplit=1)[1] if len(txt.split())>1 else "")
            elif chat_id and (msg.get("animation") or msg.get("document")): await save_user_gif(msg,user.get("id"))
            elif txt.startswith("/help") and chat_id: await tg("sendMessage",{"chat_id":chat_id,"text":"Команды:\n/start — открыть Mini App\n/help — помощь\n\nНастройки автоответов находятся в мини-приложении."})
            elif txt.startswith("/settings") and chat_id:
                await tg("sendMessage",{"chat_id":chat_id,"text":"Открой панель управления через /start."})
        if update.get("business_message"): await handle_business_message(update["business_message"])
    except Exception:
        log.exception("Webhook processing failed; returning 500 so Telegram can retry")
        raise HTTPException(status_code=500,detail="Webhook processing failed")
    return {"ok":True}

@app.get("/api/demo/settings")
def demo_settings(): return {"demo":True,"auto_reply_enabled":False,"welcome_enabled":True,"business_hours_enabled":False,"reply_language":"auto"}
@app.post("/api/demo/settings")
async def demo_save(request:Request):
    data=await request.json()
    return {"saved":data,"demo":True,"notice":"Preview-only; Telegram Business settings are changed only in authenticated Mini App."}