const express = require('express');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const { Pool } = require('pg');
const { Bot, InlineKeyboard, webhookCallback } = require('grammy');
const { S3Client, PutObjectCommand, GetObjectCommand, DeleteObjectCommand } = require('@aws-sdk/client-s3');
const { getSignedUrl } = require('@aws-sdk/s3-request-presigner');

const app = express();
const httpServer = http.createServer(app);
const PORT = process.env.PORT || 10000;
const BOT_TOKEN = process.env.BOT_TOKEN || '';
const APP_URL = process.env.APP_URL || '';
const CHANNEL_USERNAME = (process.env.YUPIKX_CHANNEL || 'Yupikex_tg').replace(/^@/, '').toLowerCase();
const ADMIN_IDS = new Set((process.env.ADMIN_IDS || '').split(',').map(x => x.trim()).filter(Boolean));
const OWNER_USERNAME = 'elvarqceo';
const AGE_16_ALLOWED_SLUGS = new Set([
  'ledi-bag-i-super-kot','gravity-falls','your-name-2016','a-silent-voice-2016',
  'jujutsu-kaisen','death-note-2006','solo-leveling','horimiya',
  'tsukimichi-moonlit-fantasy','tonikaku-kawaii','tonikaku-kawaii-high-school-days',
  'tower-of-god','loki','shikimoris-not-just-a-cutie','owari-no-seraph',
  'frieren-beyond-journeys-end','classroom-of-the-elite','berserk','it-welcome-to-derry','wednesday','weak-hero','attack-on-titan','spider-man','darling-in-the-franxx','металл-фемели','bleach','my-hero-academia','the-promised-neverland','avengers-doomsday','coraline','harry-potter','the-mentalist','home-alone','black-clover','spirited-away','kusuriya-no-hitorigoto','coco','grinch','big-hero-6','klaus','corpse-bride','shawshank-redemption','to-your-eternity','tokyo-revengers'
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
let catalogCache = { expiresAt: 0, payload: null };
const bot = BOT_TOKEN && !BOT_TOKEN.startsWith('SET_') ? new Bot(BOT_TOKEN) : null;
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

app.use(express.json({ limit: '3mb' }));
app.use(express.static(path.join(__dirname, 'public'), {
  maxAge: '1h',
  etag: true,
  lastModified: true,
  setHeaders(res, filePath) {
    if (path.basename(filePath) === 'index.html') {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
      res.setHeader('Pragma', 'no-cache');
      res.setHeader('Expires', '0');
    } else {
      res.setHeader('Cache-Control', 'public, max-age=3600, stale-while-revalidate=86400');
    }
  }
}));

async function initDb() {
  try {
    const assets = await pool.query('SELECT bucket_name,object_key FROM watch_media_assets');
    if (watchCleanupStorage) {
      for (const asset of assets.rows) {
        try { await watchCleanupStorage.send(new DeleteObjectCommand({ Bucket: asset.bucket_name, Key: asset.object_key })); }
        catch (error) { console.error('Could not delete an old Watch Party object:', error.message); }
      }
    } else if (assets.rowCount) {
      console.warn('Watch Party database records will be removed; old storage objects could not be deleted because storage credentials are unavailable.');
    }
  } catch (error) {
    if (error.code !== '42P01') throw error;
  }
  await pool.query('DROP TABLE IF EXISTS watch_messages, watch_participants, watch_rooms, watch_media_assets CASCADE');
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
    ALTER TABLE episodes ADD COLUMN IF NOT EXISTS source_key TEXT;
    ALTER TABLE episodes ADD COLUMN IF NOT EXISTS release_at TIMESTAMPTZ;
    ALTER TABLE episodes ADD COLUMN IF NOT EXISTS message_ttl_minutes INTEGER;
    ALTER TABLE media_imports ADD COLUMN IF NOT EXISTS file_size BIGINT;
    CREATE INDEX IF NOT EXISTS seasons_series_order_idx ON seasons(series_id, season_number);
    CREATE INDEX IF NOT EXISTS series_catalog_updated_idx ON series(catalog_id, updated_at DESC);
    CREATE INDEX IF NOT EXISTS episodes_season_idx ON episodes(season_id);
    CREATE INDEX IF NOT EXISTS imports_status_idx ON media_imports(status, created_at DESC);
  `);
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
  welcome_main: '<b>YUPIKX LIBRARY</b>\n\nДобро пожаловать в библиотеку!\n\n<blockquote>Сериалы, избранное и получение доступных серий — в одном месте.</blockquote>\n\n<b>Как это работает</b>\n1. Откройте каталог и выберите сериал.\n2. Добавьте понравившиеся проекты в избранное.\n3. Запросите доступную серию — бот отправит её вам в Telegram.\n\n<b>Зачем нужен бот?</b>\nЧерез него открывается библиотека, приходят запрошенные серии и важные уведомления.\n\nНовости и обновления публикуются в <a href="https://t.me/Yupikex_tg">официальном канале Yupikx</a>.' ,
  welcome_sub: '<b>YUPIKX LIBRARY</b>\n\nДобро пожаловать!\n\n<blockquote>Каталог сериалов, избранное и новые серии — в одном месте.</blockquote>\n\nЧтобы открыть библиотеку, подпишитесь на <b>@{channel}</b>, затем нажмите «Проверить подписку».\n\nБот нужен для запуска библиотеки, получения запрошенных серий и уведомлений.',
  video_caption: '🦉 {series} · Серия {number}\n{title}',
  button_previous: '⬅️ Предыдущий', button_next: 'Следующий ➡️', button_like: '👍 Лайк',
  button_dislike: '👎 Дизлайк', button_share: '↗️ Поделиться', button_open: '🦉 Открыть библиотеку',
  button_channel: '📢 Официальный канал', button_subscribe: '📢 Подписаться на канал',
  button_check: '↻ Проверить подписку', button_chat: '💬 Чат Yupikx'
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
  const caption = fillBotContent(await getBotContent('video_caption'), { series: ep.series_title, number: ep.episode_number, title: ep.title });
  const sent = await bot.api.sendVideo(chatId, ep.telegram_file_id, {
    caption, protect_content: true, supports_streaming: true,
    reply_markup: await buildEpisodeKeyboard(episodeId)
  });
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
    [sourceType, chat.username ? '@' + chat.username : String(chat.id), m.message_id, m.caption || '', media.file_id, kind, media.file_size || null]);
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
  // TVmaze metadata importer. Video File IDs are never replaced by this importer.
  const pendingTvmaze = new Map();
  async function fetchTvmazeJson(url) {
    const response = await fetch(url, { headers: { 'User-Agent': 'YupikxLibrary/1.0 (TVmaze metadata importer)' } });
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
    if (!query) return ctx.reply('🎬 Импорт метаданных TVmaze\n\nФормат: /tvmaze Название сериала [сезоны]\nПримеры:\n/tvmaze Dexter\n/tvmaze Леди Баг и Супер-Кот 1-5\n\nИмпортируются названия, описания и номера серий. Спецвыпуски без номера серии пропускаются. Видео File ID не загружаются.');
    const seasonFrom = range ? Number(range[1]) : 1;
    const seasonTo = range ? Number(range[2] || range[1]) : Number.MAX_SAFE_INTEGER;
    if (!Number.isInteger(seasonFrom) || !Number.isInteger(seasonTo) || seasonFrom < 1 || seasonTo < seasonFrom) {
      return ctx.reply('Неверный диапазон сезонов. Пример: /tvmaze Ladybug 1-5');
    }
    try {
      const matches = await fetchTvmazeJson('https://api.tvmaze.com/search/shows?q=' + encodeURIComponent(query));
      const found = (Array.isArray(matches) ? matches : []).slice(0, 6);
      if (!found.length) return ctx.reply('TVmaze ничего не нашёл по запросу: ' + query);
      pendingTvmaze.set(String(ctx.from.id), { query: query, seasonFrom: seasonFrom, seasonTo: seasonTo });
      const kb = new InlineKeyboard();
      for (const item of found) {
        const show = item.show || {};
        const year = show.premiered ? ' · ' + show.premiered.slice(0, 4) : '';
        kb.text(String(show.name || 'Без названия').slice(0, 48) + year, 'tm:pick:' + show.id).row();
      }
      return ctx.reply('🔎 Результаты TVmaze. Выбери нужный сериал:', { reply_markup: kb });
    } catch (error) {
      console.error('TVmaze search failed:', error);
      return ctx.reply('Не удалось выполнить поиск TVmaze. Попробуй позже.');
    }
  });
  bot.callbackQuery(/^tm:pick:(\d+)$/, async ctx => {
    if (!await ensureBotEditor(ctx)) return ctx.answerCallbackQuery({ text: 'Нет доступа', show_alert: true });
    const pending = pendingTvmaze.get(String(ctx.from.id));
    if (!pending) return ctx.answerCallbackQuery({ text: 'Сессия истекла. Запусти /tvmaze заново.', show_alert: true });
    await ctx.answerCallbackQuery({ text: 'Загружаю метаданные…' });
    try {
      const show = await fetchTvmazeJson('https://api.tvmaze.com/shows/' + Number(ctx.match[1]));
      const seasons = await fetchTvmazeJson('https://api.tvmaze.com/shows/' + show.id + '/seasons');
      const selected = (Array.isArray(seasons) ? seasons : []).filter(s =>
        Number.isInteger(Number(s.number)) && Number(s.number) >= pending.seasonFrom && Number(s.number) <= pending.seasonTo
      );
      if (!selected.length) throw new Error('В выбранном диапазоне сезоны не найдены.');
      let seriesResult = await pool.query(
        'SELECT id,title FROM series WHERE lower(title)=lower($1) OR slug=$2 OR lower(title)=lower($3) ORDER BY id LIMIT 1',
        [pending.query, safeSlug(pending.query), show.name]
      );
      if (!seriesResult.rowCount && Number(show.id) === 5557) {
        seriesResult = await pool.query("SELECT id,title FROM series WHERE slug='ledi-bag-i-super-kot' LIMIT 1");
      }
      if (!seriesResult.rowCount) {
        const catalog = await pool.query("SELECT id FROM catalogs WHERE title='Основной каталог' LIMIT 1");
        if (!catalog.rowCount) throw new Error('Основной каталог не найден.');
        const slug = safeSlug(pending.query || show.name);
        await pool.query(
          'INSERT INTO series(title,slug,description,poster_url,genres,year,status,catalog_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT(slug) DO NOTHING',
          [show.name, slug, tvmazePlainText(show.summary), show.image && (show.image.original || show.image.medium) || '',
           Array.isArray(show.genres) ? show.genres : [], show.premiered ? Number(show.premiered.slice(0,4)) : null, 'ongoing', catalog.rows[0].id]
        );
        seriesResult = await pool.query('SELECT id,title FROM series WHERE slug=$1 LIMIT 1', [slug]);
      }
      if (!seriesResult.rowCount) throw new Error('Не удалось найти или создать карточку сериала.');
      const seriesId = seriesResult.rows[0].id;
      let importedEpisodes = 0, importedSeasons = 0;
      for (const season of selected) {
        const seasonResult = await pool.query(
          'INSERT INTO seasons(series_id,season_number,title) VALUES($1,$2,$3) ON CONFLICT(series_id,season_number) DO NOTHING RETURNING id',
          [seriesId, Number(season.number), 'Сезон ' + season.number]
        );
        const seasonRow = seasonResult.rowCount ? seasonResult.rows[0] :
          (await pool.query('SELECT id FROM seasons WHERE series_id=$1 AND season_number=$2', [seriesId, Number(season.number)])).rows[0];
        if (!seasonRow) throw new Error('Не удалось создать сезон ' + season.number);
        importedSeasons++;
        const episodes = await fetchTvmazeJson('https://api.tvmaze.com/seasons/' + season.id + '/episodes');
        const regular = (Array.isArray(episodes) ? episodes : []).filter(ep =>
          ep.number !== null && ep.number !== undefined && Number.isInteger(Number(ep.number)) && Number(ep.number) > 0 && ep.type === 'regular'
        );
        if (!regular.length) continue;
        const params = [], tuples = [];
        for (const ep of regular) {
          const offset = params.length;
          params.push(seasonRow.id, Number(ep.number), tvmazePlainText(ep.name), tvmazePlainText(ep.summary),
            ep.runtime ? String(ep.runtime) + ' мин' : '', ep.url || '', 'tvmaze:' + ep.id);
          tuples.push('(' + Array.from({ length: 7 }, (_, i) => '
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
  bot.command('cancel', async ctx => { pendingBotEdits.delete(String(ctx.from?.id)); if (typeof pendingSetVideo !== 'undefined') pendingSetVideo.delete(String(ctx.from?.id)); return ctx.reply('Изменение отменено.'); });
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
  const message=customMessage || ('<b>🔒 Доступ к Yupikx Library</b>\\n\\nЧтобы пользоваться библиотекой, подпишитесь на <b>@'+cleanChannel+'</b>, затем нажмите «Проверить подписку».');
  await bot.api.sendMessage(userId,message,{reply_markup:kb,parse_mode:'HTML',link_preview_options:{is_disabled:true}});
  return true;
}
async function subscriptionState(userId){
    const cfg=await pool.query("SELECT required_channel FROM app_settings WHERE id=1");
    const channel=String(cfg.rows[0]?.required_channel||'').replace(/^@/,'').trim();
    if(!channel)return {required:false,subscribed:true,channel:''};
    try{const m=await bot.api.getChatMember('@'+channel,userId);return {required:true,subscribed:['creator','administrator','member'].includes(m.status)||(m.status==='restricted'&&m.is_member),channel};}
    catch(e){console.warn('Subscription check failed:',e.description||e.message);return {required:true,subscribed:false,channel,unavailable:true};}
  }
  bot.command('start',async ctx=>{
    await saveUser(ctx.from);
    const previous = await pool.query('SELECT chat_id,message_id FROM bot_start_messages WHERE user_id=$1', [ctx.from.id]);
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
    const startArg=String(ctx.match||'').trim();
    const kb=new InlineKeyboard();
    if(APP_URL)kb.webApp(await getBotContent('button_open'),APP_URL);
    kb.url(await getBotContent('button_chat'),'https://t.me/c/1481416214/419965').row().url(await getBotContent('button_channel'),'https://t.me/Yupikex_tg');
    const message=fillBotContent(await getBotContent('welcome_main'), { name: ctx.from.first_name || '' });
    return sendStart(() => sendWelcome(message,{reply_markup:kb}));
  });
  bot.callbackQuery('check_yupikx_sub',async ctx=>{const sub=await subscriptionState(ctx.from.id);if(sub.subscribed){await ctx.answerCallbackQuery({text:'Подписка подтверждена!'});const kb=new InlineKeyboard();if(APP_URL)kb.webApp(await getBotContent('button_open'),APP_URL);kb.url(await getBotContent('button_channel'),'https://t.me/Yupikex_tg');return ctx.reply('✅ Подписка подтверждена! Теперь можно открыть библиотеку.',{reply_markup:kb});}await ctx.answerCallbackQuery({text:sub.unavailable?'Не удалось проверить канал. Попробуйте позже.':'Подписка пока не найдена. Сначала подпишитесь на канал.',show_alert:true});});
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
app.get('/api/catalog', async (req, res) => {
  const webUser = verifyTelegramInitData(req.headers['x-telegram-init-data']);
  const cfg = await pool.query('SELECT required_channel FROM app_settings WHERE id=1');
  const requiredChannel = String(cfg.rows[0]?.required_channel || '');
  if (requiredChannel && !webUser?.id) {
    return res.status(401).json({ error: 'Откройте библиотеку через Telegram-бота @YupikxLibary_bot.' });
  }
  if (webUser?.id) {
    await saveUser(webUser);
    if (requiredChannel) {
      try {
        const member = await bot.api.getChatMember('@' + requiredChannel, webUser.id);
        const subscribed = ['creator', 'administrator', 'member'].includes(member.status) ||
          (member.status === 'restricted' && member.is_member);
        if (!subscribed) {
          await sendSubscriptionPrompt(webUser.id, requiredChannel);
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
  const [catalogs, series] = await Promise.all([
    pool.query('SELECT id,title,description,badge_label,badge_color,min_age FROM catalogs WHERE min_age < 18 ORDER BY title'),
    pool.query(`SELECT s.*, c.title AS catalog_title,COALESCE(c.min_age,0) AS min_age,
      c.badge_label AS catalog_badge_label,c.badge_color AS catalog_badge_color,
      COALESCE(json_agg(json_build_object('id',se.id,'season_number',se.season_number,'title',se.title))
        FILTER (WHERE se.id IS NOT NULL), '[]') AS seasons
      FROM series s
      LEFT JOIN catalogs c ON c.id=s.catalog_id
      LEFT JOIN seasons se ON se.series_id=s.id
      WHERE s.slug=ANY($1::text[]) AND (COALESCE(c.min_age,0)<16 OR (COALESCE(c.min_age,0)<18 AND $2::boolean))
      GROUP BY s.id,c.id
      ORDER BY s.featured DESC,s.updated_at DESC`, [[...AGE_16_ALLOWED_SLUGS], age16Allowed])
  ]);
  return res.json({ series: series.rows, catalogs: catalogs.rows });});
app.get('/api/series/:slug', async (req, res) => {
  const cfg=await pool.query('SELECT required_channel FROM app_settings WHERE id=1');const requiredChannel=String(cfg.rows[0]?.required_channel||'');const webUser=verifyTelegramInitData(req.headers['x-telegram-init-data']);if(requiredChannel&&!webUser?.id)return res.status(401).json({error:'Откройте библиотеку через Telegram-бота @YupikxLibary_bot.'});if(requiredChannel){try{const m=await bot.api.getChatMember('@'+requiredChannel,webUser.id);if(!(['creator','administrator','member'].includes(m.status)||(m.status==='restricted'&&m.is_member))){await sendSubscriptionPrompt(webUser.id,requiredChannel);return res.status(403).json({error:'Для доступа к библиотеке подпишитесь на канал @'+requiredChannel+'.',required_channel:requiredChannel,open_bot:true});}}catch{return res.status(503).json({error:'Не удалось проверить подписку. Попробуйте позже.'});}}
  if (req.params.slug === 'avengers-doomsday') {
    if (!webUser?.id) return res.status(401).json({ error: 'Откройте карточку через Telegram, затем подпишитесь на @ShriftoGrammer.' });
    try {
      const member = await bot.api.getChatMember('@ShriftoGrammer', webUser.id);
      const subscribed = ['creator','administrator','member'].includes(member.status) ||
        (member.status === 'restricted' && member.is_member);
      if (!subscribed) {
        await sendSubscriptionPrompt(webUser.id, 'ShriftoGrammer', '<b>🔒 Карточка «Мстители: Судный день»</b>\\n\\nЧтобы открыть карточку, подпишитесь на <b>@ShriftoGrammer</b>, затем нажмите «Проверить подписку».');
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
  const episodes = await pool.query(`SELECT e.id,e.season_id,e.episode_number,e.title,e.description,e.duration,e.release_at,e.source_url
    FROM episodes e JOIN seasons s ON s.id=e.season_id
    WHERE s.series_id=$1 AND e.published=true ORDER BY s.season_number,e.episode_number`, [q.rows[0].id]);
  res.json({ series: q.rows[0], seasons: seasons.rows, episodes: episodes.rows });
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
    const caption = '🦉 ' + ep.series_title + ' · ' + deliveryLabel + '\n' + ep.title;
    const sent = await bot.api.sendVideo(user.id, ep.telegram_file_id, {
      caption,
      protect_content: true,
      supports_streaming: true,
      reply_markup: await buildEpisodeKeyboard(episodeId)
    });
    await client.query('COMMIT');
    return res.json({ ok: true, already_sent: false, message: 'Видео отправлено в чат с Yupikx.' });
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    console.error('One-time episode delivery error:', e);
    return res.status(502).json({ error: 'Не удалось отправить видео. Сначала откройте бота Yupikx и нажмите /start.' });
  } finally { client.release(); }
});
app.get('/api/episodes/:id/stream', async (req, res) => {
  const q = await pool.query(`SELECT e.telegram_file_id,e.source_url,e.source_key,COALESCE(c.min_age,0) AS min_age FROM episodes e JOIN seasons se ON se.id=e.season_id JOIN series s ON s.id=se.series_id LEFT JOIN catalogs c ON c.id=s.catalog_id WHERE e.id=$1 AND e.published=true AND s.slug=ANY($2::text[])`, [req.params.id,[...AGE_16_ALLOWED_SLUGS]]);
  if (!q.rowCount) return res.status(404).end('Not found');
  if (Number(q.rows[0].min_age || 0) >= 16) return res.status(403).end('Материалы 16+ доступны только через Telegram-бота после подтверждения возраста.');
  const row = q.rows[0];
  if (row.source_key && b2 && B2_BUCKET) {
    try {
      if (B2_PUBLIC_BASE_URL) return res.redirect(302, B2_PUBLIC_BASE_URL + '/' + row.source_key.split('/').map(encodeURIComponent).join('/'));
      const url = await getSignedUrl(b2, new GetObjectCommand({ Bucket: B2_BUCKET, Key: row.source_key }), { expiresIn: 3600 });
      return res.redirect(302, url);
    } catch (e) { console.error('B2 playback signing error:', e); return res.status(502).end('B2 playback unavailable'); }
  }
  if (row.source_url) return res.redirect(row.source_url);
  if (!row.telegram_file_id || !bot) return res.status(404).end('Media source unavailable');
  try {
    const file = await bot.api.getFile(row.telegram_file_id);
    const range = req.headers.range;
    const tg = await fetch(`https://api.telegram.org/file/bot${BOT_TOKEN}/${file.file_path}`, { headers: range ? { Range: range } : {} });
    if (!tg.ok && tg.status !== 206) return res.status(502).end('Telegram media unavailable');    res.status(tg.status);
    res.setHeader('Content-Type', tg.headers.get('content-type') || 'video/mp4');
    res.setHeader('Cache-Control', 'private, max-age=1800');
    res.setHeader('Accept-Ranges', tg.headers.get('accept-ranges') || 'bytes');
    for (const h of ['content-length','content-range']) { const value = tg.headers.get(h); if (value) res.setHeader(h, value); }
    if (tg.body) require('stream').Readable.fromWeb(tg.body).pipe(res); else res.status(502).end();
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
app.get('/api/favorites', telegramAuth, async (req, res) => {
  await saveUser(req.telegramUser);
  const age16Allowed=await hasAge16Access(req.telegramUser.id);
  const q = await pool.query(`SELECT s.* FROM favorites f JOIN series s ON s.id=f.series_id LEFT JOIN catalogs c ON c.id=s.catalog_id WHERE f.user_id=$1 AND s.slug=ANY($2::text[]) AND (COALESCE(c.min_age,0)<16 OR (COALESCE(c.min_age,0)<18 AND $3::boolean)) ORDER BY f.created_at DESC`, [req.telegramUser.id,[...AGE_16_ALLOWED_SLUGS],age16Allowed]);
  res.json({ series: q.rows });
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
 const [catalogs,series,episodes,users,imports,a7,a30,n7,deliveries]=await Promise.all([
 pool.query('SELECT COUNT(*)::int AS n FROM catalogs'),pool.query('SELECT COUNT(*)::int AS n FROM series'),pool.query('SELECT COUNT(*)::int AS n FROM episodes'),pool.query('SELECT COUNT(*)::int AS n FROM users'),pool.query("SELECT COUNT(*)::int AS n FROM media_imports WHERE status='draft'"),pool.query("SELECT COUNT(*)::int AS n FROM users WHERE last_seen_at>NOW()-INTERVAL '7 days'"),pool.query("SELECT COUNT(*)::int AS n FROM users WHERE last_seen_at>NOW()-INTERVAL '30 days'"),pool.query("SELECT COUNT(*)::int AS n FROM users WHERE created_at>NOW()-INTERVAL '7 days'"),pool.query('SELECT COUNT(*)::int AS n FROM episode_deliveries')]);
 res.json({catalogs:catalogs.rows[0].n,series:series.rows[0].n,episodes:episodes.rows[0].n,users:users.rows[0].n,drafts:imports.rows[0].n,active7:a7.rows[0].n,active30:a30.rows[0].n,new7:n7.rows[0].n,deliveries:deliveries.rows[0].n});
});
app.get('/api/admin/settings',adminAuth,async(_req,res)=>{const q=await pool.query('SELECT required_channel FROM app_settings WHERE id=1');res.json({required_channel:q.rows[0]?.required_channel||''});});
app.put('/api/admin/settings',adminAuth,async(req,res)=>{
 const channel=String(req.body?.required_channel||'').trim().replace(/^@/,'').replace(/^https?:\/\/(www\.)?t\.me\//i,'').replace(/\/$/,'');
 if(channel&&!/^[a-zA-Z0-9_]{5,32}$/.test(channel))return res.status(400).json({error:'Укажите публичный @username, например Yupikex_tg.'});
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
    const runBroadcasts=async()=>{try{
      const due=await pool.query("SELECT id,message,cursor_id FROM broadcasts WHERE status IN ('scheduled','sending') AND scheduled_at<=NOW() ORDER BY scheduled_at LIMIT 1");if(!due.rowCount)return;
      const job=due.rows[0];await pool.query("UPDATE broadcasts SET status='sending',started_at=COALESCE(started_at,NOW()) WHERE id=$1",[job.id]);
      const batch=await pool.query('SELECT telegram_id FROM users WHERE telegram_id>$1 ORDER BY telegram_id LIMIT 12',[job.cursor_id||0]);
      if(!batch.rowCount){await pool.query("UPDATE broadcasts SET status='completed',completed_at=NOW() WHERE id=$1",[job.id]);return;}
      let cursor=job.cursor_id||0,sent=0,failed=0;for(const u of batch.rows){try{await bot.api.sendMessage(u.telegram_id,job.message);sent++;}catch{failed++;}cursor=u.telegram_id;}
      await pool.query('UPDATE broadcasts SET cursor_id=$2,sent_count=sent_count+$3,failed_count=failed_count+$4 WHERE id=$1',[job.id,cursor,sent,failed]);await new Promise(r=>setTimeout(r,1000));
    }catch(e){console.error('Broadcast worker:',e);}};
    setInterval(runBroadcasts,1500).unref();runBroadcasts();
    // Automatic deletion of delivered episode messages is disabled globally.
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
}); + (offset + i + 1)).join(',') + ",'tvmaze',false)");
        }
        await pool.query(
          'INSERT INTO episodes(season_id,episode_number,title,description,duration,source_url,source_key,source_type,published) VALUES ' +
          tuples.join(',') +
          ' ON CONFLICT(season_id,episode_number) DO UPDATE SET ' +
          'title=CASE WHEN episodes.telegram_file_id IS NULL THEN EXCLUDED.title ELSE episodes.title END,' +
          'description=CASE WHEN episodes.telegram_file_id IS NULL THEN EXCLUDED.description ELSE episodes.description END,' +
          'duration=CASE WHEN episodes.telegram_file_id IS NULL THEN EXCLUDED.duration ELSE episodes.duration END,' +
          'source_url=CASE WHEN episodes.telegram_file_id IS NULL THEN EXCLUDED.source_url ELSE episodes.source_url END,' +
          'source_key=CASE WHEN episodes.telegram_file_id IS NULL THEN EXCLUDED.source_key ELSE episodes.source_key END,' +
          "source_type=CASE WHEN episodes.telegram_file_id IS NULL THEN 'tvmaze' ELSE episodes.source_type END",
          params
        );
        importedEpisodes += regular.length;
      }
      pendingTvmaze.delete(String(ctx.from.id));
      return ctx.editMessageText(
        '✅ Импорт TVmaze завершён.\n\nКарточка: ' + seriesResult.rows[0].title +
        '\nСезонов обработано: ' + importedSeasons +
        '\nЭпизодов из TVmaze: ' + importedEpisodes +
        '\n\nМетаданные добавлены без перезаписи существующих Telegram File ID. Новые серии оставлены черновиками до привязки видео через /setvideo.'
      );
    } catch (error) {
      console.error('TVmaze import failed:', error);
      return ctx.reply('❌ Импорт TVmaze не завершился: ' + String(error.message || error).slice(0, 300));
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
  bot.command('cancel', async ctx => { pendingBotEdits.delete(String(ctx.from?.id)); if (typeof pendingSetVideo !== 'undefined') pendingSetVideo.delete(String(ctx.from?.id)); return ctx.reply('Изменение отменено.'); });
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
  const message=customMessage || ('<b>🔒 Доступ к Yupikx Library</b>\\n\\nЧтобы пользоваться библиотекой, подпишитесь на <b>@'+cleanChannel+'</b>, затем нажмите «Проверить подписку».');
  await bot.api.sendMessage(userId,message,{reply_markup:kb,parse_mode:'HTML',link_preview_options:{is_disabled:true}});
  return true;
}
async function subscriptionState(userId){
    const cfg=await pool.query("SELECT required_channel FROM app_settings WHERE id=1");
    const channel=String(cfg.rows[0]?.required_channel||'').replace(/^@/,'').trim();
    if(!channel)return {required:false,subscribed:true,channel:''};
    try{const m=await bot.api.getChatMember('@'+channel,userId);return {required:true,subscribed:['creator','administrator','member'].includes(m.status)||(m.status==='restricted'&&m.is_member),channel};}
    catch(e){console.warn('Subscription check failed:',e.description||e.message);return {required:true,subscribed:false,channel,unavailable:true};}
  }
  bot.command('start',async ctx=>{
    await saveUser(ctx.from);
    const previous = await pool.query('SELECT chat_id,message_id FROM bot_start_messages WHERE user_id=$1', [ctx.from.id]);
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
    const startArg=String(ctx.match||'').trim();
    const kb=new InlineKeyboard();
    if(APP_URL)kb.webApp(await getBotContent('button_open'),APP_URL);
    kb.url(await getBotContent('button_chat'),'https://t.me/c/1481416214/419965').row().url(await getBotContent('button_channel'),'https://t.me/Yupikex_tg');
    const message=fillBotContent(await getBotContent('welcome_main'), { name: ctx.from.first_name || '' });
    return sendStart(() => sendWelcome(message,{reply_markup:kb}));
  });
  bot.callbackQuery('check_yupikx_sub',async ctx=>{const sub=await subscriptionState(ctx.from.id);if(sub.subscribed){await ctx.answerCallbackQuery({text:'Подписка подтверждена!'});const kb=new InlineKeyboard();if(APP_URL)kb.webApp(await getBotContent('button_open'),APP_URL);kb.url(await getBotContent('button_channel'),'https://t.me/Yupikex_tg');return ctx.reply('✅ Подписка подтверждена! Теперь можно открыть библиотеку.',{reply_markup:kb});}await ctx.answerCallbackQuery({text:sub.unavailable?'Не удалось проверить канал. Попробуйте позже.':'Подписка пока не найдена. Сначала подпишитесь на канал.',show_alert:true});});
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
app.get('/api/catalog', async (req, res) => {
  const webUser = verifyTelegramInitData(req.headers['x-telegram-init-data']);
  const cfg = await pool.query('SELECT required_channel FROM app_settings WHERE id=1');
  const requiredChannel = String(cfg.rows[0]?.required_channel || '');
  if (requiredChannel && !webUser?.id) {
    return res.status(401).json({ error: 'Откройте библиотеку через Telegram-бота @YupikxLibary_bot.' });
  }
  if (webUser?.id) {
    await saveUser(webUser);
    if (requiredChannel) {
      try {
        const member = await bot.api.getChatMember('@' + requiredChannel, webUser.id);
        const subscribed = ['creator', 'administrator', 'member'].includes(member.status) ||
          (member.status === 'restricted' && member.is_member);
        if (!subscribed) {
          await sendSubscriptionPrompt(webUser.id, requiredChannel);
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
  const [catalogs, series] = await Promise.all([
    pool.query('SELECT id,title,description,badge_label,badge_color,min_age FROM catalogs WHERE min_age < 18 ORDER BY title'),
    pool.query(`SELECT s.*, c.title AS catalog_title,COALESCE(c.min_age,0) AS min_age,
      c.badge_label AS catalog_badge_label,c.badge_color AS catalog_badge_color,
      COALESCE(json_agg(json_build_object('id',se.id,'season_number',se.season_number,'title',se.title))
        FILTER (WHERE se.id IS NOT NULL), '[]') AS seasons
      FROM series s
      LEFT JOIN catalogs c ON c.id=s.catalog_id
      LEFT JOIN seasons se ON se.series_id=s.id
      WHERE s.slug=ANY($1::text[]) AND (COALESCE(c.min_age,0)<16 OR (COALESCE(c.min_age,0)<18 AND $2::boolean))
      GROUP BY s.id,c.id
      ORDER BY s.featured DESC,s.updated_at DESC`, [[...AGE_16_ALLOWED_SLUGS], age16Allowed])
  ]);
  return res.json({ series: series.rows, catalogs: catalogs.rows });});
app.get('/api/series/:slug', async (req, res) => {
  const cfg=await pool.query('SELECT required_channel FROM app_settings WHERE id=1');const requiredChannel=String(cfg.rows[0]?.required_channel||'');const webUser=verifyTelegramInitData(req.headers['x-telegram-init-data']);if(requiredChannel&&!webUser?.id)return res.status(401).json({error:'Откройте библиотеку через Telegram-бота @YupikxLibary_bot.'});if(requiredChannel){try{const m=await bot.api.getChatMember('@'+requiredChannel,webUser.id);if(!(['creator','administrator','member'].includes(m.status)||(m.status==='restricted'&&m.is_member))){await sendSubscriptionPrompt(webUser.id,requiredChannel);return res.status(403).json({error:'Для доступа к библиотеке подпишитесь на канал @'+requiredChannel+'.',required_channel:requiredChannel,open_bot:true});}}catch{return res.status(503).json({error:'Не удалось проверить подписку. Попробуйте позже.'});}}
  if (req.params.slug === 'avengers-doomsday') {
    if (!webUser?.id) return res.status(401).json({ error: 'Откройте карточку через Telegram, затем подпишитесь на @ShriftoGrammer.' });
    try {
      const member = await bot.api.getChatMember('@ShriftoGrammer', webUser.id);
      const subscribed = ['creator','administrator','member'].includes(member.status) ||
        (member.status === 'restricted' && member.is_member);
      if (!subscribed) {
        await sendSubscriptionPrompt(webUser.id, 'ShriftoGrammer', '<b>🔒 Карточка «Мстители: Судный день»</b>\\n\\nЧтобы открыть карточку, подпишитесь на <b>@ShriftoGrammer</b>, затем нажмите «Проверить подписку».');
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
  const episodes = await pool.query(`SELECT e.id,e.season_id,e.episode_number,e.title,e.description,e.duration,e.release_at,e.source_url
    FROM episodes e JOIN seasons s ON s.id=e.season_id
    WHERE s.series_id=$1 AND e.published=true ORDER BY s.season_number,e.episode_number`, [q.rows[0].id]);
  res.json({ series: q.rows[0], seasons: seasons.rows, episodes: episodes.rows });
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
    const caption = '🦉 ' + ep.series_title + ' · ' + deliveryLabel + '\n' + ep.title;
    const sent = await bot.api.sendVideo(user.id, ep.telegram_file_id, {
      caption,
      protect_content: true,
      supports_streaming: true,
      reply_markup: await buildEpisodeKeyboard(episodeId)
    });
    await client.query('COMMIT');
    return res.json({ ok: true, already_sent: false, message: 'Видео отправлено в чат с Yupikx.' });
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    console.error('One-time episode delivery error:', e);
    return res.status(502).json({ error: 'Не удалось отправить видео. Сначала откройте бота Yupikx и нажмите /start.' });
  } finally { client.release(); }
});
app.get('/api/episodes/:id/stream', async (req, res) => {
  const q = await pool.query(`SELECT e.telegram_file_id,e.source_url,e.source_key,COALESCE(c.min_age,0) AS min_age FROM episodes e JOIN seasons se ON se.id=e.season_id JOIN series s ON s.id=se.series_id LEFT JOIN catalogs c ON c.id=s.catalog_id WHERE e.id=$1 AND e.published=true AND s.slug=ANY($2::text[])`, [req.params.id,[...AGE_16_ALLOWED_SLUGS]]);
  if (!q.rowCount) return res.status(404).end('Not found');
  if (Number(q.rows[0].min_age || 0) >= 16) return res.status(403).end('Материалы 16+ доступны только через Telegram-бота после подтверждения возраста.');
  const row = q.rows[0];
  if (row.source_key && b2 && B2_BUCKET) {
    try {
      if (B2_PUBLIC_BASE_URL) return res.redirect(302, B2_PUBLIC_BASE_URL + '/' + row.source_key.split('/').map(encodeURIComponent).join('/'));
      const url = await getSignedUrl(b2, new GetObjectCommand({ Bucket: B2_BUCKET, Key: row.source_key }), { expiresIn: 3600 });
      return res.redirect(302, url);
    } catch (e) { console.error('B2 playback signing error:', e); return res.status(502).end('B2 playback unavailable'); }
  }
  if (row.source_url) return res.redirect(row.source_url);
  if (!row.telegram_file_id || !bot) return res.status(404).end('Media source unavailable');
  try {
    const file = await bot.api.getFile(row.telegram_file_id);
    const range = req.headers.range;
    const tg = await fetch(`https://api.telegram.org/file/bot${BOT_TOKEN}/${file.file_path}`, { headers: range ? { Range: range } : {} });
    if (!tg.ok && tg.status !== 206) return res.status(502).end('Telegram media unavailable');    res.status(tg.status);
    res.setHeader('Content-Type', tg.headers.get('content-type') || 'video/mp4');
    res.setHeader('Cache-Control', 'private, max-age=1800');
    res.setHeader('Accept-Ranges', tg.headers.get('accept-ranges') || 'bytes');
    for (const h of ['content-length','content-range']) { const value = tg.headers.get(h); if (value) res.setHeader(h, value); }
    if (tg.body) require('stream').Readable.fromWeb(tg.body).pipe(res); else res.status(502).end();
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
app.get('/api/favorites', telegramAuth, async (req, res) => {
  await saveUser(req.telegramUser);
  const age16Allowed=await hasAge16Access(req.telegramUser.id);
  const q = await pool.query(`SELECT s.* FROM favorites f JOIN series s ON s.id=f.series_id LEFT JOIN catalogs c ON c.id=s.catalog_id WHERE f.user_id=$1 AND s.slug=ANY($2::text[]) AND (COALESCE(c.min_age,0)<16 OR (COALESCE(c.min_age,0)<18 AND $3::boolean)) ORDER BY f.created_at DESC`, [req.telegramUser.id,[...AGE_16_ALLOWED_SLUGS],age16Allowed]);
  res.json({ series: q.rows });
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
 const [catalogs,series,episodes,users,imports,a7,a30,n7,deliveries]=await Promise.all([
 pool.query('SELECT COUNT(*)::int AS n FROM catalogs'),pool.query('SELECT COUNT(*)::int AS n FROM series'),pool.query('SELECT COUNT(*)::int AS n FROM episodes'),pool.query('SELECT COUNT(*)::int AS n FROM users'),pool.query("SELECT COUNT(*)::int AS n FROM media_imports WHERE status='draft'"),pool.query("SELECT COUNT(*)::int AS n FROM users WHERE last_seen_at>NOW()-INTERVAL '7 days'"),pool.query("SELECT COUNT(*)::int AS n FROM users WHERE last_seen_at>NOW()-INTERVAL '30 days'"),pool.query("SELECT COUNT(*)::int AS n FROM users WHERE created_at>NOW()-INTERVAL '7 days'"),pool.query('SELECT COUNT(*)::int AS n FROM episode_deliveries')]);
 res.json({catalogs:catalogs.rows[0].n,series:series.rows[0].n,episodes:episodes.rows[0].n,users:users.rows[0].n,drafts:imports.rows[0].n,active7:a7.rows[0].n,active30:a30.rows[0].n,new7:n7.rows[0].n,deliveries:deliveries.rows[0].n});
});
app.get('/api/admin/settings',adminAuth,async(_req,res)=>{const q=await pool.query('SELECT required_channel FROM app_settings WHERE id=1');res.json({required_channel:q.rows[0]?.required_channel||''});});
app.put('/api/admin/settings',adminAuth,async(req,res)=>{
 const channel=String(req.body?.required_channel||'').trim().replace(/^@/,'').replace(/^https?:\/\/(www\.)?t\.me\//i,'').replace(/\/$/,'');
 if(channel&&!/^[a-zA-Z0-9_]{5,32}$/.test(channel))return res.status(400).json({error:'Укажите публичный @username, например Yupikex_tg.'});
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
    const runBroadcasts=async()=>{try{
      const due=await pool.query("SELECT id,message,cursor_id FROM broadcasts WHERE status IN ('scheduled','sending') AND scheduled_at<=NOW() ORDER BY scheduled_at LIMIT 1");if(!due.rowCount)return;
      const job=due.rows[0];await pool.query("UPDATE broadcasts SET status='sending',started_at=COALESCE(started_at,NOW()) WHERE id=$1",[job.id]);
      const batch=await pool.query('SELECT telegram_id FROM users WHERE telegram_id>$1 ORDER BY telegram_id LIMIT 12',[job.cursor_id||0]);
      if(!batch.rowCount){await pool.query("UPDATE broadcasts SET status='completed',completed_at=NOW() WHERE id=$1",[job.id]);return;}
      let cursor=job.cursor_id||0,sent=0,failed=0;for(const u of batch.rows){try{await bot.api.sendMessage(u.telegram_id,job.message);sent++;}catch{failed++;}cursor=u.telegram_id;}
      await pool.query('UPDATE broadcasts SET cursor_id=$2,sent_count=sent_count+$3,failed_count=failed_count+$4 WHERE id=$1',[job.id,cursor,sent,failed]);await new Promise(r=>setTimeout(r,1000));
    }catch(e){console.error('Broadcast worker:',e);}};
    setInterval(runBroadcasts,1500).unref();runBroadcasts();
    // Automatic deletion of delivered episode messages is disabled globally.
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