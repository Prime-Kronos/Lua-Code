const express = require('express');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const { Pool } = require('pg');
const { Bot, InlineKeyboard, webhookCallback } = require('grammy');
const { TelegramClient } = require('teleproto');
const { StringSession } = require('teleproto/sessions');
const { S3Client, PutObjectCommand, GetObjectCommand, DeleteObjectCommand } = require('@aws-sdk/client-s3');
const { getSignedUrl } = require('@aws-sdk/s3-request-presigner');

const app = express();
const httpServer = http.createServer(app);

const YUPIKX_NATIVE_ORIGINS = new Set(['https://localhost', 'capacitor://localhost', 'http://localhost']);
app.use((req, res, next) => {
  const origin = req.headers.origin;
  if (origin && YUPIKX_NATIVE_ORIGINS.has(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PATCH,PUT,DELETE,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Telegram-Init-Data, X-Yupikx-Mobile-App, Range');
    res.setHeader('Access-Control-Expose-Headers', 'Accept-Ranges, Content-Length, Content-Range');
    res.setHeader('Access-Control-Max-Age', '86400');
  }
  if (req.method === 'OPTIONS') return res.status(204).end();
  next();
});
const PORT = process.env.PORT || 10000;
const BOT_TOKEN = process.env.BOT_TOKEN || '';
const APP_URL = process.env.APP_URL || '';
const CHANNEL_USERNAME = (process.env.YUPIKX_CHANNEL || 'yupikxTg').replace(/^@/, '').toLowerCase();
const ADMIN_IDS = new Set((process.env.ADMIN_IDS || '').split(',').map(x => x.trim()).filter(Boolean));
const OWNER_USERNAME = 'rost1ksofficial';
const AGE_16_ALLOWED_SLUGS = new Set([
  'ledi-bag-i-super-kot','gravity-falls','your-name-2016','a-silent-voice-2016',
  'jujutsu-kaisen','death-note-2006','solo-leveling','horimiya',
  'tsukimichi-moonlit-fantasy','tonikaku-kawaii','tonikaku-kawaii-high-school-days',
  'tower-of-god','loki','shikimoris-not-just-a-cutie','owari-no-seraph',
  'frieren-beyond-journeys-end','classroom-of-the-elite','berserk','it-welcome-to-derry','wednesday','weak-hero','attack-on-titan','spider-man-2002','spider-man-2-2004','spider-man-3-2007','amazing-spider-man-2012','amazing-spider-man-2-2014','spider-man-homecoming-2017','spider-man-far-from-home-2019','spider-man-no-way-home-2021','spider-man-brand-new-day-2026','spider-man-across-spider-verse-2023','spider-man-into-spider-verse-2018','darling-in-the-franxx','металл-фемели','bleach','my-hero-academia','the-promised-neverland','avengers-doomsday','coraline','harry-potter-1','harry-potter-2','harry-potter-3','harry-potter-4','harry-potter-5','harry-potter-6','harry-potter-7','harry-potter-8','the-mentalist','black-clover','spirited-away','kusuriya-no-hitorigoto','coco','grinch','big-hero-6','klaus','corpse-bride','shawshank-redemption','to-your-eternity','tokyo-revengers','daddys-home','daddys-home-2','home-alone-1','home-alone-2','home-alone-3','home-alone-4','home-alone-5','home-alone-6','goosebumps-2015','house-of-wax-2005','house-md-2004','breaking-bad-2008','cyberpunk-edgerunners','маг-целитель-новый-старт','all-of-us-are-dead','akame-ga-kill','monkart','howls-moving-castle','mr-poppers-penguins','elio-2025','pixels-2015','ruby-gillman-teenage-kraken','madagascar-2005','madagascar-escape-2-africa-2008','madagascar-3-europes-most-wanted-2012','turbo-2013','hotel-transylvania-2012','hotel-transylvania-2-2015','hotel-transylvania-3-2018','hotel-transylvania-transformania-2022','ratatouille-2007','soul-2020',
  'tangled-2010','minecraft-movie-2025','aladdin-1992','beauty-and-the-beast-1991','incredibles-2004','incredibles-2-2018','cars-2006','cars-2-2011','cars-3-2017','monsters-inc-2001','monsters-university-2013','wreck-it-ralph-2012','ralph-breaks-the-internet-2018','lion-king-1994','lion-king-2-simbas-pride-1998','lion-king-3-hakuna-matata-2004','secret-life-of-pets-2016','secret-life-of-pets-2-2019','dumbo-1941','hercules-1997','shrek-2001','shrek-2-2004','shrek-the-third-2007','shrek-forever-after-2010','kung-fu-panda-2008','kung-fu-panda-2-2011','kung-fu-panda-3-2016','kung-fu-panda-4-2024',
  'peninsula-2020','train-to-busan-2016','free-guy-2021','ready-player-one-2018','monster-trucks-2016','alita-battle-angel-2019','wall-e-2008','inside-out-2-2024','the-good-dinosaur-2015','world-war-z-2013','the-breadwinner-2017','brave-2012','inside-out-2015','demon-slayer-kimetsu-no-yaiba','sonic-the-hedgehog-2020','the-jester-2023','five-nights-at-freddys-2023','it-welcome-to-derry','it-chapter-two-2019','world-war-z-2013','train-to-busan-2016','peninsula-2020','goosebumps-2015','house-of-wax-2005','all-of-us-are-dead','the-promised-neverland','toy-story-5-2026','toy-story-1995','toy-story-3-2010','toy-story-2-1999','toy-story-4-2019','toy-story-hawaiian-vacation-2011','toy-story-that-time-forgot-2014','toy-story-of-terror-2013','partysaurus-rex-2012','smile-2022','smile-2-2024','it-2017','happy-death-day-2017','harry-potter-philosophers-stone-2026',
  'annabelle-2014','annabelle-creation-2017','annabelle-comes-home-2019',
  'zootopia-2016','zootopia-2-2025','sing-2016','sing-2-2021','white-snake-2019','green-snake-2021','weathering-with-you-2019',
  'chainsaw-man','hells-paradise','oshi-no-ko','jujutsu-kaisen-execution','green-mile-1999','green-book-2018'
]);

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.DATABASE_URL ? { rejectUnauthorized: false } : undefined,
  max: 5,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 7000,
  keepAlive: true,
  keepAliveInitialDelayMillis: 10000
});
pool.on('error', error => console.error('Neon pool idle client error:', error.message));
async function refreshCatalogSlugAllowlist() {
  const q = await pool.query(`
    SELECT s.slug
    FROM series s
    LEFT JOIN catalogs c ON c.id=s.catalog_id
    WHERE COALESCE(c.min_age,0) < 18
  `);
  for (const row of q.rows) AGE_16_ALLOWED_SLUGS.add(row.slug);
}

let catalogCache = { general: { expiresAt: 0, payload: null }, age16: { expiresAt: 0, payload: null } };
const bot = BOT_TOKEN && !BOT_TOKEN.startsWith('SET_') ? new Bot(BOT_TOKEN) : null;
const MT_API_ID = Number(process.env.API_ID || 0);
const MT_API_HASH = process.env.API_HASH || '';
const MT_SESSION_STRING = String(process.env.SESSION_STRING || '').trim();
console.log('MTProto configuration:', { apiId: !!MT_API_ID, apiHash: !!MT_API_HASH, sessionString: !!MT_SESSION_STRING });
let mtprotoClient = null;
let mtprotoConnectPromise = null;
const mtprotoMessageCache = new Map();
async function getMtprotoClient() {
  if (!MT_API_ID || !MT_API_HASH || !MT_SESSION_STRING) return null;
  if (mtprotoClient && await mtprotoClient.checkAuthorization().catch(() => false)) return mtprotoClient;
  if (!mtprotoConnectPromise) {
    mtprotoConnectPromise = (async () => {
      let session;
      try {
        session = new StringSession(MT_SESSION_STRING);
      } catch (error) {
        throw new Error('SESSION_STRING is invalid or contains extra text/formatting. Generate a fresh StringSession and paste only the token into Render.');
      }
      const client = new TelegramClient(session, MT_API_ID, MT_API_HASH, {
        connectionRetries: 3,
        requestRetries: 2,
        downloadPool: { download: { sessions: 2, inFlight: 2 }, upload: { sessions: 1, inFlight: 1 }, cdnSupported: true }
      });
      try {
        await client.connect();
      } catch (error) {
        await client.disconnect().catch(() => {});
        throw new Error('MTProto connection failed: ' + (error.message || 'unknown connection error'));
      }
      if (!await client.checkAuthorization()) {
        await client.disconnect().catch(() => {});
        throw new Error('MTProto session is not authorized; set a valid SESSION_STRING.');
      }
      mtprotoClient = client;
      console.log('MTProto media session connected.');
      return client;
    })().finally(() => { mtprotoConnectPromise = null; });
  }
  return mtprotoConnectPromise;
}
let startupReady = Promise.resolve();
let startupIsReady = false;
const pendingTelegramUpdates = [];
const pendingTelegramUpdateIds = new Set();
const B2_BUCKET = process.env.B2_BUCKET_NAME || '';
const B2_REGION = process.env.B2_REGION || '';
const B2_ENDPOINT = process.env.B2_ENDPOINT || (B2_REGION ? `https://s3.${B2_REGION}.backblazeb2.com` : '');
const b2 = B2_ENDPOINT && B2_REGION && process.env.B2_KEY_ID && process.env.B2_APPLICATION_KEY
  ? new S3Client({ region: B2_REGION, endpoint: B2_ENDPOINT, forcePathStyle: true, credentials: { accessKeyId: process.env.B2_KEY_ID, secretAccessKey: process.env.B2_APPLICATION_KEY } }) : null;
const B2_PUBLIC_BASE_URL = (process.env.B2_PUBLIC_BASE_URL || '').replace(/\/$/, '');
const watchCleanupStorage = process.env.AWS_ACCESS_KEY_ID && process.env.AWS_SECRET_ACCESS_KEY && process.env.AWS_ENDPOINT_URL_S3 && process.env.AWS_REGION
  ? new S3Client({ region: process.env.AWS_REGION, endpoint: process.env.AWS_ENDPOINT_URL_S3, forcePathStyle: true, credentials: { accessKeyId: process.env.AWS_ACCESS_KEY_ID, secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY } }) : null;

const RENDER_IDLE_WARNING_MS = 14 * 60 * 1000;
let renderIdleWarningTimer = null;
let renderIdleWarningSending = false;

function scheduleRenderIdleWarning() {
  if (renderIdleWarningTimer) clearTimeout(renderIdleWarningTimer);
  renderIdleWarningTimer = setTimeout(async () => {
    renderIdleWarningTimer = null;
    if (!bot || !startupIsReady || renderIdleWarningSending) return;
    renderIdleWarningSending = true;
    let sent = 0;
    let failed = 0;
    try {
      const recipients = await pool.query('SELECT telegram_id FROM users ORDER BY telegram_id');
      const message = [
        '⚠️ <b>Yupikx скоро может уснуть</b>',
        '',
        'До автоматического перехода Render в спящий режим осталась примерно 1 минута.',
        'Нажмите кнопку ниже, чтобы отправить серверу запрос и поддержать его активность.',
        '',
        'Если сервер всё же уснёт: отправьте боту /start, подождите около минуты и снова откройте Mini App.'
      ].join('\n');
      const keyboard = new InlineKeyboard().text('⚡ ОЧНИСЬ, СЕРВАК!', 'render:wake');
      for (const recipient of recipients.rows) {
        try {
          await bot.api.sendMessage(recipient.telegram_id, message, { parse_mode: 'HTML', reply_markup: keyboard });
          sent++;
        } catch (error) {
          failed++;
          console.warn('Render idle warning could not be delivered:', recipient.telegram_id, error.description || error.message);
        }
      }
      console.log('Render idle warning broadcast finished:', { total: recipients.rowCount, sent, failed });
    } catch (error) {
      console.error('Render idle warning broadcast failed:', error);
    } finally {
      renderIdleWarningSending = false;
    }
  }, RENDER_IDLE_WARNING_MS);
  renderIdleWarningTimer.unref?.();
}

// Render Free services spin down after 15 minutes without inbound traffic.
// Warn at minute 14; every incoming HTTP request starts a fresh idle window.
app.use((_req, _res, next) => {
  scheduleRenderIdleWarning();
  next();
});

// Lightweight endpoint used by the Telegram wake button.
app.post('/api/render/wake', (_req, res) => {
  res.status(200).json({ ok: true, message: 'Yupikx is awake.' });
});

app.set('trust proxy', 1);

// Baseline HTTP hardening. Keep Telegram Mini App routes and authentication unchanged.
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  next();
});

// Per-process API throttling: conservative defaults to slow scraping, brute force,
// and accidental request storms. Use a shared Redis/edge limiter before scaling out.
const apiRateBuckets = new Map();
function apiRateLimit({ windowMs, max, key }) {
  return (req, res, next) => {
    const ip = String(req.ip || req.socket?.remoteAddress || 'unknown').slice(0, 96);
    const bucketKey = key + ':' + ip;
    const now = Date.now();
    let bucket = apiRateBuckets.get(bucketKey);
    if (!bucket || now >= bucket.resetAt) {
      bucket = { count: 0, resetAt: now + windowMs };
      apiRateBuckets.set(bucketKey, bucket);
    }
    bucket.count++;
    res.setHeader('RateLimit-Limit', String(max));
    res.setHeader('RateLimit-Remaining', String(Math.max(0, max - bucket.count)));
    res.setHeader('RateLimit-Reset', String(Math.ceil(bucket.resetAt / 1000)));
    if (bucket.count > max) {
      res.setHeader('Retry-After', String(Math.max(1, Math.ceil((bucket.resetAt - now) / 1000))));
      return res.status(429).json({ error: 'Слишком много запросов. Попробуйте немного позже.' });
    }
    next();
  };
}
const generalApiLimiter = apiRateLimit({ windowMs: 5 * 60 * 1000, max: 240, key: 'api' });
const playbackApiLimiter = apiRateLimit({ windowMs: 5 * 60 * 1000, max: 36, key: 'playback' });
const streamApiLimiter = apiRateLimit({ windowMs: 5 * 60 * 1000, max: 180, key: 'stream' });
app.use('/api', (req, res, next) => {
  if (req.path.startsWith('/episodes/') && req.path.endsWith('/stream')) return streamApiLimiter(req, res, next);
  if (req.path.startsWith('/episodes/') && req.path.endsWith('/playback')) return playbackApiLimiter(req, res, next);
  return generalApiLimiter(req, res, next);
});
const rateBucketCleanup = setInterval(() => {
  const now = Date.now();
  for (const [key, bucket] of apiRateBuckets) if (now >= bucket.resetAt) apiRateBuckets.delete(key);
  if (apiRateBuckets.size > 10000) {
    const oldest = [...apiRateBuckets.entries()].sort((a,b) => a[1].resetAt - b[1].resetAt).slice(0, apiRateBuckets.size - 8000);
    for (const [key] of oldest) apiRateBuckets.delete(key);
  }
}, 60 * 1000);
rateBucketCleanup.unref?.();

app.use(express.json({ limit: '3mb' }));

// Protected Telegram channel publishing API for external ChatGPT/MCP adapters.
// Keep YUPIKX_PUBLISH_API_KEY only in Render environment variables; never expose it to browsers.
const YUPIKX_PUBLISH_API_KEY = String(process.env.YUPIKX_PUBLISH_API_KEY || '');
function publisherAuth(req, res, next) {
  const supplied = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  const expected = YUPIKX_PUBLISH_API_KEY;
  if (expected.length < 32 || !supplied || supplied.length !== expected.length) {
    return res.status(401).json({ error: 'Publisher authentication failed.' });
  }
  const a = Buffer.from(supplied);
  const b = Buffer.from(expected);
  if (!crypto.timingSafeEqual(a, b)) return res.status(401).json({ error: 'Publisher authentication failed.' });
  next();
}
function publisherParseMode(value) {
  const mode = String(value || '').trim();
  return ['HTML', 'MarkdownV2'].includes(mode) ? mode : undefined;
}
function publisherMessageId(value) {
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}
app.get('/api/integrations/telegram/status', publisherAuth, (_req, res) => {
  res.json({ ok: true, channel: '@' + CHANNEL_USERNAME, bot_configured: !!bot });
});
app.post('/api/integrations/telegram/posts', publisherAuth, async (req, res) => {
  if (!bot) return res.status(503).json({ error: 'Telegram bot is not configured on the server.' });
  const text = String(req.body?.text || '').trim();
  const photo = String(req.body?.photo || '').trim();
  const caption = String(req.body?.caption || '').trim();
  const parse_mode = publisherParseMode(req.body?.parse_mode);
  try {
    let sent;
    if (photo) {
      if (photo.length > 2048) return res.status(400).json({ error: 'Photo reference is too long.' });
      if (caption.length > 1024) return res.status(400).json({ error: 'Photo caption must be 1024 characters or fewer.' });
      if (!caption) return res.status(400).json({ error: 'A caption is required for photo posts.' });
      sent = await bot.api.sendPhoto('@' + CHANNEL_USERNAME, photo, {
        caption, ...(parse_mode ? { parse_mode } : {}),
        disable_notification: req.body?.silent === true
      });
    } else {
      if (!text || text.length > 4096) return res.status(400).json({ error: 'Post text must contain 1–4096 characters.' });
      sent = await bot.api.sendMessage('@' + CHANNEL_USERNAME, text, {
        ...(parse_mode ? { parse_mode } : {}),
        disable_notification: req.body?.silent === true,
        link_preview_options: { is_disabled: req.body?.disable_link_preview === true }
      });
    }
    res.status(201).json({ ok: true, channel: '@' + CHANNEL_USERNAME, message_id: sent.message_id, date: sent.date });
  } catch (error) {
    console.error('Protected channel publish failed:', error.description || error.message);
    res.status(502).json({ error: 'Telegram rejected the publication.', details: String(error.description || error.message || 'Unknown error').slice(0, 300) });
  }
});
app.patch('/api/integrations/telegram/posts/:messageId', publisherAuth, async (req, res) => {
  if (!bot) return res.status(503).json({ error: 'Telegram bot is not configured on the server.' });
  const messageId = publisherMessageId(req.params.messageId);
  const kind = String(req.body?.kind || 'text');
  const text = String(req.body?.text || '').trim();
  const parse_mode = publisherParseMode(req.body?.parse_mode);
  if (!messageId) return res.status(400).json({ error: 'Invalid message_id.' });
  if (kind === 'photo') {
    const caption = String(req.body?.caption || '').trim();
    if (!caption || caption.length > 1024) return res.status(400).json({ error: 'Photo caption must contain 1–1024 characters.' });
    try {
      await bot.api.editMessageCaption('@' + CHANNEL_USERNAME, messageId, { caption, ...(parse_mode ? { parse_mode } : {}) });
      return res.json({ ok: true, message_id: messageId, kind: 'photo' });
    } catch (error) {
      console.error('Protected channel caption edit failed:', error.description || error.message);
      return res.status(502).json({ error: 'Telegram rejected the edit.', details: String(error.description || error.message || 'Unknown error').slice(0, 300) });
    }
  }
  if (kind !== 'text' || !text || text.length > 4096) return res.status(400).json({ error: 'Text edit must contain 1–4096 characters and kind must be text or photo.' });
  try {
    await bot.api.editMessageText('@' + CHANNEL_USERNAME, messageId, text, {
      ...(parse_mode ? { parse_mode } : {}),
      link_preview_options: { is_disabled: req.body?.disable_link_preview === true }
    });
    res.json({ ok: true, message_id: messageId, kind: 'text' });
  } catch (error) {
    console.error('Protected channel text edit failed:', error.description || error.message);
    res.status(502).json({ error: 'Telegram rejected the edit.', details: String(error.description || error.message || 'Unknown error').slice(0, 300) });
  }
});
app.post('/api/integrations/telegram/posts/:messageId/pin', publisherAuth, async (req, res) => {
  if (!bot) return res.status(503).json({ error: 'Telegram bot is not configured on the server.' });
  const messageId = publisherMessageId(req.params.messageId);
  if (!messageId) return res.status(400).json({ error: 'Invalid message_id.' });
  try {
    await bot.api.pinChatMessage('@' + CHANNEL_USERNAME, messageId, { disable_notification: req.body?.silent === true });
    res.json({ ok: true, message_id: messageId, pinned: true });
  } catch (error) {
    console.error('Protected channel pin failed:', error.description || error.message);
    res.status(502).json({ error: 'Telegram rejected the pin request.', details: String(error.description || error.message || 'Unknown error').slice(0, 300) });
  }
});


app.use(express.static(path.join(__dirname, 'public'), {
  maxAge: '7d',
  etag: true,
  lastModified: true,
  setHeaders(res, filePath) {
    const name = path.basename(filePath);
    if (name === 'index.html') {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
      res.setHeader('Pragma', 'no-cache');
      res.setHeader('Expires', '0');
    } else if (/\.(?:css|js)$/.test(name)) {
      // CSS/JS URLs carry a version query string; cache immutable versions for one year.
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    } else {
      res.setHeader('Cache-Control', 'public, max-age=604800, stale-while-revalidate=2592000');
    }
  }
}));

