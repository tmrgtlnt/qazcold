"""Модель холодильной витрины для проверки analytics.py (данные синтетические)."""
import random

DT = 60  # с


def simulate(seed, fault=None, hours=72, onset_h=None, noise=0.08):
    """Вернуть (показания датчика каждую минуту, истинная температура, минута начала отказа)."""
    r = random.Random(seed)
    amb = r.uniform(20, 26)
    k = r.uniform(0.10, 0.16)            # приток тепла, 1/ч
    cap = r.uniform(7.5, 10.5)           # холодопроизводительность, °C/ч
    sp, hyst = r.uniform(3.4, 4.2), r.uniform(0.5, 0.8)
    defrost_every = r.choice([8, 12]) * 60
    defrost_len = r.randint(15, 25)
    shift = r.randint(0, defrost_every)
    onset = int((onset_h if onset_h is not None else r.uniform(30, 48)) * 60) if fault else None
    tau = r.uniform(5, 14) * 60          # скорость потери производительности, мин
    ajar = r.uniform(2.6, 4.0)
    t, on, sens, door = sp, False, sp, 0
    out, true, held = [], [], None
    for m in range(hours * 60):
        hod = (m // 60) % 24
        if door == 0 and 8 <= hod < 22 and r.random() < 0.035:
            door = r.randint(1, 3)       # покупатели открывают дверь
        kk, cc = k, cap
        if fault and m >= onset:
            if fault == "leak":
                cc = cap * 2.718281828 ** (-(m - onset) / tau)
            elif fault == "stop":
                cc = 0.0
            elif fault == "door":
                kk = k * ajar
        if t > sp + hyst:
            on = True
        elif t < sp - hyst:
            on = False
        defrost = (m + shift) % defrost_every < defrost_len
        q = kk * (amb - t) * (6 if door else 1)
        q += 4.5 if defrost else (-cc if on else 0)
        door = max(0, door - 1)
        t += q * DT / 3600 + r.gauss(0, 0.01)
        sens += (t - sens) * 0.35        # инерция датчика
        v = round(sens + r.gauss(0, noise), 1)
        if fault == "stuck" and m >= onset:
            held = v if held is None else held
            v = held
        out.append(v)
        true.append(t)
    return out, true, onset
