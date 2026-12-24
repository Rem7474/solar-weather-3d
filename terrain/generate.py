"""Générateurs de relief et de plan (France, sources IGN, sans clé).

Bibliothèque standard uniquement. Usage :
    python3 terrain/generate.py --lat 45.90 --lon 6.13 --out cache/
Produit terrain.json (grille polaire) et map.json (plan local en mètres, x = est, y = nord).
"""
import argparse, json, math, os, sys, time, urllib.parse, urllib.request
from concurrent.futures import ThreadPoolExecutor

ALTI = "https://data.geopf.fr/altimetrie/1.0/calcul/alti/rest/elevation.json"
WFS = "https://data.geopf.fr/wfs/ows"
M_LAT = 111320.0
LAYERS = ["troncon_de_route", "batiment", "zone_de_vegetation", "troncon_hydrographique", "plan_d_eau"]


def _get(url, tries=10, timeout=60):
    """GET JSON avec reprise ; sur 429 on respecte Retry-After puis on espace les essais."""
    for k in range(tries):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "solar-weather-3d"}), timeout=timeout) as r:
                return json.load(r)
        except urllib.error.HTTPError as e:
            if k == tries - 1:
                raise
            ra = e.headers.get("Retry-After") if e.code == 429 else None
            time.sleep(max(float(ra) if ra and ra.isdigit() else 0, 3.0 * (k + 1)))
        except Exception:
            if k == tries - 1:
                raise
            time.sleep(1.5 * (k + 1))


def to_ll(lat0, lon0, e, n):
    return lat0 + n / M_LAT, lon0 + e / (M_LAT * math.cos(math.radians(lat0)))


def to_local(lat0, lon0, lon, lat):
    return (lon - lon0) * M_LAT * math.cos(math.radians(lat0)), (lat - lat0) * M_LAT


# ---------- relief ----------
def elevations(points, workers=1):
    """points = [(lat, lon)] ; GET par blocs de 200 (un POST de 2000 points renvoie 500)."""
    chunks = [points[i:i + 200] for i in range(0, len(points), 200)]

    def one(ch):
        q = urllib.parse.urlencode({"lon": "|".join(f"{p[1]:.6f}" for p in ch), "lat": "|".join(f"{p[0]:.6f}" for p in ch),
                                    "resource": "ign_rge_alti_wld", "delimiter": "|", "zonly": "true"})
        z = _get(f"{ALTI}?{q}")["elevations"]
        time.sleep(1.1)  # l'API altimétrie limite à ~1 requête/s
        return [None if v is None or v < -900 else v for v in z]

    with ThreadPoolExecutor(workers) as ex:
        out = []
        for part in ex.map(one, chunks):
            out += part
    return out


# 121 anneaux géométriques : le relief va jusqu'à ~31 km (crêtes qui masquent le soleil bas)
NR = 121
# abaissement apparent du relief lointain : courbure de la Terre, atténuée par la réfraction
DROP = (1 - 0.13) / (2 * 6371000.0)


def is_current(path):
    """Vrai si le relief en cache couvre la portée actuelle."""
    try:
        with open(path) as f:
            return json.load(f)["nr"] >= NR
    except Exception:
        return False


