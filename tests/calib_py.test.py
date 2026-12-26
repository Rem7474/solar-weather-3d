import importlib.util, os, unittest
spec = importlib.util.spec_from_file_location("c", os.path.join(os.path.dirname(__file__), "..", "custom_components", "solar_weather_3d", "calib.py"))
c = importlib.util.module_from_spec(spec); spec.loader.exec_module(c)


class T(unittest.TestCase):
    def test_defaut(self):
        self.assertEqual(c.clean_calibration(None), {"obstacles": [], "scale": 1.0})

    def test_bornes_et_rejets(self):
        r = c.clean_calibration({"scale": 9, "obstacles": [{"az_from": 400, "az_to": -10, "el": 99, "label": "x"}, {"az_from": 1, "az_to": 2, "el": 0}, "n", {"az_from": "a"}]})
        self.assertEqual(r["scale"], 3.0)
        self.assertEqual(r["obstacles"], [{"az_from": 40.0, "az_to": 350.0, "el": 80.0, "label": "x"}])

    def test_nan(self):
        self.assertEqual(c.clean_calibration({"scale": float("nan")})["scale"], 1.0)

    def test_carte(self):
        r = c.clean_calibration({"map": {"kb": 9, "kd": "x", "cells": {"3_2": 0.5, "a": 1, "4_1": 7}}})
        self.assertEqual(r["map"], {"kb": 2.0, "kd": 1.0, "cells": {"3_2": 0.5, "4_1": 2.0}})


if __name__ == "__main__":
    unittest.main()