async function initDb() {
  // Additive migrations only. Never delete existing Watch Party, catalog, or user data.
  await pool.query(`
    CREATE TABLE IF NOT EXISTS app_settings (id INTEGER PRIMARY KEY DEFAULT 1 CHECK(id=1), required_channel TEXT DEFAULT '', updated_at TIMESTAMPTZ DEFAULT NOW());
    ALTER TABLE app_settings ADD COLUMN IF NOT EXISTS welcome_photo_file_id TEXT;
    INSERT INTO app_settings(id,required_channel) VALUES(1,'') ON CONFLICT(id) DO NOTHING;
    CREATE TABLE IF NOT EXISTS broadcasts (id BIGSERIAL PRIMARY KEY, message TEXT NOT NULL, scheduled_at TIMESTAMPTZ NOT NULL, status TEXT NOT NULL DEFAULT 'scheduled', cursor_id BIGINT DEFAULT 0, sent_count INTEGER DEFAULT 0, failed_count INTEGER DEFAULT 0, created_by BIGINT, created_at TIMESTAMPTZ DEFAULT NOW(), started_at TIMESTAMPTZ, completed_at TIMESTAMPTZ);
    CREATE INDEX IF NOT EXISTS broadcasts_due_idx ON broadcasts(scheduled_at) WHERE status IN ('scheduled','sending');
    CREATE TABLE IF NOT EXISTS users (
      telegram_id BIGINT PRIMARY KEY, username TEXT, first_name TEXT,
      last_name TEXT, photo_url TEXT, created_at TIMESTAMPTZ DEFAULT NOW(),
      last_seen_at TIMESTAMPTZ DEFAULT NOW()
    );
    ALTER TABLE users ADD COLUMN IF NOT EXISTS age16_confirmed_at TIMESTAMPTZ;
    CREATE TABLE IF NOT EXISTS user_referrals (
      referred_id BIGINT PRIMARY KEY REFERENCES users(telegram_id) ON DELETE CASCADE,
      referrer_id BIGINT NOT NULL REFERENCES users(telegram_id) ON DELETE CASCADE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      CHECK (referred_id <> referrer_id)
    );
    CREATE INDEX IF NOT EXISTS user_referrals_referrer_idx ON user_referrals(referrer_id, created_at DESC);
    CREATE TABLE IF NOT EXISTS wheel_spins (
      id BIGSERIAL PRIMARY KEY, user_id BIGINT NOT NULL REFERENCES users(telegram_id) ON DELETE CASCADE,
      source_type TEXT NOT NULL CHECK(source_type IN ('cooldown','referral')),
      referral_id BIGINT UNIQUE REFERENCES user_referrals(referred_id) ON DELETE SET NULL,
      prize_key TEXT NOT NULL, odds_percent NUMERIC(6,3) NOT NULL,
      reward_status TEXT NOT NULL DEFAULT 'none' CHECK(reward_status IN ('none','pending','delivered')),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      CHECK ((source_type='referral' AND referral_id IS NOT NULL) OR (source_type='cooldown' AND referral_id IS NULL))
    );
    CREATE INDEX IF NOT EXISTS wheel_spins_user_created_idx ON wheel_spins(user_id,created_at DESC);
    CREATE TABLE IF NOT EXISTS wheel_event_settings (id INTEGER PRIMARY KEY CHECK(id=1), expires_at TIMESTAMPTZ NOT NULL);
    INSERT INTO wheel_event_settings(id,expires_at) VALUES(1,NOW()+INTERVAL '10 days') ON CONFLICT(id) DO NOTHING;
    ALTER TABLE wheel_spins DROP CONSTRAINT IF EXISTS wheel_spins_source_type_check;
    ALTER TABLE wheel_spins ADD CONSTRAINT wheel_spins_source_type_check CHECK(source_type IN ('cooldown','referral','promo'));
    ALTER TABLE wheel_spins DROP CONSTRAINT IF EXISTS wheel_spins_check;
    ALTER TABLE wheel_spins ADD CONSTRAINT wheel_spins_check CHECK((source_type='referral' AND referral_id IS NOT NULL) OR (source_type IN ('cooldown','promo') AND referral_id IS NULL));
    CREATE TABLE IF NOT EXISTS wheel_promo_codes (
      id BIGSERIAL PRIMARY KEY, code TEXT NOT NULL UNIQUE,
      spins INTEGER NOT NULL DEFAULT 1 CHECK(spins BETWEEN 1 AND 1000),
      active BOOLEAN NOT NULL DEFAULT TRUE, max_uses INTEGER,
      expires_at TIMESTAMPTZ, created_by BIGINT, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      CHECK(max_uses IS NULL OR max_uses>0)
    );
    CREATE TABLE IF NOT EXISTS wheel_promo_redemptions (
      id BIGSERIAL PRIMARY KEY, code_id BIGINT NOT NULL REFERENCES wheel_promo_codes(id) ON DELETE CASCADE,
      user_id BIGINT NOT NULL REFERENCES users(telegram_id) ON DELETE CASCADE,
      spins_total INTEGER NOT NULL CHECK(spins_total>0), spins_remaining INTEGER NOT NULL CHECK(spins_remaining>=0),
      redeemed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE(code_id,user_id)
    );
    CREATE INDEX IF NOT EXISTS wheel_promo_redemptions_user_idx ON wheel_promo_redemptions(user_id,redeemed_at DESC);
    INSERT INTO wheel_promo_codes(code,spins,max_uses) VALUES('YUPIKX2027',1,NULL) ON CONFLICT(code) DO NOTHING;

    CREATE TABLE IF NOT EXISTS community_posts (
      id BIGSERIAL PRIMARY KEY, user_id BIGINT NOT NULL REFERENCES users(telegram_id) ON DELETE CASCADE,
      body TEXT NOT NULL CHECK(char_length(body) BETWEEN 1 AND 500),
      status TEXT NOT NULL DEFAULT 'visible' CHECK(status IN ('visible','hidden')),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS community_posts_feed_idx ON community_posts(status,created_at DESC);
    CREATE TABLE IF NOT EXISTS community_warnings (
      id BIGSERIAL PRIMARY KEY, user_id BIGINT NOT NULL REFERENCES users(telegram_id) ON DELETE CASCADE,
      post_id BIGINT REFERENCES community_posts(id) ON DELETE SET NULL,
      reason TEXT NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS community_warnings_user_idx ON community_warnings(user_id,created_at DESC);
    CREATE TABLE IF NOT EXISTS community_bans (
      user_id BIGINT PRIMARY KEY REFERENCES users(telegram_id) ON DELETE CASCADE,
      reason TEXT NOT NULL DEFAULT '3 предупреждения Guard', banned_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      banned_by BIGINT
    );
    CREATE TABLE IF NOT EXISTS community_reports (
      id BIGSERIAL PRIMARY KEY, post_id BIGINT NOT NULL REFERENCES community_posts(id) ON DELETE CASCADE,
      reporter_id BIGINT NOT NULL REFERENCES users(telegram_id) ON DELETE CASCADE,
      reason TEXT NOT NULL DEFAULT 'Нарушение правил', status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','resolved','dismissed')),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), UNIQUE(post_id,reporter_id)
    );
    CREATE INDEX IF NOT EXISTS community_reports_status_idx ON community_reports(status,created_at DESC);
    CREATE TABLE IF NOT EXISTS series (
      id BIGSERIAL PRIMARY KEY, title TEXT NOT NULL, slug TEXT UNIQUE NOT NULL,
      description TEXT DEFAULT '', poster_url TEXT DEFAULT '', banner_url TEXT DEFAULT '',
      genres TEXT[] DEFAULT '{}', year INTEGER, status TEXT DEFAULT 'ongoing',
      featured BOOLEAN DEFAULT FALSE, created_at TIMESTAMPTZ DEFAULT NOW(),
      updated_at TIMESTAMPTZ DEFAULT NOW()
    );    CREATE TABLE IF NOT EXISTS catalogs (id BIGSERIAL PRIMARY KEY,title TEXT NOT NULL UNIQUE,description TEXT DEFAULT '',created_at TIMESTAMPTZ DEFAULT NOW());
    CREATE TABLE IF NOT EXISTS admin_users (telegram_id BIGINT PRIMARY KEY, username TEXT NOT NULL, added_by BIGINT, created_at TIMESTAMPTZ DEFAULT NOW());
    CREATE TABLE IF NOT EXISTS bot_content_settings (setting_key TEXT PRIMARY KEY, setting_value TEXT NOT NULL, updated_at TIMESTAMPTZ DEFAULT NOW());
    ALTER TABLE series ADD COLUMN IF NOT EXISTS catalog_id BIGINT REFERENCES catalogs(id) ON DELETE SET NULL;
    ALTER TABLE catalogs ADD COLUMN IF NOT EXISTS badge_label TEXT DEFAULT '';
    ALTER TABLE catalogs ADD COLUMN IF NOT EXISTS badge_color TEXT DEFAULT 'gold';
    ALTER TABLE catalogs ADD COLUMN IF NOT EXISTS min_age INTEGER NOT NULL DEFAULT 0;
    INSERT INTO catalogs(title,description) VALUES('Основной каталог','Основная коллекция Yupikx') ON CONFLICT(title) DO NOTHING;
    UPDATE series SET catalog_id=(SELECT id FROM catalogs WHERE title='Основной каталог') WHERE catalog_id IS NULL;
    CREATE TABLE IF NOT EXISTS seasons (
      id BIGSERIAL PRIMARY KEY, series_id BIGINT REFERENCES series(id) ON DELETE CASCADE,
      season_number INTEGER NOT NULL, title TEXT DEFAULT '', UNIQUE(series_id, season_number)
    );
    CREATE TABLE IF NOT EXISTS episodes (
      id BIGSERIAL PRIMARY KEY, season_id BIGINT REFERENCES seasons(id) ON DELETE CASCADE,
      episode_number INTEGER NOT NULL, title TEXT NOT NULL, description TEXT DEFAULT '',
      duration TEXT DEFAULT '', telegram_file_id TEXT, source_url TEXT, source_key TEXT,
      source_type TEXT DEFAULT 'manual', published BOOLEAN DEFAULT FALSE,
      created_at TIMESTAMPTZ DEFAULT NOW(), UNIQUE(season_id, episode_number)
    );
    CREATE TABLE IF NOT EXISTS media_imports (
      id BIGSERIAL PRIMARY KEY, source_type TEXT NOT NULL, source_chat TEXT,
      source_message_id BIGINT, caption TEXT DEFAULT '', telegram_file_id TEXT,
      source_url TEXT, media_kind TEXT, status TEXT DEFAULT 'draft',
      created_at TIMESTAMPTZ DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS episode_deliveries (
      id BIGSERIAL PRIMARY KEY, user_id BIGINT NOT NULL, episode_id BIGINT NOT NULL,
      chat_id BIGINT NOT NULL, message_id BIGINT NOT NULL, created_at TIMESTAMPTZ DEFAULT NOW(),
      delete_at TIMESTAMPTZ NOT NULL, deleted_at TIMESTAMPTZ
    );
    CREATE INDEX IF NOT EXISTS episode_deliveries_due_idx ON episode_deliveries(delete_at) WHERE deleted_at IS NULL;
    CREATE TABLE IF NOT EXISTS episode_reactions (
      user_id BIGINT NOT NULL,
      episode_id BIGINT NOT NULL REFERENCES episodes(id) ON DELETE CASCADE,
      reaction SMALLINT NOT NULL CHECK (reaction IN (-1,1)),
      created_at TIMESTAMPTZ DEFAULT NOW(),
      updated_at TIMESTAMPTZ DEFAULT NOW(),
      PRIMARY KEY(user_id,episode_id)
    );
    CREATE INDEX IF NOT EXISTS episode_reactions_episode_idx ON episode_reactions(episode_id);
    CREATE TABLE IF NOT EXISTS bot_start_messages (user_id BIGINT PRIMARY KEY, chat_id BIGINT NOT NULL, message_id BIGINT NOT NULL, updated_at TIMESTAMPTZ DEFAULT NOW());
    CREATE TABLE IF NOT EXISTS favorites (
      user_id BIGINT REFERENCES users(telegram_id) ON DELETE CASCADE,
      series_id BIGINT REFERENCES series(id) ON DELETE CASCADE,
      created_at TIMESTAMPTZ DEFAULT NOW(), PRIMARY KEY(user_id, series_id)
    );

    CREATE TABLE IF NOT EXISTS series_subscriptions (
      user_id BIGINT NOT NULL REFERENCES users(telegram_id) ON DELETE CASCADE,
      series_id BIGINT NOT NULL REFERENCES series(id) ON DELETE CASCADE,
      created_at TIMESTAMPTZ DEFAULT NOW(),
      PRIMARY KEY(user_id,series_id)
    );
    CREATE INDEX IF NOT EXISTS series_subscriptions_series_idx ON series_subscriptions(series_id);
    CREATE TABLE IF NOT EXISTS content_requests (
      id BIGSERIAL PRIMARY KEY,
      user_id BIGINT NOT NULL REFERENCES users(telegram_id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      details TEXT DEFAULT '',
      status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','approved','rejected','added')),
      created_at TIMESTAMPTZ DEFAULT NOW(),
      updated_at TIMESTAMPTZ DEFAULT NOW()
    );    CREATE INDEX IF NOT EXISTS content_requests_created_idx ON content_requests(created_at DESC);
    CREATE TABLE IF NOT EXISTS request_votes (
      request_id BIGINT NOT NULL REFERENCES content_requests(id) ON DELETE CASCADE,
      user_id BIGINT NOT NULL REFERENCES users(telegram_id) ON DELETE CASCADE,
      created_at TIMESTAMPTZ DEFAULT NOW(),
      PRIMARY KEY(request_id,user_id)
    );
    CREATE TABLE IF NOT EXISTS watch_progress (
      user_id BIGINT NOT NULL REFERENCES users(telegram_id) ON DELETE CASCADE,
      series_id BIGINT NOT NULL REFERENCES series(id) ON DELETE CASCADE,
      episode_id BIGINT NOT NULL REFERENCES episodes(id) ON DELETE CASCADE,
      position_seconds INTEGER NOT NULL DEFAULT 0,
      duration_seconds INTEGER NOT NULL DEFAULT 0,
      completed BOOLEAN NOT NULL DEFAULT FALSE,
      last_requested_at TIMESTAMPTZ DEFAULT NOW(),
      updated_at TIMESTAMPTZ DEFAULT NOW(),
      PRIMARY KEY(user_id,episode_id)
    );
    CREATE INDEX IF NOT EXISTS watch_progress_user_idx ON watch_progress(user_id,updated_at DESC);
    CREATE TABLE IF NOT EXISTS series_views (
      id BIGSERIAL PRIMARY KEY,
      user_id BIGINT REFERENCES users(telegram_id) ON DELETE SET NULL,
      series_id BIGINT NOT NULL REFERENCES series(id) ON DELETE CASCADE,
      created_at TIMESTAMPTZ DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS series_views_series_idx ON series_views(series_id,created_at DESC);
    CREATE TABLE IF NOT EXISTS series_reviews (id BIGSERIAL PRIMARY KEY,user_id BIGINT NOT NULL REFERENCES users(telegram_id) ON DELETE CASCADE,series_id BIGINT NOT NULL REFERENCES series(id) ON DELETE CASCADE,rating SMALLINT NOT NULL CHECK(rating BETWEEN 1 AND 5),body TEXT NOT NULL DEFAULT '',status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected')),created_at TIMESTAMPTZ DEFAULT NOW(),updated_at TIMESTAMPTZ DEFAULT NOW(),UNIQUE(user_id,series_id));
    CREATE INDEX IF NOT EXISTS series_reviews_public_idx ON series_reviews(series_id,status,created_at DESC);
    CREATE INDEX IF NOT EXISTS series_reviews_pending_idx ON series_reviews(status,created_at DESC);
    ALTER TABLE episodes ADD COLUMN IF NOT EXISTS source_key TEXT;
    ALTER TABLE episodes ADD COLUMN IF NOT EXISTS release_at TIMESTAMPTZ;
    ALTER TABLE episodes ADD COLUMN IF NOT EXISTS message_ttl_minutes INTEGER;
    ALTER TABLE media_imports ADD COLUMN IF NOT EXISTS file_size BIGINT;
    CREATE INDEX IF NOT EXISTS seasons_series_order_idx ON seasons(series_id, season_number);
    CREATE INDEX IF NOT EXISTS series_catalog_updated_idx ON series(catalog_id, updated_at DESC);
    CREATE INDEX IF NOT EXISTS episodes_season_idx ON episodes(season_id);
    CREATE INDEX IF NOT EXISTS imports_status_idx ON media_imports(status, created_at DESC);
  `);
  await pool.query('UPDATE app_settings SET required_channel=$1, updated_at=NOW() WHERE id=1', [CHANNEL_USERNAME]);
}


