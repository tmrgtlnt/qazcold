"""QazCold — сервер мониторинга холодильного оборудования.

API повторяет оригинальный сервис 1 в 1 (см. FEATURES.md).
Запуск:  uvicorn main:app --reload   (из папки backend)
Хостинг: задайте DATABASE_URL (Postgres) — см. DEPLOY.md
"""
from __future__ import annotations

import hashlib
import hmac
import math
import os
import secrets
import sqlite3
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Literal, Optional

from fastapi import Depends, FastAPI, HTTPException, Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse, RedirectResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from analytics import analyse

BASE = Path(__file__).resolve().parent
DB_PATH = Path(os.environ.get("QAZCOLD_DB", BASE / "qazcold.db"))
FRONTEND = Path(os.environ.get("QAZCOLD_FRONTEND", BASE.parent / "frontend"))
COOKIE = "qazcold_session"
SESSION_DAYS = 7
SECURE_COOKIE = os.environ.get("QAZCOLD_SECURE_COOKIE", "0") == "1"

ROLES = ("admin", "dispatcher", "observer")
CITIES = ("Алматы", "Астана", "Шымкент")
TYPES = ("refrigerator", "freezer")
STATUSES = ("NORMAL", "WARNING", "CRITICAL", "OFFLINE", "SENSOR_ERROR")
PERIODS = {6, 24, 168}
HISTORY_POINTS = 72
MAX_POINTS = 336           # больше точек график не показывает: усредняем
DEVICE_KEY = os.environ.get("QAZCOLD_DEVICE_KEY", "").strip()  # ключ контроллеров
OFFLINE_AFTER = 600        # с: нет показаний дольше — «Нет связи»


# ---------------------------------------------------------------- база данных
# Локально — SQLite (файл qazcold.db). На хостинге задайте DATABASE_URL (Postgres),
# потому что у бесплатных хостингов файлы стираются при перезапуске.
DATABASE_URL = os.environ.get("DATABASE_URL", "").strip()
PG = DATABASE_URL.startswith(("postgres://", "postgresql://"))
_pool = None


class _Conn:
    """Одинаковый интерфейс для SQLite и Postgres: execute(sql с ?), строки как словари."""

    def __init__(self, raw):
        self.raw = raw

    def execute(self, sql: str, params=()):
        if PG:
            sql = sql.replace("?", "%s")
        return self.raw.execute(sql, params)


@contextmanager
def db():
    if PG:
        with _pool.connection() as raw:  # коммит/откат делает пул
            yield _Conn(raw)
        return
    con = sqlite3.connect(DB_PATH)
    con.row_factory = sqlite3.Row
    con.execute("PRAGMA foreign_keys = ON")
    try:
        yield _Conn(con)
        con.commit()
    finally:
        con.close()


def open_pool() -> None:
    global _pool
    if PG and _pool is None:
        from psycopg.rows import dict_row
        from psycopg_pool import ConnectionPool
        _pool = ConnectionPool(DATABASE_URL, min_size=1, max_size=5, open=True,
                               kwargs={"row_factory": dict_row, "autocommit": False},
                               check=ConnectionPool.check_connection)


def insert(con, sql: str, params) -> int:
    """INSERT … и вернуть id новой строки (работает в обеих базах)."""
    return con.execute(sql + " RETURNING id", params).fetchone()["id"]


def count(con, table: str) -> int:
    return con.execute(f"SELECT COUNT(*) AS n FROM {table}").fetchone()["n"]


def hash_password(password: str, salt: Optional[str] = None) -> str:
    salt = salt or secrets.token_hex(16)
    digest = hashlib.pbkdf2_hmac("sha256", password.encode(), salt.encode(), 200_000).hex()
    return f"{salt}${digest}"


def check_password(password: str, stored: str) -> bool:
    salt, _ = stored.split("$", 1)
    return hmac.compare_digest(hash_password(password, salt), stored)


