"""Сравнение analytics.py с пороговой сигнализацией. Запуск: python tools/evaluate.py"""
import json, random, sys
from multiprocessing import Pool
from pathlib import Path
from statistics import median
sys.path[:0] = [str(Path(__file__).resolve().parents[1] / "backend"), str(Path(__file__).parent)]
from analytics import analyse_buckets
from model import simulate

LO, HI, DELAY = 2.0, 6.0, 30
NOISE, LOSS = 0.08, 0.0        # шум датчика, °C; доля потерянных показаний
SHIFT = 0                    # сдвиг границ 5-минутных интервалов, мин (0–4)
WARM = 24 * 60


def mean(part):
    v = [t for t in part if t is not None]
    return sum(v) / len(v) if v else None


def events(flags):
    """Моменты начала тревог; пауза короче 60 минут не разрывает тревогу."""
    ev, last = [], None
    for m in flags:
        if last is None or m - last > 60:
            ev.append(m)
        last = m
    return ev


def run(a):
    seed, fault = a
    x, true, onset = simulate(seed, fault, noise=NOISE)
    if LOSS:
        q = random.Random(seed + 777)
        x = [None if q.random() < LOSS else v for v in x]
    thr = [m for m in range(WARM, len(x)) if x[m] is not None and not LO <= x[m] <= HI]
    dl, n = [], 0
    for m, v in enumerate(x):
        if v is None:
            continue
        n = n + 1 if not LO <= v <= HI else 0
        if n >= DELAY and m >= WARM:
            dl.append(m)
    b, ai, kinds = [mean(x[i:i + 5]) for i in range(SHIFT, len(x), 5)], [], {}
    for j in range(WARM // 5, len(b)):
        s = analyse_buckets(b[max(0, j - 320):j + 1], LO, HI)["state"]
        if s not in ("OK", "NO_DATA"):
            m = j * 5 + 4 + SHIFT
            ai.append(m); kinds.setdefault(m, s)
    cross = None
    if fault and fault != "stuck":       # продукт реально вышел из режима: 30 минут подряд выше предела
        n = 0
        for m in range(onset, len(true)):
            n = n + 1 if true[m] > HI else 0
            if n == 30:
                cross = m - 29; break
    end = onset if fault else len(x)
    res = {"fault": fault, "cross": cross, "onset": onset, "days": (end - WARM) / 1440}
    for name, fl in (("threshold", thr), ("delayed", dl), ("analytics", ai)):
        res[name] = {"false": len(events([m for m in fl if m < end])),
                     "first": next((m for m in fl if fault and m >= onset), None)}
    return res


def main(base, n):
    jobs = [(base + i, f) for f in (None, "leak", "stop", "door", "stuck") for i in range(n)]
    with Pool(2) as p:
        rs = p.map(run, jobs, chunksize=4)
    out = {"n": n, "seed0": base}
    norm = [r for r in rs if r["fault"] is None]
    for m in ("threshold", "delayed", "analytics"):
        o = out[m] = {"false_per_day": round(sum(r[m]["false"] for r in norm) / sum(r["days"] for r in norm), 3)}
        for f in ("leak", "stop", "door"):
            q = [r for r in rs if r["fault"] == f and r["cross"]]
            lead = [r["cross"] - r[m]["first"] if r[m]["first"] is not None else None for r in q]
            ok = [v for v in lead if v is not None]
            o[f] = {"runs": len(q), "early": sum(v is not None and v > 0 for v in lead),
                    "early30": sum(v is not None and v >= 30 for v in lead),
                    "lead_median": median(ok) if ok else None,
                    "missed": sum(v is None for v in lead),
                    "quartiles": [sorted(ok)[int(len(ok) * k)] for k in (.1, .25, .75, .9)] if ok else None}
        q = [r for r in rs if r["fault"] == "stuck"]
        d = [r[m]["first"] - r["onset"] for r in q if r[m]["first"] is not None]
        o["stuck"] = {"runs": len(q), "detected": len(d), "delay_median": median(d) if d else None}
    return out


if __name__ == "__main__":
    base, n = int(sys.argv[1]) if len(sys.argv) > 1 else 10000, int(sys.argv[2]) if len(sys.argv) > 2 else 100
    print(json.dumps(main(base, n), indent=1))