async function syncYupikxLadybugSeason6(){
 const page='https://yupikex.com/serial/ledi-bag-i-kot-nuar',r=await fetch(page);
 if(!r.ok)throw new Error('Yupikx HTTP '+r.status);
 const html=await r.text(),i=html.indexOf('id="sezon-6"');
 if(i<0)throw new Error('Season 6 not found');
 const section=html.slice(i,html.indexOf('</section>',i));
 const re=new RegExp('<a[^>]+href="([^"]*/6-sezon/([0-9]+)-seriya)"[^>]*>([\\s\\S]*?)</a>','gi');
 const eps=[...section.matchAll(re)].map(m=>({n:+m[2],t:m[3].replace(/<[^>]+>/g,' ').replace(/&amp;/g,'&').replace(/&nbsp;/g,' ').replace(/\\s+/g,' ').trim(),u:new URL(m[1],page).toString()})).filter(x=>x.n&&x.t);
 if(!eps.length)throw new Error('No episodes parsed');
 const c=await pool.connect();
 try{
  await c.query('BEGIN');
  const q=await c.query("SELECT id FROM series WHERE id=1 AND catalog_id=1 LIMIT 1");
  if(!q.rowCount)throw new Error('Existing Ladybug series not found; refusing to create a new series or catalog');
  const sid=q.rows[0].id;
  const se=await c.query("INSERT INTO seasons(series_id,season_number,title) VALUES($1,6,'Сезон 6') ON CONFLICT(series_id,season_number) DO UPDATE SET title=EXCLUDED.title RETURNING id",[sid]);
  for(const e of eps)await c.query("INSERT INTO episodes(season_id,episode_number,title,description,source_url,source_type,published) VALUES($1,$2,$3,'',NULL,'manual',false) ON CONFLICT(season_id,episode_number) DO UPDATE SET title=EXCLUDED.title,description='',source_url=NULL,source_type=CASE WHEN episodes.telegram_file_id IS NULL THEN 'manual' ELSE episodes.source_type END,published=CASE WHEN episodes.telegram_file_id IS NULL THEN false ELSE episodes.published END",[se.rows[0].id,e.n,e.t]);
  await c.query('COMMIT');return{season:6,episodes:eps.length,seriesId:sid};
 }catch(e){await c.query('ROLLBACK').catch(()=>{});throw e;}finally{c.release();}
}
function safeSlug(value) {
  return String(value || '').toLowerCase().trim()
    .replace(/[^a-z0-9а-яё\s-]/gi, '').replace(/\s+/g, '-').replace(/-+/g, '-') || 'series';
}
function verifyTelegramInitData(initData) {
  if (!BOT_TOKEN || !initData) return null;
  const params = new URLSearchParams(initData);
  const hash = params.get('hash');
  if (!hash) return null;
  params.delete('hash');
  const dataCheck = [...params.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => `${k}=${v}`).join('\n');
  const secret = crypto.createHmac('sha256', 'WebAppData').update(BOT_TOKEN).digest();
  const calculated = crypto.createHmac('sha256', secret).update(dataCheck).digest('hex');
  const a = Buffer.from(calculated, 'hex'), b = Buffer.from(hash, 'hex');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  const authDate = Number(params.get('auth_date') || 0);
  if (!authDate || Date.now() / 1000 - authDate > 86400) return null;
  try { return JSON.parse(params.get('user') || 'null'); } catch { return null; }
}
function telegramAuth(req, res, next) {
  const user = verifyTelegramInitData(req.headers['x-telegram-init-data']);  if (!user?.id) return res.status(401).json({ error: 'Open Yupikx Library inside Telegram to continue.' });
  req.telegramUser = user; next();
}
async function adminAuth(req, res, next) {
  try {
    const user = verifyTelegramInitData(req.headers['x-telegram-init-data']);
    if (!user?.id) return res.status(401).json({ error: 'Откройте админ-панель через Telegram-бота.' });
    await saveUser(user);
    if (String(user.username || '').toLowerCase() === OWNER_USERNAME) {
      await pool.query('INSERT INTO admin_users(telegram_id,username,added_by) VALUES($1,$2,$1) ON CONFLICT(telegram_id) DO UPDATE SET username=EXCLUDED.username', [user.id, user.username || OWNER_USERNAME]);
    }
    const allowed = await pool.query('SELECT 1 FROM admin_users WHERE telegram_id=$1', [user.id]);
    if (!allowed.rowCount) return res.status(403).json({ error: 'У вас нет доступа к админ-панели.' });
    req.telegramUser = user;
    next();
  } catch (e) { console.error('Admin auth error:', e); res.status(500).json({ error: 'Ошибка проверки доступа.' }); }
}
async function saveUser(user) {
  await pool.query(`INSERT INTO users(telegram_id, username, first_name, last_name, photo_url, last_seen_at)
    VALUES($1,$2,$3,$4,$5,NOW()) ON CONFLICT(telegram_id) DO UPDATE SET
    username=EXCLUDED.username, first_name=EXCLUDED.first_name, last_name=EXCLUDED.last_name,
    photo_url=EXCLUDED.photo_url,
    last_seen_at=CASE WHEN users.last_seen_at < NOW()-INTERVAL '2 minutes' THEN NOW() ELSE users.last_seen_at END
    WHERE users.username IS DISTINCT FROM EXCLUDED.username
       OR users.first_name IS DISTINCT FROM EXCLUDED.first_name
       OR users.last_name IS DISTINCT FROM EXCLUDED.last_name
       OR users.photo_url IS DISTINCT FROM EXCLUDED.photo_url
       OR users.last_seen_at < NOW()-INTERVAL '2 minutes'`,
    [user.id, user.username || null, user.first_name || '', user.last_name || '', user.photo_url || null]);
}
const BOT_CONTENT_DEFAULTS = {
  welcome_main: '<b>YUPIKX LIBRARY</b>\n\nДобро пожаловать в библиотеку!\n\n<blockquote>Сериалы, избранное и получение доступных серий — в одном месте.</blockquote>\n\n<b>Как это работает</b>\n1. Откройте каталог и выберите сериал.\n2. Добавьте понравившиеся проекты в избранное.\n3. Запросите доступную серию — бот отправит её вам в Telegram.\n\n<b>Зачем нужен бот?</b>\nЧерез него открывается библиотека, приходят запрошенные серии и важные уведомления.\n\nНовости и обновления публикуются в <a href="https://t.me/yupikxTg">официальном канале Yupikx</a>.' ,
  welcome_sub: '<b>YUPIKX LIBRARY</b>\n\nДобро пожаловать!\n\n<blockquote>Каталог сериалов, избранное и новые серии — в одном месте.</blockquote>\n\nЧтобы открыть библиотеку, подпишитесь на <b>@{channel}</b>, затем нажмите «Проверить подписку».\n\nБот нужен для запуска библиотеки, получения запрошенных серий и уведомлений.',
  video_caption: '🦉 {series} · Серия {number}\n{title}',
  button_previous: '⬅️ Предыдущий', button_next: 'Следующий ➡️', button_like: '👍 Лайк',
  button_dislike: '👎 Дизлайк', button_share: '↗️ Поделиться', button_open: '🦉 Открыть библиотеку',
  button_channel: '📢 Официальный канал', button_subscribe: '📢 Подписаться на канал',
  button_check: '↻ Проверить подписку'
};
async function hasAge16Access(userId) {
  if (!userId) return false;
  const q = await pool.query('SELECT age16_confirmed_at IS NOT NULL AS allowed FROM users WHERE telegram_id=$1', [userId]);
  return !!q.rows[0]?.allowed;
}
async function hasCatalogAgeAccess(userId, minAge) {
  const age = Number(minAge || 0);
  if (age >= 18) return false;
  if (age >= 16) return hasAge16Access(userId);
  return true;
}
async function getBotContent(key) {
  const result = await pool.query('SELECT setting_value FROM bot_content_settings WHERE setting_key=$1', [key]);
  return result.rows[0]?.setting_value ?? BOT_CONTENT_DEFAULTS[key] ?? '';
}
function fillBotContent(template, values = {}) {
  return ['series','number','title','channel','name'].reduce((text, key) => text.replaceAll('{' + key + '}', String(values[key] ?? '')), String(template));
}
function withAuthorSupport(caption) {
  const footer = '\n\n💛 Если вам понравилось видео, поддержите автора Yupikx: @Rost1ksOfficial';
  const base = String(caption || '');
  return base.slice(0, Math.max(0, 1024 - footer.length)) + footer;
}
async function buildEpisodeKeyboard(episodeId) {
  const current = await pool.query(`SELECT e.id,e.episode_number,se.season_number,s.id AS series_id
    FROM episodes e JOIN seasons se ON se.id=e.season_id JOIN series s ON s.id=se.series_id
    WHERE e.id=$1 AND e.published=true AND s.slug=ANY($2::text[])`, [episodeId,[...AGE_16_ALLOWED_SLUGS]]);
  if (!current.rowCount) return new InlineKeyboard();
  const list = await pool.query(`SELECT e.id FROM episodes e
    JOIN seasons se ON se.id=e.season_id
    WHERE se.series_id=$1 AND e.published=true
      AND (e.release_at IS NULL OR e.release_at<=NOW())
    ORDER BY se.season_number,e.episode_number`, [current.rows[0].series_id]);
  const index = list.rows.findIndex(x => Number(x.id) === Number(episodeId));
  const kb = new InlineKeyboard();
  const [previousLabel, nextLabel, likeLabel, dislikeLabel, shareLabel] = await Promise.all([getBotContent('button_previous'), getBotContent('button_next'), getBotContent('button_like'), getBotContent('button_dislike'), getBotContent('button_share')]);
  if (index > 0) kb.text(previousLabel, 'yxnav:' + list.rows[index - 1].id + ':open');
  if (index >= 0 && index < list.rows.length - 1) kb.text(nextLabel, 'yxnav:' + list.rows[index + 1].id + ':open');
  if (index > 0 || index >= 0 && index < list.rows.length - 1) kb.row();
  kb.text(likeLabel, 'yxreact:' + episodeId + ':1')
    .text(dislikeLabel, 'yxreact:' + episodeId + ':-1')
    .row();
  const shareText = [
    '🦉 Загляни в Yupikx Library!',
    '',
    '🍿 В боте @YupikxLibary_bot собраны фильмы, сериалы, аниме и мультфильмы.',
    'Выбирай интересную историю и открывай библиотеку прямо в Telegram!'
  ].join('\n');
  const shareUrl = 'https://t.me/share/url?url=' + encodeURIComponent('https://t.me/YupikxLibary_bot') + '&text=' + encodeURIComponent(shareText);
  kb.url(shareLabel, shareUrl);
  kb.row().url('🎁 Поддержать автора', 'https://t.me/Rost1ksOfficial');
  return kb;
}
async function sendEpisodeToChat(chatId, userId, episodeId, oldMessageId = null) {
  const q = await pool.query(`SELECT e.id,e.title,e.episode_number,e.telegram_file_id,e.message_ttl_minutes,
      s.title AS series_title,COALESCE(c.min_age,0) AS min_age
    FROM episodes e JOIN seasons se ON se.id=e.season_id JOIN series s ON s.id=se.series_id LEFT JOIN catalogs c ON c.id=s.catalog_id
    WHERE e.id=$1 AND e.published=true AND (e.release_at IS NULL OR e.release_at<=NOW()) AND s.slug=ANY($2::text[])`, [episodeId,[...AGE_16_ALLOWED_SLUGS]]);
  if (!q.rowCount || !q.rows[0].telegram_file_id) throw new Error('Видео этой серии сейчас недоступно.');
  const ep = q.rows[0];
  if (!(await hasCatalogAgeAccess(userId, ep.min_age))) throw new Error(Number(ep.min_age || 0) >= 18 ? 'Этот материал недоступен.' : 'Для просмотра этого сериала необходимо подтвердить возраст 16+.');
  const caption = withAuthorSupport(fillBotContent(await getBotContent('video_caption'), { series: ep.series_title, number: ep.episode_number, title: ep.title }));
  const sent = await bot.api.sendVideo(chatId, ep.telegram_file_id, {
    caption, protect_content: true, supports_streaming: true,
    reply_markup: await buildEpisodeKeyboard(episodeId)
  });
  const ttl=Math.max(1,Math.min(1440,Number(ep.message_ttl_minutes)||30));
  await pool.query("INSERT INTO episode_deliveries(user_id,episode_id,chat_id,message_id,delete_at) VALUES($1,$2,$3,$4,NOW()+($5 * INTERVAL '1 minute'))",[userId,episodeId,chatId,sent.message_id,ttl]);
  if (oldMessageId) {    try { await bot.api.deleteMessage(chatId, Number(oldMessageId)); }
    catch (e) { console.warn('Previous episode message could not be deleted:', e.description || e.message); }
    await pool.query('UPDATE episode_deliveries SET deleted_at=NOW() WHERE chat_id=$1 AND message_id=$2 AND deleted_at IS NULL', [chatId, oldMessageId]);
  }

  return sent;
}
async function captureTelegramPost(ctx, sourceType = 'channel') {
  const m = ctx.message || ctx.channelPost;
  if (!m) return;
  const chat = m.chat || {};
  if (sourceType === 'channel' && chat.username && chat.username.toLowerCase() !== CHANNEL_USERNAME) return;
  const media = m.video || m.animation || m.document || m.audio || (m.photo && m.photo[m.photo.length - 1]);
  if (!media) return;
  const kind = m.video ? 'video' : m.animation ? 'animation' : m.document ? 'document' : m.audio ? 'audio' : 'photo';
  await pool.query(`INSERT INTO media_imports(source_type,source_chat,source_message_id,caption,telegram_file_id,media_kind,file_size)
    VALUES($1,$2,$3,$4,$5,$6,$7)`,
    [sourceType, sourceType === 'admin' ? '@YupikxLibary_bot' : (chat.username ? '@' + chat.username : String(chat.id)), m.message_id, m.caption || '', media.file_id, kind, media.file_size || null]);
}
if (bot) {
  const isBotAdmin=ctx=>ADMIN_IDS.has(String(ctx.from?.id));
  bot.command('admin',async ctx=>{
    const u=ctx.from;if(!u)return;await saveUser(u);
    if(String(u.username||'').toLowerCase()===OWNER_USERNAME) await pool.query('INSERT INTO admin_users(telegram_id,username,added_by) VALUES($1,$2,$1) ON CONFLICT(telegram_id) DO UPDATE SET username=EXCLUDED.username',[u.id,u.username||OWNER_USERNAME]);
    const a=await pool.query('SELECT 1 FROM admin_users WHERE telegram_id=$1',[u.id]);if(!a.rowCount)return ctx.reply('⛔ Доступ к админ-панели закрыт.');
    const adminUrl=new URL('/admin-panel', APP_URL || 'https://yupikx-library.onrender.com').toString();
    const kb=new InlineKeyboard().webApp('🦉 Открыть админ-панель',adminUrl);
    return ctx.reply('🦉 Yupikx Administration\nУправление каталогами, сериалами, сезонами, видео и администраторами.',{reply_markup:kb});
  });
  bot.command('panel',async ctx=>ctx.reply('Откройте админ-панель командой /admin.'));
  const pendingBotEdits = new Map();
  const botEditKeys = { text: { welcome: 'welcome_main', main: 'welcome_main', subscribe: 'welcome_sub', sub: 'welcome_sub', video: 'video_caption' }, button: { previous: 'button_previous', prev: 'button_previous', next: 'button_next', like: 'button_like', dislike: 'button_dislike', share: 'button_share', open: 'button_open', channel: 'button_channel', subscribe: 'button_subscribe', check: 'button_check', chat: 'button_chat' } };
  async function ensureBotEditor(ctx) {
    if (!ctx.from) return false;
    await saveUser(ctx.from);
    const allowed = await pool.query('SELECT 1 FROM admin_users WHERE telegram_id=$1', [ctx.from.id]);
    if (!allowed.rowCount) await ctx.reply('⛔ Эта команда доступна только администраторам.');
    return !!allowed.rowCount;
  }
  // TVmaze metadata importer. Metadata only; existing video File IDs are preserved.
  const pendingTvmaze = new Map();
  async function fetchTvmazeJson(url) {
    const response = await fetch(url, { headers: { 'User-Agent': 'YupikxLibrary/1.0' } });
    if (!response.ok) throw new Error('TVmaze HTTP ' + response.status);
    return response.json();
  }
  function tvmazePlainText(value) {
    return String(value || '').replace(/<[^>]*>/g, ' ').replace(/&amp;/g, '&')
      .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&nbsp;/g, ' ')
      .replace(/\s+/g, ' ').trim();
  }
  bot.command('tvmaze', async ctx => {
    if (!await ensureBotEditor(ctx)) return;
    const raw = String(ctx.match || '').trim();
    const range = raw.match(/\s+(\d+)(?:-(\d+))?$/);
    const query = (range ? raw.slice(0, range.index) : raw).trim();
    if (!query) return ctx.reply('Формат: /tvmaze Название [сезоны]\nПример: /tvmaze Леди Баг и Супер-Кот 1-5');
    const seasonFrom = range ? Number(range[1]) : 1;
    const seasonTo = range ? Number(range[2] || range[1]) : Number.MAX_SAFE_INTEGER;
    if (!Number.isInteger(seasonFrom) || !Number.isInteger(seasonTo) || seasonFrom < 1 || seasonTo < seasonFrom)
      return ctx.reply('Неверный диапазон. Пример: /tvmaze Ladybug 1-5');
    try {
      const results = await fetchTvmazeJson('https://api.tvmaze.com/search/shows?q=' + encodeURIComponent(query));
      let found = (Array.isArray(results) ? results : []).slice(0, 6);
      // TVmaze search is inconsistent for localized Russian titles; use the verified
      // Miraculous show ID when the query clearly refers to Ladybug and Cat Noir.
      if (!found.length) {
        const normalized = query.toLowerCase().replace(/[^\\p{L}\\p{N}]+/gu, '');
        const isMiraculous = normalized.includes('ледибаг') ||
          normalized.includes('суперкот') || normalized.includes('miraculous') ||
          normalized.includes('ladybug') || normalized.includes('catnoir');
        if (isMiraculous) {
          const knownShow = await fetchTvmazeJson('https://api.tvmaze.com/shows/5557');
          found = [{ show: knownShow }];
        }
      }
      if (!found.length) return ctx.reply('TVmaze ничего не нашёл: ' + query);
      pendingTvmaze.set(String(ctx.from.id), { query: query, seasonFrom: seasonFrom, seasonTo: seasonTo });
      const kb = new InlineKeyboard();
      for (const item of found) {
        const show = item.show || {};
        kb.text(String(show.name || 'Без названия').slice(0, 48), 'tm:pick:' + show.id).row();
      }
      return ctx.reply('Выбери сериал из результатов TVmaze:', { reply_markup: kb });
    } catch (error) {
      console.error('TVmaze search failed:', error);
      return ctx.reply('Поиск TVmaze временно недоступен.');
    }
  });
  bot.callbackQuery(/^tm:pick:(\d+)$/, async ctx => {
    if (!await ensureBotEditor(ctx)) return ctx.answerCallbackQuery({ text: 'Нет доступа', show_alert: true });
    const pending = pendingTvmaze.get(String(ctx.from.id));
    if (!pending) return ctx.answerCallbackQuery({ text: 'Сессия истекла. Запусти /tvmaze заново.', show_alert: true });
    await ctx.answerCallbackQuery({ text: 'Импортирую метаданные…' });
    const client = await pool.connect();
    try {
      const show = await fetchTvmazeJson('https://api.tvmaze.com/shows/' + Number(ctx.match[1]));
      const seasons = await fetchTvmazeJson('https://api.tvmaze.com/shows/' + show.id + '/seasons');
      const selected = (Array.isArray(seasons) ? seasons : []).filter(s =>
        Number.isInteger(Number(s.number)) && Number(s.number) >= pending.seasonFrom && Number(s.number) <= pending.seasonTo
      );
      if (!selected.length) throw new Error('В выбранном диапазоне сезоны не найдены.');
      await client.query('BEGIN');
      let seriesResult = await client.query(
        'SELECT id,title FROM series WHERE lower(title)=lower($1) OR slug=$2 OR lower(title)=lower($3) ORDER BY id LIMIT 1',
        [pending.query, safeSlug(pending.query), show.name]
      );
      if (!seriesResult.rowCount && Number(show.id) === 5557)
        seriesResult = await client.query("SELECT id,title FROM series WHERE slug='ledi-bag-i-super-kot' LIMIT 1");
      if (!seriesResult.rowCount) {
        const catalog = await client.query("SELECT id FROM catalogs WHERE title='Основной каталог' LIMIT 1");
        if (!catalog.rowCount) throw new Error('Основной каталог не найден.');
        const slug = safeSlug(pending.query || show.name);
        await client.query(
          'INSERT INTO series(title,slug,description,poster_url,genres,year,status,catalog_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT(slug) DO NOTHING',
          [show.name, slug, tvmazePlainText(show.summary), show.image && (show.image.original || show.image.medium) || '',
           Array.isArray(show.genres) ? show.genres : [], show.premiered ? Number(show.premiered.slice(0,4)) : null, 'ongoing', catalog.rows[0].id]
        );
        seriesResult = await client.query('SELECT id,title FROM series WHERE slug=$1 LIMIT 1', [slug]);
      }
      if (!seriesResult.rowCount) throw new Error('Карточка сериала не найдена.');
      const seriesId = seriesResult.rows[0].id;
      let importedEpisodes = 0;
      for (const season of selected) {
        const seasonResult = await client.query(
          'INSERT INTO seasons(series_id,season_number,title) VALUES($1,$2,$3) ON CONFLICT(series_id,season_number) DO NOTHING RETURNING id',
          [seriesId, Number(season.number), 'Сезон ' + season.number]
        );
        const seasonRow = seasonResult.rowCount ? seasonResult.rows[0] :
          (await client.query('SELECT id FROM seasons WHERE series_id=$1 AND season_number=$2', [seriesId, Number(season.number)])).rows[0];
        if (!seasonRow) throw new Error('Не удалось создать сезон ' + season.number);
        const episodes = await fetchTvmazeJson('https://api.tvmaze.com/seasons/' + season.id + '/episodes');
        const regular = (Array.isArray(episodes) ? episodes : []).filter(ep =>
          ep.number !== null && ep.number !== undefined && Number.isInteger(Number(ep.number)) && Number(ep.number) > 0 && ep.type === 'regular'
        );
        for (const ep of regular) {
          await client.query(
            'INSERT INTO episodes(season_id,episode_number,title,description,duration,source_url,source_key,source_type,published) VALUES($1,$2,$3,$4,$5,$6,$7,$8,false) ' +
            'ON CONFLICT(season_id,episode_number) DO UPDATE SET ' +
            'title=CASE WHEN episodes.telegram_file_id IS NULL THEN EXCLUDED.title ELSE episodes.title END,' +
            'description=CASE WHEN episodes.telegram_file_id IS NULL THEN EXCLUDED.description ELSE episodes.description END,' +
            'duration=CASE WHEN episodes.telegram_file_id IS NULL THEN EXCLUDED.duration ELSE episodes.duration END,' +
            'source_url=CASE WHEN episodes.telegram_file_id IS NULL THEN EXCLUDED.source_url ELSE episodes.source_url END,' +
            'source_key=CASE WHEN episodes.telegram_file_id IS NULL THEN EXCLUDED.source_key ELSE episodes.source_key END,' +
            "source_type=CASE WHEN episodes.telegram_file_id IS NULL THEN 'tvmaze' ELSE episodes.source_type END",
            [seasonRow.id, Number(ep.number), tvmazePlainText(ep.name), tvmazePlainText(ep.summary),
             ep.runtime ? String(ep.runtime) + ' мин' : '', ep.url || '', 'tvmaze:' + ep.id, 'tvmaze']
          );
          importedEpisodes++;
        }
        await new Promise(resolve => setTimeout(resolve, 550));
      }
      await client.query('COMMIT');
      pendingTvmaze.delete(String(ctx.from.id));
      return ctx.editMessageText('Импорт TVmaze завершён.\nКарточка: ' + seriesResult.rows[0].title +
        '\nСезонов: ' + selected.length + '\nЭпизодов: ' + importedEpisodes +
        '\nМетаданные сохранены; существующие File ID и публикация не перезаписаны. Новые серии остаются черновиками до привязки видео.');
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      console.error('TVmaze import failed:', error);
      return ctx.reply('Импорт TVmaze не завершился: ' + String(error.message || error).slice(0, 250));
    } finally {
      client.release();
    }
  });

  bot.command('retext', async ctx => {
    if (!await ensureBotEditor(ctx)) return;
    const key = String(ctx.match || '').trim().toLowerCase();
    if (!key) return ctx.reply('✏️ Изменение текста\n/retext welcome — приветствие /start\n/retext subscribe — сообщение о подписке\n/retext video — подпись видео\n\nПосле команды отправьте новый полный текст. Отмена: /cancel\nПеременные: {series}, {number}, {title}, {channel}, {name}.');
    const setting = botEditKeys.text[key];
    if (!setting) return ctx.reply('Неизвестный раздел. Используйте: welcome, subscribe или video.');
    pendingBotEdits.set(String(ctx.from.id), { setting, kind: 'text' });
    return ctx.reply('Отправьте одним сообщением новый полный текст. HTML-разметка поддерживается. Для отмены: /cancel');
  });
  bot.command('rebutton', async ctx => {
    if (!await ensureBotEditor(ctx)) return;
    const key = String(ctx.match || '').trim().toLowerCase();
    if (!key) return ctx.reply('🔘 Изменение кнопок\n/rebutton previous\n/rebutton next\n/rebutton like\n/rebutton dislike\n/rebutton share\n/rebutton open\n/rebutton channel\n/rebutton subscribe\n/rebutton check\n/rebutton chat\n\nПосле команды отправьте новую надпись кнопки. Отмена: /cancel');
    const setting = botEditKeys.button[key];
    if (!setting) return ctx.reply('Неизвестная кнопка. Используйте: previous, next, like, dislike, share, open, channel, subscribe, check или chat.');
    pendingBotEdits.set(String(ctx.from.id), { setting, kind: 'button' });
    return ctx.reply('Отправьте новую надпись кнопки одним сообщением. Для отмены: /cancel');
  });
  bot.command('cancel', async ctx => { pendingBotEdits.delete(String(ctx.from?.id)); pendingTvmaze.delete(String(ctx.from?.id)); if (typeof pendingSetVideo !== 'undefined') pendingSetVideo.delete(String(ctx.from?.id)); return ctx.reply('Изменение отменено.'); });
  bot.on('message:text', async (ctx, next) => {
    const pending = pendingBotEdits.get(String(ctx.from?.id));
    if (!pending || ctx.message.text.trim().startsWith('/')) return next();
    if (!await ensureBotEditor(ctx)) { pendingBotEdits.delete(String(ctx.from?.id)); return; }
    const value = ctx.message.text.trim();
    if (!value) return ctx.reply('Текст пустой. Отправьте новый вариант или /cancel.');
    await pool.query('INSERT INTO bot_content_settings(setting_key,setting_value,updated_at) VALUES($1,$2,NOW()) ON CONFLICT(setting_key) DO UPDATE SET setting_value=EXCLUDED.setting_value,updated_at=NOW()', [pending.setting, value]);
    pendingBotEdits.delete(String(ctx.from.id));
    return ctx.reply('✅ Сохранено. Новое значение будет использоваться в следующих сообщениях бота.');
  });
  async function sendSubscriptionPrompt(userId, channel, customMessage='') {
  if (!bot || !userId || !channel) return false;
  const cleanChannel=String(channel).replace(/^@/,'').trim();
  const kb=new InlineKeyboard()
    .url(await getBotContent('button_subscribe'),'https://t.me/'+cleanChannel)
    .row()
    .text(await getBotContent('button_check'),'check_yupikx_sub');
  const message=customMessage || ('<b>🔒 Доступ к Yupikx Library</b>\n\nЧтобы пользоваться библиотекой, подпишитесь на <b>@'+cleanChannel+'</b>, затем нажмите «Проверить подписку».');
  await bot.api.sendMessage(userId,message,{reply_markup:kb,parse_mode:'HTML',link_preview_options:{is_disabled:true}});
  return true;
}
async function subscriptionState(userId){
    const cfg=await pool.query("SELECT required_channel FROM app_settings WHERE id=1");
    const channel=String(cfg.rows[0]?.required_channel||'').replace(/^@/,'').trim();
    if(!channel)return {required:false,subscribed:true,channel:''};
    try{const m=await bot.api.getChatMember('@'+channel,userId);return {required:true,subscribed:['creator','administrator','member'].includes(m.status)||(m.status==='restricted'&&m.is_member),channel};}    catch(e){console.warn('Subscription check failed:',e.description||e.message);return {required:true,subscribed:false,channel,unavailable:true};}
  }
  bot.command('start',async ctx=>{
    await saveUser(ctx.from);
    const startArg = String(ctx.match || ctx.message?.text?.replace(/^\/start(?:@\w+)?\s*/, '') || '').trim();
    const referralMatch = startArg.match(/^ref_(\d{1,20})$/);
    // Mini App auth can create the user row before their first actual /start.
    // Attribute referrals on the first bot start, not only when the DB user row is new.
    const previous = await pool.query('SELECT chat_id,message_id FROM bot_start_messages WHERE user_id=$1', [ctx.from.id]);
    if (!previous.rowCount && referralMatch) {
      const referrerId = referralMatch[1];
      if (referrerId !== String(ctx.from.id)) {
        await pool.query(`INSERT INTO user_referrals(referred_id,referrer_id)
          SELECT $1,$2 WHERE EXISTS(SELECT 1 FROM users WHERE telegram_id=$2)
          ON CONFLICT(referred_id) DO NOTHING`, [ctx.from.id, referrerId]);
      }
    }
    if (previous.rowCount) {
      try { await bot.api.deleteMessage(previous.rows[0].chat_id, Number(previous.rows[0].message_id)); }
      catch (e) { console.warn('Previous /start message could not be deleted:', e.description || e.message); }
    }
    const sendStart = async (send) => {
      const sent = await send();
      await pool.query(`INSERT INTO bot_start_messages(user_id,chat_id,message_id,updated_at)
        VALUES($1,$2,$3,NOW()) ON CONFLICT(user_id) DO UPDATE SET
        chat_id=EXCLUDED.chat_id,message_id=EXCLUDED.message_id,updated_at=NOW()`,
        [ctx.from.id, ctx.chat.id, sent.message_id]);
      return sent;    };
    const sub=await subscriptionState(ctx.from.id);
    const welcomeCfg = await pool.query('SELECT welcome_photo_file_id FROM app_settings WHERE id=1');
    const welcomePhoto = welcomeCfg.rows[0]?.welcome_photo_file_id || process.env.WELCOME_PHOTO_URL || '';
    const sendWelcome = (caption, options) => welcomePhoto
      ? ctx.replyWithPhoto(welcomePhoto, { caption, ...options, parse_mode: 'HTML' })
      : ctx.reply(caption, { ...options, parse_mode: 'HTML', link_preview_options: { is_disabled: true } });
    if(sub.required&&!sub.subscribed){
      const kb=new InlineKeyboard()
        .url(await getBotContent('button_subscribe'),'https://t.me/'+sub.channel)
        .row()
        .text(await getBotContent('button_check'),'check_yupikx_sub');
      const message=fillBotContent(await getBotContent('welcome_sub'), { channel: sub.channel, name: ctx.from.first_name || '' });
      return sendStart(() => sendWelcome(message,{reply_markup:kb}));
    }
    const kb=new InlineKeyboard();
    if(APP_URL)kb.webApp(await getBotContent('button_open'),APP_URL);
    const botUsername = bot.botInfo?.username || 'YupikxLibary_bot';
    const referralLink = 'https://t.me/' + botUsername + '?start=ref_' + ctx.from.id;
    const shareLink = 'https://t.me/share/url?url=' + encodeURIComponent(referralLink) + '&text=' + encodeURIComponent('🦉 Загляни в Yupikx Library — фильмы, сериалы и аниме в Telegram!');
    kb.url('🎁 Пригласить друга', shareLink).row()
      .url(await getBotContent('button_channel'),'https://t.me/yupikxTg');
    const message=fillBotContent(await getBotContent('welcome_main'), { name: ctx.from.first_name || '' })
      .replaceAll('https://t.me/Yupikex_tg','https://t.me/yupikxTg');
    return sendStart(() => sendWelcome(message,{reply_markup:kb}));
  });
  bot.callbackQuery('check_yupikx_sub',async ctx=>{const sub=await subscriptionState(ctx.from.id);if(sub.subscribed){await ctx.answerCallbackQuery({text:'Подписка подтверждена!'});const kb=new InlineKeyboard();if(APP_URL)kb.webApp(await getBotContent('button_open'),APP_URL);const botUsername=bot.botInfo?.username||'YupikxLibary_bot';const referralLink='https://t.me/'+botUsername+'?start=ref_'+ctx.from.id;const shareLink='https://t.me/share/url?url='+encodeURIComponent(referralLink)+'&text='+encodeURIComponent('🦉 Загляни в Yupikx Library — фильмы, сериалы и аниме в Telegram!');kb.url('🎁 Пригласить друга',shareLink).row().url(await getBotContent('button_channel'),'https://t.me/yupikxTg');return ctx.reply('✅ Подписка подтверждена! Теперь можно открыть библиотеку.',{reply_markup:kb});}await ctx.answerCallbackQuery({text:sub.unavailable?'Не удалось проверить канал. Попробуйте позже.':'Подписка пока не найдена. Сначала подпишитесь на канал.',show_alert:true});});
  bot.callbackQuery('render:wake', async ctx => {
    const chatId = ctx.callbackQuery.message?.chat?.id;
    const messageId = ctx.callbackQuery.message?.message_id;
    try {
      const wakeUrl = new URL('/api/render/wake', APP_URL || 'https://yupikx-library.onrender.com');
      const response = await fetch(wakeUrl, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
      if (!response.ok) throw new Error('Wake endpoint returned HTTP ' + response.status);
      await ctx.answerCallbackQuery({ text: 'Сервер получил сигнал! ⚡' });
      if (chatId && messageId) {
        await bot.api.editMessageText(chatId, messageId,
          '❤️ <b>ОГРОМНОЕ СПАСИБО!</b>\n\nВы помогли Yupikx оставаться активным. Благодаря вам библиотека продолжает работать! 🦉',
          { parse_mode: 'HTML' });
        const cleanupTimer = setTimeout(() => bot.api.deleteMessage(chatId, messageId).catch(error =>
          console.warn('Wake thank-you message cleanup failed:', error.description || error.message)
        ), 10000);
        cleanupTimer.unref?.();
      }
    } catch (error) {
      console.error('Render wake button failed:', error);
      await ctx.answerCallbackQuery({ text: 'Не удалось разбудить сервер. Попробуйте ещё раз через минуту.', show_alert: true });
    }
  });
  bot.callbackQuery(/^yxnav:(\d+):open$/, async ctx => {
    const targetId = Number(ctx.match[1]);
    const oldMessageId = ctx.callbackQuery.message?.message_id;
    const chatId = ctx.callbackQuery.message?.chat?.id;
    if (!chatId) return ctx.answerCallbackQuery({ text: 'Не удалось определить чат.', show_alert: true });
    try {
      await sendEpisodeToChat(chatId, ctx.from.id, targetId, oldMessageId);
      await ctx.answerCallbackQuery({ text: 'Серия переключена.' });
    } catch (e) {
      await ctx.answerCallbackQuery({ text: e.message || 'Не удалось открыть серию.', show_alert: true });
    }
  });
  bot.callbackQuery(/^yxreact:(\d+):(-?1)$/, async ctx => {
    const episodeId = Number(ctx.match[1]), reaction = Number(ctx.match[2]);
    try {
      const existing = await pool.query('SELECT reaction FROM episode_reactions WHERE user_id=$1 AND episode_id=$2', [ctx.from.id, episodeId]);
      if (existing.rowCount && Number(existing.rows[0].reaction) === reaction) {
        await pool.query('DELETE FROM episode_reactions WHERE user_id=$1 AND episode_id=$2', [ctx.from.id, episodeId]);
        await ctx.answerCallbackQuery({ text: 'Оценка отменена.' });
      } else {
        await pool.query(`INSERT INTO episode_reactions(user_id,episode_id,reaction)
          VALUES($1,$2,$3) ON CONFLICT(user_id,episode_id)
          DO UPDATE SET reaction=EXCLUDED.reaction,updated_at=NOW()`, [ctx.from.id, episodeId, reaction]);
        await ctx.answerCallbackQuery({ text: reaction === 1 ? 'Спасибо за лайк!' : 'Оценка учтена.' });
      }
    } catch (e) {
      console.error('Episode reaction failed:', e);
      await ctx.answerCallbackQuery({ text: 'Не удалось сохранить оценку.', show_alert: true });
    }
  });

  // Admin /setvideo wizard: attach an owned/licensed Telegram video to a catalog entry.
  const pendingSetVideo = new Map();
  async function setVideoTargets(ctx, kind, page=0) {
    const filter = 'TRUE';
    const q=await pool.query(`SELECT s.id,s.title,c.title AS catalog_title FROM series s LEFT JOIN catalogs c ON c.id=s.catalog_id WHERE ${filter} ORDER BY s.updated_at DESC,s.title LIMIT 500`);
    const rows=q.rows, size=8, start=page*size, kb=new InlineKeyboard();
    for(const row of rows.slice(start,start+size)) kb.text(row.title.slice(0,38),'sv:target:'+row.id).row();
    if(start>0) kb.text('⬅️ Назад','sv:page:'+kind+':'+(page-1));
    if(start+size<rows.length) kb.text('Далее ➡️','sv:page:'+kind+':'+(page+1));
    if(start>0||start+size<rows.length) kb.row();
    kb.text('＋ Создать новую карточку','sv:new:'+kind);
    await ctx.reply(rows.length?'Выберите карточку, куда добавить видео:':'В этом разделе пока нет карточек. Создайте новую:',{reply_markup:kb});
  }
  bot.command('setvideo',async ctx=>{
    if(!await ensureBotEditor(ctx)) return;
    let fileId=String(ctx.match||'').trim();
    if(ctx.message.reply_to_message){
      const m=ctx.message.reply_to_message;
      const media=m.video||m.document||m.animation;
      if(media?.file_id) fileId=media.file_id;
    }
    if(!fileId) return ctx.reply('Формат: /setvideo TELEGRAM_FILE_ID\nИли ответьте командой /setvideo на отправленное боту видео.');
    // Do not call getFile here: Telegram's getFile download endpoint has a size limit.
    // A file_id can be reused directly with sendVideo without downloading it.
    if(!/^[A-Za-z0-9_-]{20,}$/.test(fileId)) return ctx.reply('Похоже, это не Telegram file_id. Отправьте полный file_id без пробелов.');
    pendingSetVideo.set(String(ctx.from.id),{fileId,step:'kind'});
    const kb=new InlineKeyboard().text('🎬 Фильм','sv:kind:film').row().text('🍥 Аниме','sv:kind:anime').row().text('📺 Сериал','sv:kind:series');
    return ctx.reply('✅ File ID принят. Выберите тип материала:',{reply_markup:kb});
  });
  bot.callbackQuery(/^sv:kind:(film|anime|series)$/,async ctx=>{
    if(!await ensureBotEditor(ctx)) return ctx.answerCallbackQuery({text:'Нет доступа',show_alert:true});
    const p=pendingSetVideo.get(String(ctx.from.id));if(!p)return ctx.answerCallbackQuery({text:'Сессия истекла. Запустите /setvideo заново.',show_alert:true});
    p.kind=ctx.match[1];p.step='target';await ctx.answerCallbackQuery();await setVideoTargets(ctx,p.kind,0);
  });
  bot.callbackQuery(/^sv:page:(film|anime|series):(\d+)$/,async ctx=>{
    const p=pendingSetVideo.get(String(ctx.from.id));if(!p||p.kind!==ctx.match[1])return ctx.answerCallbackQuery({text:'Сессия истекла.',show_alert:true});
    await ctx.answerCallbackQuery();await setVideoTargets(ctx,p.kind,Number(ctx.match[2]));
  });
  bot.callbackQuery(/^sv:new:(film|anime|series)$/,async ctx=>{
    const p=pendingSetVideo.get(String(ctx.from.id));if(!p)return ctx.answerCallbackQuery({text:'Сессия истекла.',show_alert:true});
    p.kind=ctx.match[1];p.step='new_title';await ctx.answerCallbackQuery();
    await ctx.reply('Отправьте название новой карточки одним сообщением. Для отмены используйте /cancel.');
  });
  bot.callbackQuery(/^sv:target:(\d+)$/,async ctx=>{
    const p=pendingSetVideo.get(String(ctx.from.id));if(!p)return ctx.answerCallbackQuery({text:'Сессия истекла. Запустите /setvideo заново.',show_alert:true});
    const q=await pool.query('SELECT id,title FROM series WHERE id=$1',[Number(ctx.match[1])]);if(!q.rowCount)return ctx.answerCallbackQuery({text:'Карточка не найдена.',show_alert:true});    p.seriesId=Number(q.rows[0].id);p.seriesTitle=q.rows[0].title;p.step='season';
    await ctx.answerCallbackQuery();const seasons=await pool.query('SELECT id,season_number,title FROM seasons WHERE series_id=$1 ORDER BY season_number',[p.seriesId]);
    const kb=new InlineKeyboard();for(const s of seasons.rows)kb.text((s.title||('Сезон '+s.season_number)).slice(0,45),'sv:season:'+s.id).row();
    kb.text('＋ Новый сезон','sv:seasonnew');
    await ctx.reply('Карточка: '+p.seriesTitle+'\nВыберите сезон или создайте новый:',{reply_markup:kb});
  });
  bot.callbackQuery('sv:seasonnew',async ctx=>{
    const p=pendingSetVideo.get(String(ctx.from.id));if(!p)return ctx.answerCallbackQuery({text:'Сессия истекла.',show_alert:true});
    p.step='new_season';await ctx.answerCallbackQuery();await ctx.reply('Отправьте номер нового сезона и название через |\nНапример: 2 | Сезон 2');
  });
  bot.callbackQuery(/^sv:season:(\d+)$/,async ctx=>{
    const p=pendingSetVideo.get(String(ctx.from.id));if(!p)return ctx.answerCallbackQuery({text:'Сессия истекла.',show_alert:true});
    const q=await pool.query('SELECT id,season_number,title FROM seasons WHERE id=$1 AND series_id=$2',[Number(ctx.match[1]),p.seriesId]);if(!q.rowCount)return ctx.answerCallbackQuery({text:'Сезон не найден.',show_alert:true});
    p.seasonId=Number(q.rows[0].id);p.step='episode_meta';await ctx.answerCallbackQuery();
    await ctx.reply('Сезон выбран. Отправьте номер серии и название через |\nНапример: 3 | Новая серия\nДля фильма укажите: 1 | Полное название фильма');
  });
  bot.on('message:text',async(ctx,next)=>{
    const p=pendingSetVideo.get(String(ctx.from?.id));if(!p||ctx.message.text.trim().startsWith('/'))return next();
    if(!await ensureBotEditor(ctx)){pendingSetVideo.delete(String(ctx.from.id));return;}
    const value=ctx.message.text.trim();
    try{
      if(p.step==='new_title'){
        if(!value)return ctx.reply('Название не может быть пустым.');
        const catalogTitle=p.kind==='film'?'Фильмы':p.kind==='anime'?'Аниме':'Сериалы';
        const cat=await pool.query('INSERT INTO catalogs(title) VALUES($1) ON CONFLICT(title) DO UPDATE SET title=EXCLUDED.title RETURNING id',[catalogTitle]);
        const slug=safeSlug(value)+'-'+Date.now().toString(36);
        const ser=await pool.query('INSERT INTO series(title,slug,catalog_id,status) VALUES($1,$2,$3,$4) RETURNING id,title',[value,slug,cat.rows[0].id,'ongoing']);
        p.seriesId=Number(ser.rows[0].id);p.seriesTitle=ser.rows[0].title;
        if(p.kind==='film'){
          const season=await pool.query("INSERT INTO seasons(series_id,season_number,title) VALUES($1,1,'Фильм') RETURNING id",[p.seriesId]);
          p.seasonId=Number(season.rows[0].id);p.step='episode_meta';
          return ctx.reply('Карточка фильма создана. Отправьте: 1 | Название фильма');
        }
        p.step='new_season';return ctx.reply('Карточка создана. Теперь отправьте номер сезона и название через |\nНапример: 1 | Сезон 1');
      }
      if(p.step==='new_season'){
        const parts=value.split('|').map(x=>x.trim()),num=Number(parts[0]),title=parts[1]||('Сезон '+num);
        if(!Number.isInteger(num)||num<1)return ctx.reply('Номер сезона должен быть положительным целым числом. Пример: 1 | Сезон 1');
        const q=await pool.query('INSERT INTO seasons(series_id,season_number,title) VALUES($1,$2,$3) ON CONFLICT(series_id,season_number) DO UPDATE SET title=EXCLUDED.title RETURNING id',[p.seriesId,num,title]);
        p.seasonId=Number(q.rows[0].id);p.step='episode_meta';
        return ctx.reply('Сезон сохранён. Отправьте номер серии и название через |\nНапример: 1 | Серия 1');
      }
      if(p.step==='episode_meta'){
        const parts=value.split('|').map(x=>x.trim()),num=Number(parts[0]),title=parts.slice(1).join(' | ')||((p.kind==='film')?p.seriesTitle:'Серия '+num);
        if(!Number.isInteger(num)||num<1)return ctx.reply('Номер должен быть положительным целым числом. Пример: 1 | Название');
        const q=await pool.query(`INSERT INTO episodes(season_id,episode_number,title,telegram_file_id,source_type,published)
          VALUES($1,$2,$3,$4,'manual',false) ON CONFLICT(season_id,episode_number) DO NOTHING RETURNING id`,
          [p.seasonId,num,title,p.fileId]);
        if(!q.rowCount)return ctx.reply('Этот номер серии уже занят. Выберите другой номер или удалите/измените существующий эпизод в админке.');
        p.episodeId=Number(q.rows[0].id);p.episodeNumber=num;p.episodeTitle=title;p.step='confirm';
        const kb=new InlineKeyboard().text('✅ Опубликовать','sv:publish:'+p.episodeId).row().text('📝 Оставить черновиком','sv:draft:'+p.episodeId);
        return ctx.reply('Проверьте материал:\n'+p.seriesTitle+'\n'+(p.kind==='film'?'Фильм':'Сезон')+' · '+num+'\n'+title+'\n\nВидео сохранено как черновик. Выберите действие:',{reply_markup:kb});
      }
      return next();
    }catch(e){console.error('/setvideo wizard error:',e);return ctx.reply(e.code==='23505'?'Такой номер уже занят. Выберите другой номер или отмените команду.':'Не удалось сохранить материал: '+(e.message||'ошибка'));}
  });
  bot.callbackQuery(/^sv:(publish|draft):(\d+)$/,async ctx=>{
    if(!await ensureBotEditor(ctx))return ctx.answerCallbackQuery({text:'Нет доступа',show_alert:true});
    const id=Number(ctx.match[2]),publish=ctx.match[1]==='publish';
    const q=await pool.query('UPDATE episodes SET published=$2 WHERE id=$1 RETURNING id,title',[id,publish]);
    if(!q.rowCount)return ctx.answerCallbackQuery({text:'Материал не найден.',show_alert:true});
    pendingSetVideo.delete(String(ctx.from.id));await ctx.answerCallbackQuery({text:publish?'Опубликовано':'Сохранено как черновик'});
    return ctx.reply(publish?'✅ Материал опубликован в каталоге.':'📝 Материал сохранён как черновик. Его можно опубликовать из админки.');
  });

  bot.command('catalogs',async ctx=>{if(!isBotAdmin(ctx))return;const q=await pool.query('SELECT c.id,c.title,COUNT(s.id)::int AS n FROM catalogs c LEFT JOIN series s ON s.catalog_id=c.id GROUP BY c.id ORDER BY c.id');await ctx.reply(q.rows.length?q.rows.map(c=>'#'+c.id+' · '+c.title+' — '+c.n+' сериал(ов)').join('\n'):'Каталогов пока нет.');});
  bot.command('addcatalog',async ctx=>{if(!isBotAdmin(ctx))return;const title=ctx.match?.trim();if(!title)return ctx.reply('Формат: /addcatalog Название каталога');try{await pool.query('INSERT INTO catalogs(title) VALUES($1)',[title]);await ctx.reply('✅ Каталог «'+title+'» создан.');}catch(e){await ctx.reply(e.code==='23505'?'Такой каталог уже существует.':'Не удалось создать каталог.');}});
  bot.command('addseries',async ctx=>{if(!isBotAdmin(ctx))return;const p=(ctx.match||'').split('|').map(x=>x.trim());if(p.length<2||!p[0]||!p[1])return ctx.reply('Формат:\n/addseries ID каталога | Название | Год | Жанры через запятую');const id=Number(p[0]),title=p[1],year=Number(p[2])||null,genres=(p[3]||'').split(',').map(x=>x.trim()).filter(Boolean);if(!Number.isInteger(id)||id<1)return ctx.reply('ID каталога должен быть числом. Список: /catalogs');try{const c=await pool.query('SELECT id FROM catalogs WHERE id=$1',[id]);if(!c.rowCount)return ctx.reply('Каталог не найден. Проверьте /catalogs');await pool.query('INSERT INTO series(title,slug,year,genres,catalog_id) VALUES($1,$2,$3,$4,$5)',[title,safeSlug(title)+'-'+Date.now().toString(36),year,genres,id]);await ctx.reply('✅ Сериал «'+title+'» добавлен в каталог #'+id+'.');}catch(e){console.error(e);await ctx.reply('Не удалось добавить сериал.');}});
  bot.on('channel_post', ctx => captureTelegramPost(ctx, 'channel').catch(console.error));
  bot.on(['message:video', 'message:animation', 'message:document', 'message:photo', 'message:audio'], async ctx => {
    const u=ctx.from;if(!u)return;await saveUser(u);
    if(String(u.username||'').toLowerCase()===OWNER_USERNAME) await pool.query('INSERT INTO admin_users(telegram_id,username,added_by) VALUES($1,$2,$1) ON CONFLICT(telegram_id) DO UPDATE SET username=EXCLUDED.username',[u.id,u.username||OWNER_USERNAME]);
    const allowed=await pool.query('SELECT 1 FROM admin_users WHERE telegram_id=$1',[u.id]);if(!allowed.rowCount)return;
    if(ctx.message.photo && /^\/setwelcome(?:@\w+)?$/i.test(ctx.message.caption || '')){
      const photo = ctx.message.photo[ctx.message.photo.length - 1];
      await pool.query('UPDATE app_settings SET welcome_photo_file_id=$1 WHERE id=1',[photo.file_id]);
      await ctx.reply('✅ Фото приветствия Yupikx Library сохранено. Теперь оно будет показываться вместе с текстом при /start.');
      return;
    }
    await captureTelegramPost(ctx, 'admin').catch(console.error);
    await ctx.reply('✅ Видео получено и добавлено во входящие материалы. Его можно привязать к серии в админ-панели по file_id — скачивать файл на Render не требуется.');
  });
  bot.catch(err => console.error('Telegram bot error:', err));
}

