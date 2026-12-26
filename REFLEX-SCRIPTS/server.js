require("dotenv").config();
const crypto = require("node:crypto");
const path = require("node:path");
const express = require("express");
const helmet = require("helmet");
const { Pool } = require("pg");
const { Telegraf, Markup } = require("telegraf");

const required = ["DATABASE_URL"];
const missing = required.filter((key) => !process.env[key]);
if (missing.length) {
  console.error("Missing environment variables: " + missing.join(", "));
  process.exit(1);
}
const app = express();
const port = Number(process.env.PORT || 10000);
const appUrl = (process.env.APP_URL || process.env.RENDER_EXTERNAL_URL || "").replace(/\/$/, "");
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.PG_SSL === "false" ? false : { rejectUnauthorized: false },
  max: 5, idleTimeoutMillis: 30000, connectionTimeoutMillis: 10000
});
app.use(helmet({ contentSecurityPolicy: false }));
app.use(express.json({ limit: "32kb" }));
app.use(express.static(path.join(process.cwd(), "public")));

function verifyTelegramInitData(initData) {
  if (!initData) return null;
  const params = new URLSearchParams(initData);
  const hash = params.get("hash");
  if (!hash || !/^[a-f0-9]{64}$/i.test(hash)) return null;
  params.delete("hash");
  const authDate = Number(params.get("auth_date") || 0);
  if (!authDate || Date.now() / 1000 - authDate > 86400) return null;
  const check = Array.from(params.entries()).sort((a, b) => a[0].localeCompare(b[0]))
    .map(([key, value]) => key + "=" + value).join("\n");
  const botToken = process.env.BOT_TOKEN;
  if (!botToken) return null;
  const secret = crypto.createHmac("sha256", "WebAppData").update(botToken).digest();
  const expected = crypto.createHmac("sha256", secret).update(check).digest("hex");
  const actualBuffer = Buffer.from(hash, "hex");
  const expectedBuffer = Buffer.from(expected, "hex");
  if (actualBuffer.length !== expectedBuffer.length || !crypto.timingSafeEqual(actualBuffer, expectedBuffer)) return null;
  try {
    const user = JSON.parse(params.get("user") || "null");
    return user && user.id ? user : null;
  } catch { return null; }
}
function telegramAuth(req, res, next) {
  const user = verifyTelegramInitData(req.get("x-telegram-init-data"));
  if (!user) return res.status(401).json({ error: "Open this app from Telegram to continue." });
  req.telegramUser = user;
  next();
}
async function isAdmin(user) {
  const username = String(user.username || "").replace(/^@/, "").toLowerCase();
  const envAdmins = (process.env.ADMIN_USERNAMES || "Rost1ksOfficial").split(",")
    .map((v) => v.trim().replace(/^@/, "").toLowerCase()).filter(Boolean);
  if (envAdmins.includes(username)) return true;
  const result = await pool.query("SELECT 1 FROM admins WHERE lower(telegram_username) = $1 LIMIT 1", [username]);
  return result.rowCount > 0;
}
app.get("/healthz", async (_req, res) => {
  try { await pool.query("SELECT 1"); res.json({ ok: true, service: "REFLEX SCRIPTS" }); }
  catch { res.status(503).json({ ok: false, database: "unavailable" }); }
});
app.get("/api/bootstrap", async (_req, res) => {
  try {
    const results = await Promise.all([
      pool.query("SELECT id, slug, title_ru, icon_key FROM categories ORDER BY sort_order, title_ru"),
      pool.query("SELECT s.id, s.slug, s.title, s.description, s.game_name, s.executor, s.version, s.compatibility, s.source_url, s.is_verified, c.slug AS category_slug, c.title_ru AS category_title FROM scripts s LEFT JOIN categories c ON c.id = s.category_id WHERE s.status = 'published' ORDER BY s.created_at DESC LIMIT 100")
    ]);
    res.json({ categories: results[0].rows, scripts: results[1].rows });
  } catch (error) {
    console.error("Bootstrap error:", error.message);
    res.status(500).json({ error: "Could not load the library." });
  }
});
app.get("/api/me", telegramAuth, async (req, res) => {
  try {
    const result = await Promise.all([
      isAdmin(req.telegramUser),
      pool.query("SELECT script_id FROM favorites WHERE telegram_user_id = $1", [String(req.telegramUser.id)])
    ]);
    res.json({ user: { id: req.telegramUser.id, first_name: req.telegramUser.first_name || "" },
      isAdmin: result[0], favorites: result[1].rows.map((row) => row.script_id) });
  } catch (error) {
    console.error("Profile error:", error.message);
    res.status(500).json({ error: "Could not load profile." });
  }
});
app.post("/api/favorites/:scriptId", telegramAuth, async (req, res) => {
  const userId = String(req.telegramUser.id);
  const scriptId = req.params.scriptId;
  try {
    const exists = await pool.query("SELECT 1 FROM favorites WHERE telegram_user_id = $1 AND script_id = $2", [userId, scriptId]);
    if (exists.rowCount) {
      await pool.query("DELETE FROM favorites WHERE telegram_user_id = $1 AND script_id = $2", [userId, scriptId]);
      return res.json({ favorite: false });
    }
    await pool.query("INSERT INTO favorites (telegram_user_id, script_id) VALUES ($1, $2) ON CONFLICT DO NOTHING", [userId, scriptId]);
    res.json({ favorite: true });
  } catch (error) {
    console.error("Favorite error:", error.message);
    res.status(400).json({ error: "Could not update favorite." });
  }
});
app.post("/api/admin/scripts", telegramAuth, async (req, res) => {
  try {
    if (!(await isAdmin(req.telegramUser))) return res.status(403).json({ error: "Admin access required." });
    const body = req.body || {};
    if (!body.title || !body.description || !body.category_id) return res.status(400).json({ error: "Title, description and category are required." });
    const slugBase = String(body.title).toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
    const slug = slugBase + "-" + Date.now().toString(36);
    const result = await pool.query(
      "INSERT INTO scripts (slug, title, description, category_id, game_name, executor, version, compatibility, source_url, status, is_verified) VALUES ($1,$2,$3,$4,$5,'Delta',$6,$7,$8,'draft',false) RETURNING id, slug",
      [slug, body.title, body.description, body.category_id, body.game_name || null, body.version || "1.0", body.compatibility || "Delta", body.source_url || null]
    );
    res.status(201).json({ script: result.rows[0], status: "draft" });
  } catch (error) {
    console.error("Admin create error:", error.message);
    res.status(500).json({ error: "Could not create script." });
  }
});
app.get("*", (_req, res) => res.sendFile(path.join(process.cwd(), "public", "index.html")));

