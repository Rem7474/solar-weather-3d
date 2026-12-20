import math, os, sys, unittest
sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "terrain"))
import generate as g


class T(unittest.TestCase):
    def test_dpc_ne_s_effondre_pas(self):
        ring = [(0, 0), (10, 0), (10, 10), (0, 10), (0, 0)]
        self.assertGreaterEqual(len(g.dpc(ring, 0.3)), 4)

    def test_rectangle_min(self):
        th = math.radians(30)
        pts = [(x * math.cos(th) - y * math.sin(th), x * math.sin(th) + y * math.cos(th)) for x, y in [(0, 0), (12, 0), (12, 8), (0, 8)]]
        _, L, W, _ = g.min_area_rect(pts)
        self.assertAlmostEqual(L, 12, 3); self.assertAlmostEqual(W, 8, 3)

    def test_maison_et_filtre(self):
        sq = lambda cx, cy, r: [[cx - r, cy - r], [cx + r, cy - r], [cx + r, cy + r], [cx - r, cy + r], [cx - r, cy - r]]
        def ll(ring):  # mètres locaux → lon/lat autour de (46, 6)
            return [[6 + x / (g.M_LAT * math.cos(math.radians(46))), 46 + y / g.M_LAT] for x, y in ring]
        poly = lambda r: {"type": "Polygon", "coordinates": [ll(r)]}
        raw = {l: [] for l in g.LAYERS}
        raw["batiment"] = [{"geometry": poly(sq(0, 0, 5)), "properties": {"hauteur": 6}},
                           {"geometry": poly(sq(900, 0, 2)), "properties": {"hauteur": 3}}]
        m = g.build_map(46, 6, raw=raw)
        self.assertAlmostEqual(m["house"]["L"], 10, 0)
        self.assertEqual(len(m["bld"]), 0)  # le petit bâtiment lointain est écarté, la maison est retirée de bld

    def test_classes(self):
        self.assertEqual(g.veg_class("Forêt fermée de conifères"), 1)
        self.assertEqual(g.veg_class("Verger"), 5)
        self.assertEqual(g.road_class({"nature": "Sentier"}), 3)


if __name__ == "__main__":
    unittest.main()
