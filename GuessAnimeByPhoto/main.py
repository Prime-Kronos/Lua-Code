import asyncio
import logging
import os
import random
import time
from collections import defaultdict

import asyncpg
from aiogram import Bot, Dispatcher, F
from aiogram.client.default import DefaultBotProperties
from aiogram.enums import ParseMode
from aiogram.filters import Command, CommandStart
from aiogram.types import Message, CallbackQuery, InlineKeyboardMarkup, InlineKeyboardButton

BOT_TOKEN = os.getenv("BOT_TOKEN")
DATABASE_URL = os.getenv("DATABASE_URL")
ADMIN_USERNAMES = {x.strip().lstrip("@").casefold() for x in os.getenv("ADMIN_USERNAMES", "").split(",") if x.strip()}
ROUND_SECONDS = max(5, min(120, int(os.getenv("ROUND_SECONDS", "20"))))
POINTS = {"easy": 10, "medium": 20, "hard": 30, "expert": 50}
pool = None
dp = Dispatcher()
games = {}
answer_cooldowns = defaultdict(float)

def keyboard():
    return InlineKeyboardMarkup(inline_keyboard=[
        [InlineKeyboardButton(text="🎮 Начать игру", callback_data="play")],
        [InlineKeyboardButton(text="🖼 По фото", callback_data="mode:photo"),
         InlineKeyboardButton(text="🎵 По музыке", callback_data="mode:music")],
        [InlineKeyboardButton(text="🏆 Лидеры", callback_data="leaders"),
         InlineKeyboardButton(text="👤 Профиль", callback_data="profile")],
        [InlineKeyboardButton(text="❔ Как играть", callback_data="help")]
    ])

def mode_keyboard():
    return InlineKeyboardMarkup(inline_keyboard=[
        [InlineKeyboardButton(text="🖼 Угадай по фото", callback_data="mode:photo")],
        [InlineKeyboardButton(text="🎵 Угадай по музыке", callback_data="mode:music")],
        [InlineKeyboardButton(text="⬅️ Назад", callback_data="home")]
    ])

def norm(value):
    return " ".join(value.casefold().strip().replace("ё", "е").split())

async def init_db():
    global pool
    pool = await asyncpg.create_pool(DATABASE_URL, min_size=1, max_size=5, command_timeout=30)
    async with pool.acquire() as con:
        await con.execute("""
        CREATE TABLE IF NOT EXISTS users(
            user_id BIGINT PRIMARY KEY, username TEXT, first_name TEXT,
            points BIGINT NOT NULL DEFAULT 0, wins BIGINT NOT NULL DEFAULT 0,
            games BIGINT NOT NULL DEFAULT 0, updated_at TIMESTAMPTZ DEFAULT now()
        );
        CREATE TABLE IF NOT EXISTS questions(
            id BIGSERIAL PRIMARY KEY, mode TEXT NOT NULL CHECK(mode IN ('photo','music')),
            media_file_id TEXT NOT NULL, anime_title TEXT NOT NULL,
            aliases TEXT[] NOT NULL DEFAULT '{}', difficulty TEXT NOT NULL DEFAULT 'medium',
            active BOOLEAN NOT NULL DEFAULT TRUE, created_by BIGINT, created_at TIMESTAMPTZ DEFAULT now()
        );
        CREATE TABLE IF NOT EXISTS group_scores(
            chat_id BIGINT NOT NULL, user_id BIGINT NOT NULL, points BIGINT NOT NULL DEFAULT 0,
            wins BIGINT NOT NULL DEFAULT 0, PRIMARY KEY(chat_id,user_id)
        );
        CREATE INDEX IF NOT EXISTS questions_mode_active_idx ON questions(mode, active);
        """)

async def upsert_user(user):
    async with pool.acquire() as con:
        await con.execute("""
        INSERT INTO users(user_id,username,first_name) VALUES($1,$2,$3)
        ON CONFLICT(user_id) DO UPDATE SET username=EXCLUDED.username,
        first_name=EXCLUDED.first_name, updated_at=now()
        """, user.id, user.username, user.first_name)

async def choose_question(mode):
    async with pool.acquire() as con:
        row = await con.fetchrow("""
        SELECT id,media_file_id,anime_title,aliases,difficulty FROM questions
        WHERE mode=$1 AND active=TRUE ORDER BY random() LIMIT 1
        """, mode)
    return dict(row) if row else None

async def add_score(chat_id, user, points):
    await upsert_user(user)
    async with pool.acquire() as con:
        await con.execute("""
        UPDATE users SET points=points+$2,wins=wins+1,games=games+1,updated_at=now()
        WHERE user_id=$1
        """, user.id, points)
        if chat_id < 0:
            await con.execute("""
            INSERT INTO group_scores(chat_id,user_id,points,wins) VALUES($1,$2,$3,1)
            ON CONFLICT(chat_id,user_id) DO UPDATE SET
            points=group_scores.points+EXCLUDED.points,wins=group_scores.wins+1
            """, chat_id, user.id, points)

