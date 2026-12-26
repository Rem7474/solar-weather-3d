import importlib.util, os, unittest
spec = importlib.util.spec_from_file_location("c", os.path.join(os.path.dirname(__file__), "..", "custom_components", "solar_weather_3d", "power_csv.py"))
c = importlib.util.module_from_spec(spec); spec.loader.exec_module(c)
CSV = "\ufeffdate;heure;datetime;energie_kWh\r\n2026-12-20;7;2026-12-20 07:00;0,000000\r\n2026-12-20;10;2026-12-20 10:00;0,796124\r\n2026-07-01;14;2026-07-01 14:00;1,250000\r\nn'importe quoi\r\n"


class T(unittest.TestCase):
    def test_export_apsystems(self):
        self.assertTrue(c.is_energy_csv(CSV))
        r = {x["t"]: x["p_w"] for x in c.parse_energy_csv(CSV)}
        self.assertEqual(len(r), 3)
        self.assertEqual(r[1797757200000], 796.124)  # 10 h Paris (hiver) = 09 h UTC
        self.assertEqual(r[1782907200000], 1250.0)  # 14 h Paris (été) = 12 h UTC

    def test_pas_fins_gardes(self):
        pts = [[1_700_000_100_000 + i * 300_000, 100.0] for i in range(12)]
        a = c.fine_cached(pts, {}, 300_000)
        self.assertIs(c.fine_cached(pts, {}, 300_000), a)
        self.assertEqual(a, c.fine_from_points(pts, 300_000))
        self.assertIsNot(c.fine_cached(list(pts), {}, 300_000), a)  # fichier relu

    def test_export_5min(self):
        rows = ["datetime;puissance_W;energie_kWh"]
        rows += [f"2026-12-20 10:{m:02d}:00;{800 if m < 30 else 400};0,0" for m in range(0, 60, 5)]
        rows += [f"2026-12-20 11:{m:02d}:00;500;0,0" for m in range(0, 60, 5) if m not in (15, 20)]
        text = "\r\n".join(rows)
        self.assertTrue(c.is_power_csv(text) and not c.is_energy_csv(text))
        pts = c.parse_power_csv(text)
        self.assertEqual(pts[0][0], 1797757200000 - 3_600_000 * 0 - 0)  # 10 h Paris = 09 h UTC
        self.assertEqual(c.hourly_from_points(pts)[0]["p_w"], 600)
        f = c.fine_from_points(pts)
        self.assertGreaterEqual(f["dropped"], 1)


if __name__ == "__main__":
    unittest.main()