let telegramQueueProcessing = false;
async function drainTelegramUpdateQueue() {
  if (!bot || !startupIsReady || telegramQueueProcessing) return;
  telegramQueueProcessing = true;
  try {
    while (pendingTelegramUpdates.length) {
      const batch = pendingTelegramUpdates.splice(0, pendingTelegramUpdates.length);
      for (const update of batch) {
        try {
          await bot.handleUpdate(update);
        } catch (error) {
          console.error('Telegram queued update failed:', error.description || error.message || error);
        } finally {
          if (update.update_id != null) pendingTelegramUpdateIds.delete(update.update_id);
        }      }
    }
  } finally {
    telegramQueueProcessing = false;
    if (startupIsReady && pendingTelegramUpdates.length) void drainTelegramUpdateQueue();
  }
}

if (bot) {
  app.post('/telegram/webhook', (req, res) => {
    const update = req.body || {};
    const updateId = update.update_id;
    const updateType = update.message ? (update.message.text ? 'message:text' : 'message:media')
      : update.callback_query ? 'callback_query'
      : update.inline_query ? 'inline_query'
      : 'other';
    if (update.message?.text?.trim().startsWith('/start')) {
      console.log('Telegram /start received:', { updateId, chatType: update.message.chat?.type });
    }

    // A cold-start webhook must NOT be acknowledged before the bot is ready.
    // Returning 503 makes Telegram retry this update after Render finishes waking.
    if (!startupIsReady) {
      console.warn('Telegram update deferred until startup completes:', updateId);
      res.setHeader('Retry-After', '5');
      return res.status(503).send('Yupikx is waking up. Telegram should retry this update.');
    }

    if (updateId != null && pendingTelegramUpdateIds.has(updateId)) {
      return res.status(200).send('Duplicate update already queued.');
    }
    if (pendingTelegramUpdates.length >= 100) {
      console.warn('Telegram update queue is full; asking Telegram to retry.');
      return res.status(503).send('Yupikx is busy. Please retry.');
    }

    pendingTelegramUpdates.push(update);
    if (updateId != null) pendingTelegramUpdateIds.add(updateId);
    console.log('Telegram webhook update accepted:', updateType, 'startupReady:', startupIsReady);

    // Respond to Telegram immediately. The bot processes the update from the
    // in-memory queue so cold starts and slow DB/Telegram API calls do not
    // exceed Telegram's webhook response timeout.
    res.status(200).send(startupIsReady ? 'Accepted.' : 'Queued for startup.');
    if (startupIsReady) void drainTelegramUpdateQueue();
  });
}

app.get('/api/health', async (_req, res) => {
  try { await pool.query('SELECT 1'); res.json({ ok: true, service: 'yupikx-library' }); }
  catch { res.status(503).json({ ok: false, database: 'unavailable' }); }
});
app.post('/api/age-confirm', telegramAuth, async (req,res) => {
  if (req.body?.confirmed !== true) return res.status(400).json({error:'Подтверждение не получено.'});
  try {
    await saveUser(req.telegramUser);
    const result=await pool.query('UPDATE users SET age16_confirmed_at=COALESCE(age16_confirmed_at,NOW()) WHERE telegram_id=$1 RETURNING age16_confirmed_at',[req.telegramUser.id]);
    if(!result.rowCount) return res.status(500).json({error:'Не удалось сохранить подтверждение. Попробуйте ещё раз.'});
    console.log('Age 16+ confirmation saved for Telegram user:',req.telegramUser.id);
    return res.json({ok:true,confirmed:true,saved:true});
  } catch(error) {
    console.error('Age 16+ confirmation error:',error);
    return res.status(503).json({error:'Не удалось сохранить подтверждение. Попробуйте ещё раз через несколько секунд.'});
  }
});
app.get('/api/poster/:slug', async (req, res) => {
  const allowedHosts = new Set([
    'www.impawards.com','impawards.com','upload.wikimedia.org','a.storyblok.com',
    'image.tmdb.org','media.themoviedb.org','m.media-amazon.com','cdn.posteritati.com',
    'images.justwatch.com','resizing.flixster.com','images.contentstack.io','images.plex.tv',
    'filmartgallery.com','tonikawa.com','lumiere-a.akamaihd.net','contents.oricon.co.jp',
    'assets.voxcinemas.com','miro.medium.com','press.cdn.cdpr.app','i0.wp.com',
    'artworks.thetvdb.com','cdn.myanimelist.net','www.crank-in.net','glitchproductions.store',
    'www.moviemeter.nl','sickflix.net','fr.web.img2.acsta.net','disney.images.edge.bamgrid.com',
    'cdn1.naekranie.pl','fr.web.img3.acsta.net',
    'homepage-prod-805037111624-ap-northeast-2-an.s3.ap-northeast-2.amazonaws.com',
    'ponycanyon.us','img.anmosugoi.com','www.laughingplace.com','media.services.cinergy.ch',
    'horimiya-anime.com','cdn.hk01.com','ixbt.online','avatars.mds.yandex.net',
    's3.amazonaws.com','www.youloveit.ru','cdn.moviepilot.de','tog-anime.com',
    'www.cinematerial.com','www.universalpicturesathome.com','gatewayfilmcenter.org',
    'www.imdb.com','medium.com','www.limitedruns.com','www.hoyts.com.au',
    'egy.voxcinemas.com','www.themoviedb.org'
  ]);
  try {
    const result = await pool.query('SELECT poster_source_url,poster_url FROM series WHERE slug=$1 LIMIT 1', [req.params.slug]);
    if (!result.rowCount) return res.sendStatus(404);
    const candidates = [...new Set([result.rows[0].poster_source_url,result.rows[0].poster_url].filter(Boolean))];
    for (const candidate of candidates) {
      let target;
      try { target = new URL(candidate); } catch { continue; }
      const allowHttpPosterHosts = new Set(['www.impawards.com','impawards.com']);
      if ((target.protocol !== 'https:' && !(target.protocol === 'http:' && allowHttpPosterHosts.has(target.hostname))) || !allowedHosts.has(target.hostname)) continue;
      let upstream = null;
      for (let hop=0; hop<4; hop++) {
        try {
          upstream = await fetch(target.toString(), {
            redirect: 'manual',
            headers: { 'User-Agent': 'YupikxLibrary/1.0 (+https://yupikx-library.onrender.com)', 'Accept': 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8' },
            signal: AbortSignal.timeout(12000)
          });
        } catch { upstream = null; break; }
        if ([301,302,303,307,308].includes(upstream.status)) {
          const location = upstream.headers.get('location');
          if (!location) { upstream = null; break; }
          try { target = new URL(location,target); } catch { upstream = null; break; }
          // IMP Awards permanently redirects these public poster images to HTTP.
          // Permit HTTP only for that exact allowlisted image host; all other sources stay HTTPS-only.
          if ((target.protocol !== 'https:' && !(target.protocol === 'http:' && allowHttpPosterHosts.has(target.hostname))) || !allowedHosts.has(target.hostname)) { upstream = null; break; }
          continue;
        }
        break;
      }
      if (!upstream?.ok) continue;
      const type = upstream.headers.get('content-type') || '';
      if (!type.toLowerCase().startsWith('image/')) continue;
      const bytes = Buffer.from(await upstream.arrayBuffer());
      if (!bytes.length || bytes.length > 8 * 1024 * 1024) continue;
      res.set({
        'Content-Type': type,
        'Content-Length': String(bytes.length),
        'Cache-Control': 'public, max-age=86400, stale-while-revalidate=604800',
        'X-Content-Type-Options': 'nosniff'
      });
      return res.status(200).send(bytes);
    }
    return res.sendStatus(404);
  } catch (error) {
    console.error('Poster proxy failed:', req.params.slug, error.message);
    return res.sendStatus(502);
  }
});
app.get('/api/catalog', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  await refreshCatalogSlugAllowlist();
  const mobileApp = req.headers['x-yupikx-mobile-app'] === '1';
  const webUser = verifyTelegramInitData(req.headers['x-telegram-init-data']);
  const cfg = await pool.query('SELECT required_channel FROM app_settings WHERE id=1');
  const requiredChannel = String(cfg.rows[0]?.required_channel || '');
  if (requiredChannel && !webUser?.id && !mobileApp) {
    return res.status(401).json({ error: 'Откройте библиотеку через Telegram-бота @YupikxLibary_bot.' });
  }
  if (webUser?.id) {
    await saveUser(webUser);
    if (requiredChannel) {
      try {
        const member = await bot.api.getChatMember('@' + requiredChannel, webUser.id);
        const subscribed = ['creator', 'administrator', 'member'].includes(member.status) ||
          (member.status === 'restricted' && member.is_member);
        if (!subscribed) {          await sendSubscriptionPrompt(webUser.id, requiredChannel);
          return res.status(403).json({
            error: 'Для доступа к библиотеке подпишитесь на канал @' + requiredChannel + '.',
            required_channel: requiredChannel,
            open_bot: true
          });
        }
      } catch {
        return res.status(503).json({ error: 'Не удалось проверить подписку. Попробуйте позже.' });
      }
    }
  }

  const age16Allowed = webUser?.id ? await hasAge16Access(webUser.id) : false;
  const cacheKey = age16Allowed ? 'age16' : 'general';
  const [catalogs, series] = await Promise.all([
    pool.query('SELECT id,title,description,badge_label,badge_color,min_age FROM catalogs WHERE min_age < 18 ORDER BY title'),
    pool.query(`SELECT s.*, c.title AS catalog_title,COALESCE(c.min_age,0) AS min_age,
      c.badge_label AS catalog_badge_label,c.badge_color AS catalog_badge_color,
      COALESCE(ROUND(AVG(r.rating)::numeric,1),0) AS user_rating,
      COUNT(DISTINCT r.id)::int AS rating_count,
      COALESCE(json_agg(DISTINCT jsonb_build_object('id',se.id,'season_number',se.season_number,'title',se.title))
        FILTER (WHERE se.id IS NOT NULL), '[]') AS seasons
      FROM series s
      LEFT JOIN catalogs c ON c.id=s.catalog_id
      LEFT JOIN seasons se ON se.series_id=s.id
      LEFT JOIN series_reviews r ON r.series_id=s.id AND r.status<>'rejected'
      WHERE s.slug=ANY($1::text[]) AND (COALESCE(c.min_age,0)<16 OR (COALESCE(c.min_age,0)<18 AND $2::boolean))
      GROUP BY s.id,c.id
      ORDER BY s.featured DESC,s.updated_at DESC`, [[...AGE_16_ALLOWED_SLUGS], age16Allowed])
  ]);
  const payload = { series: series.rows, catalogs: catalogs.rows };
  catalogCache[cacheKey] = { payload, expiresAt: 0 };
  return res.json(payload);});
