const express = require('express');
const path = require('path');
const http = require('http');
const { WebSocketServer, WebSocket } = require('ws');
const crypto = require('crypto');
const { Pool } = require('pg');
const { Bot, InlineKeyboard, webhookCallback } = require('grammy');
const { S3Client, PutObjectCommand, GetObjectCommand, HeadObjectCommand, DeleteObjectCommand, PutBucketCorsCommand } = require('@aws-sdk/client-s3');
const { getSignedUrl } = require('@aws-sdk/s3-request-presigner');

const app = express();
const httpServer = http.createServer(app);
const watchWss = new WebSocketServer({ noServer: true, maxPayload: 16384 });
const watchSockets = new Map();
const PORT = process.env.PORT || 10000;
const BOT_TOKEN = process.env.BOT_TOKEN || '';
const APP_URL = process.env.APP_URL || '';
const CHANNEL_USERNAME = (process.env.YUPIKX_CHANNEL || 'Yupikex_tg').replace(/^@/, '').toLowerCase();
const ADMIN_IDS = new Set((process.env.ADMIN_IDS || '').split(',').map(x => x.trim()).filter(Boolean));
const OWNER_USERNAME = 'elvarqceo';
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
const B2_BUCKET = process.env.B2_BUCKET_NAME || '';
const B2_REGION = process.env.B2_REGION || '';
const B2_ENDPOINT = process.env.B2_ENDPOINT || (B2_REGION ? `https://s3.${B2_REGION}.backblazeb2.com` : '');
const b2 = B2_ENDPOINT && B2_REGION && process.env.B2_KEY_ID && process.env.B2_APPLICATION_KEY
  ? new S3Client({ region: B2_REGION, endpoint: B2_ENDPOINT, forcePathStyle: true, credentials: { accessKeyId: process.env.B2_KEY_ID, secretAccessKey: process.env.B2_APPLICATION_KEY } }) : null;
const B2_PUBLIC_BASE_URL = (process.env.B2_PUBLIC_BASE_URL || '').replace(/\/$/, '');
const WATCH_BUCKET = process.env.YUPIKX_STORAGE_BUCKET || '';
const watchStorage = process.env.AWS_ACCESS_KEY_ID && process.env.AWS_SECRET_ACCESS_KEY && process.env.AWS_ENDPOINT_URL_S3 && process.env.AWS_REGION
  ? new S3Client({ region: process.env.AWS_REGION, endpoint: process.env.AWS_ENDPOINT_URL_S3, forcePathStyle: true, credentials: { accessKeyId: process.env.AWS_ACCESS_KEY_ID, secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY } }) : null;

app.use(express.json({ limit: '3mb' }));
app.use(express.static(path.join(__dirname, 'public'), {
  maxAge: '1h',
  etag: true,
  lastModified: true,
  setHeaders(res) {
    res.setHeader('Cache-Control', 'public, max-age=3600, stale-while-revalidate=86400');
  }
}));

