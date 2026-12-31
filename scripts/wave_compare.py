"""Auswertung des Wellen-Rückblicks (A7): python3 scripts/wave_compare.py [Datei]

Je Messpunkt alle Modelle an denselben Stunden: MAE, Bias, Tage besser als EWAM. Getrennt nach Zeitraum, damit sich zeigt,
ob ein Vorteil auch auf Tagen hält, mit denen er nicht gefunden wurde.
"""
import datetime as dt
import glob
import json
import os
import sys

MODELS = ["dwd_ewam", "best_match", "ecmwf_wam025", "meteofrance_wave", "ncep_gfswave025"]


def hour(value):
    return dt.datetime.fromisoformat(value.replace("Z", "")).replace(tzinfo=dt.timezone.utc).timestamp() / 3600


def cases(doc, station):
    observed = {}
    for t, v in doc["observations"].get(station, {}).items():
        h = round(hour(t))
        d = abs(hour(t) - h)
        if d <= 0.5 and (h not in observed or d < observed[h][0]):
            observed[h] = (d, v)
    forecast = [{round(hour(t)): v for t, v in doc["forecasts"][station][m].items()} for m in MODELS]
    return [(h, [f[h] for f in forecast], a) for h, (_, a) in sorted(observed.items()) if all(h in f for f in forecast)]


def summarize(rows):
    days = {}
    for h, values, actual in rows:
        day = days.setdefault(int(h // 24), [0.0] * len(MODELS))
        for i, v in enumerate(values):
            day[i] += abs(v - actual)
    n = len(rows)
    return {m: {"mae": round(sum(d[i] for d in days.values()) / n, 3), "bias": round(sum(v[i] - a for _, v, a in rows) / n, 2),
                "daysBetterThanEwam": sum(d[i] < d[0] for d in days.values()), "days": len(days), "hours": n} for i, m in enumerate(MODELS)}


def main():
    root = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "docs", "data", "waves")
    path = sys.argv[1] if len(sys.argv) > 1 else sorted(glob.glob(os.path.join(root, "backfill-*.json")))[-1]
    with open(path) as f:
        doc = json.load(f)
    cut = hour(sys.argv[2] if len(sys.argv) > 2 else "2026-12-14T00:00:00")
    for station in doc["forecasts"]:
        rows = cases(doc, station)
        for name, part in (("vorher", [r for r in rows if r[0] < cut]), ("danach", [r for r in rows if r[0] >= cut])):
            if part:
                for model, x in summarize(part).items():
                    print(f"{station:10} {name:7} {model:18} MAE {x['mae']:.3f} m  Bias {x['bias']:+.2f}  besser als EWAM {x['daysBetterThanEwam']}/{x['days']} Tage  n={x['hours']}")


if __name__ == "__main__":
    main()
