"""Wellen-Sammler und Wellen-Vergleich (Anforderungen A7, A9, A10).

Ablauf je Lauf:
1. Messungen: Copernicus Marine In Situ NRT (öffentliche Ablage). Eine Tagesdatei wird nur geladen,
   wenn sich ihr ETag seit dem letzten Lauf geändert hat (A10). Verwendet wird VHM0 mit Qualitätskennzeichen 1.
2. Vorhersagen: Open-Meteo Marine je Modell. Ein Modelllauf wird nur einmal archiviert; ob es einen
   neuen gibt, sagt die meta.json des Modells (A10). Jede Vorhersage behält ihre Ausgabezeit.
3. Vergleich: Jede archivierte Vorhersagestunde wird mit der Messung derselben Stunde (±30 min) verglichen.
   Ausgewertet wird je Modell, Messpunkt und Vorlaufzeit (0–6, 6–12, 12–24, 24–48, 48+ h), damit sich
   zeigt, welches Modell mit welchem Vorlauf am besten trifft.
"""
import datetime as dt
import json
import math
import os
import re
import sys
import time
import urllib.error
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
WAVES = os.environ.get("WAVE_DATA_DIR") or os.path.join(ROOT, "docs", "data", "waves")
STATE_FILE = os.path.join(WAVES, "copernicus-state.json")
PENDING_FILE = os.path.join(WAVES, "wave-forecasts-pending.json")
STATUS_FILE = os.path.join(WAVES, "status.json")
RAW_DIR = os.path.join(WAVES, "forecasts")  # dauerhaft, je Abruftag eine Datei; wird nur ergänzt
METRICS_FILE = os.path.join(ROOT, "docs", "data", "wave-benchmark.json")

S3 = "https://s3.waw3-1.cloudferro.com"
PRODUCTS = {
    "BAL": ("mdl-native-08", "native/INSITU_BAL_PHYBGCWAV_DISCRETE_MYNRT_013_032/cmems_obs-ins_bal_phybgcwav_mynrt_na_irr_202311/latest"),
    "IBI": ("mdl-native-03", "native/INSITU_IBI_PHYBGCWAV_DISCRETE_MYNRT_013_033/cmems_obs-ins_ibi_phybgcwav_mynrt_na_irr_202311/latest"),
    "NWS": ("mdl-native-03", "native/INSITU_NWS_PHYBGCWAV_DISCRETE_MYNRT_013_036/cmems_obs-ins_nws_phybgcwav_mynrt_na_irr_202311/latest"),
}
# Belegt durch die Erkundung vom 14.12.2026 (docs/data/waves/source-probe-cmems-nc.json).
# Dieselbe Station steht teils in zwei Produkten; die NWS-Kopie war am 14.12. aktueller als die BAL-Kopie.
STATIONS = [
    {"id": "darss", "platform": "6600367", "products": ["NWS", "BAL"], "name": "Boje Darßer Schwelle (BSH)", "lat": 54.687, "lon": 12.689,
     "favorites": ["Kühlungsborn", "Kägsdorf"], "regional": ["Altenteil", "Heiligenhafen", "Dazendorf", "Kellenhusen Südstrand", "Kellenhusen Nordstrand", "Dahmeshöved"]},
    {"id": "fjaltring", "platform": "Fjaltring", "products": ["NWS", "BAL"], "name": "Fjaltring (Kystdirektoratet)", "lat": 56.475, "lon": 8.048,
     "favorites": [], "regional": ["Hanstholm Middles", "Hanstholm Fischfabrik"]},
    {"id": "sylt", "platform": "6202602", "products": ["NWS", "BAL"], "name": "Boje Sylt (LKN.SH)", "lat": 54.9189, "lon": 8.0893,
     "favorites": [], "regional": []},
    # Wartend: liefern derzeit nicht an Copernicus (Index vom 14.12.2026), werden automatisch genutzt, sobald
    # sie wieder in den Tagesordnern erscheinen. Keine zusätzlichen Abrufe: die Tageslisten werden ohnehin geladen.
    {"id": "heiligenhafen", "platform": "HeiligenhafenBuoy", "products": ["NWS", "BAL"], "name": "Boje Heiligenhafen (LKN.SH)",
     "lat": 54.39666, "lon": 10.93, "candidate": True, "lastSeen": "2024-02-20",
     "favorites": ["Heiligenhafen", "Altenteil", "Dazendorf"], "regional": ["Kellenhusen Südstrand", "Kellenhusen Nordstrand", "Dahmeshöved"]},
    {"id": "stohl", "platform": "StohlBuoy", "products": ["NWS", "BAL"], "name": "Boje Stohl (LKN.SH)",
     "lat": 54.4871, "lon": 10.20127, "candidate": True, "lastSeen": "2024-02-20", "favorites": [], "regional": []},
    {"id": "kiel", "platform": "1000044", "products": ["NWS", "BAL"], "name": "Kiel Leuchtturm (BSH)",
     "lat": 54.5, "lon": 10.266667, "candidate": True, "lastSeen": "2026-06-26", "favorites": [], "regional": []},
    {"id": "hanstholm", "platform": "HanstholmWR", "products": ["NWS", "BAL"], "name": "Waverider Hanstholm (Kystdirektoratet)",
     "lat": 57.134, "lon": 8.583, "candidate": True, "lastSeen": "2021-03-16",
     "favorites": ["Hanstholm Middles", "Hanstholm Fischfabrik"], "regional": []},
    {"id": "tarifa", "platform": "Tarifa-coast-buoy", "products": ["IBI"], "name": "Tarifa Küstenboje (Puertos del Estado)", "lat": 36.0025, "lon": -5.5924,
     "favorites": ["Bolonia"], "regional": ["Conil de la Frontera"]},
]
# Wie in der App (docs/index.html, META_IDS): EWAM direkt, Best Match aus drei globalen Wellenmodellen.
WAVE_MODELS = {
    "dwd_ewam": ["dwd_ewam"],
    "ecmwf_wam025": ["ecmwf_wam025"],
    "meteofrance_wave": ["meteofrance_wave"],
    "ncep_gfswave025": ["ncep_gfswave025"],
    "best_match": ["ecmwf_wam025", "meteofrance_wave", "ncep_gfswave025"],
}
LEAD_BANDS = [(6, "0-6h"), (12, "6-12h"), (24, "12-24h"), (48, "24-48h"), (10 ** 6, "48h+")]
MATCH_WINDOW_MIN = 30
PENDING_MAX_AGE_H = 96
MIN_REQUEST_INTERVAL_S = 3  # A9

