# QazCold — мониторинг холодильного оборудования (новая версия)

Новый интерфейс, тот же функционал и тот же API, что у оригинала (qazcold-monitor.pinkotter19.chatgpt.site).
Полный список функций и что улучшено: `FEATURES.md`.

## Выложить в интернет
Пошагово: **DEPLOY.md** (GitHub + Neon + Render, бесплатно).

## Структура
```
backend/   main.py — сервер FastAPI (API + раздача сайта), requirements.txt
render.yaml — настройки для Render (необязательно)
frontend/  index.html, app.js, style.css, config.js — сайт
```

## Запуск (Windows / macOS / Linux)
Нужен Python 3.10+.
```
cd backend
pip install -r requirements.txt
uvicorn main:app --reload
```
Открыть: http://localhost:8000 — откроется /portal/.

При первом запуске создаётся база `backend/qazcold.db` с теми же данными, что на оригинале
(3 магазина, 12 единиц оборудования) и тремя пользователями:

| Логин | Пароль по умолчанию | Роль |
|---|---|---|
| admin | admin12345 | Администратор |
| dispatcher | dispatcher123 | Диспетчер |
| observer | observer123 | Наблюдатель |

Пароли можно задать до первого запуска через переменные окружения
`QAZCOLD_ADMIN_PASSWORD`, `QAZCOLD_DISPATCHER_PASSWORD`, `QAZCOLD_OBSERVER_PASSWORD`,
потом — сменить в разделе «Пользователи». Чтобы начать с чистой базы, удалите `qazcold.db`.

## Настройки (переменные окружения)
- `DATABASE_URL` — строка подключения к Postgres. Если задана, используется Postgres (нужно на хостинге), иначе локальный файл SQLite.
- `QAZCOLD_DB` — путь к файлу базы SQLite.
- `QAZCOLD_FRONTEND` — путь к папке сайта (по умолчанию `../frontend`).
- `QAZCOLD_SECURE_COOKIE=1` — включить флаг Secure у cookie (обязательно на HTTPS-хостинге).

## Демо-режим без сервера
Если в `frontend/config.js` поставить `window.QAZCOLD_API = ""`, сайт работает сам по себе:
данные хранятся в браузере, роль переключается в шапке. Открывать через любой статический сервер,
например `python -m http.server` в папке `frontend`.

## Безопасность
- Пароли хранятся как PBKDF2-SHA256 с солью, сессия — в httpOnly cookie (SameSite=Lax), 7 дней.
- Изменяющие запросы требуют заголовок `X-QazCold-Request: 1` (защита от CSRF).
- Права ролей проверяются на сервере, а не только в интерфейсе.
- Нельзя удалить себя и нельзя удалить или понизить последнего администратора.

## Телеметрия
История температуры пока генерируется (как в оригинале — «тестовая телеметрия»).
В базе уже есть таблица `readings`: как только туда начнут писаться показания датчиков
(MQTT / DS18B20), `/api/equipment/{id}/history` автоматически отдаст настоящие данные.