app.get('/api/series/:slug', async (req, res) => {
  await refreshCatalogSlugAllowlist();
  const mobileApp=req.headers['x-yupikx-mobile-app']==='1';
  const cfg=await pool.query('SELECT required_channel FROM app_settings WHERE id=1');const requiredChannel=String(cfg.rows[0]?.required_channel||'');const webUser=verifyTelegramInitData(req.headers['x-telegram-init-data']);if(requiredChannel&&!webUser?.id&&!mobileApp)return res.status(401).json({error:'Откройте библиотеку через Telegram-бота @YupikxLibary_bot.'});if(requiredChannel&&!mobileApp){try{const m=await bot.api.getChatMember('@'+requiredChannel,webUser.id);if(!(['creator','administrator','member'].includes(m.status)||(m.status==='restricted'&&m.is_member))){await sendSubscriptionPrompt(webUser.id,requiredChannel);return res.status(403).json({error:'Для доступа к библиотеке подпишитесь на канал @'+requiredChannel+'.',required_channel:requiredChannel,open_bot:true});}}catch{return res.status(503).json({error:'Не удалось проверить подписку. Попробуйте позже.'});}}
  if (req.params.slug === 'avengers-doomsday' && !mobileApp) {
    if (!webUser?.id) return res.status(401).json({ error: 'Откройте карточку через Telegram, затем подпишитесь на @yupikxTg.' });
    try {
      const member = await bot.api.getChatMember('@ShriftoGrammer', webUser.id);
      const subscribed = ['creator','administrator','member'].includes(member.status) ||
        (member.status === 'restricted' && member.is_member);
      if (!subscribed) {
        await sendSubscriptionPrompt(webUser.id, 'yupikxTg', '<b>🔒 Карточка «Мстители: Судный день»</b>\n\nЧтобы открыть карточку, подпишитесь на <b>@ShriftoGrammer</b>, затем нажмите «Проверить подписку».');
        return res.status(403).json({
          error: 'Для доступа к карточке подпишитесь на канал @ShriftoGrammer.',
          required_channel: 'ShriftoGrammer',
          open_bot: true
        });
      }
    } catch {
      return res.status(503).json({ error: 'Не удалось проверить подписку на @ShriftoGrammer. Попробуйте позже.' });
    }
  }
  const q = await pool.query('SELECT s.*,COALESCE(c.min_age,0) AS min_age FROM series s LEFT JOIN catalogs c ON c.id=s.catalog_id WHERE s.slug=$1 AND s.slug=ANY($2::text[])', [req.params.slug,[...AGE_16_ALLOWED_SLUGS]]);
  if (!q.rowCount) return res.status(404).json({ error: 'Series not found' });
  if (!(await hasCatalogAgeAccess(webUser?.id, q.rows[0].min_age))) return res.status(403).json({error:Number(q.rows[0].min_age || 0) >= 18 ? 'Этот материал недоступен.' : 'Для просмотра этого сериала необходимо подтвердить возраст 16+.'});
  const seasons = await pool.query('SELECT * FROM seasons WHERE series_id=$1 ORDER BY season_number', [q.rows[0].id]);
  const episodes = await pool.query(`SELECT e.id,e.season_id,e.episode_number,e.title,e.description,e.duration,e.release_at,e.source_url,
       (NULLIF(BTRIM(e.telegram_file_id),'') IS NOT NULL OR NULLIF(BTRIM(e.source_key),'') IS NOT NULL) AS downloadable
    FROM episodes e JOIN seasons s ON s.id=e.season_id
    WHERE s.series_id=$1 AND e.published=true
      AND (NULLIF(BTRIM(e.telegram_file_id),'') IS NOT NULL OR NULLIF(BTRIM(e.source_url),'') IS NOT NULL)
    ORDER BY s.season_number,e.episode_number`, [q.rows[0].id]);
  if(webUser?.id)await pool.query('INSERT INTO series_views(user_id,series_id) VALUES($1,$2)',[webUser.id,q.rows[0].id]);
  res.json({ series: q.rows[0], seasons: seasons.rows, episodes: episodes.rows });
});

app.get('/api/guest/releases', async (_req,res) => {
  const q=await pool.query(`SELECT s.title AS series_title,s.slug,e.title AS episode_title,e.episode_number,se.season_number,e.release_at
    FROM episodes e JOIN seasons se ON se.id=e.season_id JOIN series s ON s.id=se.series_id
    LEFT JOIN catalogs c ON c.id=s.catalog_id
    WHERE e.published=true AND e.release_at>NOW() AND e.release_at<=NOW()+INTERVAL '45 days'
      AND s.slug=ANY($1::text[]) AND COALESCE(c.min_age,0)<16
    ORDER BY e.release_at ASC LIMIT 30`,[[...AGE_16_ALLOWED_SLUGS]]);
  res.json({releases:q.rows,guest:true});
});
app.get('/api/releases', telegramAuth, async (req,res) => {
  const allowed=await hasAge16Access(req.telegramUser.id);
  const q=await pool.query(`SELECT s.title AS series_title,s.slug,e.title AS episode_title,e.episode_number,se.season_number,e.release_at
    FROM episodes e JOIN seasons se ON se.id=e.season_id JOIN series s ON s.id=se.series_id
    LEFT JOIN catalogs c ON c.id=s.catalog_id
    WHERE e.published=true AND e.release_at>NOW() AND e.release_at<=NOW()+INTERVAL '45 days'
      AND s.slug=ANY($1::text[]) AND (COALESCE(c.min_age,0)<16 OR (COALESCE(c.min_age,0)<18 AND $2::boolean))
    ORDER BY e.release_at ASC LIMIT 30`,[[...AGE_16_ALLOWED_SLUGS],allowed]);
  res.json({releases:q.rows});
});
app.get('/api/guest/series/:id/reviews', async (req,res) => {
  const id=Number(req.params.id);
  if(!Number.isSafeInteger(id)||id<1)return res.status(400).json({error:'Некорректная карточка.'});
  const series=await pool.query('SELECT s.id,COALESCE(c.min_age,0) AS min_age FROM series s LEFT JOIN catalogs c ON c.id=s.catalog_id WHERE s.id=$1 AND s.slug=ANY($2::text[])',[id,[...AGE_16_ALLOWED_SLUGS]]);
  if(!series.rowCount||Number(series.rows[0].min_age||0)>=16)return res.status(404).json({error:'Отзывы для этой карточки недоступны в гостевом режиме.'});
  const [stats,reviews]=await Promise.all([
    pool.query("SELECT ROUND(AVG(rating)::numeric,1) AS average,COUNT(*)::int AS count FROM series_reviews WHERE series_id=$1 AND status<>'rejected'",[id]),
    pool.query(`SELECT r.rating,r.body,r.created_at,COALESCE(NULLIF(u.first_name,''),NULLIF(u.username,''),'Пользователь Yupikx') AS display_name
      FROM series_reviews r JOIN users u ON u.telegram_id=r.user_id
      WHERE r.series_id=$1 AND r.status='approved' AND r.body<>'' ORDER BY r.created_at DESC LIMIT 30`,[id])
  ]);
  res.json({average:stats.rows[0]?.average||0,count:stats.rows[0]?.count||0,reviews:reviews.rows,guest:true});
});
app.get('/api/series/:id/reviews', telegramAuth, async (req,res) => {
  const id=Number(req.params.id);
  if(!Number.isSafeInteger(id)||id<1)return res.status(400).json({error:'Некорректная карточка.'});
  const series=await pool.query('SELECT s.id,COALESCE(c.min_age,0) AS min_age FROM series s LEFT JOIN catalogs c ON c.id=s.catalog_id WHERE s.id=$1 AND s.slug=ANY($2::text[])',[id,[...AGE_16_ALLOWED_SLUGS]]);
  if(!series.rowCount)return res.status(404).json({error:'Карточка не найдена.'});
  if(!(await hasCatalogAgeAccess(req.telegramUser.id,series.rows[0].min_age)))return res.status(403).json({error:'Нет доступа к этой карточке.'});
  const [stats,reviews]=await Promise.all([
    pool.query("SELECT ROUND(AVG(rating)::numeric,1) AS average,COUNT(*)::int AS count FROM series_reviews WHERE series_id=$1 AND status<>'rejected'",[id]),
    pool.query(`SELECT r.rating,r.body,r.created_at,COALESCE(NULLIF(u.first_name,''),NULLIF(u.username,''),'Пользователь Yupikx') AS display_name
      FROM series_reviews r JOIN users u ON u.telegram_id=r.user_id
      WHERE r.series_id=$1 AND r.status='approved' AND r.body<>'' ORDER BY r.created_at DESC LIMIT 30`,[id])
  ]);
  res.json({average:stats.rows[0]?.average||0,count:stats.rows[0]?.count||0,reviews:reviews.rows});
});
app.post('/api/series/:id/reviews', telegramAuth, async (req,res) => {
  const id=Number(req.params.id),rating=Number(req.body?.rating),body=String(req.body?.body||'').trim().slice(0,600);
  if(!Number.isSafeInteger(id)||id<1||!Number.isInteger(rating)||rating<1||rating>5)return res.status(400).json({error:'Выберите оценку от 1 до 5.'});
  const series=await pool.query('SELECT s.id,COALESCE(c.min_age,0) AS min_age FROM series s LEFT JOIN catalogs c ON c.id=s.catalog_id WHERE s.id=$1 AND s.slug=ANY($2::text[])',[id,[...AGE_16_ALLOWED_SLUGS]]);
  if(!series.rowCount)return res.status(404).json({error:'Карточка не найдена.'});
  if(!(await hasCatalogAgeAccess(req.telegramUser.id,series.rows[0].min_age)))return res.status(403).json({error:'Нет доступа к этой карточке.'});
  await saveUser(req.telegramUser);
  const status=body?'pending':'approved';
  await pool.query(`INSERT INTO series_reviews(user_id,series_id,rating,body,status)
    VALUES($1,$2,$3,$4,$5) ON CONFLICT(user_id,series_id) DO UPDATE SET
    rating=EXCLUDED.rating,body=EXCLUDED.body,status=EXCLUDED.status,updated_at=NOW()`,
    [req.telegramUser.id,id,rating,body,status]);
  res.json({ok:true,status});
});
app.get('/api/admin/reviews', adminAuth, async (_req,res) => {
  const q=await pool.query(`SELECT r.id,r.rating,r.body,r.created_at,u.username,u.first_name,s.title AS series_title
    FROM series_reviews r JOIN users u ON u.telegram_id=r.user_id JOIN series s ON s.id=r.series_id
    WHERE r.status='pending' AND r.body<>'' ORDER BY r.created_at ASC LIMIT 100`);
  res.json({reviews:q.rows});
});
app.patch('/api/admin/reviews/:id', adminAuth, async (req,res) => {
  const id=Number(req.params.id),status=String(req.body?.status||'');
  if(!Number.isSafeInteger(id)||id<1||!['approved','rejected'].includes(status))return res.status(400).json({error:'Некорректный статус отзыва.'});
  const q=await pool.query("UPDATE series_reviews SET status=$2,updated_at=NOW() WHERE id=$1 AND status='pending' RETURNING id,status",[id,status]);
  if(!q.rowCount)return res.status(404).json({error:'Отзыв не найден или уже обработан.'});
  res.json({ok:true,review:q.rows[0]});
});

const COMMUNITY_BAD_WORDS = [
  'бля','бляд','хуй','хуе','хуё','пизд','еба','ебл','ебу','мудак','мудил','долбо','гандон','сука','сучар',
  'уеб','заеб','нахуй','похуй','чмо','мраз','шлюх','пидор','педик','f u c k','fuck','shit','bitch','asshole'
];
function communityViolation(body) {
  const normalized=String(body||'').toLowerCase().replace(/ё/g,'е').replace(/[^a-zа-я0-9]+/g,' ');
  return COMMUNITY_BAD_WORDS.some(word=>normalized.replace(/\s+/g,'').includes(word.replace(/\s+/g,'')));
}
async function communityModerator(userId) {
  const q=await pool.query('SELECT 1 FROM admin_users WHERE telegram_id=$1',[userId]);
  return q.rowCount>0;
}
app.get('/api/guest/community', async (_req,res) => {
  const q=await pool.query(`SELECT p.id,p.body,p.created_at,
      COALESCE(NULLIF(u.first_name,''),NULLIF(u.username,''),'Участник') AS display_name
    FROM community_posts p JOIN users u ON u.telegram_id=p.user_id
    WHERE p.status='visible' ORDER BY p.created_at DESC LIMIT 100`);
  res.json({posts:q.rows.map(p=>({...p,is_mine:false,reported:false})),warnings:0,banned:false,moderator:false,guest:true});
});
app.get('/api/community', telegramAuth, async (req,res) => {
  const [ban,warnings,posts,moderator]=await Promise.all([
    pool.query('SELECT reason,banned_at FROM community_bans WHERE user_id=$1',[req.telegramUser.id]),
    pool.query('SELECT COUNT(*)::int AS count FROM community_warnings WHERE user_id=$1',[req.telegramUser.id]),
    pool.query(`SELECT p.id,p.body,p.created_at,p.user_id,COALESCE(NULLIF(u.first_name,''),NULLIF(u.username,''),'Участник') AS display_name,
      EXISTS(SELECT 1 FROM community_reports r WHERE r.post_id=p.id AND r.reporter_id=$1) AS reported
      FROM community_posts p JOIN users u ON u.telegram_id=p.user_id
      WHERE p.status='visible' ORDER BY p.created_at DESC LIMIT 100`,[req.telegramUser.id]),
    communityModerator(req.telegramUser.id)
  ]);
  const postsForUser=posts.rows.map(p=>({...p,is_mine:String(p.user_id)===String(req.telegramUser.id)}));
  res.json({posts:postsForUser,warnings:warnings.rows[0]?.count||0,banned:!!ban.rowCount,ban:ban.rows[0]||null,moderator});
});
app.post('/api/community/posts', telegramAuth, async (req,res) => {
  const body=String(req.body?.body||'').trim();
  if(!body||body.length>500)return res.status(400).json({error:'Сообщение должно содержать от 1 до 500 символов.'});
  const userId=req.telegramUser.id;
  const ban=await pool.query('SELECT 1 FROM community_bans WHERE user_id=$1',[userId]);
  if(ban.rowCount)return res.status(403).json({error:'Доступ к сообществу заблокирован Guard.'});
  const recent=await pool.query('SELECT 1 FROM community_posts WHERE user_id=$1 AND created_at>NOW()-INTERVAL \'8 seconds\' LIMIT 1',[userId]);
  if(recent.rowCount)return res.status(429).json({error:'Не отправляйте сообщения так часто. Подождите несколько секунд.'});
  if(communityViolation(body)){
    const count=await pool.query('INSERT INTO community_warnings(user_id,reason) VALUES($1,$2) RETURNING id',[userId,'Оскорбления или ненормативная лексика']);
    const total=await pool.query('SELECT COUNT(*)::int AS count FROM community_warnings WHERE user_id=$1',[userId]);
    const warnings=Number(total.rows[0].count||0);
    if(warnings>=3)await pool.query(`INSERT INTO community_bans(user_id,reason) VALUES($1,'3 предупреждения Guard') ON CONFLICT(user_id) DO NOTHING`,[userId]);
    return res.status(422).json({warning:true,warnings,banned:warnings>=3,error:warnings>=3?'Guard заблокировал доступ к сообществу после 3 предупреждений.':'Guard обнаружил оскорбление. Предупреждение '+warnings+'/3.'});
  }
  const q=await pool.query('INSERT INTO community_posts(user_id,body) VALUES($1,$2) RETURNING id,body,created_at',[userId,body]);
  res.status(201).json({post:{...q.rows[0],display_name:req.telegramUser.first_name||'Участник',is_mine:true}});
});
app.post('/api/community/posts/:id/report', telegramAuth, async (req,res) => {
  const id=Number(req.params.id),reason=String(req.body?.reason||'Нарушение правил').trim().slice(0,160);
  if(!Number.isSafeInteger(id)||id<1)return res.status(400).json({error:'Некорректная публикация.'});
  const exists=await pool.query("SELECT id,user_id FROM community_posts WHERE id=$1 AND status='visible'",[id]);
  if(!exists.rowCount)return res.status(404).json({error:'Публикация уже недоступна.'});
  if(String(exists.rows[0].user_id)===String(req.telegramUser.id))return res.status(400).json({error:'Нельзя пожаловаться на собственную публикацию.'});
  try{await pool.query('INSERT INTO community_reports(post_id,reporter_id,reason) VALUES($1,$2,$3)',[id,req.telegramUser.id,reason]);}
  catch(e){if(e.code==='23505')return res.status(409).json({error:'Вы уже отправили жалобу на эту публикацию.'});throw e;}
  res.json({ok:true});
});
app.get('/api/community/moderation', telegramAuth, async (req,res) => {
  if(!await communityModerator(req.telegramUser.id))return res.status(403).json({error:'Доступ только для модераторов Guard.'});
  const [reports,posts,bans]=await Promise.all([
    pool.query(`SELECT r.id AS report_id,r.reason AS report_reason,r.created_at AS reported_at,p.id AS post_id,p.body,p.user_id,
      COALESCE(NULLIF(u.first_name,''),NULLIF(u.username,''),'Участник') AS display_name
      FROM community_reports r JOIN community_posts p ON p.id=r.post_id JOIN users u ON u.telegram_id=p.user_id
      WHERE r.status='open' ORDER BY r.created_at ASC LIMIT 100`),
    pool.query(`SELECT p.id,p.body,p.user_id,p.created_at,COALESCE(NULLIF(u.first_name,''),NULLIF(u.username,''),'Участник') AS display_name
      FROM community_posts p JOIN users u ON u.telegram_id=p.user_id WHERE p.status='visible'
      ORDER BY p.created_at DESC LIMIT 100`),
    pool.query(`SELECT b.user_id,b.reason,b.banned_at,COALESCE(NULLIF(u.username,''),u.first_name,'Участник') AS display_name,
      (SELECT COUNT(*)::int FROM community_warnings w WHERE w.user_id=b.user_id) AS warnings
      FROM community_bans b JOIN users u ON u.telegram_id=b.user_id ORDER BY b.banned_at DESC LIMIT 100`)
  ]);
  res.json({reports:reports.rows,posts:posts.rows,bans:bans.rows});
});
app.patch('/api/community/moderation/reports/:id', telegramAuth, async (req,res) => {
  if(!await communityModerator(req.telegramUser.id))return res.status(403).json({error:'Доступ только для модераторов Guard.'});
  const status=String(req.body?.status||'');
  if(!['resolved','dismissed'].includes(status))return res.status(400).json({error:'Некорректное действие.'});
  const q=await pool.query("UPDATE community_reports SET status=$1 WHERE id=$2 AND status='open' RETURNING id",[status,req.params.id]);
  if(!q.rowCount)return res.status(404).json({error:'Жалоба уже обработана.'});
  res.json({ok:true});
});
app.patch('/api/community/moderation/posts/:id', telegramAuth, async (req,res) => {
  if(!await communityModerator(req.telegramUser.id))return res.status(403).json({error:'Доступ только для модераторов Guard.'});
  const q=await pool.query("UPDATE community_posts SET status='hidden' WHERE id=$1 AND status='visible' RETURNING id,user_id",[req.params.id]);
  if(!q.rowCount)return res.status(404).json({error:'Публикация уже скрыта или не найдена.'});
  await pool.query("INSERT INTO community_warnings(user_id,post_id,reason) VALUES($1,$2,'Нарушение правил, подтвержденное модератором')",[q.rows[0].user_id,q.rows[0].id]);
  const count=await pool.query('SELECT COUNT(*)::int AS count FROM community_warnings WHERE user_id=$1',[q.rows[0].user_id]);
  if(Number(count.rows[0].count)>=3)await pool.query("INSERT INTO community_bans(user_id,reason,banned_by) VALUES($1,'3 предупреждения Guard',$2) ON CONFLICT(user_id) DO NOTHING",[q.rows[0].user_id,req.telegramUser.id]);
  res.json({ok:true,warnings:Number(count.rows[0].count)});
});
app.delete('/api/community/moderation/bans/:userId', telegramAuth, async (req,res) => {
  if(!await communityModerator(req.telegramUser.id))return res.status(403).json({error:'Доступ только для модераторов Guard.'});
  await pool.query('DELETE FROM community_bans WHERE user_id=$1',[req.params.userId]);
  res.json({ok:true});
});

