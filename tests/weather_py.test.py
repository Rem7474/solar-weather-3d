import importlib.util, os, unittest
spec = importlib.util.spec_from_file_location("w", os.path.join(os.path.dirname(__file__), "..", "custom_components", "solar_weather_3d", "weather.py"))
w = importlib.util.module_from_spec(spec); spec.loader.exec_module(w)


class T(unittest.TestCase):
    def test_fin_d_heure_vers_debut(self):
        j = {"hourly": {"time": ["2026-12-14T08:00", "2026-12-14T09:00"], "shortwave_radiation": [10, None],
                        "direct_normal_irradiance": [0, 0], "diffuse_radiation": [10, 0], "temperature_2m": [0, 0],
                        "cloud_cover_low": [0, 0], "cloud_cover_mid": [0, 0], "cloud_cover_high": [0, 0], "precipitation": [0, 0], "snowfall": [0, 0]}}
        r = w.from_open_meteo(j)
        self.assertEqual(len(r), 1)
        from datetime import datetime, timezone
        self.assertEqual(r[0]["t"], int(datetime(2026, 12, 14, 7, tzinfo=timezone.utc).timestamp() * 1000))

    def test_satellite(self):
        from datetime import datetime, timezone
        ms = lambda h: int(datetime(2026, 12, 14, h, tzinfo=timezone.utc).timestamp() * 1000)
        rows = [{"t": ms(7), "ghi": 10, "temp": -1}, {"t": ms(8), "ghi": 120, "temp": 0}]
        sat = {"hourly": {"time": ["2026-12-14T08:00", "2026-12-14T09:00"], "shortwave_radiation": [30, None],
                          "direct_normal_irradiance": [90, None], "diffuse_radiation": [15, None]}}
        r = w.with_satellite(rows, sat, ms(23) / 1000)
        self.assertEqual((r[0]["ghi"], r[0]["dni"], r[0]["temp"], r[1]["ghi"]), (30, 90, -1, 120))
        self.assertEqual(w.with_satellite(rows, sat, ms(7) / 1000 + 1800)[0]["ghi"], 10)

    def test_satellite_indisponible(self):
        import asyncio, tempfile
        from datetime import datetime, timezone
        ms = int(datetime(2026, 12, 14, tzinfo=timezone.utc).timestamp() * 1000)
        om = {"hourly": {k: [0] for k in w.HOURLY.split(",")} | {"time": ["2026-12-14T09:00"], "shortwave_radiation": [10]}}
        up = [False]

        class Resp:
            status = 200
            def __init__(self, url): self.sat = "satellite" in url
            async def __aenter__(self): return self
            async def __aexit__(self, *a): return False
            def raise_for_status(self):
                if self.sat and not up[0]:
                    raise OSError("indisponible")
            async def json(self):
                if not self.sat:
                    return om
                return {"hourly": {"time": ["2026-12-14T09:00"], "shortwave_radiation": [30],
                                   "direct_normal_irradiance": [90], "diffuse_radiation": [15]}}

        class Session:
            def get(self, url): return Resp(url)

        with tempfile.TemporaryDirectory() as d:
            get = lambda now: asyncio.run(w.get_weather(Session(), d, 45.9, 6.13, ms, ms, now=now))
            now = ms / 1000 + 30 * 86400
            self.assertEqual(get(now)[0]["ghi"], 10)
            up[0] = True
            self.assertEqual(get(now + 86400)[0]["ghi"], 30)

    def test_mois(self):
        from datetime import datetime, timezone
        ms = lambda y, m, d: int(datetime(y, m, d, tzinfo=timezone.utc).timestamp() * 1000)
        self.assertEqual([k for k, _, _ in w.month_chunks(ms(2026, 5, 30), ms(2026, 7, 2))], ["2026-05", "2026-06", "2026-07"])


if __name__ == "__main__":
    unittest.main()
