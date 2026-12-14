"""Erkundung (A7), Teil 4: Copernicus-Plattformindex (platforms.json) aller Regionen nach Wellen-Messpunkten
nahe den Favoriten durchsuchen, inklusive der letzten Tage und der globalen Sammlung (Chile)."""
import json, gzip, time, urllib.request, datetime as dt, os, math

FAVORITES = {  # Spotpositionen der Favoriten (aus docs/index.html)
  "Fehmarn/Altenteil": (54.53, 11.1), "Heiligenhafen": (54.37, 11.0), "Dahmeshöved/Kellenhusen": (54.2, 11.08),
  "Kühlungsborn/Kägsdorf": (54.15, 11.73), "Hanstholm": (57.12, 8.63), "Conil": (36.27, -6.09), "Bolonia": (36.08, -5.77),
  "Pichilemu/Topocalma": (-34.39, -72.0)}
PRODUCTS = ["INSITU_BAL_PHYBGCWAV_DISCRETE_MYNRT_013_032/cmems_obs-ins_bal_phybgcwav_mynrt_na_irr_202311",
            "INSITU_NWS_PHYBGCWAV_DISCRETE_MYNRT_013_036/cmems_obs-ins_nws_phybgcwav_mynrt_na_irr_202311",
            "INSITU_IBI_PHYBGCWAV_DISCRETE_MYNRT_013_033/cmems_obs-ins_ibi_phybgcwav_mynrt_na_irr_202311",
            "INSITU_GLO_PHYBGCWAV_DISCRETE_MYNRT_013_030/cmems_obs-ins_glo_phybgcwav_mynrt_na_irr_202311"]
last = [0.0]
def get(url):
    w = 3 - (time.time() - last[0])
    if w > 0: time.sleep(w)
    last[0] = time.time()
    req = urllib.request.Request(url, headers={"Accept-Encoding": "identity"})
    with urllib.request.urlopen(req, timeout=120) as r: data = r.read()
    if data[:2] == b"\x1f\x8b": data = gzip.decompress(data)
    return data

def km(a, b):
    la1, lo1, la2, lo2 = map(math.radians, (*a, *b))
    h = math.sin((la2-la1)/2)**2 + math.cos(la1)*math.cos(la2)*math.sin((lo2-lo1)/2)**2
    return 6371*2*math.asin(math.sqrt(h))

def walk(node, out, key=None):
    if isinstance(node, dict):
        lat = next((node[k] for k in ("latitude", "lat", "last_latitude_observation", "geospatial_lat_max") if k in node), None)
        lon = next((node[k] for k in ("longitude", "lon", "last_longitude_observation", "geospatial_lon_max") if k in node), None)
        if isinstance(lat, (int, float)) and isinstance(lon, (int, float)): out.append((key, node))
        for k, v in node.items(): walk(v, out, k if isinstance(v, dict) else key)
    elif isinstance(node, list):
        for v in node: walk(v, out, key)
    return out

report = {"createdAt": dt.datetime.utcnow().isoformat() + "Z", "products": {}, "candidates": []}
for product in PRODUCTS:
    name = product.split("_")[1]
    entry = report["products"][name] = {}
    try:
        stac = json.loads(get(f"https://stac.marine.copernicus.eu/metadata/{product.split('/')[0]}/{product.split('/')[1]}--ext--latest/dataset.stac.json"))
        url = stac["assets"]["platforms"]["href"]
        data = json.loads(get(url))
        entry["topKeys"] = list(data)[:8] if isinstance(data, dict) else type(data).__name__
        entry["sample"] = json.dumps(data)[:2500]
        found = walk(data, [])
        entry["platformsWithPosition"] = len(found)
        for key, node in found:
            pos = None
            for k1, k2 in (("latitude", "longitude"), ("lat", "lon"), ("last_latitude_observation", "last_longitude_observation"), ("geospatial_lat_max", "geospatial_lon_max")):
                if k1 in node and k2 in node: pos = (node[k1], node[k2]); break
            text = json.dumps(node)
            wave = any(v in text for v in ("VHM0", "VAVH", "VGHS", "sea_surface_wave_significant_height"))
            for fav, fpos in FAVORITES.items():
                d = km(pos, fpos)
                if d <= (150 if fav.startswith("Pichilemu") else 80):
                    report["candidates"].append({"product": name, "favorite": fav, "distanceKm": round(d, 1), "platform": key,
                        "lat": pos[0], "lon": pos[1], "waveListed": wave, "node": text[:700]})
    except Exception as e:
        entry["error"] = str(e)[:300]
os.makedirs("docs/data/waves", exist_ok=True)
json.dump(report, open("docs/data/waves/source-probe-index.json", "w"), indent=1)
for c in sorted(report["candidates"], key=lambda c: (c["favorite"], c["distanceKm"])):
    print(c["favorite"], c["distanceKm"], c["product"], c["platform"], c["waveListed"])
print({k: {x: v.get(x) for x in ("platformsWithPosition", "error", "topKeys")} for k, v in report["products"].items()})