async def end_round(chat_id, reason="⏰ Время вышло!"):
    game = games.pop(chat_id, None)
    if game:
        await game["bot"].send_message(chat_id,
            f"{reason}\nПравильный ответ: <b>{game['question']['anime_title']}</b>")

async def start_round(chat_id, user, mode, bot):
    if chat_id in games:
        await bot.send_message(chat_id, "В этом чате уже идёт раунд. Дождитесь окончания или используйте /stop.")
        return
    q = await choose_question(mode)
    if not q:
        await bot.send_message(chat_id, "Для этого режима пока нет вопросов. Администратор может добавить их командами /addphoto и /addaudio.")
        return
    game = {"question": q, "mode": mode, "ends": time.monotonic()+ROUND_SECONDS, "bot": bot}
    games[chat_id] = game
    caption = (f"🎯 <b>Угадай аниме!</b>\nРежим: {'🖼 Фото' if mode == 'photo' else '🎵 Музыка'}"
               f"\nСложность: {q['difficulty'].title()}\n⏳ Время: {ROUND_SECONDS} секунд"
               "\n\nОтправь название аниме сообщением!")
    if mode == "photo":
        await bot.send_photo(chat_id, q["media_file_id"], caption=caption)
    else:
        await bot.send_audio(chat_id, q["media_file_id"], caption=caption)
    asyncio.create_task(round_timeout(chat_id, game))

async def round_timeout(chat_id, game):
    await asyncio.sleep(ROUND_SECONDS)
    if games.get(chat_id) is game:
        await end_round(chat_id)

@dp.message(CommandStart())
async def start(message: Message):
    await upsert_user(message.from_user)
    await message.answer(
        "🌸 <b>GUESS ANIME BY PHOTO</b>\n\n"
        "Угадывай аниме по кадрам и музыке, соревнуйся с друзьями и поднимайся в рейтинге!\n\nВыбирай режим 👇",
        reply_markup=keyboard())

@dp.callback_query(F.data == "play")
async def play(call: CallbackQuery):
    await call.message.edit_text("Выбери режим игры:", reply_markup=mode_keyboard())
    await call.answer()

@dp.callback_query(F.data.startswith("mode:"))
async def mode_callback(call: CallbackQuery, bot: Bot):
    mode = call.data.split(":", 1)[1]
    if mode not in ("photo", "music"):
        await call.answer("Неизвестный режим", show_alert=True)
        return
    await call.answer("Запускаю раунд!")
    await start_round(call.message.chat.id, call.from_user, mode, bot)

@dp.callback_query(F.data == "home")
async def home(call: CallbackQuery):
    await call.message.edit_text("Главное меню:", reply_markup=keyboard())
    await call.answer()

@dp.callback_query(F.data == "help")
async def help_callback(call: CallbackQuery):
    await call.message.edit_text(
        "📘 <b>Как играть</b>\n\n1. Выбери фото или музыку.\n"
        "2. За отведённое время отправь название аниме.\n3. За правильный ответ получишь очки.\n\n"
        "В группах доступны /game_photo, /game_music, /top и /stop.\n"
        "Медиа добавляет администратор. Используйте только материалы, на которые есть права.",
        reply_markup=InlineKeyboardMarkup(inline_keyboard=[[InlineKeyboardButton(text="⬅️ Назад", callback_data="home")]]))
    await call.answer()

@dp.callback_query(F.data == "profile")
async def profile(call: CallbackQuery):
    await upsert_user(call.from_user)
    async with pool.acquire() as con:
        row = await con.fetchrow("SELECT points,wins,games FROM users WHERE user_id=$1", call.from_user.id)
    await call.message.answer(f"👤 <b>Твой профиль</b>\n⭐ Очки: {row['points']}\n🏆 Победы: {row['wins']}\n🎮 Раунды: {row['games']}")
    await call.answer()

@dp.callback_query(F.data == "leaders")
async def leaders(call: CallbackQuery):
    async with pool.acquire() as con:
        rows = await con.fetch("SELECT first_name,username,points,wins FROM users ORDER BY points DESC LIMIT 10")
    lines = ["🏆 <b>Глобальный топ-10</b>"]
    for i, row in enumerate(rows, 1):
        name = "@"+row["username"] if row["username"] else row["first_name"]
        lines.append(f"{i}. {name} — ⭐ {row['points']} ({row['wins']} побед)")
    await call.message.answer("\n".join(lines))
    await call.answer()

@dp.message(Command("game_photo"))
async def group_photo(message: Message, bot: Bot):
    await start_round(message.chat.id, message.from_user, "photo", bot)