SEED_STORES = [
    (1, "Magnum · Достык", "Алматы", "проспект Достык, 125", 43.2389, 76.945),
    (2, "Small · Есиль", "Астана", "проспект Кабанбай батыра, 21", 51.128, 71.43),
    (3, "Magnum · Тауке хана", "Шымкент", "проспект Тауке хана, 48", 42.315, 69.59),
]
FRZ, REF = (-24, -18, "freezer"), (2, 6, "refrigerator")
SEED_EQUIPMENT = [
    # id, store, name, (min,max,type), temperature, status
    (1, 1, "Морозильная камера 01", FRZ, -20.5, "NORMAL"),
    (2, 1, "Холодильная витрина 02", REF, 3.53, "NORMAL"),
    (3, 1, "Холодильная витрина 03", REF, 6.7, "WARNING"),
    (4, 1, "Морозильная камера 04", FRZ, -20.5, "NORMAL"),
    (5, 2, "Холодильная витрина 01", REF, 12.8, "CRITICAL"),
    (6, 2, "Холодильная витрина 02", REF, 4.05, "NORMAL"),
    (7, 2, "Морозильная камера 03", FRZ, None, "OFFLINE"),
    (8, 2, "Холодильная витрина 04", REF, 4.31, "NORMAL"),
    (9, 3, "Холодильная витрина 01", REF, None, "SENSOR_ERROR"),
    (10, 3, "Морозильная камера 02", FRZ, -20.5, "NORMAL"),
    (11, 3, "Холодильная витрина 03", REF, 4.7, "NORMAL"),
    (12, 3, "Холодильная витрина 04", REF, 4.83, "NORMAL"),
]


def init_db() -> None:
    pk = "SERIAL PRIMARY KEY" if PG else "INTEGER PRIMARY KEY"
    num = "DOUBLE PRECISION" if PG else "REAL"
    ddl = f"""
        CREATE TABLE IF NOT EXISTS users(
          id {pk}, username TEXT UNIQUE NOT NULL, password_hash TEXT NOT NULL,
          role TEXT NOT NULL CHECK(role IN ('admin','dispatcher','observer')));
        CREATE TABLE IF NOT EXISTS sessions(
          token TEXT PRIMARY KEY,
          user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          expires_at TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS stores(
          id {pk}, name TEXT NOT NULL, city TEXT NOT NULL,
          address TEXT NOT NULL, lat {num} NOT NULL, lng {num} NOT NULL);
        CREATE TABLE IF NOT EXISTS equipment(
          id {pk},
          store_id INTEGER NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
          name TEXT NOT NULL, type TEXT NOT NULL,
          min_temp {num} NOT NULL, max_temp {num} NOT NULL,
          critical_margin {num} NOT NULL DEFAULT 3,
          device_id TEXT NOT NULL, sensor_id TEXT NOT NULL,
          temperature {num}, status TEXT NOT NULL DEFAULT 'OFFLINE', last_seen TEXT);
        CREATE TABLE IF NOT EXISTS readings(
          id {pk},
          equipment_id INTEGER NOT NULL REFERENCES equipment(id) ON DELETE CASCADE,
          timestamp TEXT NOT NULL, temperature {num});
        CREATE INDEX IF NOT EXISTS ix_readings ON readings(equipment_id, timestamp)"""
    with db() as con:
        for stmt in ddl.split(";"):
            con.execute(stmt)
        if PG:  # базы, созданные прежней версией
            con.execute("ALTER TABLE equipment ADD COLUMN IF NOT EXISTS last_seen TEXT")
        elif "last_seen" not in [r["name"] for r in con.execute("PRAGMA table_info(equipment)")]:
            con.execute("ALTER TABLE equipment ADD COLUMN last_seen TEXT")
        if count(con, "users") == 0:
            for uid, name, role, env, default in [
                (1, "admin", "admin", "QAZCOLD_ADMIN_PASSWORD", "admin12345"),
                (2, "dispatcher", "dispatcher", "QAZCOLD_DISPATCHER_PASSWORD", "dispatcher123"),
                (3, "observer", "observer", "QAZCOLD_OBSERVER_PASSWORD", "observer123"),
            ]:
                con.execute(
                    "INSERT INTO users(id,username,password_hash,role) VALUES(?,?,?,?)",
                    (uid, name, hash_password(os.environ.get(env) or default), role),
                )
        if count(con, "stores") == 0:
            for row in SEED_STORES:
                con.execute("INSERT INTO stores(id,name,city,address,lat,lng) VALUES(?,?,?,?,?,?)", row)
            for eid, sid, name, (lo, hi, typ), t, st in SEED_EQUIPMENT:
                con.execute(
                    "INSERT INTO equipment(id,store_id,name,type,min_temp,max_temp,critical_margin,"
                    "device_id,sensor_id,temperature,status) VALUES(?,?,?,?,?,?,3,?,?,?,?)",
                    (eid, sid, name, typ, lo, hi, f"ESP-{eid:03d}", f"28-DEMO-{eid:03d}", t, st),
                )
        if PG:  # после вставки с явными id подтянуть счётчики
            for t in ("users", "stores", "equipment"):
                con.execute(f"SELECT setval(pg_get_serial_sequence('{t}','id'), "
                            f"GREATEST((SELECT MAX(id) FROM {t}), 1))")