def build_terrain(lat0, lon0, r0=3.0, g=1.08, nr=NR, na=120):
    z0 = elevations([(lat0, lon0)])[0]
    pts = []
    for i in range(nr):
        r = r0 * g ** i
        for j in range(na):
            a = 2 * math.pi * j / na  # azimut compas
            pts.append(to_ll(lat0, lon0, r * math.sin(a), r * math.cos(a)))
    z = elevations(pts)
    last = z0
    h = []
    for k, v in enumerate(z):
        last = last if v is None else v
        r = r0 * g ** (k // na)
        h.append(round((last - z0 - DROP * r * r) * 10))
    return {"lat0": lat0, "lon0": lon0, "r0": r0, "g": g, "nr": nr, "na": na, "z0": z0, "h": h}


# ---------- plan ----------
def fetch_layer(layer, lat0, lon0, half):
    lat_a, lon_a = to_ll(lat0, lon0, -half, -half)
    lat_b, lon_b = to_ll(lat0, lon0, half, half)
    feats, start = [], 0
    while True:
        q = urllib.parse.urlencode({"service": "WFS", "version": "2.0.0", "request": "GetFeature", "typeName": "BDTOPO_V3:" + layer,
                                    "outputFormat": "application/json", "srsName": "EPSG:4326",
                                    "bbox": f"{lon_a},{lat_a},{lon_b},{lat_b},EPSG:4326", "count": 1000, "startIndex": start})
        page = _get(f"{WFS}?{q}")["features"]
        feats += page
        if len(page) < 1000:
            return feats
        start += 1000


def dp(pts, eps):
    if len(pts) < 3:
        return pts
    (x1, y1), (x2, y2) = pts[0], pts[-1]
    dx, dy = x2 - x1, y2 - y1
    L = math.hypot(dx, dy)
    best, idx = -1, 0
    for i in range(1, len(pts) - 1):
        x, y = pts[i]
        d = math.hypot(x - x1, y - y1) if L == 0 else abs(dy * (x - x1) - dx * (y - y1)) / L
        if d > best:
            best, idx = d, i
    if best <= eps:
        return [pts[0], pts[-1]]
    return dp(pts[:idx + 1], eps)[:-1] + dp(pts[idx:], eps)


def dpc(ring, eps):
    """Douglas-Peucker sur anneau fermé : deux moitiés, sinon l'anneau s'effondre."""
    ring = ring[:-1] if ring[0] == ring[-1] else ring
    if len(ring) < 4:
        return ring
    k = len(ring) // 2
    a = dp(ring[:k + 1], eps)
    b = dp(ring[k:] + [ring[0]], eps)
    out = a[:-1] + b[:-1]
    return out if len(out) >= 3 else ring


def flat(pts):
    return [round(c, 1) for p in pts for c in p]


def lines_of(geom):
    t, c = geom["type"], geom["coordinates"]
    return [c] if t == "LineString" else c if t == "MultiLineString" else []


def polys_of(geom):
    t, c = geom["type"], geom["coordinates"]
    return [c] if t == "Polygon" else c if t == "MultiPolygon" else []


def road_class(p):
    nat = p.get("nature") or ""
    if nat in ("Chemin", "Sentier", "Route empierrée", "Escalier", "Piste cyclable"):
        return 3
    imp = str(p.get("importance") or "5")
    return 0 if imp in ("1", "2") else 1 if imp in ("3", "4", "5") else 2


ROAD_W = {0: 7.0, 1: 5.0, 2: 4.0, 3: 2.5}


def veg_class(nat):
    n = (nat or "").lower()
    if "conif" in n: return 1
    if "feuill" in n or "haie" in n: return 2
    if "verger" in n or "vigne" in n: return 5
    if "mixte" in n or "forêt" in n or "bois" in n: return 3
    return 0


def min_area_rect(pts):
    """Rectangle d'aire minimale (calipers sur l'enveloppe convexe). → (angle rad, L, W, centre)."""
    P = sorted(set(map(tuple, pts)))
    if len(P) < 3:
        return None
    def cross(o, a, b): return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])
    lo, up = [], []
    for p in P:
        while len(lo) >= 2 and cross(lo[-2], lo[-1], p) <= 0: lo.pop()
        lo.append(p)
    for p in reversed(P):
        while len(up) >= 2 and cross(up[-2], up[-1], p) <= 0: up.pop()
        up.append(p)
    hull = lo[:-1] + up[:-1]
    best = None
    for i in range(len(hull)):
        a, b = hull[i], hull[(i + 1) % len(hull)]
        th = math.atan2(b[1] - a[1], b[0] - a[0])
        c, s = math.cos(-th), math.sin(-th)
        xs = [c * x - s * y for x, y in hull]; ys = [s * x + c * y for x, y in hull]
        w, h = max(xs) - min(xs), max(ys) - min(ys)
        if best is None or w * h < best[0]:
            cx, cy = (max(xs) + min(xs)) / 2, (max(ys) + min(ys)) / 2
            best = (w * h, th, w, h, (c * cx + s * cy, -s * cx + c * cy))
    _, th, w, h, ctr = best
    if h > w:
        th, w, h = th + math.pi / 2, h, w
    return th, w, h, ctr


def area(ring):
    return abs(sum(ring[i - 1][0] * ring[i][1] - ring[i][0] * ring[i - 1][1] for i in range(len(ring)))) / 2


