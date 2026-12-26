import importlib.util, os, tempfile, unittest
spec = importlib.util.spec_from_file_location("a", os.path.join(os.path.dirname(__file__), "..", "custom_components", "solar_weather_3d", "assets.py"))
a = importlib.util.module_from_spec(spec); spec.loader.exec_module(a)


class T(unittest.TestCase):
    def test_change_avec_le_contenu(self):
        with tempfile.TemporaryDirectory() as d:
            os.mkdir(os.path.join(d, "core"))
            f = os.path.join(d, "core", "x.js")
            open(f, "w").write("1")
            v = a.build_id(d)
            self.assertEqual(a.build_id(d), v)
            open(f, "w").write("2")
            self.assertNotEqual(a.build_id(d), v)


if __name__ == "__main__":
    unittest.main()
