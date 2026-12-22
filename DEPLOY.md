# Как выложить QazCold в интернет (бесплатно)

Итог: постоянная ссылка вида `https://qazcold.onrender.com`, по которой все заходят со своими логинами и видят общие данные.

Понадобится 3 бесплатных аккаунта: **GitHub** (хранит код), **Neon** (хранит базу данных), **Render** (запускает сайт).
Время: ~15 минут. Карта банковская не нужна.

> Почему база отдельно: у бесплатного Render все файлы на сервере стираются, когда сайт «засыпает» (после 15 минут без посетителей).
> Если хранить базу там же, все добавленные магазины и пользователи пропадали бы. Neon хранит базу постоянно.

---

## Шаг 1. Загрузить проект на GitHub
1. Зарегистрируйтесь на https://github.com (или войдите).
2. Справа вверху **+** → **New repository**.
3. Repository name: `qazcold`. Можно оставить **Private** (никто, кроме вас, не увидит код). Нажмите **Create repository**.
4. На открывшейся странице нажмите ссылку **uploading an existing file**.
5. Распакуйте `QazCold.zip`, откройте папку `qazcold` и перетащите **всё её содержимое** (папки `backend`, `frontend` и файлы `render.yaml`, `README.md`, `DEPLOY.md`, `FEATURES.md`) в окно браузера.
   Важно: в корне репозитория должны оказаться именно `backend` и `frontend`, а не одна папка `qazcold`.
6. Внизу нажмите **Commit changes**.

## Шаг 2. Создать базу данных в Neon
1. Зарегистрируйтесь на https://neon.com (удобно через GitHub).
2. Создайте проект: имя `qazcold`, регион — ближайший к Европе, например **AWS Europe Central 1 (Frankfurt)**.
3. После создания нажмите **Connect** и скопируйте **Connection string**. Она выглядит так:
   `postgresql://neondb_owner:xxxxxxxx@ep-xxxx.eu-central-1.aws.neon.tech/neondb?sslmode=require`
4. Сохраните её — это секрет, никому не отправляйте.

Таблицы создавать не нужно — сайт сделает это сам при первом запуске.

## Шаг 3. Запустить сайт на Render
1. Зарегистрируйтесь на https://render.com **через GitHub** (так он сразу увидит ваш репозиторий).
2. **New +** → **Web Service** → выберите репозиторий `qazcold` (если его нет в списке — нажмите **Configure GitHub** / дайте Render доступ к репозиторию).
3. Заполните поля:

| Поле | Значение |
|---|---|
| Name | `qazcold` (это будет частью ссылки) |
| Region | Frankfurt (EU Central) |
| Branch | `main` |
| Root Directory | `backend` |
| Runtime / Language | Python 3 |
| Build Command | `pip install -r requirements.txt` |
| Start Command | `uvicorn main:app --host 0.0.0.0 --port $PORT` |
| Instance Type | **Free** |

4. Раздел **Environment Variables** → **Add Environment Variable**, добавьте 7 штук:

| Key | Value |
|---|---|
| `DATABASE_URL` | строка подключения из Neon (шаг 2) |
| `QAZCOLD_ADMIN_PASSWORD` | придумайте пароль администратора |
| `QAZCOLD_DISPATCHER_PASSWORD` | пароль для логина `dispatcher` |
| `QAZCOLD_OBSERVER_PASSWORD` | пароль для логина `observer` |
| `QAZCOLD_SECURE_COOKIE` | `1` |
| `PYTHON_VERSION` | `3.12.8` |
| `QAZCOLD_DEVICE_KEY` | длинный случайный ключ для контроллеров (нужен для приёма показаний) |

   Пароли — от 8 символов. Они записываются в базу **только при самом первом запуске**; потом пароли меняются в разделе «Пользователи».
5. (Необязательно) **Advanced** → Health Check Path: `/api/health`.
6. Нажмите **Deploy Web Service**. Сборка идёт 2–5 минут. Когда в логах появится `Your service is live 🎉`, сверху страницы будет ссылка `https://qazcold-xxxx.onrender.com`.

## Шаг 4. Проверить и раздать доступы
1. Откройте ссылку → войдите как `admin` с паролем из `QAZCOLD_ADMIN_PASSWORD`.
2. **Пользователи** → **+ Пользователь** → создайте каждой участнице свой логин, пароль и роль
   (Администратор / Диспетчер / Наблюдатель).
3. Отправьте ссылку и логины. Пароли лучше передавать лично или отдельным сообщением.

---

## Полезно знать
- **Первый вход после перерыва ~1 минута.** Бесплатный Render «усыпляет» сайт после 15 минут без посетителей; данные при этом не теряются — они в Neon. Перед защитой откройте сайт заранее, чтобы он «проснулся».
- **Обновить сайт:** загрузите изменённые файлы в тот же репозиторий GitHub (Add file → Upload files) — Render пересоберёт сайт сам.
- **Проверка работы базы:** `https://<ваша-ссылка>/api/health` должен показать `{"ok":true,"db":"postgres"}`. Если там `sqlite` — переменная `DATABASE_URL` не задана, и данные будут стираться.
- **Начать с чистой базы:** в Neon откройте SQL Editor и выполните
  `DROP TABLE readings, sessions, equipment, stores, users;` — затем в Render нажмите **Manual Deploy → Restart service**. Пароли снова возьмутся из переменных окружения.
- **Забыли пароль администратора:** так же, как выше, только удалите одну таблицу `users` и `sessions` (`DROP TABLE sessions, users;`), поменяйте `QAZCOLD_ADMIN_PASSWORD` в Render и перезапустите.
- **Сайт не запускается:** откройте во вкладке **Logs** на Render последние красные строки — чаще всего это опечатка в `DATABASE_URL` или неверный Root Directory (должно быть `backend`).

## Обновить уже работающий сайт до версии с анализом
1. В репозитории GitHub: Add file → Upload files, загрузите новые папки `backend` и `frontend` (в `backend` появился файл `analytics.py`).
2. В Render → Environment добавьте `QAZCOLD_DEVICE_KEY`.
3. Дождитесь сборки. База обновится сама, данные сохранятся.