@dp.message(Command("game_music"))
async def group_music(message: Message, bot: Bot):
    await start_round(message.chat.id, message.from_user, "music", bot)

@dp.message(Command("game"))
async def group_game(message: Message):
    await message.answer("Выбери режим:", reply_markup=mode_keyboard())

@dp.message(Command("stop"))
async def stop_game(message: Message):
    if message.chat.id in games:
        await end_round(message.chat.id, "Раунд остановлен.")
    else:
        await message.answer("Сейчас раунд не идёт.")

@dp.message(Command("top"))
async def group_top(message: Message):
    async with pool.acquire() as con:
        rows = await con.fetch("""
        SELECT u.first_name,u.username,g.points,g.wins FROM group_scores g
        JOIN users u ON u.user_id=g.user_id WHERE g.chat_id=$1 ORDER BY g.points DESC LIMIT 10
        """, message.chat.id)
    if not rows:
        await message.answer("В этой группе пока нет результатов.")
        return
    lines = ["🏆 <b>Топ группы</b>"]
    for i, row in enumerate(rows, 1):
        name = "@"+row["username"] if row["username"] else row["first_name"]
        lines.append(f"{i}. {name} — ⭐ {row['points']} ({row['wins']} побед)")
    await message.answer("\n".join(lines))

@dp.message(Command("addphoto"))
async def add_photo(message: Message):
    await add_question_from_reply(message, "photo")

@dp.message(Command("addaudio"))
async def add_audio(message: Message):
    await add_question_from_reply(message, "music")

async def add_question_from_reply(message: Message, mode: str):
    if not message.from_user or not message.from_user.username or message.from_user.username.casefold() not in ADMIN_USERNAMES:
        await message.answer("Команда доступна только администраторам бота.")
        return
    if not message.reply_to_message:
        await message.answer(f"Ответь командой /{'addphoto' if mode == 'photo' else 'addaudio'} на сообщение с медиа.\nФормат: Название | medium | alias1, alias2")
        return
    parts = message.text.split(maxsplit=1)
    if len(parts) < 2 or "|" not in parts[1]:
        await message.answer("Формат: Название | easy/medium/hard/expert | alias1, alias2")
        return
    fields = [x.strip() for x in parts[1].split("|")]
    title = fields[0]
    difficulty = fields[1].lower() if len(fields) > 1 and fields[1] else "medium"
    aliases = [x.strip() for x in fields[2].split(",") if x.strip()] if len(fields) > 2 else []
    if not title or difficulty not in POINTS:
        await message.answer("Укажи название и сложность: easy, medium, hard или expert.")
        return
    reply = message.reply_to_message
    media = reply.photo[-1] if mode == "photo" and reply.photo else (
        reply.audio or reply.voice or reply.document if mode == "music" else None)
    if not media:
        await message.answer("Не нашёл подходящее фото или аудио в ответном сообщении.")
        return
    async with pool.acquire() as con:
        await con.execute(
            "INSERT INTO questions(mode,media_file_id,anime_title,aliases,difficulty,created_by) VALUES($1,$2,$3,$4,$5,$6)",
            mode, media.file_id, title, aliases, difficulty, message.from_user.id)
    await message.answer("✅ Вопрос добавлен!")

@dp.message()
async def answer_handler(message: Message):
    game = games.get(message.chat.id)
    if not game or not message.text or message.text.startswith("/") or not message.from_user:
        return
    now = time.monotonic()
    cooldown_key = (message.chat.id, message.from_user.id)
    if now < answer_cooldowns[cooldown_key]:
        return
    answer_cooldowns[cooldown_key] = now + 1.2
    q = game["question"]
    accepted = [q["anime_title"], *(q["aliases"] or [])]
    if norm(message.text) in {norm(x) for x in accepted}:
        if games.get(message.chat.id) is not game:
            return
        games.pop(message.chat.id, None)
        points = POINTS.get(q["difficulty"], 20)
        await add_score(message.chat.id, message.from_user, points)
        await message.answer(f"🎉 <b>Правильно!</b>\nОтвет: <b>{q['anime_title']}</b>\n⭐ +{points} очков\nИгрок: {message.from_user.full_name}")
    else:
        await message.reply("Не угадал! Попробуй ещё раз ⏳")

async def main():
    if not BOT_TOKEN or not DATABASE_URL:
        raise RuntimeError("Set BOT_TOKEN and DATABASE_URL environment variables.")
    logging.basicConfig(level=logging.INFO)
    await init_db()
    bot = Bot(BOT_TOKEN, default=DefaultBotProperties(parse_mode=ParseMode.HTML))
    try:
        await dp.start_polling(bot)
    finally:
        await pool.close()

if __name__ == "__main__":
    asyncio.run(main())
