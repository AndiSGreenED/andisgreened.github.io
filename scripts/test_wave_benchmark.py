import datetime as dt
import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(__file__))
import wave_benchmark as wb

UTC = dt.timezone.utc


class WaveBenchmarkTest(unittest.TestCase):
    def test_lead_bands_follow_a1(self):
        self.assertEqual([wb.lead_band(h) for h in (1, 6, 7, 12, 13, 24, 25, 48, 49)],
                         ["0-6h", "0-6h", "6-12h", "6-12h", "12-24h", "12-24h", "24-48h", "24-48h", "48h+"])
        with self.assertRaises(ValueError):
            wb.lead_band(0)

    def test_matches_nearest_observation_within_30_minutes(self):
        obs = [("2026-12-14T09:00:00Z", 0.4), ("2026-12-14T09:32:00Z", 0.5)]
        self.assertEqual(wb.match_observation(obs, dt.datetime(2026, 12, 14, 9, 0, tzinfo=UTC)), 0.4)
        self.assertEqual(wb.match_observation(obs, dt.datetime(2026, 12, 14, 10, 0, tzinfo=UTC)), 0.5)
        self.assertIsNone(wb.match_observation(obs, dt.datetime(2026, 12, 14, 11, 0, tzinfo=UTC)))

    def test_verify_scores_by_model_station_and_lead_time(self):
        pending = [{"model": "dwd_ewam", "station": "darss", "issuedAt": "2026-12-14T00:00:00Z",
                    "times": ["2026-12-14T03:00:00Z", "2026-12-14T09:00:00Z", "2026-12-14T20:00:00Z"],
                    "values": [0.6, 0.5, 0.7]}]
        obs = {"darss": [("2026-12-14T03:00:00Z", 0.5), ("2026-12-14T09:00:00Z", 0.4)]}
        metrics = {}
        now = dt.datetime(2026, 12, 14, 12, 0, tzinfo=UTC)
        remaining = wb.verify(pending, obs, metrics, now)
        self.assertAlmostEqual(metrics["2026-12|dwd_ewam|darss|0-6h"]["sumAbs"], 0.1)
        self.assertAlmostEqual(metrics["2026-12|dwd_ewam|darss|6-12h"]["sumBias"], 0.1)
        self.assertEqual(metrics["2026-12|dwd_ewam|alle|0-6h"]["samples"], 1)
        # 20:00 liegt in der Zukunft und bleibt offen; Verglichenes wird nicht doppelt gezählt
        self.assertEqual(remaining[0]["times"], ["2026-12-14T20:00:00Z"])
        wb.verify(remaining, obs, metrics, now)
        self.assertEqual(metrics["2026-12|dwd_ewam|darss|0-6h"]["samples"], 1)

    def test_missed_hours_are_dropped_after_12_hours(self):
        pending = [{"model": "m", "station": "s", "issuedAt": "2026-12-13T00:00:00Z",
                    "times": ["2026-12-13T01:00:00Z"], "values": [1.0]}]
        self.assertEqual(wb.verify(pending, {}, {}, dt.datetime(2026, 12, 13, 14, tzinfo=UTC)), [])

    def test_ranking_picks_lowest_mae_with_enough_samples(self):
        rows = [{"station": "darss", "leadBand": "0-6h", "model": "a", "samples": 30, "sumAbs": 6.0},
                {"station": "darss", "leadBand": "0-6h", "model": "b", "samples": 30, "sumAbs": 3.0},
                {"station": "darss", "leadBand": "0-6h", "model": "c", "samples": 5, "sumAbs": 0.1}]
        self.assertEqual(wb.ranking(rows)[0]["model"], "b")

    def test_models_match_the_app(self):
        html = open(os.path.join(wb.ROOT, "docs", "index.html"), encoding="utf8").read()
        self.assertIn('dwd_ewam:["@dwd_ewam"], best_match:["@ecmwf_wam025","@meteofrance_wave","@ncep_gfswave025"]', html)
        self.assertEqual(wb.WAVE_MODELS["best_match"], ["ecmwf_wam025", "meteofrance_wave", "ncep_gfswave025"])

    def test_favorites_exist_in_the_app(self):
        html = open(os.path.join(wb.ROOT, "docs", "index.html"), encoding="utf8").read()
        for station in wb.STATIONS:
            for name in station["favorites"] + station["regional"]:
                self.assertIn(f'name:"{name}"', html, name)


    def test_lead_steps_match_wind(self):
        self.assertEqual([wb.lead_step(h) for h in (0.5, 1, 1.1, 6, 11.9, 12, 12.1, 24, 48, 48.1)], [0, 0, 1, 5, 11, 11, 12, 21, 45, 48])

    def test_snapshot_compares_all_models_on_the_same_hours(self):
        now = dt.datetime(2026, 12, 22, 6, 7, tzinfo=UTC)
        times = ["2026-12-22T06:00:00Z", "2026-12-22T07:00:00Z", "2026-12-22T10:00:00Z"]

        def entry(model, station, captured, value):
            return {"model": model, "station": station, "issuedAt": "2026-12-22T00:00:00Z", "capturedAt": captured,
                    "times": times, "values": [value] * 3}
        pending = [entry(m, "sylt", "2026-12-22T04:00:00Z", 1.0) for m in wb.WAVE_MODELS]
        pending += [entry("dwd_ewam", "sylt", "2026-12-22T05:00:00Z", 2.0), entry("dwd_ewam", "darss", "2026-12-22T05:00:00Z", 2.0)]
        state = {}
        snaps = wb.snapshot(state, pending, now)
        self.assertEqual({s["station"] for s in snaps}, {"sylt"})  # Darß: Modelle fehlen
        self.assertEqual(len(snaps), len(wb.WAVE_MODELS))
        ewam = next(s for s in snaps if s["model"] == "dwd_ewam")
        self.assertEqual((ewam["values"], ewam["times"]), ([2.0, 2.0], times[1:]))
        self.assertEqual(wb.snapshot(state, pending, now + dt.timedelta(minutes=30)), [])
        self.assertEqual(len(wb.snapshot(state, pending, now + dt.timedelta(hours=1))), len(wb.WAVE_MODELS))
        metrics, lead = {}, {}
        obs = {"sylt": [("2026-12-22T07:00:00Z", 1.5), ("2026-12-22T10:00:00Z", 1.5)]}
        self.assertEqual(wb.verify(snaps, obs, metrics, now + dt.timedelta(hours=6), lead), [])
        self.assertEqual(metrics, {})
        self.assertEqual(lead["2026-12|dwd_ewam|sylt|0"]["samples"], 1)
        self.assertEqual(lead["2026-12|dwd_ewam|sylt|3"]["sumBias"], 0.5)
        self.assertEqual(wb.lead_table(lead)[0]["step"], 0)
        self.assertEqual({r["band"] for r in wb.hourly_table(lead)}, {"1h", "4h"})

    def test_raw_forecasts_are_only_added_never_changed(self):
        import json
        import tempfile
        entry = {"model": "dwd_ewam", "station": "sylt", "issuedAt": "2026-12-31T00:00:00Z", "capturedAt": "2026-12-31T04:00:00Z",
                 "times": ["2026-12-31T05:00:00Z", "2026-12-31T07:00:00Z"], "values": [1.0, 1.2]}
        with tempfile.TemporaryDirectory() as raw:
            wb.store_raw([entry], raw)
            wb.store_raw([{**entry, "values": [9, 9]}, {**entry, "capturedAt": "2026-12-31T06:00:00Z"}], raw)
            with open(f"{raw}/2026-12-31.json") as f:
                doc = json.load(f)
        self.assertEqual(len(doc), 2)
        self.assertEqual(doc["dwd_ewam|sylt|2026-12-31T00:00:00Z|2026-12-31T04:00:00Z"], {"start": "2026-12-31T05:00:00Z", "v": [1.0, None, 1.2]})

    def test_each_favorite_has_at_most_one_primary_station(self):
        seen = {}
        for station in wb.STATIONS:
            for name in station["favorites"]:
                self.assertNotIn(name, seen, f"{name} doppelt: {seen.get(name)} und {station['id']}")
                seen[name] = station["id"]


if __name__ == "__main__":
    unittest.main()
