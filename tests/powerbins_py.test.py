import importlib.util, os, unittest
spec = importlib.util.spec_from_file_location("p", os.path.join(os.path.dirname(__file__), "..", "custom_components", "solar_weather_3d", "power_bins.py"))
p = importlib.util.module_from_spec(spec); spec.loader.exec_module(p)
T0 = 1_800_000_000_000 - (1_800_000_000_000 % 300_000)


class T(unittest.TestCase):
    def test_moyenne_ponderee(self):
        s = [[T0 + i * 60_000, 100 if i < 5 else 200] for i in range(10)]
        r = p.bin_power({"a": s}, T0, T0 + 600_000)
        self.assertEqual(r["intervals"]["a"], 60)
        self.assertEqual([x["p_w"] for x in r["rows"]], [100, 200])

    def test_trou_ecarte(self):
        s = [[T0 + i * 60_000, 100] for i in range(5)] + [[T0 + 1_500_000, 100]]
        r = p.bin_power({"a": s}, T0, T0 + 1_500_000)
        self.assertTrue(all(x["t"] < T0 + 600_000 for x in r["rows"]))

    def test_somme_et_indisponible(self):
        a = [[T0 + i * 300_000, 100] for i in range(3)]
        b = [[T0, 50], [T0 + 300_000, None], [T0 + 600_000, 50]]
        r = p.bin_power({"a": a, "b": b}, T0, T0 + 900_000)
        self.assertEqual([x["p_w"] for x in r["rows"]], [150, 150])
        self.assertEqual(r["dropped"], 1)

    def test_capteur_remplace(self):
        a = [[T0 + i * 300_000, 100] for i in range(3)]
        r = p.bin_power({"a": a, "ancien": [[T0, None]]}, T0, T0 + 900_000)
        self.assertEqual([x["p_w"] for x in r["rows"]], [100, 100, 100])


if __name__ == "__main__":
    unittest.main()