app.get('/api/wheel/asset/:type', (req,res) => {
  const type=String(req.params.type||'');
  const assets={
    stars:`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 160"><defs><linearGradient id="gold" x2=".2" y2="1"><stop stop-color="#fff9b8"/><stop offset=".28" stop-color="#ffe45d"/><stop offset=".62" stop-color="#f8ad16"/><stop offset="1" stop-color="#b96508"/></linearGradient><linearGradient id="edge" x2="0" y2="1"><stop stop-color="#fffbd0"/><stop offset="1" stop-color="#c4770a"/></linearGradient><filter id="shadow" x="-40%" y="-40%" width="180%" height="180%"><feGaussianBlur stdDeviation="5" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter></defs><circle cx="80" cy="80" r="72" fill="#f9bd28" opacity=".12"/><path d="M80 9 97 54 146 57 108 89 121 140 80 111 39 140 52 89 14 57 63 54Z" fill="url(#gold)" stroke="#fff0a0" stroke-width="5" stroke-linejoin="round" filter="url(#shadow)"/><path d="m80 20 13 38 41 2-32 26 11 42-33-24-33 24 11-42-32-26 41-2Z" fill="none" stroke="url(#edge)" stroke-width="2" opacity=".8"/><path d="m80 23 9 31 33 2-26 21 9 33-25-19-25 19 9-33-26-21 33-2Z" fill="#fff7ba" opacity=".18"/></svg>`,
    bear:`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 160"><defs><radialGradient id="fur" cx="35%" cy="25%" r="75%"><stop stop-color="#f8c98a"/><stop offset=".48" stop-color="#bd7540"/><stop offset="1" stop-color="#713b28"/></radialGradient><linearGradient id="ribbon" x2="1" y2="1"><stop stop-color="#fff0a1"/><stop offset=".5" stop-color="#e5a72c"/><stop offset="1" stop-color="#9d5416"/></linearGradient><filter id="drop" x="-40%" y="-40%" width="180%" height="180%"><feGaussianBlur in="SourceAlpha" stdDeviation="4"/><feOffset dy="5"/><feComponentTransfer><feFuncA type="linear" slope=".35"/></feComponentTransfer><feMerge><feMergeNode/><feMergeNode in="SourceGraphic"/></feMerge></filter></defs><ellipse cx="80" cy="142" rx="48" ry="9" fill="#000" opacity=".22"/><g filter="url(#drop)" stroke="#6a3825" stroke-width="3"><circle cx="48" cy="38" r="21" fill="url(#fur)"/><circle cx="112" cy="38" r="21" fill="url(#fur)"/><circle cx="48" cy="38" r="10" fill="#e9b17a" stroke="none"/><circle cx="112" cy="38" r="10" fill="#e9b17a" stroke="none"/><ellipse cx="80" cy="91" rx="49" ry="48" fill="url(#fur)"/><ellipse cx="80" cy="57" rx="42" ry="39" fill="url(#fur)"/><ellipse cx="80" cy="70" rx="25" ry="19" fill="#f2c995" stroke="#9b5a37" stroke-width="2"/><ellipse cx="68" cy="55" rx="4" ry="5" fill="#241812" stroke="none"/><ellipse cx="92" cy="55" rx="4" ry="5" fill="#241812" stroke="none"/><ellipse cx="80" cy="68" rx="6" ry="4" fill="#3c2119" stroke="none"/><path d="M74 77q6 6 12 0" fill="none" stroke="#633321" stroke-width="2.5" stroke-linecap="round"/><ellipse cx="43" cy="100" rx="16" ry="24" fill="url(#fur)"/><ellipse cx="117" cy="100" rx="16" ry="24" fill="url(#fur)"/><ellipse cx="62" cy="127" rx="19" ry="13" fill="#9a5736"/><ellipse cx="98" cy="127" rx="19" ry="13" fill="#9a5736"/></g><path d="M80 91 67 82 67 102 80 112 93 102 93 82Z" fill="url(#ribbon)" stroke="#7a4518" stroke-width="2"/><path d="M80 91c-22-25-37-2-13 8 5 2 10-2 13-8 3 6 8 10 13 8 24-10 9-33-13-8Z" fill="#d93445" stroke="#8f1e2b" stroke-width="2"/><circle cx="80" cy="92" r="6" fill="#ffd76d" stroke="#9c5d1a" stroke-width="2"/></svg>`,
    gift:`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 160"><defs><linearGradient id="box" x2="1" y2="1"><stop stop-color="#ff6868"/><stop offset=".48" stop-color="#d51e39"/><stop offset="1" stop-color="#79152d"/></linearGradient><linearGradient id="gold" x2="0" y2="1"><stop stop-color="#fff2a4"/><stop offset=".5" stop-color="#ffc438"/><stop offset="1" stop-color="#b66a08"/></linearGradient><filter id="shadow" x="-40%" y="-40%" width="180%" height="180%"><feGaussianBlur in="SourceAlpha" stdDeviation="4"/><feOffset dy="5"/><feComponentTransfer><feFuncA type="linear" slope=".35"/></feComponentTransfer><feMerge><feMergeNode/><feMergeNode in="SourceGraphic"/></feMerge></filter></defs><ellipse cx="80" cy="143" rx="52" ry="8" fill="#000" opacity=".25"/><g filter="url(#shadow)" stroke="#7d301d" stroke-width="3" stroke-linejoin="round"><path d="M31 68 80 51 129 68 80 87Z" fill="#ff9a8c"/><path d="M31 68 80 87 80 137 31 115Z" fill="url(#box)"/><path d="M80 87 129 68 129 115 80 137Z" fill="#a91431"/><path d="M69 57 91 57 91 131 69 127Z" fill="url(#gold)" stroke="#a76a16"/><path d="M31 68 80 51 129 68 129 83 80 101 31 83Z" fill="url(#box)"/><path d="M70 58c-29-39-54-8-12 9l22-7c-5-16-1-38 18-35 23 4 9 31-18 35" fill="none" stroke="url(#gold)" stroke-width="10" stroke-linecap="round"/><path d="M80 60c-27-34-47-7-11 7M80 60c28-34 47-7 11 7" fill="none" stroke="#ffe28a" stroke-width="5" stroke-linecap="round"/></g><path d="m43 76 17 7v43l-17-8Z" fill="#fff" opacity=".13"/><path d="m97 92 22-9v25l-22 10Z" fill="#fff" opacity=".1"/></svg>`
  };
  const svg=assets[type];
  if(!svg)return res.status(404).end('Unknown wheel asset');
  res.setHeader('Content-Type','image/svg+xml; charset=utf-8');
  res.setHeader('Cache-Control','public, max-age=86400, stale-while-revalidate=604800');
  res.end(svg);
});
app.get('/api/media/:id', async (req,res) => {
  if(!bot)return res.status(503).end('Telegram bot unavailable');
  const q=await pool.query("SELECT telegram_file_id,media_kind FROM media_imports WHERE id=$1 AND status<>'archived'",[req.params.id]);
  if(!q.rowCount || !q.rows[0].telegram_file_id || !['photo','document'].includes(q.rows[0].media_kind)) return res.status(404).end('Image not found');
  try {
    const file=await bot.api.getFile(q.rows[0].telegram_file_id);
    const tg=await fetch('https://api.telegram.org/file/bot'+BOT_TOKEN+'/'+file.file_path);
    if(!tg.ok)return res.status(502).end('Telegram media unavailable');
    res.setHeader('Content-Type',tg.headers.get('content-type')||'image/jpeg');
    res.setHeader('Cache-Control','public, max-age=3600');
    if(tg.body)require('stream').Readable.fromWeb(tg.body).pipe(res);else res.status(502).end();
  } catch(e){console.error(e);res.status(502).end('Unable to retrieve image');}
});
app.get('/api/music/stream', async (req,res) => {
  if(!bot)return res.status(503).end('Telegram bot unavailable');
  try {
    const q=await pool.query("SELECT telegram_file_id FROM media_imports WHERE id=3523 AND media_kind='audio' AND status<>'archived' LIMIT 1");
    if(!q.rowCount||!q.rows[0].telegram_file_id)return res.status(404).end('Music file not found');
    const file=await bot.api.getFile(q.rows[0].telegram_file_id);
    const headers={};
    if(req.headers.range)headers.Range=req.headers.range;
    const tg=await fetch('https://api.telegram.org/file/bot'+BOT_TOKEN+'/'+file.file_path,{headers});
    if(!tg.ok&&tg.status!==206)return res.status(502).end('Telegram audio unavailable');
    res.status(tg.status);
    res.setHeader('Content-Type',tg.headers.get('content-type')||'audio/mpeg');
    res.setHeader('Accept-Ranges',tg.headers.get('accept-ranges')||'bytes');
    for(const key of ['content-length','content-range']){const value=tg.headers.get(key);if(value)res.setHeader(key,value);}
    res.setHeader('Cache-Control','public, max-age=3600');
    if (tg.body) {
      const { pipeline, Readable } = require('stream');
      const upstream = Readable.fromWeb(tg.body);
      upstream.on('error', error => {
        console.warn('Music upstream stream interrupted:', error.message || error);
      });
      pipeline(upstream, res, error => {
        if (error) {
          console.warn('Music stream pipeline ended:', error.message || error);
          if (!res.headersSent) res.status(502).end('Unable to stream music');
          else if (!res.destroyed) res.destroy();
        }
      });
    } else {
      res.status(502).end('Telegram audio body unavailable');
    }
  } catch(e) {
    console.error('Music stream setup error:', e.message || e);
    if (!res.headersSent) res.status(502).end('Unable to stream music');
    else if (!res.destroyed) res.destroy();
  }
});
app.post('/api/episodes/:id/request', telegramAuth, async (req, res) => {
  if (!bot) return res.status(503).json({ error: 'Бот сейчас недоступен.' });
  const user = req.telegramUser;
  const cfg=await pool.query('SELECT required_channel FROM app_settings WHERE id=1');const requiredChannel=String(cfg.rows[0]?.required_channel||'');if(requiredChannel){try{const m=await bot.api.getChatMember('@'+requiredChannel,user.id);if(!(['creator','administrator','member'].includes(m.status)||(m.status==='restricted'&&m.is_member)))return res.status(403).json({error:'Для получения серий подпишитесь на @'+requiredChannel+'.'});}catch{return res.status(503).json({error:'Не удалось проверить подписку. Попробуйте позже.'});}}
  const episodeId = Number(req.params.id);
  if (!Number.isSafeInteger(episodeId) || episodeId < 1) return res.status(400).json({ error: 'Некорректный номер серии.' });
  await saveUser(user);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [String(user.id) + ':' + episodeId]);
    const found = await client.query(`SELECT e.id,e.title,e.episode_number,e.telegram_file_id,e.source_url,e.message_ttl_minutes,s.title AS series_title
      FROM episodes e JOIN seasons se ON se.id=e.season_id JOIN series s ON s.id=se.series_id
      WHERE e.id=$1 AND e.published=true AND s.slug=ANY($2::text[])`, [episodeId,[...AGE_16_ALLOWED_SLUGS]]);
    if (!found.rowCount) { await client.query('ROLLBACK'); return res.status(404).json({ error: 'Опубликованная серия не найдена.' }); }
    const ep = found.rows[0];
    const ageGate=await client.query('SELECT COALESCE(c.min_age,0) AS min_age FROM episodes e JOIN seasons se ON se.id=e.season_id JOIN series s ON s.id=se.series_id LEFT JOIN catalogs c ON c.id=s.catalog_id WHERE e.id=$1',[episodeId]);
    if(!(await hasCatalogAgeAccess(user.id, ageGate.rows[0]?.min_age))){await client.query('ROLLBACK');return res.status(403).json({error:Number(ageGate.rows[0]?.min_age||0)>=18?'Этот материал недоступен.':'Для просмотра этого сериала необходимо подтвердить возраст 16+.'});}
    const gate=await client.query('SELECT release_at,release_at>NOW() AS locked FROM episodes WHERE id=$1',[episodeId]);
    if(gate.rows[0]?.locked){await client.query('COMMIT');return res.status(423).json({error:'Серия ещё закрыта по таймеру.',release_at:gate.rows[0].release_at});}
    if (!ep.telegram_file_id && ep.source_url) { await client.query('COMMIT'); return res.json({ok:true,external:true,url:ep.source_url,message:'Открываем официальный просмотр на Yupikx.'}); }
    if (!ep.telegram_file_id) { await client.query('ROLLBACK'); return res.status(409).json({ error: 'Для этой серии не привязан Telegram-видеофайл. Администратору нужно добавить видео из Telegram.' }); }
    const deliveryLabel = ep.series_title === 'Твоё имя' ? 'Фильм' : 'Серия ' + ep.episode_number;
    const caption = withAuthorSupport('🦉 ' + ep.series_title + ' · ' + deliveryLabel + '\n' + ep.title);
    const activeDelivery=await client.query('SELECT id FROM episode_deliveries WHERE user_id=$1 AND episode_id=$2 AND deleted_at IS NULL AND delete_at>NOW() ORDER BY created_at DESC LIMIT 1',[user.id,episodeId]);
    if(activeDelivery.rowCount){await client.query('COMMIT');return res.json({ok:true,already_sent:true,message:'Эта серия уже отправлена. Проверьте чат с Yupikx.'});}
    const sent = await bot.api.sendVideo(user.id, ep.telegram_file_id, {
      caption,
      protect_content: true,
      supports_streaming: true,
      reply_markup: await buildEpisodeKeyboard(episodeId)
    });
    const ttl=Math.max(1,Math.min(1440,Number(ep.message_ttl_minutes)||30));
    await client.query("INSERT INTO episode_deliveries(user_id,episode_id,chat_id,message_id,delete_at) VALUES($1,$2,$3,$4,NOW()+($5 * INTERVAL '1 minute'))",[user.id,episodeId,user.id,sent.message_id,ttl]);
    const seriesId=await client.query('SELECT series_id FROM seasons WHERE id=(SELECT season_id FROM episodes WHERE id=$1)',[episodeId]);
    if(seriesId.rowCount)await client.query('INSERT INTO watch_progress(user_id,series_id,episode_id,last_requested_at,updated_at) VALUES($1,$2,$3,NOW(),NOW()) ON CONFLICT(user_id,episode_id) DO UPDATE SET last_requested_at=NOW(),updated_at=NOW()',[user.id,seriesId.rows[0].series_id,episodeId]);
    await client.query('COMMIT');
    return res.json({ ok: true, already_sent: false, message: 'Видео отправлено в чат с Yupikx.' });
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    console.error('One-time episode delivery error:', e);
    return res.status(502).json({ error: 'Не удалось отправить видео. Сначала откройте бота Yupikx и нажмите /start.' });
  } finally { client.release(); }
});
app.post('/api/episodes/:id/playback', async (req,res) => {
  const mobileApp=req.headers['x-yupikx-mobile-app']==='1';
  const user=verifyTelegramInitData(req.headers['x-telegram-init-data'])||(mobileApp?{id:-1}:null);
  if(!user?.id)return res.status(401).json({error:'Откройте Yupikx через приложение или Telegram.'});
  const episodeId=Number(req.params.id);
  if(!Number.isSafeInteger(episodeId)||episodeId<1)return res.status(400).json({error:'Некорректный номер серии.'});
  try{
    const cfg=await pool.query('SELECT required_channel FROM app_settings WHERE id=1');
    const channel=String(cfg.rows[0]?.required_channel||'');
    if(channel&&!mobileApp){
      try{
        const member=await bot.api.getChatMember('@'+channel,user.id);
        if(!(['creator','administrator','member'].includes(member.status)||(member.status==='restricted'&&member.is_member)))return res.status(403).json({error:'Для просмотра подпишитесь на @'+channel+'.'});
      }catch{return res.status(503).json({error:'Не удалось проверить подписку. Попробуйте позже.'});}
    }
    const q=await pool.query(`SELECT e.id,e.telegram_file_id,e.source_url,e.source_key,e.release_at,
      COALESCE(c.min_age,0) AS min_age
      FROM episodes e JOIN seasons se ON se.id=e.season_id JOIN series s ON s.id=se.series_id
      LEFT JOIN catalogs c ON c.id=s.catalog_id
      WHERE e.id=$1 AND e.published=true AND s.slug=ANY($2::text[])`,[episodeId,[...AGE_16_ALLOWED_SLUGS]]);
    if(!q.rowCount)return res.status(404).json({error:'Опубликованная серия не найдена.'});
    const ep=q.rows[0];
    if(!(await hasCatalogAgeAccess(user.id,ep.min_age)))return res.status(403).json({error:Number(ep.min_age||0)>=18?'Этот материал недоступен.':'Для просмотра необходимо подтвердить возраст 16+.'});
    if(ep.release_at&&new Date(ep.release_at)>new Date())return res.status(423).json({error:'Серия ещё закрыта по таймеру.'});
    if(!ep.telegram_file_id&&!ep.source_url&&!ep.source_key)return res.status(409).json({error:'Для этой серии пока нет источника видео.'});
    const exp=Math.floor(Date.now()/1000)+(mobileApp?172800:21600);
    const payload=user.id+'.'+episodeId+'.'+exp;
    const signature=crypto.createHmac('sha256',BOT_TOKEN).update(payload).digest('hex');
    const progress=mobileApp?{rows:[]} : await pool.query('SELECT position_seconds,duration_seconds,completed FROM watch_progress WHERE user_id=$1 AND episode_id=$2',[user.id,episodeId]);
    if(!mobileApp)await saveUser(user);
    return res.json({ok:true,stream_url:'/api/episodes/'+episodeId+'/stream?token='+encodeURIComponent(payload+'.'+signature),progress:progress.rows[0]||{position_seconds:0,duration_seconds:0,completed:false}});
  }catch(e){console.error('Episode playback setup failed:',e);return res.status(500).json({error:'Не удалось подготовить видеоплеер.'});}
});
app.get('/api/episodes/:id/stream', async (req, res) => {
  const streamStartedAt = Date.now();
  console.log('Video stream request:', { episodeId: String(req.params.id), hasRange: !!req.headers.range, hasToken: !!req.query.token });
  res.on('finish', () => console.log('Video stream response:', { episodeId: String(req.params.id), status: res.statusCode, bytes: res.getHeader('Content-Length') || null, elapsedMs: Date.now() - streamStartedAt }));
  res.on('close', () => { if (!res.writableEnded) console.warn('Video stream client closed early:', { episodeId: String(req.params.id), status: res.statusCode, elapsedMs: Date.now() - streamStartedAt }); });
  let streamUser=verifyTelegramInitData(req.headers['x-telegram-init-data']);
  if(!streamUser?.id&&req.query.token){
    const parts=String(req.query.token).split('.');
    if(parts.length===4){
      const [userId,episodeId,expires,signature]=parts;
      const payload=userId+'.'+episodeId+'.'+expires;
      const expected=crypto.createHmac('sha256',BOT_TOKEN).update(payload).digest('hex');
      const a=Buffer.from(expected,'hex'),b=Buffer.from(signature,'hex');
      if(/^-?\d+$/.test(userId)&&Number(episodeId)===Number(req.params.id)&&Number(expires)>=Math.floor(Date.now()/1000)&&a.length===b.length&&crypto.timingSafeEqual(a,b))streamUser={id:Number(userId)};
    }
  }
  const q = await pool.query(`SELECT e.telegram_file_id,e.source_url,e.source_key,e.release_at,COALESCE(c.min_age,0) AS min_age,mi.source_chat AS mt_source_chat,mi.source_message_id AS mt_source_message_id,mi.file_size AS mt_file_size,mi.media_kind AS mt_media_kind,mi.caption AS mt_caption,mi.created_at AS mt_created_at FROM episodes e JOIN seasons se ON se.id=e.season_id JOIN series s ON s.id=se.series_id LEFT JOIN catalogs c ON c.id=s.catalog_id LEFT JOIN media_imports mi ON e.source_key='media_import:'||mi.id::text WHERE e.id=$1 AND e.published=true`, [req.params.id]);  if (!q.rowCount) { console.warn('Video stream episode lookup missed:', { episodeId: String(req.params.id) }); return res.status(404).end('Not found'); }
  if(!streamUser?.id) { console.warn('Video stream auth rejected:', { episodeId: String(req.params.id) }); return res.status(401).end('Open Yupikx inside Telegram.'); }
  if (!(await hasCatalogAgeAccess(streamUser.id,q.rows[0].min_age))) return res.status(403).end('Нет доступа к этому материалу.');
  if(q.rows[0].release_at&&new Date(q.rows[0].release_at)>new Date())return res.status(423).end('Episode is not released yet.');
  const row = q.rows[0];
  if (row.source_key && !String(row.source_key).startsWith('media_import:') && b2 && B2_BUCKET) {
    try {
      if (B2_PUBLIC_BASE_URL) return res.redirect(302, B2_PUBLIC_BASE_URL + '/' + row.source_key.split('/').map(encodeURIComponent).join('/'));
      const url = await getSignedUrl(b2, new GetObjectCommand({ Bucket: B2_BUCKET, Key: row.source_key }), { expiresIn: 3600 });
      return res.redirect(302, url);
    } catch (e) { console.error('B2 playback signing error:', e); return res.status(502).end('B2 playback unavailable'); }
  }
  if (row.source_url) return res.redirect(row.source_url);
  // Preferred path: MTProto reads the original channel message and streams only requested byte ranges.
  if (row.mt_source_chat && row.mt_source_message_id) {
    if (!MT_SESSION_STRING) return res.status(503).end('MTProto session is not configured.');
    try {
      const client = await getMtprotoClient();
      if (!client) throw new Error('MTProto credentials/session are not configured.');
      console.log('Video MTProto lookup started:', { episodeId: String(req.params.id), peerConfigured: !!row.mt_source_chat, messageId: String(row.mt_source_message_id) });
      const me = await client.getMe();
      const configuredAdmins = String(process.env.ADMIN_IDS || '').split(/[\\s,;]+/).filter(Boolean);
      console.log('Video MTProto account check:', { isAdminAccount: configuredAdmins.includes(String(me?.id)), isBotAccount: !!me?.bot });
      const peer = await client.getEntity(row.mt_source_chat);
      console.log('Video MTProto peer resolved:', { peerClass: peer?.className || peer?.constructor?.name || null, peerId: String(peer?.id || ''), peerUsername: peer?.username || null });
      let message = mtprotoMessageCache.get(String(req.params.id)) || null;
      if (!message) {
        const messages = await client.getMessages(peer, { ids: [Number(row.mt_source_message_id)] });
        message = messages?.find(item => item?.media) || null;
        console.log('Video MTProto direct lookup:', { episodeId: String(req.params.id), returned: messages?.length || 0, found: !!message, returnedIds: (messages || []).map(item => String(item?.id || '')) });
      }
      // Bot API message IDs are not the same ID space as the admin account's
      // MTProto dialog. Recover the original message by exact file size and
      // upload timestamp, paging backwards through the dialog history.
      if (!message) {
        const expectedSize = Number(row.mt_file_size || 0);
        const targetTime = row.mt_created_at ? Math.floor(new Date(row.mt_created_at).getTime() / 1000) : 0;
        let offsetId = 0;
        let scanned = 0;
        let pages = 0;
        let oldestDate = null;
        let lastPageOldestId = null;
        const maxPages = 120;
        while (pages < maxPages) {
          const page = await client.getMessages(peer, { limit: 100, ...(offsetId ? { offsetId } : {}) });
          pages += 1;
          if (!page?.length) break;
          scanned += page.length;
          const candidates = page.filter(item => {
            const doc = item?.document || item?.media?.document;
            return !!item?.media && !!doc && Number(doc.size || 0) === expectedSize;
          });
          if (candidates.length) {
            const ranked = candidates.map(item => ({
              item,
              date: Number(item?.date || 0),
              delta: targetTime && item?.date ? Math.abs(Number(item.date) - targetTime) : 0
            })).sort((a, b) => a.delta - b.delta);
            message = ranked[0].item;
            console.log('Video MTProto history match:', {
              episodeId: String(req.params.id),
              messageId: String(message?.id || ''),
              fileSize: expectedSize,
              messageDate: message?.date ? new Date(Number(message.date) * 1000).toISOString() : null,
              targetDate: targetTime ? new Date(targetTime * 1000).toISOString() : null,
              pages,
              scanned
            });
            break;
          }
          const oldest = page[page.length - 1];
          const oldestId = Number(oldest?.id || 0);
          oldestDate = Number(oldest?.date || 0) || oldestDate;
          if (!oldestId || oldestId === lastPageOldestId || page.length < 100) break;
          lastPageOldestId = oldestId;
          offsetId = oldestId;
          // The import timestamp is captured as soon as the bot receives the
          // upload. A six-hour margin tolerates processing delays/timezones.
          if (targetTime && oldestDate && oldestDate < targetTime - 6 * 60 * 60) break;
        }
        console.log('Video MTProto history search:', {
          episodeId: String(req.params.id),
          expectedSize,
          targetDate: targetTime ? new Date(targetTime * 1000).toISOString() : null,
          pages,
          scanned,
          oldestDate: oldestDate ? new Date(oldestDate * 1000).toISOString() : null,
          matchFound: !!message
        });
      }
      if (message?.media) {
        mtprotoMessageCache.set(String(req.params.id), message);
        if (mtprotoMessageCache.size > 250) mtprotoMessageCache.delete(mtprotoMessageCache.keys().next().value);
      }
      if (!message?.media) return res.status(404).end('Telegram account cannot see the original video message in this bot chat.');
      const document = message.document || message.media?.document || null;
      const total = Number(document?.size || row.mt_file_size || 0);
      if (!total) return res.status(502).end('Telegram media size is unavailable.');
      let start = 0, end = total - 1, status = 200;
      const range = req.headers.range;
      if (range) {
        const match = /^bytes=(\d*)-(\d*)$/.exec(String(range).trim());
        if (!match || (!match[1] && !match[2])) {
          res.setHeader('Content-Range', `bytes */${total}`);
          return res.status(416).end();
        }
        if (!match[1]) {
          const suffix = Number(match[2]);
          if (!Number.isSafeInteger(suffix) || suffix <= 0) return res.status(416).end();
          start = Math.max(0, total - suffix);
        } else {
          start = Number(match[1]);
          if (match[2]) end = Number(match[2]);
        }
        if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || start >= total || end < start) {
          res.setHeader('Content-Range', `bytes */${total}`);
          return res.status(416).end();
        }
        end = Math.min(end, total - 1);
        status = 206;
      }
      const length = end - start + 1;
      res.status(status);
      res.setHeader('Content-Type', document?.mimeType || (row.mt_media_kind === 'video' ? 'video/mp4' : 'application/octet-stream'));
      res.setHeader('Accept-Ranges', 'bytes');
      res.setHeader('Cache-Control', 'private, no-store');
      res.setHeader('Content-Length', String(length));
      if (status === 206) res.setHeader('Content-Range', `bytes ${start}-${end}/${total}`);
      // Do not pass an AbortSignal into teleproto iterDownload: cancelling a browser
      // Range request can otherwise surface as an unhandled Undici stream error and
      // terminate the Render process. Finish the current bounded range safely.
      let sent = 0;
      console.log('Video MTProto range started:', { episodeId: String(req.params.id), start, end, total, length });
      const download = client.iterDownload(message, { offset: start, limit: length, requestSize: 128 * 1024 });
      for await (const chunk of download) {
        if (res.destroyed || res.writableEnded) return;
        const remaining = length - sent;
        const part = chunk.length > remaining ? chunk.subarray(0, remaining) : chunk;
        if (!part.length) break;
        sent += part.length;
        if (!res.write(part)) {
          await new Promise((resolve, reject) => {
            const onDrain = () => { cleanup(); resolve(); };
            const onClose = () => { cleanup(); resolve(); };
            const onError = error => { cleanup(); reject(error); };
            const cleanup = () => {
              res.off('drain', onDrain);
              res.off('close', onClose);
              res.off('error', onError);
            };
            res.once('drain', onDrain);
            res.once('close', onClose);
            res.once('error', onError);
          });
          if (res.destroyed || res.writableEnded) return;
        }
        if (sent >= length) break;
      }
      if (res.destroyed || res.writableEnded) return;
      if (sent !== length) {
        console.error('MTProto range incomplete:', { expected: length, sent, start, end });
        return res.destroy(new Error('MTProto range ended before all requested bytes arrived.'));
      }
      console.log('Video MTProto range completed:', { episodeId: String(req.params.id), sent, expected: length });
      res.end();
      return;
    } catch (e) {
      console.error('MTProto video playback error:', { episodeId: String(req.params.id), name: e?.name, code: e?.code, message: e?.message || String(e), stack: e?.stack });
      if (!res.headersSent) return res.status(502).end('MTProto media unavailable');
      return res.destroy();
    }
  }
  if (!row.telegram_file_id || !bot) return res.status(404).end('Media source unavailable');
  try {
    const file = await bot.api.getFile(row.telegram_file_id);
    const range = req.headers.range;
    const tg = await fetch(`https://api.telegram.org/file/bot${BOT_TOKEN}/${file.file_path}`, { headers: range ? { Range: range } : {} });
    if (!tg.ok && tg.status !== 206) return res.status(502).end('Telegram media unavailable');
    res.status(tg.status);
    res.setHeader('Content-Type', tg.headers.get('content-type') || 'video/mp4');
    res.setHeader('Cache-Control', 'private, max-age=1800');
    res.setHeader('Accept-Ranges', tg.headers.get('accept-ranges') || 'bytes');
    for (const h of ['content-length','content-range']) { const value = tg.headers.get(h); if (value) res.setHeader(h, value); }
    if (tg.body) {
      const { pipeline } = require('stream');
      pipeline(require('stream').Readable.fromWeb(tg.body), res, error => {
        if (error) {
          console.error('Telegram HTTP stream pipeline failed:', error.message || error);
          if (!res.headersSent) res.status(502).end('Telegram stream interrupted');
          else if (!res.destroyed) res.destroy(error);
        }
      });
    } else res.status(502).end();
  } catch (e) { console.error('Telegram video playback error:', e); res.status(502).end('Unable to retrieve media'); }
});
app.post('/api/favorites/:seriesId', telegramAuth, async (req, res) => {
  const u = req.telegramUser; await saveUser(u);
  const id = Number(req.params.seriesId);
  const allowed = await pool.query('SELECT COALESCE(c.min_age,0) AS min_age FROM series s LEFT JOIN catalogs c ON c.id=s.catalog_id WHERE s.id=$1 AND s.slug=ANY($2::text[])',[id,[...AGE_16_ALLOWED_SLUGS]]);
  if(!allowed.rowCount)return res.status(403).json({error:'Этот материал недоступен.'});
  if(!(await hasCatalogAgeAccess(u.id, allowed.rows[0].min_age)))return res.status(403).json({error:Number(allowed.rows[0].min_age||0)>=18?'Этот материал недоступен.':'Для избранного этого материала необходимо подтвердить возраст 16+.'});
  const exists = await pool.query('SELECT 1 FROM favorites WHERE user_id=$1 AND series_id=$2', [u.id, id]);
  if (exists.rowCount) await pool.query('DELETE FROM favorites WHERE user_id=$1 AND series_id=$2', [u.id, id]);
  else await pool.query('INSERT INTO favorites(user_id,series_id) VALUES($1,$2) ON CONFLICT DO NOTHING', [u.id, id]);
  res.json({ favorite: !exists.rowCount });
});