# ---------------------------------------------------------------- приложение
app = FastAPI(title="QazCold API", docs_url=None, redoc_url=None, openapi_url=None)


@app.on_event("startup")
def _startup() -> None:
    open_pool()
    init_db()


@app.exception_handler(RequestValidationError)
async def _validation(_: Request, exc: RequestValidationError):
    return JSONResponse({"detail": "Некорректные данные запроса"}, status_code=400)


@app.middleware("http")
async def csrf_guard(request: Request, call_next):
    """Изменяющие запросы требуют заголовок X-QazCold-Request (кроме входа)."""
    if (
        request.url.path.startswith("/api/")
        and request.method not in ("GET", "HEAD", "OPTIONS")
        and request.url.path not in ("/api/login", "/api/telemetry")
        and request.headers.get("x-qazcold-request") != "1"
    ):
        return JSONResponse({"detail": "Запрос отклонён"}, status_code=403)
    return await call_next(request)


def not_found():
    raise HTTPException(404, "Не найдено")


def current_user(request: Request) -> sqlite3.Row:
    token = request.cookies.get(COOKIE)
    if not token:
        raise HTTPException(401, "Требуется вход")
    with db() as con:
        row = con.execute(
            "SELECT u.id,u.username,u.role,s.expires_at FROM sessions s "
            "JOIN users u ON u.id=s.user_id WHERE s.token=?",
            (token,),
        ).fetchone()
        if not row or row["expires_at"] < now_iso():
            con.execute("DELETE FROM sessions WHERE token=?", (token,))
            raise HTTPException(401, "Сессия истекла, войдите снова")
    return row


def require(*roles: str):
    def dep(user=Depends(current_user)):
        if user["role"] not in roles:
            raise HTTPException(403, "Недостаточно прав")
        return user

    return dep


