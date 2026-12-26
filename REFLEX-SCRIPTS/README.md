# REFLEX SCRIPTS

Telegram-бот @LibaryReflexScripts_bot и адаптивное Telegram Mini App.

## Уже собрано
- Node.js / Express backend.
- Telegram-команды /start и /help с кнопкой Mini App.
- Поиск, категории и карточки библиотеки.
- Избранное с сохранением в Neon.
- Проверка Telegram Mini App initData на сервере.
- API для создания администратором черновиков.
- Health-check /healthz.

## Структура
- server.js — API и Telegram bot.
- public/index.html — Mini App.
- public/style.css — интерфейс.
- public/app.js — логика Mini App.
- package.json — зависимости и команды.
- .env.example — пример переменных окружения.

## База Neon
Используется существующая база reflex_scripts и таблицы categories, scripts, favorites, admins. Схема проверена; существующие данные не перезаписывались.

Категории: Визуальные инструменты, Интерфейсы и GUI, Утилиты, Оптимизация, Тестовые инструменты.

## Render
Сервис: https://reflex-scripts.onrender.com
Dashboard: https://dashboard.render.com/web/srv-dco23gbtqb8s73efpun0
Root Directory: REFLEX-SCRIPTS
Build: npm install
Start: npm start
Health Check: /healthz

## Что осталось для включения Telegram-бота
В Render → Environment добавьте BOT_TOKEN со значением токена бота из BotFather. APP_URL можно не задавать: приложение автоматически использует RENDER_EXTERNAL_URL. После сохранения Render перезапустит сервис.

Не публикуйте BOT_TOKEN или DATABASE_URL в GitHub и не отправляйте их в открытые чаты.

## Локальный запуск
Скопируйте .env.example в .env, заполните BOT_TOKEN, APP_URL и DATABASE_URL, затем выполните npm install и npm start.

Новые материалы через admin API сохраняются как draft. Публикуйте только материалы для собственных проектов и разрешённого тестирования.