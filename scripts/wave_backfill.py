"""Rückblick Welle (A7): Messungen von Copernicus und archivierte Vorhersagen von Open-Meteo Marine, bis 92 Tage zurück.

Die Vorhersagereihe ist je Stunde die jeweils neueste veröffentlichte Vorhersage (kurzer Vorlauf). Sie belegt, welches Modell
am Messpunkt besser trifft, nicht wie der Fehler mit dem Vorlauf wächst. Abstand der Abrufe mindestens 3 s (A9).
"""
import datetime as dt
import json
import os
import re
import sys
import urllib.parse
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import wave_benchmark as wb

now = dt.datetime.now(dt.timezone.utc)
OUT = os.path.join(wb.WAVES, f"backfill-{now:%Y-%m-%d}.json")
stations = [s for s in wb.STATIONS if not s.get("candidate")]
out = {"updatedAt": wb.iso(now), "observations": {}, "forecasts": {}, "notes": []}

def listing(bucket, prefix, extra=""):
    body, _ = wb.http(f"{wb.S3}/{bucket}?list-type=2&max-keys=1000&prefix={prefix}{extra}")
    return body.decode()

months = sorted({(now - dt.timedelta(days=d)).strftime("%Y%m") for d in range(0, 93)})
for product, (bucket, latest) in wb.PRODUCTS.items():
    base = latest.rsplit("/", 1)[0]
    keys = []
    try:
        tops = re.findall(r"<Prefix>([^<]+)</Prefix>", listing(bucket, f"{base}/", "&delimiter=/"))
        out["notes"].append({product: tops[:10]})
        for kind in ("MO",):
            for month in months:
                for form in (f"{base}/monthly/{kind}/{month}/", f"{base}/monthly/{month}/"):
                    token = ""
                    while True:
                        text = listing(bucket, form, token)
                        found = re.findall(r"<Key>([^<]+)</Key>", text)
                        keys += found
                        nxt = re.search(r"<NextContinuationToken>([^<]+)<", text)
                        if not nxt:
                            break
                        token = "&continuation-token=" + urllib.parse.quote(nxt.group(1).replace("&amp;", "&"))
        # laufender Monat bzw. Lücken: Tagesdateien der letzten 30 Tage
        for d in range(0, 31):
            day = (now - dt.timedelta(days=d)).strftime("%Y%m%d")
            keys += list(wb.list_day(product, day))
    except Exception as e:
        out["notes"].append(f"{product}: {e}"[:200])
    for s in stations:
        if product not in s["products"]:
            continue
        mine = [k for k in keys if re.search(rf"_{re.escape(s['platform'])}_\d{{6,8}}\.nc$", k)]
        out["notes"].append(f"{product} {s['id']}: {len(mine)} Dateien, z. B. {mine[:1]}")
        for k in mine:
            try:
                rows = wb.read_vhm0(wb.http(f"{wb.S3}/{bucket}/{k}")[0])
                for t, hs in rows:
                    out["observations"].setdefault(s["id"], {}).setdefault(t, hs)
            except Exception as e:
                out["notes"].append(f"{k}: {e}"[:200])

lat = ",".join(str(s["lat"]) for s in stations)
lon = ",".join(str(s["lon"]) for s in stations)
for model in wb.WAVE_MODELS:
    try:
        body, _ = wb.http(f"https://marine-api.open-meteo.com/v1/marine?latitude={lat}&longitude={lon}&hourly=wave_height&models={model}"
                          "&cell_selection=sea&past_days=92&forecast_days=1&timezone=UTC")
        data = json.loads(body)
        for s, loc in zip(stations, data if isinstance(data, list) else [data]):
            h = loc["hourly"]
            out["forecasts"].setdefault(s["id"], {})[model] = {t: v for t, v in zip(h["time"], h["wave_height"]) if v is not None}
    except Exception as e:
        out["notes"].append(f"{model}: {e}"[:200])
with open(OUT, "w") as f:
    json.dump(out, f, separators=(",", ":"))
print(json.dumps(out["notes"], ensure_ascii=False, indent=1))
print({s: (len(v), min(v), max(v)) for s, v in out["observations"].items()})
print({s: {m: len(v) for m, v in x.items()} for s, x in out["forecasts"].items()})
