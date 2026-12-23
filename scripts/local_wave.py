#!/usr/bin/env python3
"""Örtliche Windwelle an geschützten Flachwasserspots (Anforderung A11).

Die Seegangsmodelle (EWAM ~5 km, Best Match) kennen kleine Buchten nicht und liefern dort den Wert der offenen See.
Dieses Skript berechnet stattdessen aus Tiefe und Windwirklänge je Windrichtung die Welle, die im Spot selbst entsteht:
  - Tiefen: EMODnet Bathymetry (~115 m), Strahlen alle 7,5 Grad, 30 km nach Luv; Land und Sandbänke setzen die Welle zurück
  - Wachstum: Young & Verhagen (1996), begrenzt durch Windwirklänge und Wassertiefe, Schrittweite 100 m
  - Richtungsmittel: cos²-gewichtet über ±90 Grad
Aufruf: python3 scripts/local_wave.py   → schreibt docs/data/local-wave.json und die Tabelle LOCAL_WAVE in docs/index.html
"""
import json, math, os, re, sys, time, urllib.request
from pathlib import Path
import numpy as np

ROOT = Path(__file__).resolve().parent.parent
CACHE = Path(os.environ.get("BATHY_CACHE", ROOT / ".benchmark" / "bathy"))
G, KN = 9.81, 0.514444
WINDS = [10, 15, 20, 25, 30, 40]  # kn
RAYS = np.arange(0, 360, 7.5)
WCS = ("https://ows.emodnet-bathymetry.eu/wcs?service=WCS&version=2.0.1&request=GetCoverage&coverageId=emodnet__mean"
       "&subset=Lat({0},{1})&subset=Long({2},{3})&format=image/tiff")

# Geschützte Reviere mit brauchbaren Tiefendaten.
# Ringkøbing Fjord und die niederländischen Dammseen fehlen: Die Tiefendaten dort sind lückenhaft. Die App zeigt keine Welle an.
SPOTS = (
    "Gold", "Orth", "Lemkenhafen Orther Reede", "Großenbrode Westufer", "Wormshöfter Noor", "Füsing",
    "Ückeritz Achterwasser", "Ummanz Suhrendorf", "Ludwigsburg", "Sennels", "Sennels Strand", "Thisted Fjord",
    "Amtoft Havn", "Krik Vig")

tiles = {}
def depth(lat, lon):
    key = (int((lat - 51) // 2) * 2 + 51, int((lon - 3) // 2) * 2 + 3)
    if key not in tiles:
        import tifffile
        path = CACHE / f"T_{key[0]}_{key[1]}.tif"
        if not path.exists():
            CACHE.mkdir(parents=True, exist_ok=True)
            with urllib.request.urlopen(WCS.format(key[0], key[0] + 2, key[1], key[1] + 2), timeout=200) as r: path.write_bytes(r.read())
            time.sleep(3)
        tiles[key] = tifffile.imread(path).astype(float)
    grid = tiles[key]; h, w = grid.shape
    return -float(grid[min(h - 1, int((key[0] + 2 - lat) / 2 * h)), min(w - 1, int((lon - key[1]) / 2 * w))])

def offset(lat, lon, north, east): return lat + north / 111200, lon + east / (111200 * math.cos(math.radians(lat)))

def ray(lat, lon, bearing, length=30000, step=100):
    b = math.radians(bearing)
    return [depth(*offset(lat, lon, s * math.cos(b), s * math.sin(b))) for s in range(length, 0, -step)]

def grow(depths, wind, step=100):
    """Signifikante Wellenhöhe am Ende jedes Strahls; depths: Strahlen x Schritte, Luv zuerst; wind in m/s."""
    energy = np.zeros(depths.shape[0])
    for d in depths.T:
        wet = d > 0.15
        a = np.tanh(0.493 * (G * np.where(wet, d, 0.15) / wind**2) ** 0.75)
        s = np.minimum((G**2 * energy / wind**4 / 3.64e-3) ** (1 / 1.74) / a, 0.9995)
        fetch = (a * np.arctanh(s) / 3.13e-3) ** (1 / 0.57) + G * step / wind**2
        energy = np.where(wet, 3.64e-3 * (a * np.tanh(3.13e-3 * fetch**0.57 / a)) ** 1.74 * wind**4 / G**2, 0)
    return 4 * np.sqrt(energy)

def table(lat, lon, radius=450):
    points = []
    for n in range(-radius, radius + 1, 150):
        for e in range(-radius, radius + 1, 150):
            if n * n + e * e > radius * radius: continue
            p = offset(lat, lon, n, e); d = depth(*p)
            if d > 0.3: points.append((d, *p))
    if not points: raise ValueError("kein Wasser am Spot")
    points = sorted(points)[len(points) // 4 :: max(1, len(points) // 6)][:6]
    depths = np.array([[ray(p[1], p[2], b) for b in RAYS] for p in points]); rows = []
    for wind in WINDS:
        heights = grow(depths.reshape(-1, depths.shape[2]), wind * KN).reshape(len(points), len(RAYS)); row = []
        for k in range(16):
            off = np.abs((RAYS - k * 22.5 + 180) % 360 - 180); w = np.where(off < 90, np.cos(np.radians(off)) ** 2, 0)
            row.append(int(round(100 * float(np.mean(np.sqrt((heights**2 * w).sum(1) / w.sum()))))))
        rows.append(row)
    return rows

def main():
    page = ROOT / "docs/index.html"; html = page.read_text(encoding="utf8"); spots = {}
    for name in SPOTS:
        m = re.search(r'\{name:"' + re.escape(name) + r'",area:"[^"]*",lat:([\d.-]+),lon:([\d.-]+)', html)
        lat, lon = float(m[1]), float(m[2])
        spots[name] = {"lat": lat, "lon": lon, "cm": table(lat, lon)}
        print(name, spots[name]["cm"][2])
    data = {"winds": WINDS, "spots": spots}
    (ROOT / "docs/data/local-wave.json").write_text(json.dumps({"schemaVersion": 1, "unit": "cm",
        "method": "Young & Verhagen 1996, EMODnet Bathymetry; Zeilen: Wind in kn, Spalten: Richtung ab N in 22,5-Grad-Schritten", **data},
        ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf8")
    line = "const LOCAL_WAVE = " + json.dumps(data, ensure_ascii=False, separators=(",", ":")) + ";"
    html, count = re.subn(r"^const LOCAL_WAVE = .*;$", lambda _: line, html, flags=re.M)
    if count != 1: sys.exit("LOCAL_WAVE nicht gefunden")
    page.write_text(html, encoding="utf8")

if __name__ == "__main__": main()