const WHEEL_PRIZES = [
 {key:'stars_100',label:'100 Telegram Stars',odds:1.00,reward:true},
 {key:'bear_15',label:'Мишка · 15 Stars',odds:3.00,reward:true},
 {key:'wallet',label:'Открытие кошелька',odds:8.00,reward:true},
 {key:'gift_50',label:'Подарок · 50 Stars',odds:2.00,reward:true},
 {key:'channel_post_30m',label:'Рекламный пост в ТГК · 30 минут',odds:15.00,reward:true},
 {key:'nothing_1',label:'Ничего',odds:23.67,reward:false},
 {key:'nothing_2',label:'Ничего',odds:23.67,reward:false},
 {key:'nothing_3',label:'Ничего',odds:23.66,reward:false}
];
function pickWheelPrize(){const roll=crypto.randomInt(10000)/100;let edge=0;for(const prize of WHEEL_PRIZES){edge+=prize.odds;if(roll<edge)return prize;}return WHEEL_PRIZES[6];}
async function wheelState(userId){
 const q=await pool.query(`SELECT
 (SELECT MAX(created_at) FROM wheel_spins WHERE user_id=$1 AND source_type='cooldown') AS last_free_spin,
 (SELECT COUNT(*)::int FROM user_referrals r WHERE r.referrer_id=$1 AND NOT EXISTS(SELECT 1 FROM wheel_spins w WHERE w.referral_id=r.referred_id)) AS bonus_spins,
 (SELECT COUNT(*)::int FROM user_referrals WHERE referrer_id=$1) AS total_referrals,
 (SELECT COALESCE(SUM(spins_remaining),0)::int FROM wheel_promo_redemptions WHERE user_id=$1) AS promo_spins`,[userId]);
 const event=await pool.query('SELECT expires_at,expires_at>NOW() AS active FROM wheel_event_settings WHERE id=1');
 const row=q.rows[0]||{},last=row.last_free_spin?new Date(row.last_free_spin):null,next=last?new Date(last.getTime()+12*60*60*1000):null,eventRow=event.rows[0];
 return {prizes:WHEEL_PRIZES,free_ready:!next||next<=new Date(),next_free_at:next?.toISOString()||null,bonus_spins:Number(row.bonus_spins||0),promo_spins:Number(row.promo_spins||0),total_referrals:Number(row.total_referrals||0),event_active:!!eventRow?.active,event_ends_at:eventRow?.expires_at||null};
}
app.get('/api/wheel/state',telegramAuth,async(req,res)=>{
 try{await saveUser(req.telegramUser);const state=await wheelState(req.telegramUser.id);res.setHeader('Cache-Control','no-store');res.json({...state,referral_link:'https://t.me/'+(bot?.botInfo?.username||'YupikxLibary_bot')+'?start=ref_'+req.telegramUser.id});}
 catch(error){console.error('Wheel state failed:',error);res.status(503).json({error:'Новогодний барабан временно недоступен.'});}
});
app.post('/api/wheel/spin',telegramAuth,async(req,res)=>{
 const userId=req.telegramUser.id,client=await pool.connect();
 try{
  const event=await pool.query('SELECT expires_at>NOW() AS active FROM wheel_event_settings WHERE id=1');
  if(!event.rows[0]?.active)return res.status(410).json({error:'Новогоднее событие Yupikx завершилось.'});
  await saveUser(req.telegramUser);await client.query('BEGIN');await client.query('SELECT telegram_id FROM users WHERE telegram_id=$1 FOR UPDATE',[userId]);
  const promo=await client.query("SELECT id FROM wheel_promo_redemptions WHERE user_id=$1 AND spins_remaining>0 ORDER BY redeemed_at,id LIMIT 1 FOR UPDATE",[userId]);
  const last=await client.query("SELECT created_at FROM wheel_spins WHERE user_id=$1 AND source_type='cooldown' ORDER BY created_at DESC LIMIT 1",[userId]);
  const next=last.rowCount?new Date(new Date(last.rows[0].created_at).getTime()+12*60*60*1000):null;
  let sourceType='cooldown',referralId=null,promoRedemptionId=null;
  if(promo.rowCount){sourceType='promo';promoRedemptionId=promo.rows[0].id;}
  else if(next&&next>new Date()){
   const referral=await client.query(`SELECT r.referred_id FROM user_referrals r WHERE r.referrer_id=$1 AND NOT EXISTS(SELECT 1 FROM wheel_spins w WHERE w.referral_id=r.referred_id) ORDER BY r.created_at ASC LIMIT 1 FOR UPDATE OF r`,[userId]);
   if(!referral.rowCount){await client.query('ROLLBACK');return res.status(429).json({error:'Следующая бесплатная прокрутка будет доступна позже. Активируйте промокод или пригласите друга.',next_free_at:next.toISOString()});}
   sourceType='referral';referralId=referral.rows[0].referred_id;
  }
  const prize=pickWheelPrize(),rewardStatus=prize.reward?'pending':'none';
  const inserted=await client.query(`INSERT INTO wheel_spins(user_id,source_type,referral_id,prize_key,odds_percent,reward_status) VALUES($1,$2,$3,$4,$5,$6) RETURNING id,created_at`,[userId,sourceType,referralId,prize.key,prize.odds,rewardStatus]);
  if(promoRedemptionId)await client.query('UPDATE wheel_promo_redemptions SET spins_remaining=GREATEST(0,spins_remaining-1) WHERE id=$1',[promoRedemptionId]);
  await client.query('COMMIT');
  if(prize.reward && bot && ADMIN_IDS.size){
   const userLabel='Telegram ID: '+userId+(req.telegramUser.username?' · @'+req.telegramUser.username:'');
   for(const adminId of ADMIN_IDS){try{await bot.api.sendMessage(adminId,'🎄 <b>Новогодний барабан Yupikx</b>\n\nПользователь выиграл: <b>'+prize.label+'</b>\n'+userLabel+'\nПрокрутка #'+inserted.rows[0].id+'\nНужно проверить и выдать приз.',{parse_mode:'HTML'});}catch(error){console.warn('Wheel admin notification failed:',adminId,error.description||error.message);}}
  }
  const state=await wheelState(userId);
  res.json({ok:true,spin_id:inserted.rows[0].id,created_at:inserted.rows[0].created_at,source:sourceType,prize,reward_status:rewardStatus,state});
 }catch(error){await client.query('ROLLBACK').catch(()=>{});console.error('Wheel spin failed:',error);res.status(503).json({error:'Не удалось прокрутить барабан. Попробуйте ещё раз.'});}
 finally{client.release();}
});
app.post('/api/wheel/promo/redeem',telegramAuth,async(req,res)=>{
 const code=String(req.body?.code||'').trim().toUpperCase().replace(/[^A-Z0-9_-]/g,'').slice(0,32);
 if(!code)return res.status(400).json({error:'Введите промокод.'});
 const client=await pool.connect();
 try{
  await saveUser(req.telegramUser);await client.query('BEGIN');
  const q=await client.query("SELECT * FROM wheel_promo_codes WHERE code=$1 AND active=TRUE AND (expires_at IS NULL OR expires_at>NOW()) FOR UPDATE",[code]);
  if(!q.rowCount){await client.query('ROLLBACK');return res.status(404).json({error:'Промокод не найден, отключён или уже истёк.'});}
  const p=q.rows[0];
  const used=await client.query('SELECT 1 FROM wheel_promo_redemptions WHERE code_id=$1 AND user_id=$2',[p.id,req.telegramUser.id]);
  if(used.rowCount){await client.query('ROLLBACK');return res.status(409).json({error:'Ты уже активировал этот промокод.'});}
  if(p.max_uses!==null){const count=await client.query('SELECT COUNT(*)::int AS n FROM wheel_promo_redemptions WHERE code_id=$1',[p.id]);if(count.rows[0].n>=p.max_uses){await client.query('ROLLBACK');return res.status(410).json({error:'Лимит активаций этого промокода исчерпан.'});}}
  await client.query('INSERT INTO wheel_promo_redemptions(code_id,user_id,spins_total,spins_remaining) VALUES($1,$2,$3,$3)',[p.id,req.telegramUser.id,p.spins]);
  await client.query('COMMIT');
  const state=await wheelState(req.telegramUser.id);
  res.json({ok:true,spins:p.spins,state,message:'Промокод активирован! Добавлено прокруток: '+p.spins+'.'});
 }catch(error){await client.query('ROLLBACK').catch(()=>{});console.error('Wheel promo redeem failed:',error);res.status(503).json({error:'Не удалось активировать промокод.'});}
 finally{client.release();}
});
app.get('/api/wheel/promos/admin',adminAuth,async(_req,res)=>{
 const q=await pool.query('SELECT p.id,p.code,p.spins,p.active,p.max_uses,p.expires_at,p.created_at,COUNT(r.id)::int AS redeemed FROM wheel_promo_codes p LEFT JOIN wheel_promo_redemptions r ON r.code_id=p.id GROUP BY p.id ORDER BY p.created_at DESC');
 res.json({promos:q.rows});
});
app.post('/api/wheel/promos/admin',adminAuth,async(req,res)=>{
 const code=String(req.body?.code||'').trim().toUpperCase().replace(/[^A-Z0-9_-]/g,'').slice(0,32);
 const spins=Math.max(1,Math.min(1000,Number.parseInt(req.body?.spins,10)||1));
 const maxUses=req.body?.max_uses===''||req.body?.max_uses==null?null:Math.max(1,Math.min(100000,Number.parseInt(req.body.max_uses,10)||1));
 if(!/^[A-Z0-9_-]{4,32}$/.test(code))return res.status(400).json({error:'Код: 4–32 символа, латиница и цифры.'});
 try{const q=await pool.query('INSERT INTO wheel_promo_codes(code,spins,max_uses,created_by) VALUES($1,$2,$3,$4) RETURNING id,code,spins,active,max_uses,expires_at,created_at',[code,spins,maxUses,req.telegramUser.id]);res.status(201).json({promo:q.rows[0]});}
 catch(error){if(error.code==='23505')return res.status(409).json({error:'Такой промокод уже существует.'});console.error('Create wheel promo failed:',error);res.status(503).json({error:'Не удалось создать промокод.'});}
});
app.patch('/api/wheel/promos/admin/:id',adminAuth,async(req,res)=>{
 const id=Number(req.params.id);if(!Number.isSafeInteger(id)||id<1)return res.status(400).json({error:'Некорректный ID.'});
 const active=!!req.body?.active;const q=await pool.query('UPDATE wheel_promo_codes SET active=$2 WHERE id=$1 RETURNING id,code,spins,active,max_uses,expires_at,created_at',[id,active]);
 if(!q.rowCount)return res.status(404).json({error:'Промокод не найден.'});res.json({promo:q.rows[0]});
});
app.post('/api/wheel/claim/:id',telegramAuth,async(req,res)=>{
 try{
  const spinId=Number(req.params.id);
  if(!Number.isSafeInteger(spinId)||spinId<1)return res.status(400).json({error:'Некорректный номер выигрыша.'});
  const q=await pool.query(`SELECT w.id,w.prize_key,w.reward_status,
   (SELECT COUNT(*)::int FROM user_referrals r WHERE r.referrer_id=w.user_id) AS total_referrals
   FROM wheel_spins w WHERE w.id=$1 AND w.user_id=$2`,[spinId,req.telegramUser.id]);
  if(!q.rowCount)return res.status(404).json({error:'Выигрыш не найден.'});
  const spin=q.rows[0];
  if(spin.reward_status==='none')return res.status(409).json({error:'Эта прокрутка без приза.'});
  if(Number(spin.total_referrals)<3)return res.status(403).json({error:'Чтобы забрать приз, пригласи ещё '+(3-Number(spin.total_referrals))+' человек по своей ссылке. Засчитываются только новые пользователи, впервые запустившие бота.' ,total_referrals:Number(spin.total_referrals),required_referrals:3});
  res.json({ok:true,eligible:true,total_referrals:Number(spin.total_referrals),required_referrals:3,admin_url:'https://t.me/Rost1ksOfficial'});
 }catch(error){console.error('Wheel claim check failed:',error);res.status(503).json({error:'Не удалось проверить условие получения приза.'});}
});
app.get('/api/wheel/history',telegramAuth,async(req,res)=>{
 try{const q=await pool.query('SELECT id,prize_key,odds_percent,reward_status,created_at FROM wheel_spins WHERE user_id=$1 ORDER BY created_at DESC LIMIT 20',[req.telegramUser.id]);res.json({spins:q.rows});}
 catch(error){console.error('Wheel history failed:',error);res.status(503).json({error:'История пока недоступна.'});}
});

app.get('/api/favorites', telegramAuth, async (req, res) => {
  await saveUser(req.telegramUser);
  const age16Allowed=await hasAge16Access(req.telegramUser.id);
  const q = await pool.query(`SELECT s.* FROM favorites f JOIN series s ON s.id=f.series_id LEFT JOIN catalogs c ON c.id=s.catalog_id WHERE f.user_id=$1 AND s.slug=ANY($2::text[]) AND (COALESCE(c.min_age,0)<16 OR (COALESCE(c.min_age,0)<18 AND $3::boolean)) ORDER BY f.created_at DESC`, [req.telegramUser.id,[...AGE_16_ALLOWED_SLUGS],age16Allowed]);
  res.json({ series: q.rows });
});