def far(ring, d):
    return min(math.hypot(x, y) for x, y in ring) > d


def point_in(x, y, ring):
    ins = False
    for i in range(len(ring)):
        (x1, y1), (x2, y2) = ring[i - 1], ring[i]
        if (y1 > y) != (y2 > y) and x < (x2 - x1) * (y - y1) / (y2 - y1) + x1:
            ins = not ins
    return ins


def build_map(lat0, lon0, half=2560, raw=None):
    raw = raw or {l: fetch_layer(l, lat0, lon0, half) for l in LAYERS}
    loc = lambda ring: [to_local(lat0, lon0, x, y) for x, y, *_ in ring]
    out = {"roads": [], "house": None, "bld": [], "veg": [], "water": []}
    for f in raw["troncon_de_route"]:
        p = f["properties"]
        if p.get("etat_de_l_objet") not in (None, "En service") or p.get("position_par_rapport_au_sol") not in (None, "0"):
            continue
        c = road_class(p)
        w = p.get("largeur_de_chaussee") or ROAD_W[c]
        for ln in lines_of(f["geometry"]):
            out["roads"].append([c, round(float(w), 1), flat(dp(loc(ln), 1.0))])
    blds = []
    for f in raw["batiment"]:
        for poly in polys_of(f["geometry"]):
            ring = dpc(loc(poly[0]), 0.3)
            # les petits bâtiments lointains n'ont pas d'effet visible : on les écarte pour alléger le fichier
            if len(ring) >= 3 and not (area(ring) < 40 and far(ring, 400)) and not (area(ring) < 80 and far(ring, 1200)):
                blds.append((f["properties"].get("hauteur") or 5.0, ring))
    # maison = bâtiment contenant l'origine, sinon le plus proche (≤ 30 m)
    def dist(r): return min(math.hypot(x, y) for x, y in r)
    hi = next((i for i, (_, r) in enumerate(blds) if point_in(0, 0, r)), None)
    if hi is None and blds:
        i = min(range(len(blds)), key=lambda i: dist(blds[i][1]))
        hi = i if dist(blds[i][1]) <= 30 else None
    if hi is not None:
        hgt, ring = blds.pop(hi)
        th, L, W, ctr = min_area_rect(ring)
        axis = (90 - math.degrees(th)) % 180  # azimut compas de l'axe long
        out["house"] = {"az": round((axis + 90) % 360, 1), "axis": round(axis, 1), "L": round(L, 1), "W": round(W, 1),
                        "dx": round(ctr[0], 1), "dy": round(ctr[1], 1), "h": round(float(hgt), 1)}
    out["bld"] = [[round(float(h), 1), flat(r)] for h, r in blds]
    for f in raw["zone_de_vegetation"]:
        c = veg_class(f["properties"].get("nature"))
        if not c:
            continue
        for poly in polys_of(f["geometry"]):
            lr = [dpc(loc(r), 3.0) for r in poly if len(r) >= 4]
            if lr and area(lr[0]) >= 300 and not (area(lr[0]) < 1500 and far(lr[0], 1200)):
                rings = [flat(r) for r in lr]
                out["veg"].append([c] + rings)
    for f in raw["troncon_hydrographique"]:
        for ln in lines_of(f["geometry"]):
            out["water"].append([3.0, flat(dp(loc(ln), 1.5))])
    for f in raw["plan_d_eau"]:
        for poly in polys_of(f["geometry"]):
            out["water"].append([3.0, flat(dpc(loc(poly[0]), 1.5) + [loc(poly[0])[0]])])
    return out


def generate(lat, lon, out_dir, force=False):
    os.makedirs(out_dir, exist_ok=True)
    tp, mp = os.path.join(out_dir, "terrain.json"), os.path.join(out_dir, "map.json")
    if force or not is_current(tp):
        json.dump(build_terrain(lat, lon), open(tp, "w"), separators=(",", ":"))
    if force or not os.path.exists(mp):
        json.dump(build_map(lat, lon), open(mp, "w"), separators=(",", ":"))
    return tp, mp


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--lat", type=float, required=True)
    ap.add_argument("--lon", type=float, required=True)
    ap.add_argument("--out", default="cache")
    ap.add_argument("--force", action="store_true")
    a = ap.parse_args()
    print(*generate(a.lat, a.lon, a.out, a.force), sep="\n")
