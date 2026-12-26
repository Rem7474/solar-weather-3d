"""Nettoyage de la calibration enregistrée (obstacles + facteur d'échelle). Sans dépendance Home Assistant."""
from __future__ import annotations

import math
import re
from typing import Any


def _num(v: Any) -> float | None:
    try:
        x = float(v)
    except (TypeError, ValueError):
        return None
    return x if math.isfinite(x) else None


def clean_obstacles(items: Any) -> list[dict]:
    out = []
    for o in items if isinstance(items, list) else []:
        if not isinstance(o, dict):
            continue
        a, b, el = _num(o.get("az_from")), _num(o.get("az_to")), _num(o.get("el"))
        if a is None or b is None or el is None:
            continue
        el = min(80.0, max(0.0, el))
        if el <= 0:
            continue
        item = {"az_from": a % 360, "az_to": b % 360, "el": el}
        if o.get("label"):
            item["label"] = str(o["label"])[:40]
        f, h = _num(o.get("factor")), _num(o.get("hours"))
        if f is not None:
            item["factor"] = round(min(1.5, max(0.0, f)), 2)
        if h is not None:
            item["hours"] = int(min(9999, max(0, h)))
        out.append(item)
    return out


def clean_map(m: Any) -> dict | None:
    """Carte de correction par position du soleil (miroir de cleanMap dans core/sunmap.js)."""
    if not isinstance(m, dict):
        return None
    def k(v):
        x = _num(v)
        return 1.0 if x is None else round(min(2.0, max(0.3, x)), 3)
    cells = {}
    raw = m.get("cells")
    for key, v in list(raw.items() if isinstance(raw, dict) else [])[:648]:
        x = _num(v)
        if x is not None and re.fullmatch(r"\d{1,2}_\d{1,2}", str(key)):
            cells[key] = round(min(2.0, max(0.0, x)), 2)
    return {"kb": k(m.get("kb")), "kd": k(m.get("kd")), "cells": cells}


def clean_calibration(c: Any) -> dict:
    c = c if isinstance(c, dict) else {}
    s = _num(c.get("scale"))
    out = {"obstacles": clean_obstacles(c.get("obstacles")), "scale": 1.0 if s is None else min(3.0, max(0.3, s))}
    m = clean_map(c.get("map"))
    if m:
        out["map"] = m
    if c.get("calibrated_at"):
        out["calibrated_at"] = str(c["calibrated_at"])[:40]
    return out
