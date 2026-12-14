"""Erkundung (A7), Teil 3: Copernicus In Situ NRT, NetCDF-Dateien der Messpunkte (MO) prüfen.
Für jeden Messpunkt in der Nähe der Favoriten-Reviere: Position, Variablen, letzte Wellenhöhe (VHM0/VAVH)."""
import json, re, time, urllib.request, datetime as dt, tempfile, os
import netCDF4, numpy as np

AREAS = {"ostsee_favoriten": ((53.8, 55.2), (9.8, 13.0)), "hanstholm": ((56.3, 58.0), (7.0, 10.0)),
         "cadiz": ((35.6, 36.9), (-7.6, -5.4)), "sylt_nordsee": ((54.4, 55.2), (7.8, 8.8))}
PRODUCTS = {"BAL": "INSITU_BAL_PHYBGCWAV_DISCRETE_MYNRT_013_032/cmems_obs-ins_bal_phybgcwav_mynrt_na_irr_202311",
            "IBI": "INSITU_IBI_PHYBGCWAV_DISCRETE_MYNRT_013_033/cmems_obs-ins_ibi_phybgcwav_mynrt_na_irr_202311",
            "NWS": "INSITU_NWS_PHYBGCWAV_DISCRETE_MYNRT_013_036/cmems_obs-ins_nws_phybgcwav_mynrt_na_irr_202311"}
last = [0.0]
def get(url):
    wait = 3 - (time.time() - last[0])
    if wait > 0: time.sleep(wait)
    last[0] = time.time()
    with urllib.request.urlopen(url, timeout=90) as r: return r.read()

def native_root(product):
    url = f"https://stac.marine.copernicus.eu/metadata/{product.split('/')[0]}/{product.split('/')[1]}--ext--latest/dataset.stac.json"
    return json.loads(get(url))["assets"]["native"]["href"]

def area_of(lat, lon):
    return [a for a, ((la0, la1), (lo0, lo1)) in AREAS.items() if la0 <= lat <= la1 and lo0 <= lon <= lo1]

report = {"createdAt": dt.datetime.utcnow().isoformat() + "Z", "products": {}, "stations": []}
day = dt.datetime.utcnow().strftime("%Y%m%d")
for name, product in PRODUCTS.items():
    entry = report["products"][name] = {}
    try:
        root = native_root(product)
        entry["native"] = root
        bucket, prefix = root.split("/native/", 1)
        listing = get(f"{bucket}?list-type=2&max-keys=1000&prefix=native/{prefix}/{day}/").decode()
        keys = re.findall(r"<Key>([^<]+_MO_[^<]+\.nc)</Key>", listing)
        entry["moFiles"] = len(keys)
    except Exception as e:
        entry["error"] = str(e)[:300]; continue
    for key in keys:
        st = {"product": name, "file": key.rsplit("/", 1)[-1]}
        try:
            data = get(f"{bucket}/{key}")
            with tempfile.NamedTemporaryFile(suffix=".nc", delete=False) as f: f.write(data); path = f.name
            with netCDF4.Dataset(path) as ds:
                g = {a: getattr(ds, a) for a in ds.ncattrs()}
                lat = float(g.get("geospatial_lat_min", np.nan)); lon = float(g.get("geospatial_lon_min", np.nan))
                if not np.isfinite(lat) and "LATITUDE" in ds.variables: lat = float(np.ma.filled(ds["LATITUDE"][:], np.nan).ravel()[-1])
                if not np.isfinite(lon) and "LONGITUDE" in ds.variables: lon = float(np.ma.filled(ds["LONGITUDE"][:], np.nan).ravel()[-1])
                st.update(lat=lat, lon=lon, areas=area_of(lat, lon), platform=g.get("platform_code"), name=g.get("platform_name") or g.get("site_code"),
                          institution=g.get("institution"), variables=[v for v in ds.variables if v.isupper() and not v.endswith("_QC")][:40])
                wave = next((v for v in ("VHM0", "VAVH", "VGHS") if v in ds.variables), None)
                if wave and "TIME" in ds.variables:
                    t = netCDF4.num2date(ds["TIME"][:], ds["TIME"].units, only_use_cftime_datetimes=False)
                    vals = np.ma.filled(ds[wave][:].astype(float), np.nan).reshape(len(t), -1)[:, 0]
                    qc = np.ma.filled(ds[wave + "_QC"][:], 9).reshape(len(t), -1)[:, 0] if wave + "_QC" in ds.variables else None
                    ok = np.isfinite(vals) & ((qc == 1) if qc is not None else True)
                    st["waveVariable"] = wave
                    st["waveValuesToday"] = int(ok.sum())
                    if ok.any():
                        i = int(np.where(ok)[0][-1]); st["latestWaveTime"] = str(t[i]); st["latestWaveM"] = round(float(vals[i]), 2)
            os.unlink(path)
        except Exception as e:
            st["error"] = str(e)[:200]
        if st.get("areas") or st.get("error"): report["stations"].append(st)
        else: report.setdefault("outside", 0); report["outside"] = report.get("outside", 0) + 1
os.makedirs("docs/data/waves", exist_ok=True)
json.dump(report, open("docs/data/waves/source-probe-cmems-nc.json", "w"), indent=1, default=str)
for s in report["stations"]:
    print(s.get("areas"), s["file"], s.get("lat"), s.get("lon"), s.get("waveVariable"), s.get("latestWaveTime"), s.get("latestWaveM"), s.get("error", ""))