app.post('/api/progress/:episodeId', telegramAuth, async (req,res) => {
  const episodeId=Number(req.params.episodeId), position=Math.max(0,Math.floor(Number(req.body?.position_seconds)||0)), duration=Math.max(0,Math.floor(Number(req.body?.duration_seconds)||0));
  if(!Number.isSafeInteger(episodeId)||episodeId<1)return res.status(400).json({error:'Некорректная серия.'});
  if(position>86400||duration>86400)return res.status(400).json({error:'Некорректная позиция воспроизведения.'});
  const q=await pool.query(`SELECT e.id,se.series_id,COALESCE(c.min_age,0) AS min_age
    FROM episodes e JOIN seasons se ON se.id=e.season_id JOIN series s ON s.id=se.series_id
    LEFT JOIN catalogs c ON c.id=s.catalog_id
    WHERE e.id=$1 AND e.published=true AND s.slug=ANY($2::text[])`,[episodeId,[...AGE_16_ALLOWED_SLUGS]]);
  if(!q.rowCount)return res.status(404).json({error:'Серия не найдена.'});
  if(!(await hasCatalogAgeAccess(req.telegramUser.id,q.rows[0].min_age)))return res.status(403).json({error:'Нет доступа к этой серии.'});
  const completed=duration>0&&position>=Math.max(0,duration-15);
  await pool.query(`INSERT INTO watch_progress(user_id,series_id,episode_id,position_seconds,duration_seconds,completed,last_requested_at,updated_at)
    VALUES($1,$2,$3,$4,$5,$6,NOW(),NOW())
    ON CONFLICT(user_id,episode_id) DO UPDATE SET position_seconds=EXCLUDED.position_seconds,duration_seconds=EXCLUDED.duration_seconds,completed=EXCLUDED.completed,updated_at=NOW()`,
    [req.telegramUser.id,q.rows[0].series_id,episodeId,position,duration,completed]);
  res.json({ok:true,completed});
});
app.get('/api/progress', telegramAuth, async (req,res) => {
  const q=await pool.query(`SELECT wp.series_id,wp.episode_id,wp.position_seconds,wp.duration_seconds,wp.completed,wp.last_requested_at,wp.updated_at,
    s.title AS series_title,s.slug,s.poster_url,e.title AS episode_title,e.episode_number,se.season_number
    FROM watch_progress wp JOIN series s ON s.id=wp.series_id JOIN episodes e ON e.id=wp.episode_id
    JOIN seasons se ON se.id=e.season_id WHERE wp.user_id=$1 AND s.slug=ANY($2::text[])
    ORDER BY wp.updated_at DESC LIMIT 20`,[req.telegramUser.id,[...AGE_16_ALLOWED_SLUGS]]);
  res.json({progress:q.rows});
});
app.get('/api/guest/requests', async (_req,res) => {
  const q=await pool.query(`SELECT r.id,r.title,r.details,r.status,r.created_at,
    COUNT(v.user_id)::int AS votes
    FROM content_requests r LEFT JOIN request_votes v ON v.request_id=r.id
    GROUP BY r.id ORDER BY CASE r.status WHEN 'open' THEN 0 ELSE 1 END,r.created_at DESC LIMIT 60`);
  res.json({requests:q.rows.map(r=>({...r,voted:false})),guest:true});
});
app.get('/api/requests', telegramAuth, async (req,res) => {
  const q=await pool.query(`SELECT r.id,r.title,r.details,r.status,r.created_at,
    COUNT(v.user_id)::int AS votes,COALESCE(BOOL_OR(v.user_id=$1),false) AS voted
    FROM content_requests r LEFT JOIN request_votes v ON v.request_id=r.id
    GROUP BY r.id ORDER BY CASE r.status WHEN 'open' THEN 0 ELSE 1 END,r.created_at DESC LIMIT 60`,[req.telegramUser.id]);
  res.json({requests:q.rows});
});
app.post('/api/requests', telegramAuth, async (req,res) => {
  const title=String(req.body?.title||'').trim().slice(0,120);
  const details=String(req.body?.details||'').trim().slice(0,500);
  if(title.length<3)return res.status(400).json({error:'Название должно содержать минимум 3 символа.'});
  await saveUser(req.telegramUser);
  const q=await pool.query('INSERT INTO content_requests(user_id,title,details) VALUES($1,$2,$3) RETURNING id,title,details,status,created_at',[req.telegramUser.id,title,details]);
  res.status(201).json({request:{...q.rows[0],votes:0,voted:false}});
});
app.post('/api/requests/:id/vote', telegramAuth, async (req,res) => {
  const id=Number(req.params.id);
  if(!Number.isSafeInteger(id)||id<1)return res.status(400).json({error:'Некорректная заявка.'});
  const exists=await pool.query("SELECT 1 FROM content_requests WHERE id=$1 AND status='open'",[id]);
  if(!exists.rowCount)return res.status(404).json({error:'Заявка больше не принимает голоса.'});
  const old=await pool.query('DELETE FROM request_votes WHERE request_id=$1 AND user_id=$2 RETURNING user_id',[id,req.telegramUser.id]);
  const voted=!old.rowCount;
  if(voted)await pool.query('INSERT INTO request_votes(request_id,user_id) VALUES($1,$2) ON CONFLICT DO NOTHING',[id,req.telegramUser.id]);
  const count=await pool.query('SELECT COUNT(*)::int AS votes FROM request_votes WHERE request_id=$1',[id]);
  res.json({voted,votes:count.rows[0].votes});
});
app.get('/api/series/:id/notifications', telegramAuth, async (req,res) => {
  const id=Number(req.params.id);
  const q=await pool.query('SELECT 1 FROM series WHERE id=$1 AND slug=ANY($2::text[])',[id,[...AGE_16_ALLOWED_SLUGS]]);
  if(!q.rowCount)return res.status(404).json({error:'Карточка не найдена.'});
  const sub=await pool.query('SELECT 1 FROM series_subscriptions WHERE user_id=$1 AND series_id=$2',[req.telegramUser.id,id]);
  res.json({subscribed:!!sub.rowCount});
});
app.post('/api/series/:id/notifications', telegramAuth, async (req,res) => {
  const id=Number(req.params.id);
  const q=await pool.query('SELECT 1 FROM series WHERE id=$1 AND slug=ANY($2::text[])',[id,[...AGE_16_ALLOWED_SLUGS]]);
  if(!q.rowCount)return res.status(404).json({error:'Карточка не найдена.'});
  await saveUser(req.telegramUser);
  const old=await pool.query('DELETE FROM series_subscriptions WHERE user_id=$1 AND series_id=$2 RETURNING user_id',[req.telegramUser.id,id]);
  const subscribed=!old.rowCount;
  if(subscribed)await pool.query('INSERT INTO series_subscriptions(user_id,series_id) VALUES($1,$2) ON CONFLICT DO NOTHING',[req.telegramUser.id,id]);
  res.json({subscribed});
});
async function notifySeriesSubscribers(seriesId, episodeTitle) {
  if(!bot)return;  const q=await pool.query('SELECT ss.user_id,s.title FROM series_subscriptions ss JOIN series s ON s.id=ss.series_id WHERE ss.series_id=$1',[seriesId]);
  const escapeHtml=v=>String(v||'').replace(/[&<>]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;'}[c]));
  for(const row of q.rows){
    try{await bot.api.sendMessage(row.user_id,'🔔 <b>Новая серия в Yupikx!</b>\n\n<b>'+escapeHtml(row.title)+'</b>\n'+escapeHtml(episodeTitle||'Новая серия')+'\n\nОткройте библиотеку: @YupikxLibary_bot',{parse_mode:'HTML'});}
    catch(error){console.warn('Series notification failed:',row.user_id,error.description||error.message);}
  }
}
app.get('/api/admin/requests',adminAuth,async(_req,res)=>{
 const q=await pool.query(`SELECT r.id,r.title,r.details,r.status,r.created_at,u.username,u.first_name,
   COUNT(v.user_id)::int AS votes
   FROM content_requests r JOIN users u ON u.telegram_id=r.user_id
   LEFT JOIN request_votes v ON v.request_id=r.id
   GROUP BY r.id,u.username,u.first_name ORDER BY r.created_at DESC LIMIT 100`);
 res.json({requests:q.rows});
});
app.patch('/api/admin/requests/:id',adminAuth,async(req,res)=>{
 const status=String(req.body?.status||'');
 if(!['open','approved','rejected','added'].includes(status))return res.status(400).json({error:'Недопустимый статус предложения.'});
 const q=await pool.query('UPDATE content_requests SET status=$1,updated_at=NOW() WHERE id=$2 RETURNING id,status',[status,req.params.id]);
 if(!q.rowCount)return res.status(404).json({error:'Предложение не найдено.'});
 res.json({request:q.rows[0]});
});
app.get('/api/admin/admins', adminAuth, async (_req,res) => {
  const q=await pool.query('SELECT a.telegram_id,a.username,a.created_at,u.first_name,u.last_name FROM admin_users a LEFT JOIN users u ON u.telegram_id=a.telegram_id ORDER BY a.created_at');
  res.json({admins:q.rows,owner:OWNER_USERNAME});
});
app.post('/api/admin/admins', adminAuth, async (req,res) => {
  if(String(req.telegramUser.username||'').toLowerCase()!==OWNER_USERNAME) return res.status(403).json({error:'Добавлять администраторов может только владелец.'});
  const username=String(req.body?.username||'').trim().replace(/^@/,'').toLowerCase();
  if(!/^[a-z0-9_]{5,32}$/.test(username)) return res.status(400).json({error:'Укажите корректный @username.'});
  const u=await pool.query('SELECT telegram_id,username FROM users WHERE LOWER(username)=$1 ORDER BY last_seen_at DESC LIMIT 1',[username]);
  if(!u.rowCount) return res.status(404).json({error:'Пользователь ещё не запускал бота. Попросите его открыть бота и нажать /start.'});
  if(String(u.rows[0].username||'').toLowerCase()===OWNER_USERNAME) return res.status(400).json({error:'Это владелец проекта.'});
  await pool.query('INSERT INTO admin_users(telegram_id,username,added_by) VALUES($1,$2,$3) ON CONFLICT(telegram_id) DO UPDATE SET username=EXCLUDED.username',[u.rows[0].telegram_id,u.rows[0].username,req.telegramUser.id]);
  res.status(201).json({ok:true,username:u.rows[0].username});
});
app.delete('/api/admin/admins/:id', adminAuth, async (req,res) => {
  if(String(req.telegramUser.username||'').toLowerCase()!==OWNER_USERNAME) return res.status(403).json({error:'Управлять администраторами может только владелец.'});
  const u=await pool.query('SELECT username FROM admin_users WHERE telegram_id=$1',[String(req.params.id)]);
  if(!u.rowCount)return res.status(404).json({error:'Администратор не найден.'});
  if(String(u.rows[0].username||'').toLowerCase()===OWNER_USERNAME)return res.status(403).json({error:'Нельзя удалить владельца.'});
  await pool.query('DELETE FROM admin_users WHERE telegram_id=$1',[String(req.params.id)]);res.json({ok:true});
});
app.get('/api/admin/overview',adminAuth,async(_req,res)=>{
 const [catalogs,series,episodes,users,imports,a7,a30,n7,deliveries,requests,subscribers,views,top]=await Promise.all([
 pool.query('SELECT COUNT(*)::int AS n FROM catalogs'),pool.query('SELECT COUNT(*)::int AS n FROM series'),pool.query('SELECT COUNT(*)::int AS n FROM episodes'),pool.query('SELECT COUNT(*)::int AS n FROM users'),pool.query("SELECT COUNT(*)::int AS n FROM media_imports WHERE status='draft'"),pool.query("SELECT COUNT(*)::int AS n FROM users WHERE last_seen_at>NOW()-INTERVAL '7 days'"),pool.query("SELECT COUNT(*)::int AS n FROM users WHERE last_seen_at>NOW()-INTERVAL '30 days'"),pool.query("SELECT COUNT(*)::int AS n FROM users WHERE created_at>NOW()-INTERVAL '7 days'"),pool.query('SELECT COUNT(*)::int AS n FROM episode_deliveries'),pool.query("SELECT COUNT(*)::int AS n FROM content_requests WHERE status='open'"),pool.query('SELECT COUNT(*)::int AS n FROM series_subscriptions'),pool.query('SELECT COUNT(*)::int AS n FROM series_views'),pool.query('SELECT s.title,COUNT(v.id)::int AS views FROM series s LEFT JOIN series_views v ON v.series_id=s.id GROUP BY s.id ORDER BY views DESC,s.title LIMIT 5')]);
 res.json({catalogs:catalogs.rows[0].n,series:series.rows[0].n,episodes:episodes.rows[0].n,users:users.rows[0].n,drafts:imports.rows[0].n,active7:a7.rows[0].n,active30:a30.rows[0].n,new7:n7.rows[0].n,deliveries:deliveries.rows[0].n,openRequests:requests.rows[0].n,subscribers:subscribers.rows[0].n,seriesViews:views.rows[0].n,topSeries:top.rows});
});
app.get('/api/admin/settings',adminAuth,async(_req,res)=>{const q=await pool.query('SELECT required_channel FROM app_settings WHERE id=1');res.json({required_channel:q.rows[0]?.required_channel||''});});
app.put('/api/admin/settings',adminAuth,async(req,res)=>{
 const channel=String(req.body?.required_channel||'').trim().replace(/^@/,'').replace(/^https?:\/\/(www\.)?t\.me\//i,'').replace(/\/$/,'');
 if(channel&&!/^[a-zA-Z0-9_]{5,32}$/.test(channel))return res.status(400).json({error:'Укажите публичный @username, например yupikxTg.'});
 if(channel){try{await bot.api.getChat('@'+channel);}catch{return res.status(400).json({error:'Канал не найден. Проверьте @username и добавьте бота администратором канала.'});}}
 await pool.query('UPDATE app_settings SET required_channel=$1,updated_at=NOW() WHERE id=1',[channel]);res.json({ok:true,required_channel:channel});
});
app.get('/api/admin/broadcasts',adminAuth,async(_req,res)=>{const q=await pool.query('SELECT id,message,scheduled_at,status,sent_count,failed_count,created_at,completed_at FROM broadcasts ORDER BY created_at DESC LIMIT 30');res.json({broadcasts:q.rows});});
app.post('/api/admin/broadcasts',adminAuth,async(req,res)=>{
 const message=String(req.body?.message||'').trim(),when=new Date(req.body?.scheduled_at);
 if(!message||message.length>3500)return res.status(400).json({error:'Текст рассылки: от 1 до 3500 символов.'});
 if(!Number.isFinite(when.getTime())||when.getTime()<Date.now()-30000)return res.status(400).json({error:'Укажите время в будущем.'});
 const q=await pool.query('INSERT INTO broadcasts(message,scheduled_at,created_by) VALUES($1,$2,$3) RETURNING id,status,scheduled_at',[message,when,req.telegramUser.id]);res.status(201).json({broadcast:q.rows[0]});
});
app.post('/api/admin/broadcasts/:id/cancel',adminAuth,async(req,res)=>{const q=await pool.query("UPDATE broadcasts SET status='cancelled' WHERE id=$1 AND status IN ('scheduled','sending') RETURNING id",[req.params.id]);if(!q.rowCount)return res.status(409).json({error:'Рассылку уже нельзя отменить.'});res.json({ok:true});});

const IA_ALLOWED_LICENSES = new Set([
  'https://creativecommons.org/publicdomain/zero/1.0/',
  'https://creativecommons.org/publicdomain/mark/1.0/',
  'https://creativecommons.org/licenses/by/2.0/',
  'https://creativecommons.org/licenses/by/2.5/',
  'https://creativecommons.org/licenses/by/3.0/',
  'https://creativecommons.org/licenses/by/4.0/',
  'https://creativecommons.org/licenses/by-sa/2.0/',
  'https://creativecommons.org/licenses/by-sa/2.5/',
  'https://creativecommons.org/licenses/by-sa/3.0/',
  'https://creativecommons.org/licenses/by-sa/4.0/'
]);
function normalizeIALicense(value) {
  return String(Array.isArray(value) ? value[0] : value || '').trim().replace(/^http:/i, 'https:').replace(/\/?$/, '/');
}
app.get('/api/admin/internet-archive/search', adminAuth, async (req, res) => {
  const term = String(req.query.q || '').trim().slice(0, 100);
  if (term.length < 2) return res.status(400).json({ error: 'Введите минимум 2 символа для поиска.' });
  try {
    const escaped = term.replace(/([+\-&|!(){}[\]^"~*?:\\/])/g, '\\$1');
    const params = new URLSearchParams();
    params.set('q', 'mediatype:movies AND title:"' + escaped + '"');
    for (const field of ['identifier','title','year','licenseurl','description']) params.append('fl[]', field);
    params.set('rows', '12');
    params.set('page', '1');
    params.set('output', 'json');
    const searchResponse = await fetch('https://archive.org/advancedsearch.php?' + params.toString(), { headers: { 'Accept': 'application/json', 'User-Agent': 'YupikxLibrary/1.0 (metadata search)' } });
    if (!searchResponse.ok) throw new Error('Internet Archive search HTTP ' + searchResponse.status);
    const searchData = await searchResponse.json();
    const docs = Array.isArray(searchData?.response?.docs) ? searchData.response.docs : [];
    const checked = await Promise.all(docs.slice(0, 12).map(async doc => {
      try {
        const mr = await fetch('https://archive.org/metadata/' + encodeURIComponent(doc.identifier), { headers: { 'Accept': 'application/json', 'User-Agent': 'YupikxLibrary/1.0 (metadata search)' } });
        if (!mr.ok) return null;
        const item = await mr.json();
        const metadata = item?.metadata || {};
        const license = normalizeIALicense(metadata.licenseurl || doc.licenseurl);
        if (!IA_ALLOWED_LICENSES.has(license)) return null;
        const files = (Array.isArray(item.files) ? item.files : []).filter(file =>
          file && file.source === 'original' && /\.(mp4|m4v|webm)$/i.test(String(file.name || '')) &&
          Number(file.size || 0) > 0
        );
        if (!files.length) return null;
        const file = files.sort((a,b) => Number(a.size || 0) - Number(b.size || 0))[0];
        const encodedName = String(file.name).split('/').map(encodeURIComponent).join('/');
        const description = String(metadata.description || doc.description || '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 1200);
        return {
          identifier: doc.identifier,
          title: String(metadata.title || doc.title || doc.identifier),
          year: String(metadata.year || doc.year || ''),
          description,
          license_url: license,
          license_name: license.includes('/publicdomain/') ? 'Public Domain / CC0' : license.includes('/by-sa/') ? 'CC BY-SA' : 'CC BY',
          details_url: 'https://archive.org/details/' + encodeURIComponent(doc.identifier),
          filename: file.name,
          file_size: Number(file.size || 0),
          duration: String(metadata.runtime || ''),
          source_url: 'https://archive.org/download/' + encodeURIComponent(doc.identifier) + '/' + encodedName,
          telegram_remote_upload_eligible: Number(file.size || 0) <= 50 * 1024 * 1024
        };
      } catch (error) {
        console.warn('Internet Archive item metadata skipped:', doc.identifier, error.message);
        return null;
      }
    }));
    const results = checked.filter(Boolean);
    res.json({
      source: 'Internet Archive',
      query: term,
      results,
      note: 'Показаны только оригинальные MP4/M4V/WebM с распознанной лицензией CC0, CC BY, CC BY-SA или Public Domain Mark. Проверяйте условия конкретной лицензии перед публикацией.'
    });
  } catch (error) {
    console.error('Internet Archive search failed:', error);
    res.status(502).json({ error: 'Не удалось получить результаты Internet Archive. Попробуйте позже.' });
  }
});

app.get('/api/admin/imports/search', adminAuth, async (req, res) => {
  const term = String(req.query.q || '').trim().slice(0, 120);
  if (!term) return res.status(400).json({ error: 'Введите ID или название материала.' });
  const isId = /^\\d+$/.test(term);
  const q = await pool.query(`
    SELECT id, source_type, source_chat, caption, media_kind, status, created_at, file_size,
      (telegram_file_id IS NOT NULL AND telegram_file_id <> '') AS has_file
    FROM media_imports
    WHERE ($1::boolean AND id = $2::bigint) OR caption ILIKE $3
    ORDER BY created_at DESC
    LIMIT 50
  `, [isId, isId ? term : '0', '%' + term + '%']);
  res.json({ imports: q.rows });
});
app.get('/api/admin/imports', adminAuth, async (_req, res) => {
  const q = await pool.query('SELECT * FROM media_imports ORDER BY created_at DESC LIMIT 100');
  res.json({ imports: q.rows });
});
app.get('/api/admin/catalogs', adminAuth, async (_req,res) => {
 const q=await pool.query(`SELECT c.id,c.title,c.description,c.created_at,c.badge_label,c.badge_color,COUNT(s.id)::int AS series_count FROM catalogs c LEFT JOIN series s ON s.catalog_id=c.id GROUP BY c.id ORDER BY c.title`);
 res.json({catalogs:q.rows});
});
app.patch('/api/admin/catalogs/:id', adminAuth, async (req,res) => {
  const label=String(req.body?.badge_label||'').trim();
  const color=String(req.body?.badge_color||'gold');
  const allowedLabels=['','Новинка','Популярное','Выбор редакции','Скоро','Обновление'];
  const allowedColors=['gold','green','red','blue'];
  if(!allowedLabels.includes(label)||!allowedColors.includes(color))return res.status(400).json({error:'Выберите допустимую метку и цвет.'});
  const q=await pool.query('UPDATE catalogs SET badge_label=$1,badge_color=$2 WHERE id=$3 RETURNING id,title,badge_label,badge_color',[label,label?color:'gold',req.params.id]);
  if(!q.rowCount)return res.status(404).json({error:'Каталог не найден.'});
  res.json({catalog:q.rows[0]});
});
app.post('/api/admin/catalogs', adminAuth, async (req,res) => {
 const title=String(req.body?.title||'').trim(); if(!title)return res.status(400).json({error:'Укажите название каталога.'});
 try{const q=await pool.query('INSERT INTO catalogs(title,description) VALUES($1,$2) RETURNING *',[title,String(req.body?.description||'').trim()]);res.status(201).json({catalog:q.rows[0]});}
 catch(e){if(e.code==='23505')return res.status(409).json({error:'Каталог с таким названием уже существует.'});throw e;}
});
app.post('/api/admin/series', adminAuth, async (req, res) => {
  const b = req.body || {};
  if (!b.title?.trim()) return res.status(400).json({ error: 'Series title is required.' });
  const baseSlug = safeSlug(b.slug || b.title);
  let slug = baseSlug, suffix = 2;
  while ((await pool.query('SELECT 1 FROM series WHERE slug=$1', [slug])).rowCount) slug = baseSlug + '-' + suffix++;
  const catalogId = b.catalog_id ? Number(b.catalog_id) : (await pool.query("SELECT id FROM catalogs WHERE title='Основной каталог'")).rows[0]?.id || null;
  const q = await pool.query(`INSERT INTO series(title,slug,description,poster_url,banner_url,genres,year,status,featured,catalog_id)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
    [b.title.trim(), slug, b.description || '', b.poster_url || '', b.banner_url || '',
     Array.isArray(b.genres) ? b.genres : [], b.year || null, b.status || 'ongoing', !!b.featured, catalogId]);  res.status(201).json({ series: q.rows[0] });
});
app.get('/api/admin/seasons', adminAuth, async (_req, res) => {
  const q = await pool.query(`SELECT se.id,se.series_id,se.season_number,se.title,s.title AS series_title
    FROM seasons se JOIN series s ON s.id=se.series_id
    ORDER BY s.title,se.season_number`);
  res.json({ seasons: q.rows });
});
app.post('/api/admin/seasons', adminAuth, async (req, res) => {
  const b = req.body || {};
  if (!Number.isInteger(Number(b.series_id)) || Number(b.series_id) < 1 || !Number.isInteger(Number(b.season_number)) || Number(b.season_number) < 1)
    return res.status(400).json({ error: 'Выберите сериал и укажите корректный номер сезона.' });
  const q = await pool.query('INSERT INTO seasons(series_id,season_number,title) VALUES($1,$2,$3) RETURNING *',
    [b.series_id, b.season_number, b.title || '']);
  res.status(201).json({ season: q.rows[0] });
});
app.post('/api/admin/b2/upload-url', adminAuth, async (req,res) => {
  if (!b2 || !B2_BUCKET) return res.status(503).json({error:'Backblaze B2 не настроен. Добавьте B2_REGION, B2_KEY_ID, B2_APPLICATION_KEY и B2_BUCKET_NAME в Render.'});
  const name=String(req.body?.filename||'video.mp4').replace(/[^a-zA-Z0-9._-]/g,'_').slice(-120);
  const type=String(req.body?.content_type||'video/mp4').toLowerCase();
  const size=Number(req.body?.size||0);
  if (!type.startsWith('video/') && !['application/octet-stream'].includes(type)) return res.status(400).json({error:'Можно загружать только видеофайлы.'});
  if (!Number.isFinite(size) || size<1 || size>2*1024*1024*1024) return res.status(400).json({error:'Максимальный размер видео — 2 ГБ.'});
  const key='episodes/'+Date.now()+'-'+crypto.randomBytes(12).toString('hex')+'-'+name;
  try {
    const uploadUrl=await getSignedUrl(b2,new PutObjectCommand({Bucket:B2_BUCKET,Key:key,ContentType:type}),{expiresIn:900});
    res.json({upload_url:uploadUrl,source_key:key,expires_in:900});
  } catch(e){console.error('B2 presign upload error:',e);res.status(500).json({error:'Не удалось подготовить загрузку в R2.'});}
});
app.post('/api/admin/episodes', adminAuth, async (req, res) => {
  const b = req.body || {};
  if (!b.season_id || !b.title || (!b.telegram_file_id && !b.source_url && !b.source_key))
    return res.status(400).json({ error: 'Season, title and a media source are required.' });
  const delaySeconds = Math.max(0, Math.min(31536000, Number(b.release_delay_seconds) || 0));
  const q = await pool.query(`INSERT INTO episodes(season_id,episode_number,title,description,duration,telegram_file_id,source_url,source_key,source_type,published,release_at)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,CASE WHEN $11 > 0 THEN NOW()+($11 * INTERVAL '1 second') ELSE NULL END) RETURNING *`,
    [b.season_id,b.episode_number || 1,b.title,b.description || '',b.duration || '',
     b.telegram_file_id || null,b.source_url || null,b.source_key || null,b.source_key ? 'b2' : (b.source_type || 'manual'),!!b.published,delaySeconds]);
  if (b.import_id) await pool.query("UPDATE media_imports SET status='published' WHERE id=$1", [b.import_id]);
  if(b.published && !q.rows[0].release_at){
    const owner=await pool.query('SELECT series_id FROM seasons WHERE id=$1',[b.season_id]);
    if(owner.rowCount)void notifySeriesSubscribers(owner.rows[0].series_id,b.title).catch(e=>console.warn('Episode notification dispatch failed:',e.message));
  }
  res.status(201).json({ episode: q.rows[0] });
});
app.patch('/api/admin/imports/:id', adminAuth, async (req, res) => {
  const status = ['draft','reviewed','archived','published'].includes(req.body?.status) ? req.body.status : 'draft';
  const q = await pool.query('UPDATE media_imports SET status=$1 WHERE id=$2 RETURNING *', [status, req.params.id]);
  if (!q.rowCount) return res.status(404).json({ error: 'Import not found.' });
  res.json({ item: q.rows[0] });
});
app.delete('/api/admin/catalogs/:id', adminAuth, async (req,res) => {
  const q=await pool.query('DELETE FROM catalogs WHERE id=$1 RETURNING id',[req.params.id]);
  if(!q.rowCount)return res.status(404).json({error:'Каталог не найден.'});
  res.json({ok:true});
});
app.delete('/api/admin/series/:id', adminAuth, async (req,res) => {
  const q=await pool.query('DELETE FROM series WHERE id=$1 RETURNING id',[req.params.id]);
  if(!q.rowCount)return res.status(404).json({error:'Сериал не найден.'});
  res.json({ok:true});
});
app.delete('/api/admin/seasons/:id', adminAuth, async (req,res) => {
  const q=await pool.query('DELETE FROM seasons WHERE id=$1 RETURNING id',[req.params.id]);
  if(!q.rowCount)return res.status(404).json({error:'Сезон не найден.'});
  res.json({ok:true});
});
app.get('/api/admin/episodes', adminAuth, async (_req,res) => {
  const q=await pool.query(`SELECT e.id,e.episode_number,e.title,e.description,e.duration,e.published,e.release_at,se.season_number,se.id AS season_id,s.title AS series_title
    FROM episodes e JOIN seasons se ON se.id=e.season_id JOIN series s ON s.id=se.series_id
    ORDER BY s.title,se.season_number,e.episode_number`);
  res.json({episodes:q.rows});
});
app.patch('/api/admin/episodes/:id', adminAuth, async (req,res) => {
  const b=req.body||{},title=String(b.title||'').trim();
  if(!title)return res.status(400).json({error:'Название эпизода обязательно.'});
  const hasTimer=Object.prototype.hasOwnProperty.call(b,'release_delay_seconds');
  const delay=Math.max(0,Math.min(31536000,Number(b.release_delay_seconds)||0));
  const fileId=String(b.telegram_file_id||'').trim();
  const q=await pool.query(`UPDATE episodes SET title=$1,description=$2,duration=$3,
    telegram_file_id=COALESCE(NULLIF($4,''),telegram_file_id),
    published=CASE WHEN $5::boolean THEN true ELSE published END,
    source_url=CASE WHEN NULLIF($4,'') IS NOT NULL THEN NULL ELSE source_url END,
    source_type=CASE WHEN NULLIF($4,'') IS NOT NULL THEN 'manual' ELSE source_type END,
    release_at=CASE WHEN $6::boolean THEN CASE WHEN $7>0 THEN NOW()+($7 * INTERVAL '1 second') ELSE NULL END ELSE release_at END
    WHERE id=$8 RETURNING *`,
    [title,String(b.description||''),String(b.duration||''),fileId,!!b.publish,hasTimer,delay,req.params.id]);
  if(!q.rowCount)return res.status(404).json({error:'Эпизод не найден.'});
  if(b.publish) {
    const owner=await pool.query('SELECT se.series_id FROM seasons se JOIN episodes e ON e.season_id=se.id WHERE e.id=$1',[req.params.id]);
    if(owner.rowCount)void notifySeriesSubscribers(owner.rows[0].series_id,title).catch(e=>console.warn('Episode notification dispatch failed:',e.message));
  }
  res.json({episode:q.rows[0]});
});
app.delete('/api/admin/episodes/:id', adminAuth, async (req,res) => {
  const q=await pool.query('DELETE FROM episodes WHERE id=$1 RETURNING id',[req.params.id]);
  if(!q.rowCount)return res.status(404).json({error:'Эпизод не найден.'});
  res.json({ok:true});
});
app.get('/api/admin/series', adminAuth, async (_req, res) => {
  const q = await pool.query('SELECT s.*,c.title AS catalog_title,c.badge_label AS catalog_badge_label,c.badge_color AS catalog_badge_color FROM series s LEFT JOIN catalogs c ON c.id=s.catalog_id ORDER BY s.updated_at DESC');
  res.json({ series: q.rows });
});
app.patch('/api/admin/series/:id', adminAuth, async (req,res) => {
  const b=req.body||{},title=String(b.title||'').trim();
  if(!title)return res.status(400).json({error:'Название сериала не может быть пустым.'});
  const q=await pool.query('UPDATE series SET title=$1,description=$2,slug=$3,updated_at=NOW() WHERE id=$4 RETURNING *',[title,String(b.description||'').trim(),safeSlug(b.slug||title),req.params.id]);
  if(!q.rowCount)return res.status(404).json({error:'Сериал не найден.'});
  res.json({series:q.rows[0]});});
app.get(['/admin','/admin/','/admin-panel','/admin-panel/'], (_req, res) => {
  res.setHeader('Cache-Control','no-store, no-cache, must-revalidate');
  res.sendFile(path.join(__dirname, 'public', 'admin.html'));
});
app.get('*', (req, res, next) => {
  if (req.path.startsWith('/api/')) return next();
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

startupReady = initDb().then(async () => {
  syncYupikxLadybugSeason6().then(x=>console.log('Yupikx catalog sync',x)).catch(e=>console.error('Yupikx catalog sync failed',e.message));
  setInterval(()=>syncYupikxLadybugSeason6().catch(e=>console.error('Yupikx catalog sync failed',e.message)),43200000).unref();
  if (bot) {
    console.log('Telegram bot is running in webhook mode.');
    let broadcastWorkerBusy=false;
    const runBroadcasts=async()=>{if(broadcastWorkerBusy)return;broadcastWorkerBusy=true;try{
      const due=await pool.query("SELECT id,message,cursor_id FROM broadcasts WHERE status IN ('scheduled','sending') AND scheduled_at<=NOW() ORDER BY scheduled_at LIMIT 1");if(!due.rowCount)return;
      const job=due.rows[0];await pool.query("UPDATE broadcasts SET status='sending',started_at=COALESCE(started_at,NOW()) WHERE id=$1",[job.id]);
      const batch=await pool.query('SELECT telegram_id FROM users WHERE telegram_id>$1 ORDER BY telegram_id LIMIT 12',[job.cursor_id||0]);
      if(!batch.rowCount){await pool.query("UPDATE broadcasts SET status='completed',completed_at=NOW() WHERE id=$1",[job.id]);return;}
      let cursor=job.cursor_id||0,sent=0,failed=0;for(const u of batch.rows){try{await bot.api.sendMessage(u.telegram_id,job.message);sent++;}catch{failed++;}cursor=u.telegram_id;}
      await pool.query('UPDATE broadcasts SET cursor_id=$2,sent_count=sent_count+$3,failed_count=failed_count+$4 WHERE id=$1',[job.id,cursor,sent,failed]);await new Promise(r=>setTimeout(r,1000));
    }catch(e){console.error('Broadcast worker:',e);}finally{broadcastWorkerBusy=false;}};
    setInterval(runBroadcasts,1500).unref();runBroadcasts();
    let deliveryCleanupBusy=false;
    const cleanupEpisodeDeliveries=async()=>{if(deliveryCleanupBusy)return;deliveryCleanupBusy=true;try{
      const due=await pool.query('SELECT id,chat_id,message_id FROM episode_deliveries WHERE deleted_at IS NULL AND delete_at<=NOW() ORDER BY delete_at LIMIT 30');
      for(const item of due.rows){
        try{await bot.api.deleteMessage(item.chat_id,Number(item.message_id));}
        catch(error){console.warn('Expired episode message cleanup:',item.id,error.description||error.message);}
        await pool.query('UPDATE episode_deliveries SET deleted_at=NOW() WHERE id=$1 AND deleted_at IS NULL',[item.id]);
      }
    }catch(error){console.error('Episode delivery cleanup failed:',error.message);}finally{deliveryCleanupBusy=false;}};
    setInterval(cleanupEpisodeDeliveries,30000).unref();void cleanupEpisodeDeliveries();
  }
}).then(async () => {
  if (bot) {
    try {
      // Initialize grammY before any queued webhook update can be handled.
      // handleUpdate() requires botInfo, which is populated by bot.init().
      await bot.init();
      console.log('Telegram bot initialized:', bot.botInfo.username);
      const webhookUrl = new URL('/telegram/webhook', APP_URL || 'https://yupikx-library.onrender.com').toString();
      await bot.api.setWebhook(webhookUrl);
      console.log('Telegram webhook configured: ' + webhookUrl);
    } catch (error) {
      // Keep the Mini App/API online if Telegram's API has a temporary timeout.
      // The existing webhook configuration is not cleared by a failed setWebhook call.
      console.error('Telegram webhook setup failed; keeping the web service online:', error);
    }
  }
  // Drain every update received while Render was waking up before marking
  // the webhook ready. Updates are processed in Telegram's delivery order.
  startupIsReady = true;
  console.log('Yupikx startup complete; Telegram webhook is ready.');
  void drainTelegramUpdateQueue();
}).catch(err => { console.error('Database initialization failed:', err); process.exit(1); });

httpServer.listen(PORT, () => {
  console.log('Yupikx Library listening on ' + PORT + ' (database initialization may still be running).');
});