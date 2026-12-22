"""Интеллектуальный анализ температуры: прогноз выхода за предел, аномалии, «застывший» датчик.

Только стандартная библиотека. На входе ряд (секунды, °C), на выходе словарь с состоянием
и объяснением. Обучение на авариях не требуется: эталон — собственная норма оборудования.
"""
from __future__ import annotations

from statistics import median

BUCKET = 300            # усреднение, с (5 минут)
LEVEL_N = 9             # уровень: медиана за 45 минут
TREND_N = 18            # тренд: окно 90 минут
REF_N = 288             # эталон: предыдущие 24 часа (в них попадают все плановые оттайки)
MIN_REF = 144           # минимум 12 часов эталона
HORIZON_H = 4.0         # горизонт прогноза, ч
MIN_SLOPE = 0.25        # минимальный наклон, °C/ч
MARGIN = 0.1            # прогноз: уровень вышел из суточного коридора на столько, °C
MARGIN_LEVEL = 0.8      # аномалия уровня сама по себе, °C
COOL_N = 24             # скорость охлаждения: лучшая за 120 минут (не меньше одного цикла компрессора)
COOL_WEAK = 0.6         # охлаждение ослабло: менее 60 % обычной скорости
COOL_FORECAST = 0.75    # для прогноза достаточно снижения до 75 %
STUCK_N = 12            # «застывший» датчик: 60 минут без изменений
CONFIRM = 3             # подтверждение: 3 проверки подряд (15 минут)


def buckets(points: list[tuple[float, float]]) -> list[float | None]:
    """Средние по 5-минутным интервалам; пропуски — None; незавершённый не учитывается."""
    pts = [(t, v) for t, v in points if v is not None]
    if not pts:
        return []
    last = int((pts[-1][0] + 60) // BUCKET) - 1  # показания идут раз в минуту
    first = int(pts[0][0] // BUCKET)
    acc: dict[int, list[float]] = {}
    for t, v in pts:
        acc.setdefault(int(t // BUCKET), []).append(v)
    return [sum(acc[i]) / len(acc[i]) if i in acc else None for i in range(first, last + 1)]


def theil_sen(vals: list[float | None]) -> float | None:
    """Наклон Тейла — Сена, °C/ч. Устойчив к коротким всплескам (оттайка, открытая дверь)."""
    p = [(i, v) for i, v in enumerate(vals) if v is not None]
    if len(p) < len(vals) * 0.6:
        return None
    s = [(b[1] - a[1]) / (b[0] - a[0]) for k, a in enumerate(p) for b in p[k + 1:]]
    return median(s) * 3600 / BUCKET


def cooling_rate(vals: list[float | None]) -> float | None:
    """Наибольшая скорость падения температуры в окне, °C/ч: косвенная оценка холодопроизводительности."""
    d = [a - c for a, c in zip(vals, vals[1:]) if a is not None and c is not None]
    return max(max(d), 0.0) * 3600 / BUCKET if len(d) >= len(vals) * 0.6 else None


def _check(b: list[float | None], lo: float, hi: float) -> dict:
    """Одна проверка по ряду, который заканчивается «сейчас»."""
    known = [v for v in b if v is not None]
    if len(known) < MIN_REF + TREND_N:
        return {"state": "NO_DATA"}
    tail = b[-STUCK_N:]
    if None not in tail and max(tail) - min(tail) < 1e-6:
        return {"state": "SENSOR_STUCK"}
    recent = [v for v in b[-LEVEL_N:] if v is not None]
    ref = [v for v in b[-(REF_N + TREND_N):-TREND_N] if v is not None]
    if len(recent) < LEVEL_N // 2 or len(ref) < MIN_REF:
        return {"state": "NO_DATA"}
    level = median(recent)
    # коридор: наименьший и наибольший уровень за предыдущие сутки, включая плановые оттайки
    lv = [median(ref[i:i + LEVEL_N]) for i in range(len(ref) - LEVEL_N + 1)]
    low, high = min(lv), max(lv)
    out_by = level - high if level > high else level - low if level < low else 0.0
    slope = theil_sen(b[-TREND_N:])
    cool = cooling_rate(b[-COOL_N - 1:])
    usual = [c for c in (cooling_rate(ref[i:i + COOL_N + 1]) for i in range(0, len(ref) - COOL_N, 6)) if c]
    ratio = cool / median(usual) if cool is not None and usual else None
    out = {"state": "OK", "level": level, "low": low, "high": high, "slope": slope,
           "cooling": ratio, "hours": None}
    if slope is not None and abs(slope) >= MIN_SLOPE and slope * out_by > 0 and abs(out_by) >= MARGIN \
            and (slope < 0 or ratio is None or ratio < COOL_FORECAST):
        left = (hi - level) / slope if slope > 0 else (lo - level) / slope
        if left <= HORIZON_H:
            out.update(state="FORECAST", hours=max(left, 0.0))
            return out
    if ratio is not None and ratio < COOL_WEAK:
        out["state"] = "COOLING_WEAK"
    elif abs(out_by) >= MARGIN_LEVEL:
        out["state"] = "ANOMALY"
    return out


ALARMS = ("FORECAST", "COOLING_WEAK", "ANOMALY")


def analyse_buckets(b: list[float | None], lo: float, hi: float) -> dict:
    """Состояние с подтверждением: тревога, если она держится CONFIRM проверок подряд."""
    now = _check(b, lo, hi)
    if now["state"] in ("OK", "NO_DATA", "SENSOR_STUCK"):
        return now
    for k in range(1, CONFIRM):
        if _check(b[:-k], lo, hi)["state"] not in ALARMS:
            return {**now, "state": "OK", "hours": None}
    return now


def explain(r: dict) -> str:
    s = r["state"]
    if s == "NO_DATA":
        return "Недостаточно показаний датчика: нужно не менее 14 часов истории."
    if s == "SENSOR_STUCK":
        return "Показания не меняются 60 минут. Вероятно, датчик завис или отключён."
    if s == "FORECAST":
        side = "верхнего" if r["slope"] > 0 else "нижнего"
        when = "сейчас" if r["hours"] < 0.1 else f"примерно через {r['hours']:.1f} ч"
        return f"Температура меняется на {r['slope']:+.1f} °C/ч, выход за {side} предел {when}.".replace(
            "за верхнего предел", "за верхний предел").replace("за нижнего предел", "за нижний предел")
    if s == "COOLING_WEAK":
        return (f"Скорость охлаждения упала до {r['cooling'] * 100:.0f} % от обычной. Проверьте дверь, "
                "испаритель и количество хладагента.")
    if s == "ANOMALY":
        return f"Средний уровень {r['level']:.1f} °C вне суточного коридора {r['low']:.1f} … {r['high']:.1f} °C."
    return "Отклонений от обычного режима не найдено."


def analyse(points: list[tuple[float, float]], lo: float, hi: float) -> dict:
    r = analyse_buckets(buckets(points), lo, hi)
    r["text"] = explain(r)
    for k in ("level", "low", "high", "slope", "cooling", "hours"):
        r[k] = round(r[k], 2) if r.get(k) is not None else None
    return r