async function initDb() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS app_settings (id INTEGER PRIMARY KEY DEFAULT 1 CHECK(id=1), required_channel TEXT DEFAULT '', updated_at TIMESTAMPTZ DEFAULT NOW());
    INSERT INTO app_settings(id,required_channel) VALUES(1,'') ON CONFLICT(id) DO NOTHING;
    CREATE TABLE IF NOT EXISTS broadcasts (id BIGSERIAL PRIMARY KEY, message TEXT NOT NULL, scheduled_at TIMESTAMPTZ NOT NULL, status TEXT NOT NULL DEFAULT 'scheduled', cursor_id BIGINT DEFAULT 0, sent_count INTEGER DEFAULT 0, failed_count INTEGER DEFAULT 0, created_by BIGINT, created_at TIMESTAMPTZ DEFAULT NOW(), started_at TIMESTAMPTZ, completed_at TIMESTAMPTZ);
    CREATE INDEX IF NOT EXISTS broadcasts_due_idx ON broadcasts(scheduled_at) WHERE status IN ('scheduled','sending');
    CREATE TABLE IF NOT EXISTS users (
      telegram_id BIGINT PRIMARY KEY, username TEXT, first_name TEXT,
      last_name TEXT, photo_url TEXT, created_at TIMESTAMPTZ DEFAULT NOW(),
      last_seen_at TIMESTAMPTZ DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS series (
      id BIGSERIAL PRIMARY KEY, title TEXT NOT NULL, slug TEXT UNIQUE NOT NULL,
      description TEXT DEFAULT '', poster_url TEXT DEFAULT '', banner_url TEXT DEFAULT '',
      genres TEXT[] DEFAULT '{}', year INTEGER, status TEXT DEFAULT 'ongoing',
      featured BOOLEAN DEFAULT FALSE, created_at TIMESTAMPTZ DEFAULT NOW(),
      updated_at TIMESTAMPTZ DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS catalogs (id BIGSERIAL PRIMARY KEY,title TEXT NOT NULL UNIQUE,description TEXT DEFAULT '',created_at TIMESTAMPTZ DEFAULT NOW());
    CREATE TABLE IF NOT EXISTS admin_users (telegram_id BIGINT PRIMARY KEY, username TEXT NOT NULL, added_by BIGINT, created_at TIMESTAMPTZ DEFAULT NOW());
    ALTER TABLE series ADD COLUMN IF NOT EXISTS catalog_id BIGINT REFERENCES catalogs(id) ON DELETE SET NULL;
    ALTER TABLE catalogs ADD COLUMN IF NOT EXISTS badge_label TEXT DEFAULT '';
    ALTER TABLE catalogs ADD COLUMN IF NOT EXISTS badge_color TEXT DEFAULT 'gold';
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
    CREATE TABLE IF NOT EXISTS watch_media_assets (
      episode_id BIGINT PRIMARY KEY REFERENCES episodes(id) ON DELETE CASCADE,
      bucket_name TEXT NOT NULL,
      object_key TEXT NOT NULL UNIQUE,
      content_type TEXT NOT NULL DEFAULT 'video/mp4',
      file_size BIGINT NOT NULL DEFAULT 0,
      uploaded_by BIGINT,
      created_at TIMESTAMPTZ DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS watch_rooms (
      id BIGSERIAL PRIMARY KEY,
      host_id BIGINT NOT NULL,
      episode_id BIGINT NOT NULL REFERENCES episodes(id) ON DELETE CASCADE,
      invite_hash TEXT NOT NULL UNIQUE,
      status TEXT NOT NULL DEFAULT 'waiting',
      playback_status TEXT NOT NULL DEFAULT 'paused',
      position_seconds DOUBLE PRECISION NOT NULL DEFAULT 0,
      host_disconnected_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ DEFAULT NOW(),
      updated_at TIMESTAMPTZ DEFAULT NOW(),
      expires_at TIMESTAMPTZ NOT NULL DEFAULT NOW()+INTERVAL '6 hours'
    );
    CREATE INDEX IF NOT EXISTS watch_rooms_status_idx ON watch_rooms(status,expires_at);
    CREATE TABLE IF NOT EXISTS watch_participants (
      room_id BIGINT NOT NULL REFERENCES watch_rooms(id) ON DELETE CASCADE,
      user_id BIGINT NOT NULL,
      joined_at TIMESTAMPTZ DEFAULT NOW(),
      last_seen_at TIMESTAMPTZ DEFAULT NOW(),
      connected BOOLEAN NOT NULL DEFAULT FALSE,
      PRIMARY KEY(room_id,user_id)
    );
    CREATE TABLE IF NOT EXISTS watch_messages (
      id BIGSERIAL PRIMARY KEY,
      room_id BIGINT NOT NULL REFERENCES watch_rooms(id) ON DELETE CASCADE,
      user_id BIGINT NOT NULL,
      message TEXT NOT NULL,
      created_at TIMESTAMPTZ DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS watch_messages_room_idx ON watch_messages(room_id,id DESC);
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
  if (watchStorage && WATCH_BUCKET) {
    try {
      const appOrigin = new URL(APP_URL || 'https://yupikx-library.onrender.com').origin;
      await watchStorage.send(new PutBucketCorsCommand({
        Bucket: WATCH_BUCKET,
        CORSConfiguration: { CORSRules: [{
          AllowedOrigins: [...new Set([appOrigin, 'https://yupikx-library.onrender.com'])],
          AllowedMethods: ['GET', 'PUT', 'HEAD'],
          AllowedHeaders: ['*'],
          ExposeHeaders: ['ETag', 'Content-Length', 'Content-Range', 'Accept-Ranges'],
          MaxAgeSeconds: 3600
        }] }
      }));
      console.log('Yupikx Watch Party storage CORS configured.');
    } catch (e) {
      console.error('Watch Party storage CORS setup failed:', e.message);
    }
  }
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
  const user = verifyTelegramInitData(req.headers['x-telegram-init-data']);
  if (!user?.id) return res.status(401).json({ error: 'Open Yupikx Library inside Telegram to continue.' });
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
function watchInviteHash(token){return crypto.createHash('sha256').update(String(token)).digest('hex');}
function makeWatchTicket(roomId,userId){
  const payload=Buffer.from(JSON.stringify({roomId:Number(roomId),userId:String(userId),exp:Date.now()+90000})).toString('base64url');
  const sig=crypto.createHmac('sha256',BOT_TOKEN||'yupikx-watch-ticket').update(payload).digest('base64url');
  return payload+'.'+sig;
}
function readWatchTicket(ticket){
  try{
    const [payload,sig]=String(ticket||'').split('.');
    if(!payload||!sig)return null;
    const expected=crypto.createHmac('sha256',BOT_TOKEN||'yupikx-watch-ticket').update(payload).digest();
    const actual=Buffer.from(sig,'base64url');
    if(expected.length!==actual.length||!crypto.timingSafeEqual(expected,actual))return null;
    const data=JSON.parse(Buffer.from(payload,'base64url').toString('utf8'));
    if(!data.roomId||!data.userId||data.exp<Date.now())return null;
    return data;
  }catch{return null;}
}
async function watchRoomDetails(roomId){
  const q=await pool.query(`SELECT r.id,r.host_id,r.episode_id,r.status,r.playback_status,r.position_seconds,r.updated_at,
    e.episode_number,e.title AS episode_title,se.season_number,s.title AS series_title
    FROM watch_rooms r JOIN episodes e ON e.id=r.episode_id JOIN seasons se ON se.id=e.season_id
    JOIN series s ON s.id=se.series_id WHERE r.id=$1`,[roomId]);
  if(!q.rowCount)return null;
  const p=await pool.query(`SELECT p.user_id,p.connected,u.username,u.first_name,u.last_name
    FROM watch_participants p LEFT JOIN users u ON u.telegram_id=p.user_id
    WHERE p.room_id=$1 ORDER BY p.joined_at`,[roomId]);
  return {...q.rows[0],participants:p.rows.map(x=>({id:String(x.user_id),name:[x.first_name,x.last_name].filter(Boolean).join(' ')||x.username||'Участник',username:x.username||'',connected:x.connected}))};
}
async function broadcastWatchRoom(roomId){
  const state=await watchRoomDetails(roomId);const sockets=watchSockets.get(Number(roomId));
  if(!sockets||!state)return;
  const data=JSON.stringify({type:'room_state',room:state});
  for(const ws of sockets)if(ws.readyState===WebSocket.OPEN)ws.send(data);
}
async function signedWatchMediaUrl(episodeId){
  if(!watchStorage||!WATCH_BUCKET)throw new Error('Watch Party storage is unavailable');
  const q=await pool.query('SELECT object_key,content_type FROM watch_media_assets WHERE episode_id=$1',[episodeId]);
  if(!q.rowCount)throw new Error('Для этой серии ещё не загружено видео Watch Party.');
  return {url:await getSignedUrl(watchStorage,new GetObjectCommand({Bucket:WATCH_BUCKET,Key:q.rows[0].object_key}),{expiresIn:3600}),content_type:q.rows[0].content_type};
}
async function watchSubscriptionAuth(req,res,next){
  try{
    const cfg=await pool.query('SELECT required_channel FROM app_settings WHERE id=1');
    const channel=String(cfg.rows[0]?.required_channel||'').replace(/^@/,'').trim();
    if(!channel)return next();
    if(!bot)return res.status(503).json({error:'Проверка подписки временно недоступна.'});
    const member=await bot.api.getChatMember('@'+channel,req.telegramUser.id);
    const ok=['creator','administrator','member'].includes(member.status)||(member.status==='restricted'&&member.is_member);
    if(!ok)return res.status(403).json({error:'Для доступа к Watch Party подпишитесь на канал @'+channel+'.'});
    return next();
  }catch(e){console.warn('Watch Party subscription check failed:',e.description||e.message);return res.status(503).json({error:'Не удалось проверить подписку. Попробуйте позже.'});}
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
async function buildEpisodeKeyboard(episodeId) {
  const current = await pool.query(`SELECT e.id,e.episode_number,se.season_number,s.id AS series_id
    FROM episodes e JOIN seasons se ON se.id=e.season_id JOIN series s ON s.id=se.series_id
    WHERE e.id=$1 AND e.published=true`, [episodeId]);
  if (!current.rowCount) return new InlineKeyboard();
  const list = await pool.query(`SELECT e.id FROM episodes e
    JOIN seasons se ON se.id=e.season_id
    WHERE se.series_id=$1 AND e.published=true
      AND (e.release_at IS NULL OR e.release_at<=NOW())
    ORDER BY se.season_number,e.episode_number`, [current.rows[0].series_id]);
  const index = list.rows.findIndex(x => Number(x.id) === Number(episodeId));
  const kb = new InlineKeyboard();
  if (index > 0) kb.text('⬅️ Предыдущий', 'yxnav:' + list.rows[index - 1].id + ':open');
  if (index >= 0 && index < list.rows.length - 1) kb.text('Следующий ➡️', 'yxnav:' + list.rows[index + 1].id + ':open');
  if (index > 0 || index >= 0 && index < list.rows.length - 1) kb.row();
  kb.text('👍 Лайк', 'yxreact:' + episodeId + ':1')
    .text('👎 Дизлайк', 'yxreact:' + episodeId + ':-1')
    .row();
  const shareText = [
    '🦉 Загляни в Yupikx Library!',
    '',
    '🍿 В боте @YupikxLibary_bot собраны фильмы, сериалы, аниме и мультфильмы.',
    'Выбирай интересную историю и открывай библиотеку прямо в Telegram!'
  ].join('\n');
  const shareUrl = 'https://t.me/share/url?url=' + encodeURIComponent('https://t.me/YupikxLibary_bot') + '&text=' + encodeURIComponent(shareText);
  kb.url('↗️ Поделиться', shareUrl);
  return kb;
}
async function sendEpisodeToChat(chatId, userId, episodeId, oldMessageId = null) {
  const q = await pool.query(`SELECT e.id,e.title,e.episode_number,e.telegram_file_id,e.message_ttl_minutes,
      s.title AS series_title
    FROM episodes e JOIN seasons se ON se.id=e.season_id JOIN series s ON s.id=se.series_id
    WHERE e.id=$1 AND e.published=true AND (e.release_at IS NULL OR e.release_at<=NOW())`, [episodeId]);
  if (!q.rowCount || !q.rows[0].telegram_file_id) throw new Error('Видео этой серии сейчас недоступно.');
  const ep = q.rows[0];
  const ttlMinutes = Math.max(5, Math.min(1440, Number(ep.message_ttl_minutes) || Number(process.env.EPISODE_MESSAGE_TTL_MINUTES) || 30));
  const caption = '🦉 ' + ep.series_title + ' · Серия ' + ep.episode_number + '\n' +
    ep.title + '\n\n⏳ Видео автоматически удалится через ' + ttlMinutes + ' мин.';
  const sent = await bot.api.sendVideo(chatId, ep.telegram_file_id, {
    caption, protect_content: true, supports_streaming: true,
    reply_markup: await buildEpisodeKeyboard(episodeId)
  });
  if (oldMessageId) {
    try { await bot.api.deleteMessage(chatId, Number(oldMessageId)); }
    catch (e) { console.warn('Previous episode message could not be deleted:', e.description || e.message); }
    await pool.query('UPDATE episode_deliveries SET deleted_at=NOW() WHERE chat_id=$1 AND message_id=$2 AND deleted_at IS NULL', [chatId, oldMessageId]);
  }
  await pool.query(`INSERT INTO episode_deliveries(user_id,episode_id,chat_id,message_id,delete_at)
    VALUES($1,$2,$3,$4,NOW()+($5 * INTERVAL '1 minute'))`,
    [userId, episodeId, chatId, sent.message_id, ttlMinutes]);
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
      return sent;
    };
    const sub=await subscriptionState(ctx.from.id);
    if(sub.required&&!sub.subscribed){
      const kb=new InlineKeyboard()
        .url('📢 Подписаться на канал','https://t.me/'+sub.channel)
        .row()
        .text('↻ Проверить подписку','check_yupikx_sub');
      const message=`<b>YUPIKX LIBRARY</b>

Добро пожаловать!

<blockquote>Каталог сериалов, избранное и новые серии — в одном месте.</blockquote>

Чтобы открыть библиотеку, подпишитесь на <b>@${sub.channel}</b>, затем нажмите «Проверить подписку».

Бот нужен для запуска библиотеки, получения запрошенных серий и уведомлений.`;
      return sendStart(() => ctx.reply(message,{reply_markup:kb,parse_mode:'HTML',link_preview_options:{is_disabled:true}}));
    }
    const startArg=String(ctx.match||'').trim();
    const kb=new InlineKeyboard();
    if(APP_URL)kb.webApp('🦉 Открыть библиотеку',APP_URL);
    kb.url('💬 Чат Yupikx','https://t.me/c/1481416214/419965').row().url('📢 Официальный канал','https://t.me/Yupikex_tg');
    const message=`<b>YUPIKX LIBRARY</b>

Добро пожаловать в библиотеку!

<blockquote>Сериалы, избранное и получение доступных серий — в одном месте.</blockquote>

<b>Как это работает</b>
1. Откройте каталог и выберите сериал.
2. Добавьте понравившиеся проекты в избранное.
3. Запросите доступную серию — бот отправит её вам в Telegram.

<b>Зачем нужен бот?</b>
Через него открывается библиотека, приходят запрошенные серии и важные уведомления.

Новости и обновления публикуются в <a href="https://t.me/Yupikex_tg">официальном канале Yupikx</a>.`;
    if(process.env.WELCOME_PHOTO_URL){
      return sendStart(() => ctx.replyWithPhoto(process.env.WELCOME_PHOTO_URL,{caption:message,reply_markup:kb,parse_mode:'HTML'}));
    }
    return sendStart(() => ctx.reply(message,{reply_markup:kb,parse_mode:'HTML',link_preview_options:{is_disabled:true}}));
  });
  bot.callbackQuery('check_yupikx_sub',async ctx=>{const sub=await subscriptionState(ctx.from.id);if(sub.subscribed){await ctx.answerCallbackQuery({text:'Подписка подтверждена!'});const kb=new InlineKeyboard();if(APP_URL)kb.webApp('🦉 Открыть Yupikx Library',APP_URL);kb.url('📢 Официальный канал','https://t.me/Yupikex_tg');return ctx.reply('✅ Подписка подтверждена! Теперь можно открыть библиотеку.',{reply_markup:kb});}await ctx.answerCallbackQuery({text:sub.unavailable?'Не удалось проверить канал. Попробуйте позже.':'Подписка пока не найдена. Сначала подпишитесь на канал.',show_alert:true});});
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
  bot.command('catalogs',async ctx=>{if(!isBotAdmin(ctx))return;const q=await pool.query('SELECT c.id,c.title,COUNT(s.id)::int AS n FROM catalogs c LEFT JOIN series s ON s.catalog_id=c.id GROUP BY c.id ORDER BY c.id');await ctx.reply(q.rows.length?q.rows.map(c=>'#'+c.id+' · '+c.title+' — '+c.n+' сериал(ов)').join('\n'):'Каталогов пока нет.');});
  bot.command('addcatalog',async ctx=>{if(!isBotAdmin(ctx))return;const title=ctx.match?.trim();if(!title)return ctx.reply('Формат: /addcatalog Название каталога');try{await pool.query('INSERT INTO catalogs(title) VALUES($1)',[title]);await ctx.reply('✅ Каталог «'+title+'» создан.');}catch(e){await ctx.reply(e.code==='23505'?'Такой каталог уже существует.':'Не удалось создать каталог.');}});
  bot.command('addseries',async ctx=>{if(!isBotAdmin(ctx))return;const p=(ctx.match||'').split('|').map(x=>x.trim());if(p.length<2||!p[0]||!p[1])return ctx.reply('Формат:\n/addseries ID каталога | Название | Год | Жанры через запятую');const id=Number(p[0]),title=p[1],year=Number(p[2])||null,genres=(p[3]||'').split(',').map(x=>x.trim()).filter(Boolean);if(!Number.isInteger(id)||id<1)return ctx.reply('ID каталога должен быть числом. Список: /catalogs');try{const c=await pool.query('SELECT id FROM catalogs WHERE id=$1',[id]);if(!c.rowCount)return ctx.reply('Каталог не найден. Проверьте /catalogs');await pool.query('INSERT INTO series(title,slug,year,genres,catalog_id) VALUES($1,$2,$3,$4,$5)',[title,safeSlug(title)+'-'+Date.now().toString(36),year,genres,id]);await ctx.reply('✅ Сериал «'+title+'» добавлен в каталог #'+id+'.');}catch(e){console.error(e);await ctx.reply('Не удалось добавить сериал.');}});
  bot.on('channel_post', ctx => captureTelegramPost(ctx, 'channel').catch(console.error));
  bot.on(['message:video', 'message:animation', 'message:document', 'message:photo', 'message:audio'], async ctx => {
    const u=ctx.from;if(!u)return;await saveUser(u);
    if(String(u.username||'').toLowerCase()===OWNER_USERNAME) await pool.query('INSERT INTO admin_users(telegram_id,username,added_by) VALUES($1,$2,$1) ON CONFLICT(telegram_id) DO UPDATE SET username=EXCLUDED.username',[u.id,u.username||OWNER_USERNAME]);
    const allowed=await pool.query('SELECT 1 FROM admin_users WHERE telegram_id=$1',[u.id]);if(!allowed.rowCount)return;
    await captureTelegramPost(ctx, 'admin').catch(console.error);
    await ctx.reply('✅ Видео получено и добавлено во входящие материалы. Его можно привязать к серии в админ-панели по file_id — скачивать файл на Render не требуется.');
  });
  bot.catch(err => console.error('Telegram bot error:', err));
}

if (bot) {
  app.post('/telegram/webhook', webhookCallback(bot, 'express'));
}

app.get('/api/health', async (_req, res) => {
  try { await pool.query('SELECT 1'); res.json({ ok: true, service: 'yupikx-library' }); }
  catch { res.status(503).json({ ok: false, database: 'unavailable' }); }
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
        if (!subscribed) return res.status(403).json({
          error: 'Для доступа к библиотеке подпишитесь на канал @' + requiredChannel + '.',
          required_channel: requiredChannel
        });
      } catch {
        return res.status(503).json({ error: 'Не удалось проверить подписку. Попробуйте позже.' });
      }
    }
  }

  if (catalogCache.payload && catalogCache.expiresAt > Date.now()) {
    res.setHeader('X-Yupikx-Cache', 'HIT');
    return res.json(catalogCache.payload);
  }

  const [catalogs, series] = await Promise.all([
    pool.query('SELECT id,title,description,badge_label,badge_color FROM catalogs ORDER BY title'),
    pool.query(`SELECT s.*, c.title AS catalog_title,
      c.badge_label AS catalog_badge_label,c.badge_color AS catalog_badge_color,
      COALESCE(json_agg(json_build_object('id',se.id,'season_number',se.season_number,'title',se.title))
        FILTER (WHERE se.id IS NOT NULL), '[]') AS seasons
      FROM series s
      LEFT JOIN catalogs c ON c.id=s.catalog_id
      LEFT JOIN seasons se ON se.series_id=s.id
      GROUP BY s.id,c.id
      ORDER BY s.featured DESC,s.updated_at DESC`)
  ]);
  catalogCache = {
    expiresAt: Date.now() + 20000,
    payload: { series: series.rows, catalogs: catalogs.rows }
  };
  res.setHeader('X-Yupikx-Cache', 'MISS');
  return res.json(catalogCache.payload);
});
app.get('/api/series/:slug', async (req, res) => {
  const cfg=await pool.query('SELECT required_channel FROM app_settings WHERE id=1');const requiredChannel=String(cfg.rows[0]?.required_channel||'');const webUser=verifyTelegramInitData(req.headers['x-telegram-init-data']);if(requiredChannel&&!webUser?.id)return res.status(401).json({error:'Откройте библиотеку через Telegram-бота @YupikxLibary_bot.'});if(requiredChannel){try{const m=await bot.api.getChatMember('@'+requiredChannel,webUser.id);if(!(['creator','administrator','member'].includes(m.status)||(m.status==='restricted'&&m.is_member)))return res.status(403).json({error:'Для доступа к библиотеке подпишитесь на канал @'+requiredChannel+'.'});}catch{return res.status(503).json({error:'Не удалось проверить подписку. Попробуйте позже.'});}}
  const q = await pool.query('SELECT * FROM series WHERE slug=$1', [req.params.slug]);
  if (!q.rowCount) return res.status(404).json({ error: 'Series not found' });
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
      WHERE e.id=$1 AND e.published=true`, [episodeId]);
    if (!found.rowCount) { await client.query('ROLLBACK'); return res.status(404).json({ error: 'Опубликованная серия не найдена.' }); }
    const ep = found.rows[0];
    const gate=await client.query('SELECT release_at,release_at>NOW() AS locked FROM episodes WHERE id=$1',[episodeId]);
    if(gate.rows[0]?.locked){await client.query('COMMIT');return res.status(423).json({error:'Серия ещё закрыта по таймеру.',release_at:gate.rows[0].release_at});}
    if (!ep.telegram_file_id && ep.source_url) { await client.query('COMMIT'); return res.json({ok:true,external:true,url:ep.source_url,message:'Открываем официальный просмотр на Yupikx.'}); }
    if (!ep.telegram_file_id) { await client.query('ROLLBACK'); return res.status(409).json({ error: 'Для этой серии не привязан Telegram-видеофайл. Администратору нужно добавить видео из Telegram.' }); }
    const active = await client.query(`SELECT id FROM episode_deliveries
      WHERE user_id=$1 AND episode_id=$2 AND deleted_at IS NULL AND delete_at>NOW()
      ORDER BY created_at DESC LIMIT 1`, [user.id, episodeId]);
    if (active.rowCount) {
      await client.query('COMMIT');
      return res.json({ ok: true, already_sent: true, message: 'Видео уже отправлено в чат с ботом. Откройте переписку с Yupikx.' });
    }
    const ttlMinutes = Math.max(5, Math.min(1440, Number(ep.message_ttl_minutes) || Number(process.env.EPISODE_MESSAGE_TTL_MINUTES) || 30));
    const deliveryLabel = ep.series_title === 'Твоё имя' ? 'Фильм' : 'Серия ' + ep.episode_number;
    const caption = '🦉 ' + ep.series_title + ' · ' + deliveryLabel + '\n' +
      ep.title + '\n\n⏳ Одноразовая выдача. Сообщение автоматически удалится через ' + ttlMinutes + ' мин.';
    const sent = await bot.api.sendVideo(user.id, ep.telegram_file_id, {
      caption,
      protect_content: true,
      supports_streaming: true,
      reply_markup: await buildEpisodeKeyboard(episodeId)
    });
    await client.query(`INSERT INTO episode_deliveries(user_id,episode_id,chat_id,message_id,delete_at)
      VALUES($1,$2,$3,$4,NOW()+($5 * INTERVAL '1 minute'))`,
      [user.id, episodeId, user.id, sent.message_id, ttlMinutes]);
    await client.query('COMMIT');
    return res.json({ ok: true, already_sent: false, message: 'Видео отправлено в чат с Yupikx. Оно автоматически удалится через ' + ttlMinutes + ' мин.' });
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    console.error('One-time episode delivery error:', e);
    return res.status(502).json({ error: 'Не удалось отправить видео. Сначала откройте бота Yupikx и нажмите /start.' });
  } finally { client.release(); }
});
app.get('/api/episodes/:id/stream', async (req, res) => {
  const q = await pool.query('SELECT telegram_file_id,source_url,source_key FROM episodes WHERE id=$1 AND published=true', [req.params.id]);
  if (!q.rowCount) return res.status(404).end('Not found');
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
    if (!tg.ok && tg.status !== 206) return res.status(502).end('Telegram media unavailable');
    res.status(tg.status);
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
  const exists = await pool.query('SELECT 1 FROM favorites WHERE user_id=$1 AND series_id=$2', [u.id, id]);
  if (exists.rowCount) await pool.query('DELETE FROM favorites WHERE user_id=$1 AND series_id=$2', [u.id, id]);
  else await pool.query('INSERT INTO favorites(user_id,series_id) VALUES($1,$2) ON CONFLICT DO NOTHING', [u.id, id]);
  res.json({ favorite: !exists.rowCount });
});
app.get('/api/favorites', telegramAuth, async (req, res) => {
  await saveUser(req.telegramUser);
  const q = await pool.query(`SELECT s.* FROM favorites f JOIN series s ON s.id=f.series_id WHERE f.user_id=$1 ORDER BY f.created_at DESC`, [req.telegramUser.id]);
  res.json({ series: q.rows });
});
app.get('/api/watch/catalog',telegramAuth,watchSubscriptionAuth,async(req,res)=>{
  await saveUser(req.telegramUser);
  const q=await pool.query(`SELECT e.id,e.episode_number,e.title,se.season_number,s.title AS series_title
    FROM episodes e JOIN seasons se ON se.id=e.season_id JOIN series s ON s.id=se.series_id
    JOIN watch_media_assets w ON w.episode_id=e.id
    WHERE e.published=true ORDER BY s.title,se.season_number,e.episode_number`);
  res.json({episodes:q.rows});
});
app.post('/api/watch/rooms',telegramAuth,watchSubscriptionAuth,async(req,res)=>{
  const episodeId=Number(req.body?.episode_id);
  if(!Number.isSafeInteger(episodeId)||episodeId<1)return res.status(400).json({error:'Выберите серию.'});
  const ep=await pool.query(`SELECT e.id FROM episodes e JOIN watch_media_assets w ON w.episode_id=e.id
    WHERE e.id=$1 AND e.published=true AND (e.release_at IS NULL OR e.release_at<=NOW())`,[episodeId]);
  if(!ep.rowCount)return res.status(404).json({error:'Для выбранной серии нет доступного видео Watch Party.'});
  await saveUser(req.telegramUser);
  const token=crypto.randomBytes(24).toString('base64url');
  const c=await pool.connect();
  try{
    await c.query('BEGIN');
    const active=await c.query("SELECT id FROM watch_rooms WHERE host_id=$1 AND status IN ('waiting','playing','paused') AND expires_at>NOW() LIMIT 1",[req.telegramUser.id]);
    if(active.rowCount){await c.query('ROLLBACK');return res.status(409).json({error:'У вас уже есть активная комната. Сначала завершите её.'});}
    const r=await c.query("INSERT INTO watch_rooms(host_id,episode_id,invite_hash,status) VALUES($1,$2,$3,'waiting') RETURNING id",[req.telegramUser.id,episodeId,watchInviteHash(token)]);
    await c.query('INSERT INTO watch_participants(room_id,user_id,connected) VALUES($1,$2,false)',[r.rows[0].id,req.telegramUser.id]);
    await c.query('COMMIT');
    res.status(201).json({room_id:r.rows[0].id,invite:token,invite_link:'https://t.me/YupikxLibary_bot?start=watch_'+token});
  }catch(e){await c.query('ROLLBACK').catch(()=>{});console.error('Watch room create failed:',e);res.status(500).json({error:'Не удалось создать комнату.'});}finally{c.release();}
});
app.post('/api/watch/rooms/:invite/join',telegramAuth,watchSubscriptionAuth,async(req,res)=>{
  const token=String(req.params.invite||'');
  if(!/^[A-Za-z0-9_-]{24,64}$/.test(token))return res.status(404).json({error:'Пригласительная ссылка недействительна.'});
  await saveUser(req.telegramUser);
  const c=await pool.connect();
  try{
    await c.query('BEGIN');
    const r=await c.query("SELECT * FROM watch_rooms WHERE invite_hash=$1 AND status IN ('waiting','playing','paused') AND expires_at>NOW() FOR UPDATE",[watchInviteHash(token)]);
    if(!r.rowCount){await c.query('ROLLBACK');return res.status(404).json({error:'Комната закрыта или ссылка недействительна.'});}
    const room=r.rows[0];
    await c.query('SELECT pg_advisory_xact_lock(hashtext($1))',['watch-room:'+room.id]);
    const exists=await c.query('SELECT 1 FROM watch_participants WHERE room_id=$1 AND user_id=$2',[room.id,req.telegramUser.id]);
    if(!exists.rowCount){
      const count=await c.query("SELECT COUNT(*)::int AS n FROM watch_participants WHERE room_id=$1 AND last_seen_at>NOW()-INTERVAL '10 minutes'",[room.id]);
      if(Number(count.rows[0].n)>=8){await c.query('ROLLBACK');return res.status(409).json({error:'Комната заполнена. Максимум — 8 участников.'});}
      await c.query('INSERT INTO watch_participants(room_id,user_id,connected) VALUES($1,$2,false)',[room.id,req.telegramUser.id]);
    }else{
      await c.query('UPDATE watch_participants SET last_seen_at=NOW() WHERE room_id=$1 AND user_id=$2',[room.id,req.telegramUser.id]);
    }
    const media=await c.query('SELECT object_key,content_type FROM watch_media_assets WHERE episode_id=$1',[room.episode_id]);
    if(!media.rowCount){await c.query('ROLLBACK');return res.status(404).json({error:'Видео этой серии недоступно.'});}
    await c.query('COMMIT');
    const signed=await signedWatchMediaUrl(room.episode_id);
    const details=await watchRoomDetails(room.id);
    const messages=await pool.query(`SELECT m.id,m.user_id,m.message,m.created_at,u.username,u.first_name
      FROM (SELECT * FROM watch_messages WHERE room_id=$1 ORDER BY id DESC LIMIT 40) m
      LEFT JOIN users u ON u.telegram_id=m.user_id ORDER BY m.id ASC`,[room.id]);
    res.json({room:details,media_url:signed.url,media_type:signed.content_type,messages:messages.rows.map(m=>({id:m.id,user_id:String(m.user_id),name:m.first_name||m.username||'Участник',message:m.message,created_at:m.created_at})),is_host:String(room.host_id)===String(req.telegramUser.id)});
  }catch(e){await c.query('ROLLBACK').catch(()=>{});console.error('Watch room join failed:',e);res.status(500).json({error:'Не удалось войти в комнату.'});}finally{c.release();}
});
app.post('/api/watch/rooms/:invite/ticket',telegramAuth,watchSubscriptionAuth,async(req,res)=>{
  const room=await pool.query("SELECT r.id FROM watch_rooms r JOIN watch_participants p ON p.room_id=r.id WHERE r.invite_hash=$1 AND p.user_id=$2 AND r.status IN ('waiting','playing','paused') AND r.expires_at>NOW()",[watchInviteHash(req.params.invite),req.telegramUser.id]);
  if(!room.rowCount)return res.status(403).json({error:'Сначала войдите в комнату.'});
  const ticket=makeWatchTicket(room.rows[0].id,req.telegramUser.id);
  const proto=String(req.headers['x-forwarded-proto']||req.protocol).split(',')[0];
  res.json({ws_url:(proto==='https'?'wss://':'ws://')+req.get('host')+'/ws/watch?ticket='+encodeURIComponent(ticket)});
});
app.post('/api/watch/rooms/:invite/leave',telegramAuth,watchSubscriptionAuth,async(req,res)=>{
  const q=await pool.query("SELECT id,host_id FROM watch_rooms WHERE invite_hash=$1 AND status IN ('waiting','playing','paused')",[watchInviteHash(req.params.invite)]);
  if(!q.rowCount)return res.json({ok:true});
  const room=q.rows[0];
  if(String(room.host_id)===String(req.telegramUser.id)){
    await pool.query("UPDATE watch_rooms SET status='closed',playback_status='paused',updated_at=NOW() WHERE id=$1",[room.id]);
  }else{
    await pool.query('DELETE FROM watch_participants WHERE room_id=$1 AND user_id=$2',[room.id,req.telegramUser.id]);
  }
  await broadcastWatchRoom(room.id);
  res.json({ok:true});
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
app.get('/api/admin/watch/episodes', adminAuth, async (_req,res) => {
  const q = await pool.query(`SELECT e.id,e.episode_number,e.title,se.season_number,s.title AS series_title,
    w.object_key,w.content_type,w.file_size,w.created_at AS uploaded_at
    FROM episodes e JOIN seasons se ON se.id=e.season_id JOIN series s ON s.id=se.series_id
    LEFT JOIN watch_media_assets w ON w.episode_id=e.id
    WHERE e.published=true ORDER BY s.title,se.season_number,e.episode_number`);
  res.json({episodes:q.rows});
});
app.post('/api/admin/watch-assets/upload-url', adminAuth, async (req,res) => {
  if (!watchStorage || !WATCH_BUCKET) return res.status(503).json({error:'Приватное хранилище Watch Party пока не настроено.'});
  const episodeId=Number(req.body?.episode_id),size=Number(req.body?.size||0);
  if(!Number.isSafeInteger(episodeId)||episodeId<1)return res.status(400).json({error:'Выберите эпизод.'});
  if(!Number.isFinite(size)||size<1||size>2*1024*1024*1024)return res.status(400).json({error:'Размер видео должен быть от 1 байта до 2 ГБ.'});
  const episode=await pool.query('SELECT id FROM episodes WHERE id=$1 AND published=true',[episodeId]);
  if(!episode.rowCount)return res.status(404).json({error:'Опубликованный эпизод не найден.'});
  const contentType=String(req.body?.content_type||'application/octet-stream').toLowerCase();
  if(!contentType.startsWith('video/')&&contentType!=='application/octet-stream')return res.status(400).json({error:'Можно загружать только видеофайлы.'});
  const filename=String(req.body?.filename||'video.mp4').replace(/[^a-zA-Z0-9._-]/g,'_').slice(-100)||'video.mp4';
  const objectKey='watch/episodes/'+episodeId+'/'+Date.now()+'-'+crypto.randomBytes(12).toString('hex')+'-'+filename;
  try{
    const uploadUrl=await getSignedUrl(watchStorage,new PutObjectCommand({Bucket:WATCH_BUCKET,Key:objectKey,ContentType:contentType}),{expiresIn:900});
    res.json({upload_url:uploadUrl,object_key:objectKey,content_type:contentType,expires_in:900});
  }catch(e){console.error('Watch Party upload signing failed:',e);res.status(500).json({error:'Не удалось подготовить загрузку в хранилище.'});}
});
app.post('/api/admin/watch-assets/complete', adminAuth, async (req,res) => {
  if (!watchStorage || !WATCH_BUCKET) return res.status(503).json({error:'Приватное хранилище Watch Party пока не настроено.'});
  const episodeId=Number(req.body?.episode_id),objectKey=String(req.body?.object_key||'');
  if(!Number.isSafeInteger(episodeId)||episodeId<1||!objectKey.startsWith('watch/episodes/'+episodeId+'/'))return res.status(400).json({error:'Некорректный эпизод или ключ видео.'});
  try{
    const head=await watchStorage.send(new HeadObjectCommand({Bucket:WATCH_BUCKET,Key:objectKey}));
    const contentType=String(head.ContentType||'application/octet-stream').toLowerCase(),size=Number(head.ContentLength||0);
    if(!contentType.startsWith('video/')&&contentType!=='application/octet-stream')return res.status(400).json({error:'В хранилище найден файл, который не распознан как видео.'});
    if(size<1||size>2*1024*1024*1024)return res.status(400).json({error:'Размер загруженного видео не подходит.'});
    const q=await pool.query(`INSERT INTO watch_media_assets(episode_id,bucket_name,object_key,content_type,file_size,uploaded_by)
      VALUES($1,$2,$3,$4,$5,$6)
      ON CONFLICT(episode_id) DO UPDATE SET bucket_name=EXCLUDED.bucket_name,object_key=EXCLUDED.object_key,
      content_type=EXCLUDED.content_type,file_size=EXCLUDED.file_size,uploaded_by=EXCLUDED.uploaded_by,created_at=NOW()
      RETURNING episode_id,object_key,content_type,file_size,created_at`,
      [episodeId,WATCH_BUCKET,objectKey,contentType,size,req.telegramUser.id]);
    res.json({ok:true,asset:q.rows[0]});
  }catch(e){console.error('Watch Party upload verification failed:',e);res.status(400).json({error:'Не удалось подтвердить загрузку. Проверьте, что файл полностью загружен.'});}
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
  const slug = safeSlug(b.slug || b.title);
  const q = await pool.query(`INSERT INTO series(title,slug,description,poster_url,banner_url,genres,year,status,featured,catalog_id)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
    [b.title.trim(), slug, b.description || '', b.poster_url || '', b.banner_url || '',
     Array.isArray(b.genres) ? b.genres : [], b.year || null, b.status || 'ongoing', !!b.featured,
     b.catalog_id ? Number(b.catalog_id) : (await pool.query("SELECT id FROM catalogs WHERE title='Основной каталог'")).rows[0]?.id || null]);
  res.status(201).json({ series: q.rows[0] });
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
  res.json({series:q.rows[0]});
});
app.get(['/admin','/admin/','/admin-panel','/admin-panel/'], (_req, res) => {
  res.setHeader('Cache-Control','no-store, no-cache, must-revalidate');
  res.sendFile(path.join(__dirname, 'public', 'admin.html'));
});
app.get('*', (req, res, next) => {
  if (req.path.startsWith('/api/')) return next();
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

watchWss.on('connection',async(ws,req,auth)=>{
  const roomId=Number(auth.roomId),userId=String(auth.userId);
  ws.watchUserId=userId;
  if(!watchSockets.has(roomId))watchSockets.set(roomId,new Set());
  watchSockets.get(roomId).add(ws);
  await pool.query('UPDATE watch_participants SET connected=true,last_seen_at=NOW() WHERE room_id=$1 AND user_id=$2',[roomId,userId]);
  if(String((await pool.query('SELECT host_id FROM watch_rooms WHERE id=$1',[roomId])).rows[0]?.host_id)===userId){
    await pool.query('UPDATE watch_rooms SET host_disconnected_at=NULL WHERE id=$1',[roomId]);
  }
  const state=await watchRoomDetails(roomId);
  if(state)ws.send(JSON.stringify({type:'room_state',room:state}));
  await broadcastWatchRoom(roomId);
  ws.on('message',async raw=>{
    try{
      const msg=JSON.parse(raw.toString());
      const roomQ=await pool.query("SELECT host_id,status FROM watch_rooms WHERE id=$1 AND status IN ('waiting','playing','paused') AND expires_at>NOW()",[roomId]);
      if(!roomQ.rowCount){ws.send(JSON.stringify({type:'error',message:'Комната закрыта.'}));ws.close(1008,'Room closed');return;}
      const isHost=String(roomQ.rows[0].host_id)===userId;
      if(msg.type==='ping'){
        await pool.query('UPDATE watch_participants SET last_seen_at=NOW(),connected=true WHERE room_id=$1 AND user_id=$2',[roomId,userId]);
        if(isHost)await pool.query('UPDATE watch_rooms SET host_disconnected_at=NULL WHERE id=$1',[roomId]);
        ws.send(JSON.stringify({type:'pong',at:Date.now()}));return;
      }
      if(msg.type==='chat'){
        const message=String(msg.message||'').trim().slice(0,500);
        if(!message)return;
        const q=await pool.query('INSERT INTO watch_messages(room_id,user_id,message) VALUES($1,$2,$3) RETURNING id,user_id,message,created_at',[roomId,userId,message]);
        const u=await pool.query('SELECT username,first_name FROM users WHERE telegram_id=$1',[userId]);
        const payload=JSON.stringify({type:'chat',item:{...q.rows[0],user_id:userId,name:u.rows[0]?.first_name||u.rows[0]?.username||'Участник'}});
        for(const peer of watchSockets.get(roomId)||[])if(peer.readyState===WebSocket.OPEN)peer.send(payload);
        return;
      }
      if(msg.type==='leave'){
        if(isHost)await pool.query("UPDATE watch_rooms SET status='closed',playback_status='paused',updated_at=NOW() WHERE id=$1",[roomId]);
        else await pool.query('DELETE FROM watch_participants WHERE room_id=$1 AND user_id=$2',[roomId,userId]);
        await broadcastWatchRoom(roomId);return;
      }
      if(msg.type==='control'||msg.type==='position'){
        if(!isHost){ws.send(JSON.stringify({type:'error',message:'Управлять воспроизведением может только создатель комнаты.'}));return;}
        if(msg.type==='position'){
          const pos=Math.max(0,Math.min(86400,Number(msg.position)||0));
          await pool.query('UPDATE watch_rooms SET position_seconds=$2,updated_at=NOW() WHERE id=$1',[roomId,pos]);
          await broadcastWatchRoom(roomId);return;
        }
        const action=String(msg.action||'');
        if(!['play','pause','seek','close'].includes(action))return;
        if(action==='close'){
          await pool.query("UPDATE watch_rooms SET status='closed',playback_status='paused',updated_at=NOW() WHERE id=$1",[roomId]);
        }else{
          const pos=Math.max(0,Math.min(86400,Number(msg.position)||0));
          const nextStatus=action==='play'?'playing':action==='pause'?'paused':roomQ.rows[0].status;
          const nextPlayback=action==='play'?'playing':action==='pause'?'paused':(roomQ.rows[0].status==='playing'?'playing':'paused');
          await pool.query('UPDATE watch_rooms SET position_seconds=$2,playback_status=$3,status=$4,updated_at=NOW() WHERE id=$1',
            [roomId,pos,nextPlayback,nextStatus]);
        }
        await broadcastWatchRoom(roomId);return;
      }
    }catch(e){console.error('Watch Party socket message failed:',e);ws.send(JSON.stringify({type:'error',message:'Не удалось обработать событие.'}));}
  });
  ws.on('close',async()=>{
    const set=watchSockets.get(roomId);if(set){set.delete(ws);if(!set.size)watchSockets.delete(roomId);}
    await pool.query('UPDATE watch_participants SET connected=false,last_seen_at=NOW() WHERE room_id=$1 AND user_id=$2',[roomId,userId]).catch(()=>{});
    const q=await pool.query('SELECT host_id FROM watch_rooms WHERE id=$1',[roomId]).catch(()=>({rows:[]}));
    const hostStillConnected=[...(watchSockets.get(roomId)||[])].some(peer=>peer.watchUserId===userId&&peer.readyState===WebSocket.OPEN);
    if(String(q.rows[0]?.host_id)===userId&&!hostStillConnected){
      await pool.query("UPDATE watch_rooms SET host_disconnected_at=NOW(),playback_status='paused',status='paused',updated_at=NOW() WHERE id=$1 AND status<>'closed'",[roomId]).catch(()=>{});
    }
    await broadcastWatchRoom(roomId).catch(()=>{});
  });
});
httpServer.on('upgrade',async(req,socket,head)=>{
  try{
    const url=new URL(req.url,'http://localhost');
    if(url.pathname!=='/ws/watch'){socket.destroy();return;}
    const origin=req.headers.origin;
    const allowedOrigin=new URL(APP_URL||'https://yupikx-library.onrender.com').origin;
    if(origin&&origin!==allowedOrigin){socket.destroy();return;}
    const auth=readWatchTicket(url.searchParams.get('ticket'));
    if(!auth){socket.destroy();return;}
    const valid=await pool.query("SELECT 1 FROM watch_rooms r JOIN watch_participants p ON p.room_id=r.id WHERE r.id=$1 AND p.user_id=$2 AND r.status IN ('waiting','playing','paused') AND r.expires_at>NOW()",[auth.roomId,auth.userId]);
    if(!valid.rowCount){socket.destroy();return;}
    watchWss.handleUpgrade(req,socket,head,ws=>watchWss.emit('connection',ws,req,auth));
  }catch(e){console.error('Watch Party websocket upgrade failed:',e);socket.destroy();}
});
initDb().then(async () => {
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
    const cleanupEpisodeMessages = async () => {
      try {
        const due = await pool.query(`SELECT id,chat_id,message_id FROM episode_deliveries
          WHERE deleted_at IS NULL AND delete_at<=NOW() ORDER BY delete_at LIMIT 30`);
        for (const item of due.rows) {
          try { await bot.api.deleteMessage(item.chat_id, Number(item.message_id)); }
          catch (e) { console.warn('Episode message deletion:', e.description || e.message); }
          await pool.query('UPDATE episode_deliveries SET deleted_at=NOW() WHERE id=$1 AND deleted_at IS NULL', [item.id]);
        }
      } catch (e) { console.error('Episode message cleanup failed:', e); }
    };
    setInterval(cleanupEpisodeMessages, 15000).unref();
    cleanupEpisodeMessages();
  }
  setInterval(async()=>{try{const q=await pool.query("UPDATE watch_rooms SET status='closed',playback_status='paused',updated_at=NOW() WHERE status IN ('waiting','playing','paused') AND (expires_at<=NOW() OR host_disconnected_at<NOW()-INTERVAL '2 minutes') RETURNING id");for(const r of q.rows)await broadcastWatchRoom(r.id);}catch(e){console.error('Watch Party room cleanup failed:',e);}},15000).unref();
  httpServer.listen(PORT, async () => {
    console.log('Yupikx Library listening on ' + PORT);
    if (bot) {
      try {
        const webhookUrl = new URL('/telegram/webhook', APP_URL || 'https://yupikx-library.onrender.com').toString();
        await bot.api.setWebhook(webhookUrl);
        console.log('Telegram webhook configured: ' + webhookUrl);
      } catch (error) {
        console.error('Telegram webhook setup failed:', error);
      }
    }
  });
}).catch(err => { console.error('Database initialization failed:', err); process.exit(1); });