ANY = Depends(require(*ROLES))
WRITERS = Depends(require("admin", "dispatcher"))
ADMIN = Depends(require("admin"))


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def iso_z(dt: datetime) -> str:
    return dt.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.") + f"{dt.microsecond // 1000:03d}Z"


def store_dict(r) -> dict:
    return {k: r[k] for k in ("id", "name", "city", "address", "lat", "lng")}


def eq_dict(r) -> dict:
    d = {k: r[k] for k in ("id", "store_id", "name", "type", "min_temp", "max_temp",
                           "critical_margin", "device_id", "sensor_id", "temperature", "status")}
    for k in ("min_temp", "max_temp", "critical_margin"):
        if float(d[k]).is_integer():
            d[k] = int(d[k])
    d["status"] = compute_status(d)
    seen = r["last_seen"]  # есть только у оборудования с настоящим контроллером
    if seen and (datetime.now(timezone.utc) - datetime.fromisoformat(seen)).total_seconds() > OFFLINE_AFTER:
        d["status"] = "OFFLINE"
    d["last_seen"] = seen
    return d


def compute_status(e: dict) -> str:
    if e["status"] in ("OFFLINE", "SENSOR_ERROR") or e["temperature"] is None:
        return e["status"] if e["status"] in ("OFFLINE", "SENSOR_ERROR") else "OFFLINE"
    d = max(e["min_temp"] - e["temperature"], e["temperature"] - e["max_temp"], 0)
    return "NORMAL" if d == 0 else "CRITICAL" if d >= e["critical_margin"] else "WARNING"


# ---------------------------------------------------------------- модели
class LoginIn(BaseModel):
    username: str = ""
    password: str = ""


class ThresholdIn(BaseModel):
    min_temp: float
    max_temp: float


class StoreIn(BaseModel):
    name: str
    city: str
    address: str
    lat: float
    lng: float


class EquipmentIn(BaseModel):
    store_id: int
    name: str
    type: Literal["refrigerator", "freezer"]
    min_temp: float
    max_temp: float
    critical_margin: float = 3
    device_id: str
    sensor_id: str


class UserIn(BaseModel):
    username: str
    password: Optional[str] = None
    role: Literal["admin", "dispatcher", "observer"]


def check_range(lo: float, hi: float) -> None:
    if not (math.isfinite(lo) and math.isfinite(hi)):
        raise HTTPException(400, "Некорректная температура")
    if lo >= hi:
        raise HTTPException(400, "Минимум должен быть меньше максимума")


def check_store(s: StoreIn) -> StoreIn:
    s.name, s.address = s.name.strip(), s.address.strip()
    if not s.name or not s.address or not (40 <= s.lat <= 56) or not (46 <= s.lng <= 88):
        raise HTTPException(400, "Проверьте название, адрес и координаты Казахстана")
    if s.city not in CITIES:
        raise HTTPException(400, "Неизвестный город")
    return s


# ---------------------------------------------------------------- авторизация
@app.post("/api/login")
def login(body: LoginIn, response: Response):
    with db() as con:
        u = con.execute("SELECT * FROM users WHERE username=?", (body.username.strip(),)).fetchone()
        if not u or not body.password or not check_password(body.password, u["password_hash"]):
            raise HTTPException(401, "Неверный логин или пароль")
        token = secrets.token_urlsafe(32)
        expires = datetime.now(timezone.utc) + timedelta(days=SESSION_DAYS)
        con.execute("DELETE FROM sessions WHERE expires_at < ?", (now_iso(),))
        con.execute("INSERT INTO sessions VALUES(?,?,?)", (token, u["id"], expires.isoformat()))
    response.set_cookie(COOKIE, token, httponly=True, samesite="lax", secure=SECURE_COOKIE,
                        max_age=SESSION_DAYS * 86400, path="/")
    return {"ok": True, "role": u["role"]}


@app.post("/api/logout")
def logout(request: Request, response: Response):
    token = request.cookies.get(COOKIE)
    if token:
        with db() as con:
            con.execute("DELETE FROM sessions WHERE token=?", (token,))
    response.delete_cookie(COOKIE, path="/")
    return {"ok": True}


@app.get("/api/health", include_in_schema=False)
def health():
    with db() as con:
        con.execute("SELECT 1")
    return {"ok": True, "db": "postgres" if PG else "sqlite"}


@app.get("/api/me")
def me(user=ANY):
    return {"id": user["id"], "username": user["username"], "role": user["role"]}


# ---------------------------------------------------------------- данные
@app.get("/api/dashboard")
def dashboard(_=ANY):
    with db() as con:
        stores = [store_dict(r) for r in con.execute("SELECT * FROM stores ORDER BY id")]
        equipment = [eq_dict(r) for r in con.execute("SELECT * FROM equipment ORDER BY id")]
    return {"stores": stores, "equipment": equipment}


@app.get("/api/equipment/{eid}/history")
def history(eid: int, hours: str = "24", _=ANY):
    try:
        h = int(hours)
    except ValueError:
        h = -1
    if h not in PERIODS:
        raise HTTPException(400, "Неверный период")
    with db() as con:
        e = con.execute("SELECT * FROM equipment WHERE id=?", (eid,)).fetchone()
        if not e:
            not_found()
        since = datetime.now(timezone.utc) - timedelta(hours=h)
        real = con.execute(
            "SELECT timestamp, temperature FROM readings WHERE equipment_id=? AND timestamp>=? "
            "ORDER BY timestamp", (eid, since.isoformat())).fetchall()
    if real:  # настоящие показания датчика, если они уже поступают
        return thin([{"timestamp": r["timestamp"], "temperature": r["temperature"]} for r in real])
    # тестовая телеметрия — та же формула, что в оригинале
    now = datetime.now(timezone.utc)
    t = e["temperature"]
    out = []
    for i in range(HISTORY_POINTS):
        ts = now - timedelta(seconds=(HISTORY_POINTS - 1 - i) * h * 3600 / HISTORY_POINTS)
        val = None if t is None else t + math.sin(i * 0.5) * 0.45 + math.cos(i * 0.21) * 0.25
        out.append({"timestamp": iso_z(ts), "temperature": val})
    return out


def thin(rows: list[dict]) -> list[dict]:
    """Усреднить длинный ряд до MAX_POINTS точек."""
    if len(rows) <= MAX_POINTS:
        return rows
    step = -(-len(rows) // MAX_POINTS)
    out = []
    for i in range(0, len(rows), step):
        part = rows[i:i + step]
        vals = [p["temperature"] for p in part if p["temperature"] is not None]
        out.append({"timestamp": part[-1]["timestamp"],
                    "temperature": round(sum(vals) / len(vals), 2) if vals else None})
    return out


@app.get("/api/equipment/{eid}/analysis")
def analysis(eid: int, _=ANY):
    """Прогноз выхода за предел, аномалия уровня, «застывший» датчик (см. analytics.py)."""
    since = (datetime.now(timezone.utc) - timedelta(hours=27)).isoformat()
    with db() as con:
        e = con.execute("SELECT * FROM equipment WHERE id=?", (eid,)).fetchone()
        if not e:
            not_found()
        rows = con.execute("SELECT timestamp, temperature FROM readings WHERE equipment_id=? "
                           "AND timestamp>=? ORDER BY timestamp", (eid, since)).fetchall()
    pts = [(datetime.fromisoformat(r["timestamp"]).timestamp(), r["temperature"]) for r in rows]
    return analyse(pts, e["min_temp"], e["max_temp"])


class TelemetryIn(BaseModel):
    device_id: str
    temperature: Optional[float] = None   # null — датчик не ответил
    timestamp: Optional[datetime] = None  # для показаний, накопленных без связи


@app.post("/api/telemetry")
def telemetry(body: TelemetryIn, request: Request):
    """Приём показаний контроллера (ESP32-C3). Ключ — в заголовке X-Device-Key."""
    if not DEVICE_KEY:
        raise HTTPException(503, "Приём телеметрии не настроен")
    if not hmac.compare_digest(request.headers.get("x-device-key", "").encode(), DEVICE_KEY.encode()):
        raise HTTPException(401, "Неверный ключ устройства")
    t = body.temperature
    if t is not None and not (math.isfinite(t) and -60 <= t <= 80):
        raise HTTPException(400, "Температура вне диапазона датчика")
    now = datetime.now(timezone.utc)
    ts = body.timestamp or now
    ts = (ts if ts.tzinfo else ts.replace(tzinfo=timezone.utc)).astimezone(timezone.utc)
    if not (now - timedelta(days=7) <= ts <= now + timedelta(minutes=2)):
        raise HTTPException(400, "Некорректное время показания")
    with db() as con:
        e = con.execute("SELECT * FROM equipment WHERE device_id=?", (body.device_id.strip(),)).fetchone()
        if not e:
            raise HTTPException(404, "Устройство не зарегистрировано")
        con.execute("INSERT INTO readings(equipment_id,timestamp,temperature) VALUES(?,?,?)",
                    (e["id"], ts.isoformat(), t))
        if not e["last_seen"] or ts.isoformat() >= e["last_seen"]:
            con.execute("UPDATE equipment SET temperature=?, status=?, last_seen=? WHERE id=?",
                        (t, "SENSOR_ERROR" if t is None else "NORMAL", ts.isoformat(), e["id"]))
        return {"ok": True, "status": eq_dict(
            con.execute("SELECT * FROM equipment WHERE id=?", (e["id"],)).fetchone())["status"]}


@app.patch("/api/equipment/{eid}/thresholds")
def thresholds(eid: int, body: ThresholdIn, _=WRITERS):
    check_range(body.min_temp, body.max_temp)
    with db() as con:
        cur = con.execute("UPDATE equipment SET min_temp=?, max_temp=? WHERE id=?",
                          (body.min_temp, body.max_temp, eid))
        if not cur.rowcount:
            not_found()
        return eq_dict(con.execute("SELECT * FROM equipment WHERE id=?", (eid,)).fetchone())


def _check_equipment(con, body: EquipmentIn) -> None:
    check_range(body.min_temp, body.max_temp)
    for f in ("name", "device_id", "sensor_id"):
        setattr(body, f, getattr(body, f).strip())
        if not getattr(body, f):
            raise HTTPException(400, "Заполните все поля")
    if body.critical_margin <= 0:
        raise HTTPException(400, "Некорректный критический порог")
    if not con.execute("SELECT 1 FROM stores WHERE id=?", (body.store_id,)).fetchone():
        raise HTTPException(400, "Магазин не найден")


@app.post("/api/equipment")
def create_equipment(body: EquipmentIn, _=ADMIN):
    with db() as con:
        _check_equipment(con, body)
        new_id = insert(con,
            "INSERT INTO equipment(store_id,name,type,min_temp,max_temp,critical_margin,device_id,"
            "sensor_id,temperature,status) VALUES(?,?,?,?,?,?,?,?,NULL,'OFFLINE')",
            (body.store_id, body.name, body.type, body.min_temp, body.max_temp,
             body.critical_margin, body.device_id, body.sensor_id))
        return eq_dict(con.execute("SELECT * FROM equipment WHERE id=?", (new_id,)).fetchone())


@app.patch("/api/equipment/{eid}")
def update_equipment(eid: int, body: EquipmentIn, _=ADMIN):
    with db() as con:
        _check_equipment(con, body)
        cur = con.execute(
            "UPDATE equipment SET store_id=?,name=?,type=?,min_temp=?,max_temp=?,critical_margin=?,"
            "device_id=?,sensor_id=? WHERE id=?",
            (body.store_id, body.name, body.type, body.min_temp, body.max_temp,
             body.critical_margin, body.device_id, body.sensor_id, eid))
        if not cur.rowcount:
            not_found()
        return eq_dict(con.execute("SELECT * FROM equipment WHERE id=?", (eid,)).fetchone())


@app.delete("/api/equipment/{eid}")
def delete_equipment(eid: int, _=ADMIN):
    with db() as con:
        if not con.execute("DELETE FROM equipment WHERE id=?", (eid,)).rowcount:
            not_found()
    return {"ok": True}


@app.post("/api/stores")
def create_store(body: StoreIn, _=WRITERS):
    s = check_store(body)
    with db() as con:
        new_id = insert(con, "INSERT INTO stores(name,city,address,lat,lng) VALUES(?,?,?,?,?)",
                        (s.name, s.city, s.address, s.lat, s.lng))
        return store_dict(con.execute("SELECT * FROM stores WHERE id=?", (new_id,)).fetchone())


@app.patch("/api/stores/{sid}")
def update_store(sid: int, body: StoreIn, _=ADMIN):
    s = check_store(body)
    with db() as con:
        cur = con.execute("UPDATE stores SET name=?,city=?,address=?,lat=?,lng=? WHERE id=?",
                          (s.name, s.city, s.address, s.lat, s.lng, sid))
        if not cur.rowcount:
            not_found()
        return store_dict(con.execute("SELECT * FROM stores WHERE id=?", (sid,)).fetchone())


@app.delete("/api/stores/{sid}")
def delete_store(sid: int, _=WRITERS):
    with db() as con:  # оборудование и история удаляются каскадно
        if not con.execute("DELETE FROM stores WHERE id=?", (sid,)).rowcount:
            not_found()
    return {"ok": True}


# ---------------------------------------------------------------- пользователи
def _user_out(r) -> dict:
    return {"id": r["id"], "username": r["username"], "role": r["role"]}


@app.get("/api/users")
def list_users(_=ADMIN):
    with db() as con:
        return [_user_out(r) for r in con.execute("SELECT * FROM users ORDER BY id")]


def _check_username(con, name: str, own_id: Optional[int] = None) -> str:
    name = name.strip()
    if len(name) < 3:
        raise HTTPException(400, "Логин — минимум 3 символа")
    other = con.execute("SELECT id FROM users WHERE username=?", (name,)).fetchone()
    if other and other["id"] != own_id:
        raise HTTPException(400, "Такой логин уже существует")
    return name


@app.post("/api/users")
def create_user(body: UserIn, _=ADMIN):
    if not body.password or len(body.password) < 8:
        raise HTTPException(400, "Пароль — минимум 8 символов")
    with db() as con:
        name = _check_username(con, body.username)
        new_id = insert(con, "INSERT INTO users(username,password_hash,role) VALUES(?,?,?)",
                        (name, hash_password(body.password), body.role))
        return _user_out(con.execute("SELECT * FROM users WHERE id=?", (new_id,)).fetchone())


def _admins_left(con, excluding: int) -> int:
    return con.execute("SELECT COUNT(*) AS n FROM users WHERE role='admin' AND id!=?", (excluding,)).fetchone()["n"]


@app.patch("/api/users/{uid}")
def update_user(uid: int, body: UserIn, user=ADMIN):
    with db() as con:
        target = con.execute("SELECT * FROM users WHERE id=?", (uid,)).fetchone()
        if not target:
            not_found()
        name = _check_username(con, body.username, uid)
        if target["role"] == "admin" and body.role != "admin" and _admins_left(con, uid) == 0:
            raise HTTPException(400, "Нельзя убрать последнего администратора")
        if body.password:
            if len(body.password) < 8:
                raise HTTPException(400, "Пароль — минимум 8 символов")
            con.execute("UPDATE users SET password_hash=? WHERE id=?", (hash_password(body.password), uid))
            if uid != user["id"]:
                con.execute("DELETE FROM sessions WHERE user_id=?", (uid,))
        con.execute("UPDATE users SET username=?, role=? WHERE id=?", (name, body.role, uid))
        return _user_out(con.execute("SELECT * FROM users WHERE id=?", (uid,)).fetchone())


@app.delete("/api/users/{uid}")
def delete_user(uid: int, user=ADMIN):
    if uid == user["id"]:
        raise HTTPException(400, "Нельзя удалить самого себя")
    with db() as con:
        target = con.execute("SELECT * FROM users WHERE id=?", (uid,)).fetchone()
        if not target:
            not_found()
        if target["role"] == "admin" and _admins_left(con, uid) == 0:
            raise HTTPException(400, "Нельзя удалить последнего администратора")
        con.execute("DELETE FROM users WHERE id=?", (uid,))
    return {"ok": True}


# ---------------------------------------------------------------- фронтенд
@app.get("/", include_in_schema=False)
def root():
    return RedirectResponse("/portal/")


if FRONTEND.exists():
    app.mount("/portal", StaticFiles(directory=FRONTEND, html=True), name="portal")
