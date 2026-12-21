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


if __name__ == "__main__":
    unittest.main()