let bot = null;
if (process.env.BOT_TOKEN && appUrl) {
  bot = new Telegraf(process.env.BOT_TOKEN);
  bot.start((ctx) => ctx.reply(
    "✦ REFLEX SCRIPTS\\n\\nБиблиотека инструментов для Delta Executor. Выбирай категорию, изучай описание и сохраняй полезное в избранное.",
    Markup.inlineKeyboard([[Markup.button.webApp("✦ Открыть REFLEX SCRIPTS", appUrl)]])
  ));
  bot.command("help", (ctx) => ctx.reply("Команды:\\n/start — открыть библиотеку\\n/help — помощь"));
  bot.catch((error) => console.error("Telegram bot error:", error));
} else {
  console.log("Telegram bot is not started yet. Add BOT_TOKEN and APP_URL in Render.");
}
let httpServer;
async function start() {
  // Bind the HTTP port first: a Telegram polling problem must never keep Render from seeing the web service.
  httpServer = app.listen(port, "0.0.0.0", () => {
    console.log("REFLEX SCRIPTS listening on " + port);
  });

  try {
    await pool.query("SELECT 1");
    console.log("Database connection ready.");
  } catch (error) {
    console.error("Database connection check failed:", error.message);
  }

  if (bot && appUrl && process.env.BOT_TOKEN) {
    bot.launch()
      .then(() => console.log("Telegram bot polling started."))
      .catch((error) => console.error("Telegram bot launch failed:", error.message));
  } else {
    console.log("Telegram bot is disabled until BOT_TOKEN and APP_URL are configured.");
  }
}
start().catch((error) => {
  console.error("Startup failed:", error);
});
async function shutdown(signal) {
  if (bot) bot.stop(signal);
  if (httpServer) httpServer.close();
  await pool.end().catch(() => {});
}
process.once("SIGINT", () => shutdown("SIGINT"));
process.once("SIGTERM", () => shutdown("SIGTERM"));