_last_request = [0.0]


def lead_band(hours):
    if not (isinstance(hours, (int, float)) and hours > 0):
        raise ValueError(f"invalid lead time {hours}")
    for limit, name in LEAD_BANDS:
        if hours <= limit:
            return name
    raise ValueError(hours)


def lead_step(hours):
    """Wie scripts/lead-benchmark.mjs: 1-h-Schritte bis 12 h, 3-h-Schritte bis 48 h, danach 24 h."""
    if not hours > 0:
        raise ValueError(f"invalid lead time {hours}")
    size = 1 if hours <= 12 else 3 if hours <= 48 else 24
    return (math.ceil(hours / size) - 1) * size


SNAP_LONG_SLOT_H = 3
LEAD_SERIES = "V2"


def snapshot(state, pending, now):
    """Fairer Vergleich (A1): stündlich der jeweils neueste Lauf aller Modelle, Vorlauf ab jetzt.

    Jede Stunde bis 12 h voraus, einmal je 3-h-Fenster bis zum Ende der Vorhersage.

    Nutzt die schon archivierten Vorhersagen, also ohne zusätzliche Abrufe. Fehlt an einem Messpunkt ein Modell,
    wird er für dieses Fenster ausgelassen, damit alle Modelle dieselben Stunden bewerten.
    """
    hour = int(now.timestamp() // 3600)
    long_slot = hour // SNAP_LONG_SLOT_H
    is_long = state.get("lastLongSnapshot") != long_slot
    if state.get("lastSnapshotHour") == hour:
        return []
    latest = {}
    for entry in pending:
        if entry.get("snap"):
            continue
        key = (entry["station"], entry["model"])
        if key not in latest or entry["capturedAt"] > latest[key]["capturedAt"]:
            latest[key] = entry
    out = []
    for station in sorted({k[0] for k in latest}):
        entries = [latest.get((station, model)) for model in WAVE_MODELS]
        if any(e is None for e in entries):
            continue
        for e in entries:
            keep = [(t, v) for t, v in zip(e["times"], e["values"]) if parse_time(t) > now
                    and (is_long or parse_time(t) <= now + dt.timedelta(hours=12))]
            if keep:
                out.append({"snap": True, "model": e["model"], "station": station, "issuedAt": iso(now),
                            "modelRunAt": e["issuedAt"], "times": [t for t, _ in keep], "values": [v for _, v in keep]})
    if out:
        state["lastSnapshotHour"] = hour
        if is_long:
            state["lastLongSnapshot"] = long_slot
    return out


def lead_table(metrics):
    rows = []
    for key, m in sorted(metrics.items()):
        month, model, station, step = key.split("|")
        rows.append({"month": month, "model": model, "station": station, "step": int(step), "samples": m["samples"],
                     **{k: round(m[k], 4) for k in ("sumAbs", "sumSq", "sumBias")}})
    return rows


def hourly_table(metrics):
    """Mittlerer Fehler je Messpunkt, Modell und Vorlaufstunde 1–12 über alle Monate."""
    acc = {}
    for key, m in metrics.items():
        _, model, station, step = key.split("|")
        if int(step) < 12:
            a = acc.setdefault((station, int(step), model), [0, 0.0, 0.0])
            a[0] += m["samples"]
            a[1] += m["sumAbs"]
            a[2] += m["sumBias"]
    rows = []
    for (station, step, model), (n, s, b) in sorted(acc.items()):
        largest = max(v[0] for k, v in acc.items() if k[:2] == (station, step))
        rows.append({"region": station, "band": f"{step + 1}h", "model": model, "samples": n, "mae": round(s / n, 3),
                     "bias": round(b / n, 3), "comparable": n >= 0.9 * largest})
    return rows


def parse_time(value):
    return dt.datetime.fromisoformat(str(value).replace("Z", "+00:00")).astimezone(dt.timezone.utc)


def iso(t):
    return t.astimezone(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def match_observation(observations, target, window_min=MATCH_WINDOW_MIN):
    """Nächste Messung innerhalb ±window_min um die Zielzeit; observations: Liste (zeit_iso, hs)."""
    best = None
    for t, hs in observations:
        d = abs((parse_time(t) - target).total_seconds()) / 60
        if d <= window_min and (best is None or d < best[0]):
            best = (d, hs)
    return None if best is None else best[1]


def add_metric(metrics, key, error):
    m = metrics.setdefault(key, {"samples": 0, "sumAbs": 0.0, "sumSq": 0.0, "sumBias": 0.0})
    m["samples"] += 1
    m["sumAbs"] += abs(error)
    m["sumSq"] += error * error
    m["sumBias"] += error


def verify(pending, observations_by_station, metrics, now, lead_metrics=None):
    """Vergleicht fällige Vorhersagestunden mit Messungen. Gibt die verbleibenden Einträge zurück."""
    remaining = []
    for entry in pending:
        issued = parse_time(entry["issuedAt"])
        obs = observations_by_station.get(entry["station"], [])
        open_hours = []
        for t, value in zip(entry["times"], entry["values"]):
            target = parse_time(t)
            if value is None or target <= issued:
                continue
            actual = match_observation(obs, target)
            if actual is None:
                # Messungen kommen 2–4 h verzögert; offen halten, bis die Stunde sicher verpasst ist.
                if (now - target).total_seconds() < 12 * 3600:
                    open_hours.append((t, value))
                continue
            hours = (target - issued).total_seconds() / 3600
            band = lead_band(hours)
            month = t[:7]
            error = value - actual
            if entry.get("snap"):
                if lead_metrics is not None:
                    add_metric(lead_metrics, f"{month}|{entry['model']}|{entry['station']}|{lead_step(hours)}", error)
                continue
            add_metric(metrics, f"{month}|{entry['model']}|{entry['station']}|{band}", error)
            add_metric(metrics, f"{month}|{entry['model']}|alle|{band}", error)
        age_h = (now - issued).total_seconds() / 3600
        if open_hours and age_h <= PENDING_MAX_AGE_H:
            remaining.append({**entry, "times": [t for t, _ in open_hours], "values": [v for _, v in open_hours]})
    return remaining


def metrics_table(metrics):
    rows = []
    for key, m in sorted(metrics.items()):
        month, model, station, band = key.split("|")
        n = m["samples"]
        rows.append({"month": month, "model": model, "station": station, "leadBand": band, "samples": n,
                     "maeM": round(m["sumAbs"] / n, 3), "rmseM": round(math.sqrt(m["sumSq"] / n), 3),
                     "biasM": round(m["sumBias"] / n, 3), **{k: m[k] for k in ("sumAbs", "sumSq", "sumBias")}})
    return rows


def ranking(rows, min_samples=24):
    """Bestes Modell je Messpunkt und Vorlaufzeit über alle Monate (nach MAE)."""
    acc = {}
    for r in rows:
        k = (r["station"], r["leadBand"], r["model"])
        a = acc.setdefault(k, [0, 0.0])
        a[0] += r["samples"]
        a[1] += r["sumAbs"]
    best = {}
    for (station, band, model), (n, s) in acc.items():
        if n < min_samples:
            continue
        mae = s / n
        cur = best.get((station, band))
        if cur is None or mae < cur["maeM"]:
            best[(station, band)] = {"station": station, "leadBand": band, "model": model, "maeM": round(mae, 3), "samples": n}
    return sorted(best.values(), key=lambda b: (b["station"], [n for _, n in LEAD_BANDS].index(b["leadBand"])))


# ---------- Netz (nur im Lauf, nicht in den Tests) ----------

def http(url, method="GET", attempts=3, retry_pause_s=20):
    """A9: höchstens ein Abruf je 3 s, bis zu 3 Versuche; danach greift die Pause des nächsten Laufs."""
    for attempt in range(1, attempts + 1):
        wait = MIN_REQUEST_INTERVAL_S - (time.time() - _last_request[0])
        if wait > 0:
            time.sleep(wait)
        _last_request[0] = time.time()
        req = urllib.request.Request(url, method=method, headers={"User-Agent": "ANDIsGREENed-WaveBenchmark/1.0"})
        try:
            with urllib.request.urlopen(req, timeout=90) as r:
                return r.read(), dict(r.headers)
        except urllib.error.HTTPError as e:
            if e.code not in (408, 425, 429) and e.code < 500 or attempt == attempts:
                raise
        except (urllib.error.URLError, TimeoutError, OSError):
            if attempt == attempts:
                raise
        time.sleep(retry_pause_s)


def list_day(product, day):
    bucket, prefix = PRODUCTS[product]
    body, _ = http(f"{S3}/{bucket}?list-type=2&max-keys=1000&prefix={prefix}/{day}/")
    text = body.decode()
    items = re.findall(r"<Key>([^<]+)</Key>.*?<ETag>([^<]+)</ETag>", text, re.S)
    return {k: e.strip('"').replace("&quot;", "") for k, e in items}


def read_vhm0(data):
    import netCDF4
    import numpy as np
    with netCDF4.Dataset("mem.nc", memory=data) as ds:
        if "VHM0" not in ds.variables or "TIME" not in ds.variables:
            return []
        times = netCDF4.num2date(ds["TIME"][:], ds["TIME"].units, only_use_cftime_datetimes=False)
        vals = np.ma.filled(ds["VHM0"][:].astype(float), np.nan).reshape(len(times), -1)[:, 0]
        qc = (np.ma.filled(ds["VHM0_QC"][:], 9).reshape(len(times), -1)[:, 0]
              if "VHM0_QC" in ds.variables else np.ones(len(times)))
        out = []
        for t, v, q in zip(times, vals, qc):
            if math.isfinite(v) and int(q) == 1 and 0 <= v < 25:
                out.append((iso(t.replace(tzinfo=dt.timezone.utc)), round(float(v), 2)))
        return out


def load(path, default):
    try:
        with open(path) as f:
            return json.load(f)
    except FileNotFoundError:
        return default


def save(path, data):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w") as f:
        json.dump(data, f, indent=1, ensure_ascii=False)
        f.write("\n")


def collect_observations(state, now, checks):
    """Lädt nur geänderte Tagesdateien. Archiv: docs/data/waves/copernicus-YYYY-MM.json."""
    etags = state.setdefault("etags", {})
    added = 0
    listings = {}
    for station in STATIONS:
        check = {"source": "copernicus", "stationId": station["id"], "name": station["name"], "status": "empty",
                 "usable": 0, "latestObservationAt": None, "candidate": bool(station.get("candidate"))}
        try:
            for day in sorted({(now - dt.timedelta(days=1)).strftime("%Y%m%d"), now.strftime("%Y%m%d")}):
                for product in station["products"]:
                    key_list = listings.get((product, day))
                    if key_list is None:
                        key_list = listings[(product, day)] = list_day(product, day)
                    key = next((k for k in key_list if re.search(rf"_TS_MO_{re.escape(station['platform'])}_{day}\.nc$", k)), None)
                    if not key:
                        continue
                    if etags.get(key) == key_list[key]:
                        if check["status"] == "empty":
                            check["status"] = "unchanged"
                        continue
                    data, _ = http(f"{S3}/{PRODUCTS[product][0]}/{key}")
                    rows = read_vhm0(data)
                    etags[key] = key_list[key]
                    added += store_observations(station["id"], rows)
                    check["usable"] += len(rows)
                    if rows:
                        check["status"] = "available"
                        check["latestObservationAt"] = max(check["latestObservationAt"] or "", rows[-1][0])
        except Exception as e:  # eine Station darf die anderen nicht blockieren
            check["status"] = "error"
            check["error"] = str(e)[:200]
        checks.append(check)
    # alte ETags (älter als 3 Tage) entfernen
    cutoff = (now - dt.timedelta(days=3)).strftime("%Y%m%d")
    state["etags"] = {k: v for k, v in etags.items() if re.search(r"_(\d{8})\.nc$", k).group(1) >= cutoff}
    return added


def store_observations(station, rows):
    by_month = {}
    for t, hs in rows:
        by_month.setdefault(t[:7], []).append((t, hs))
    added = 0
    for month, items in by_month.items():
        path = os.path.join(WAVES, f"copernicus-{month}.json")
        archive = load(path, {"source": "Copernicus Marine In Situ NRT", "license": "public and free of charge", "observations": []})
        known = {(o["station"], o["time"]) for o in archive["observations"]}
        for t, hs in items:
            if (station, t) not in known:
                archive["observations"].append({"station": station, "time": t, "hsM": hs})
                added += 1
        archive["observations"].sort(key=lambda o: (o["time"], o["station"]))
        save(path, archive)
    return added


def load_recent_observations(now):
    out = {}
    for months_back in (0, 1):
        month = (now.replace(day=1) - dt.timedelta(days=months_back * 28)).strftime("%Y-%m")
        for o in load(os.path.join(WAVES, f"copernicus-{month}.json"), {"observations": []})["observations"]:
            out.setdefault(o["station"], []).append((o["time"], o["hsM"]))
    return out


def raw_entry(entry):
    """Kompakte Reihe ab der ersten Stunde; fehlende Stunden als None."""
    hours = [int(parse_time(t).timestamp() // 3600) for t in entry["times"]]
    by_hour = dict(zip(hours, entry["values"]))
    return {"start": iso(dt.datetime.fromtimestamp(min(hours) * 3600, dt.timezone.utc)),
            "v": [by_hour.get(h) for h in range(min(hours), max(hours) + 1)]}


def store_raw(entries, raw_dir=None):
    """Grundregel 2: Jede Vorhersage bleibt roh erhalten, damit jede spätere Auswertung neu rechnen kann."""
    raw_dir = raw_dir or RAW_DIR
    by_day = {}
    for e in entries:
        if e["times"]:
            by_day.setdefault(e["capturedAt"][:10], []).append(e)
    for day, items in by_day.items():
        path = os.path.join(raw_dir, f"{day}.json")
        doc = load(path, {})
        for e in items:
            doc.setdefault("|".join((e["model"], e["station"], e["issuedAt"], e["capturedAt"])), raw_entry(e))
        os.makedirs(raw_dir, exist_ok=True)
        with open(path, "w") as f:
            json.dump(doc, f, separators=(",", ":"), sort_keys=True)
            f.write("\n")


def model_run(model_ids):
    inits = []
    for mid in model_ids:
        body, _ = http(f"https://marine-api.open-meteo.com/data/{mid}/static/meta.json")
        meta = json.loads(body)
        inits.append(int(meta["last_run_initialisation_time"]))
    return inits


def capture_forecasts(state, pending, now):
    """Archiviert jeden neuen Modelllauf genau einmal (A10)."""
    captured = state.setdefault("capturedRuns", {})
    new = 0
    lat = ",".join(str(s["lat"]) for s in STATIONS)
    lon = ",".join(str(s["lon"]) for s in STATIONS)
    for model, ids in WAVE_MODELS.items():
        try:
            inits = model_run(ids)
        except Exception as e:
            state.setdefault("errors", []).append(f"{iso(now)} meta {model}: {e}"[:200])
            continue
        run_key = "|".join(map(str, inits))
        if captured.get(model) == run_key:
            continue
        issued = dt.datetime.fromtimestamp(max(inits), dt.timezone.utc)
        url = ("https://marine-api.open-meteo.com/v1/marine?" +
               f"latitude={lat}&longitude={lon}&hourly=wave_height&models={model}&cell_selection=sea"
               "&forecast_days=4&timezone=UTC")
        try:
            body, _ = http(url)
        except Exception as e:
            state.setdefault("errors", []).append(f"{iso(now)} forecast {model}: {e}"[:200])
            continue
        data = json.loads(body)
        data = data if isinstance(data, list) else [data]
        for station, loc in zip(STATIONS, data):
            hourly = loc.get("hourly") or {}
            times = [iso(parse_time(t + ("Z" if len(t) == 16 else ""))) for t in hourly.get("time", [])]
            values = hourly.get("wave_height") or []
            keep = [(t, v) for t, v in zip(times, values) if parse_time(t) > issued and v is not None]
            if not keep:
                continue
            pending.append({"model": model, "station": station["id"], "issuedAt": iso(issued), "capturedAt": iso(now),
                            "gridLat": loc.get("latitude"), "gridLon": loc.get("longitude"),
                            "times": [t for t, _ in keep], "values": [v for _, v in keep]})
            new += 1
        captured[model] = run_key
    state["errors"] = state.get("errors", [])[-20:]
    return new


def main():
    now = dt.datetime.now(dt.timezone.utc)
    state = load(STATE_FILE, {"schemaVersion": 1})
    pending = load(PENDING_FILE, {"pending": []})["pending"]
    status = load(STATUS_FILE, {"checks": []})
    checks = []
    added = collect_observations(state, now, checks)
    new_runs = capture_forecasts(state, pending, now)
    # Alle offenen Vorhersagen prüfen: ergänzt auch, was ein früherer Lauf nicht ablegen konnte; Vorhandenes bleibt
    store_raw([e for e in pending if not e.get("snap")])
    observations = load_recent_observations(now)
    metrics_doc = load(METRICS_FILE, {"rows": []})
    metrics = {f"{r['month']}|{r['model']}|{r['station']}|{r['leadBand']}": {k: r[k] for k in ("samples", "sumAbs", "sumSq", "sumBias")}
               for r in metrics_doc.get("rows", [])}
    pending += snapshot(state, pending, now)
    lead_metrics = {f"{r['month']}|{r['model']}|{r['station']}|{r['step']}": {k: r[k] for k in ("samples", "sumAbs", "sumSq", "sumBias")}
                    for r in metrics_doc.get("leadRows", []) if metrics_doc.get("leadSeries") == LEAD_SERIES}
    pending = verify(pending, observations, metrics, now, lead_metrics)
    rows = metrics_table(metrics)
    active = [c for c in checks if not c.get("candidate")]
    with_data = [c for c in active if c["status"] in ("available", "unchanged")]
    returned = [c["stationId"] for c in checks if c.get("candidate") and c["status"] == "available"]
    health = {"status": "healthy" if len(with_data) == len(active) else "partial" if with_data else "unavailable",
              "stationsChecked": len(active), "stationsWithData": len(with_data), "observationsCollected": added,
              "candidatesReturned": returned,
              "errorStations": sum(c["status"] == "error" for c in checks)}
    cutoff = iso(now - dt.timedelta(days=90))
    status = {"updatedAt": iso(now), "source": "Copernicus Marine In Situ NRT", "health": health,
              "lastAttempt": {"status": health["status"], "checkedAt": iso(now)},
              "checks": [c for c in status.get("checks", []) if c.get("checkedAt", "") >= cutoff and "copernicus" in json.dumps(c)]
              + [{"checkedAt": iso(now), "health": health, "sources": checks}]}
    state["updatedAt"] = iso(now)
    save(STATE_FILE, state)
    save(PENDING_FILE, {"updatedAt": iso(now), "pending": pending})
    save(STATUS_FILE, status)
    save(METRICS_FILE, {"schemaVersion": 1, "updatedAt": iso(now), "leadBands": [n for _, n in LEAD_BANDS],
                        "stations": [{**{k: s[k] for k in ("id", "name", "lat", "lon", "favorites", "regional")}, "candidate": bool(s.get("candidate"))} for s in STATIONS],
                        "best": ranking(rows), "rows": rows, "leadSeries": LEAD_SERIES,
                        "leadHourly": hourly_table(lead_metrics), "leadRows": lead_table(lead_metrics)})
    print(json.dumps({"observationsAdded": added, "newForecastRuns": new_runs, "pending": len(pending),
                      "metricRows": len(rows), "health": health, "checks": checks}, ensure_ascii=False, indent=1))
    return 0 if with_data else 1


if __name__ == "__main__":
    sys.exit(main())
