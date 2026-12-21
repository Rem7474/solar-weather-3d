"""Mesures fines : historique brut d'un capteur de puissance → moyennes pondérées par le temps sur pas réguliers.

Même algorithme que core/powerbins.js. Une valeur n'est valable que pendant `hold` (1,5 × intervalle médian, borné) ;
un pas n'est gardé que si chaque capteur le couvre à `min_cover`. Sans dépendance Home Assistant.
"""
from __future__ import annotations

import math
from statistics import median


def median_interval(points: list) -> float | None:
    g = [b[0] - a[0] for a, b in zip(points, points[1:]) if a[1] is not None and b[1] is not None]
    return sorted(g)[len(g) // 2] if g else None


def _bin1(points, start, end, step):
    g = median_interval(points)
    hold = min(900e3, max(60e3, 1.5 * (g if g is not None else 300e3)))
    n = math.ceil((end - start) / step)
    total, cov = [0.0] * n, [0.0] * n
    for i, (t, v) in enumerate(points):
        if v is None:
            continue
        nxt = points[i + 1][0] if i + 1 < len(points) else math.inf
        stop = min(nxt, t + hold, end)
        a = max(t, start)
        while a < stop:
            b = int((a - start) // step)
            e = min(stop, start + (b + 1) * step)
            total[b] += v * (e - a)
            cov[b] += e - a
            a = e
    return total, cov, g


def bin_power(series: dict, start: int, end: int, step: int = 300_000, min_cover: float = 0.8) -> dict:
    ents = list(series)
    res = [_bin1(series[e], start, end, step) for e in ents]
    rows, dropped = [], 0
    for b in range(math.ceil((end - start) / step)):
        p, c, any_ = 0.0, 1.0, False
        for total, cov, _ in res:
            c = min(c, cov[b] / step)
            if cov[b] > 0:
                p += total[b] / cov[b]
                any_ = True
        if not any_:
            continue
        if c < min_cover:
            dropped += 1
            continue
        rows.append({"t": start + b * step, "dt": step, "p_w": round(p, 1), "cover": round(c, 2)})
    return {"rows": rows, "intervals": {e: (None if r[2] is None else round(r[2] / 1000)) for e, r in zip(ents, res)}, "dropped": dropped}
