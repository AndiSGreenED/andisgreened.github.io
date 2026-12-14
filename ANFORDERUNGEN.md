# Anforderungen – Wind- und Wellenvorhersage (Entwurf)

Ziel: die genaueste **Nahvorhersage** für die eigenen Spots. Entscheidend sind die nächsten **12 h**, danach die nächsten **24 h**. Alles darüber hinaus ist Ausblick.

Jede Anforderung hat ein prüfbares Abnahmekriterium und einen automatischen Test. Der Status beruht nur auf Belegen aus Code, Daten oder Workflow-Läufen; die Belege stehen dabei.

Stand: 14.12.2026 · Status: ✅ erfüllt · ⚠️ teilweise · ❌ nicht erfüllt · ❓ Entscheidung offen

---

## A1 Modellwahl nach Vorlaufzeit ❌
Für jede Stunde wählt die App die Modelle nach **Region und Vorlaufzeit**: 0–6 h, 6–12 h, 12–24 h, 24–48 h, über 48 h. Grundlage ist die Messbewertung (A5). Wenn dafür noch zu wenige Daten vorliegen, gilt der Median der aktiven Modelle wie bisher.

- **Abnahme:** Ein Test mit fester Benchmark-Datei zeigt je Region und Zeitfenster die gewählten Modelle bzw. Gewichte. Ohne ausreichende Daten zeigt er den Rückfall auf den Median. Die App zeigt je Stunde, welche Regel gegriffen hat.
- **Ist:** Die App nimmt für jede Stunde den Median aller aktiven Modelle, unabhängig vom Vorlauf (`scoreRows`, `medianModelEntry` in `docs/index.html`). `forecast-benchmark.json` wird von der App nicht gelesen.

## A2 Richtiger Gitterpunkt für Küstenspots ❌
Ein **Küstenspot** ist ein Spot mit einer ICON-Meereszelle in höchstens 8 km Entfernung, der kein Binnengewässer ist. Für Küstenspots verwenden **alle Modelle in allen drei Pfaden** – App, Tagesbenchmark und RUC-Sammler – die **Meereszelle**. Binnenspots und Binnenseen folgen der App-Regel: ICON nimmt die Seezelle, die groben Modelle nehmen den Landpunkt.

- **Abnahme:** `scripts/grid-audit.mjs` meldet 0 Abweichungen (Workflow „Grid audit“, Bericht `docs/data/grid-audit.json`).
- **Ist:**
  - Die **App** setzt die Regel um (`docs/index.html`, Kommentar 5.17.0, „Küstenspot = ICON-Wasserzelle höchstens 8 km entfernt“). ICON-D2 und DMI nutzen die Meereszelle nur innerhalb von 8 km.
  - Der **Tagesbenchmark** fragt `cell_selection=sea` für alle Nicht-Binnen-Regionen ab, ohne Abstandsprüfung. Ob ein Spot Küste ist, entscheidet ein Namensmuster (`regionForSpot`), nicht die 8-km-Regel.
  - Der **RUC-Sammler** fragt `cell_selection=nearest` ab (`scripts/ruc-forecast-sampler.mjs`). An Küstenspots kann das eine Landzelle sein. RUC wird damit nicht unter denselben Bedingungen bewertet wie die anderen Modelle. Vollständiger Audit-Lauf vom 14.12.2026 (`docs/data/grid-audit.json`, 138 Spots, alle Abfragen erfolgreich):
  - **App:** 0 Küstenspots ohne Meereszelle.
  - **RUC:** 27 Küstenspots bekommen mit `nearest` die Landzelle statt der Meereszelle, darunter Altenteil, Heiligenhafen, Kägsdorf, Kühlungsborn, Hohwacht, Ahrenshoop, Prerow und List Königshafen. Die Landzelle liegt meist nur wenige hundert Meter näher am Spot.
  - **Benchmark:** 10 Spots, die die App als Küste wertet, landen wegen des Namensmusters in „inland“ und werden mit Landzelle bewertet, darunter Norddorf (Amrum), Januskopf (Norderney), Møns Klint und Ückeritz Achterwasser. Außerdem liegt die ECMWF-Meereszelle bei 36 Benchmark-Spots weiter als 8 km entfernt (GFS: 6).
  - **Offen:** Auch die App nimmt für ECMWF und GFS die Meereszelle „egal wie grob“. Das sind 56 Fälle mit mehr als 12 km Abstand, bis 35 km (Eckernförde Südstrand). Soll dafür eine Obergrenze gelten?

## A3 Bewertet wird, was die App zeigt ⚠️
Der Benchmark verwendet dieselben Modell-IDs, dieselbe Zellwahl (A2) und dieselben Spotpositionen wie die App, einschließlich `spot-updates.json`.

- **Abnahme:** Ein Test vergleicht die Modell-IDs und Zellregeln aus `docs/index.html` mit denen der Bewertungsskripte.
- **Ist:** Die Modell-IDs stimmen überein (`icon_seamless`, `gfs_seamless`, `ecmwf_ifs025`, `icon_d2`, `dmi_harmonie_arome_europe`). Die Zellwahl weicht ab (siehe A2). RUC gibt es in der App nicht.

## A4 Messreferenz ❓
Gegen welche Messungen wird bewertet, und ist das für Wind über dem Wasser repräsentativ?

- **Ist:** Für DE werden DWD-Stationen über Bright Sky bis 25 km Entfernung verwendet, je in den Stufen „near“ (bis 10 km) und „extended“. Für Hanstholm DMI 06021, für O’Higgins DMC über Pudumaps, für Cádiz AEMET. Ob eine Station an der Küste oder im Binnenland steht, wird nicht gespeichert.
- **Offen:** Sollen Küstenspots nur gegen Küstenstationen bewertet werden? Darf ein systematischer Fehler (Bias) korrigiert werden, oder zählt nur die Rangfolge der Modelle?

## A5 Entscheidungsreife der Daten ❓
Eine Modellrangfolge je Region und Zeitfenster darf die App erst steuern, wenn genug unabhängige Messtage vorliegen.

- **Vorschlag:** mindestens 21 verifizierte Tage und mindestens 200 Stundenwerte je Region, Modell und Zeitfenster.
- **Ist** (`docs/data/forecast-benchmark.json`):
  - Tagesbenchmark (Open-Meteo): verifizierte Tage vom 30.11. bis 13.12.2026, also 14 Tage. Die Zeitfenster sind 0–30, 30–48, 48–72 und 72+ h; die geforderte Trennung von 0–12 und 12–24 h fehlt.
  - RUC: 5 Tage (9.–13.12.2026).
  - O’Higgins: 156 verifizierte Paare ab 9.12.2026.

## A6 Zuverlässiges Sammeln ❌
Der stündliche RUC-Lauf wird an mindestens 20 von 24 Läufen pro Tag archiviert. Jede Quelle meldet Lücken sichtbar auf der Sammlerstatus-Seite.

- **Abnahme:** `sampler-status.json` weist die RUC-Läufe der letzten 24 h aus. Ein Test prüft die Lückenerkennung.
- **Ist:** Archiviert wurden 2, 2, 4, 3 und 2 Läufe am 9., 10., 11., 12. und 13.12. (Zweig `sampler-state`, `state/ruc-forecast-*.json`). Der Zeitplan des RUC-Wächters steht auf `*/15`. GitHub hat ihn laut `gh run list` in den 24 h bis 14.12., 09:40 MEZ nur einmal gestartet.

## A7 Welle ❌
Auch die Wellenvorhersage (EWAM, Best Match) wird gegen Messungen bewertet, sobald eine geeignete Messquelle bestätigt ist.

- **Ist:** Es gibt keinen Vorhersagevergleich für Wellen. Der letzte Lauf des Wellensammlers ist fehlgeschlagen: 0 von 7 Stationen lieferten Daten (`docs/data/sampler-status.json`, 14.12.2026).

## A8 Testbarkeit ⚠️
Jede Anforderung hat mindestens einen automatischen Test. Die Tests laufen bei jedem Push auf jedem Zweig (`tests.yml`).

- **Ist:** Die Testinfrastruktur ist vorhanden. Für A2 gibt es jetzt `scripts/grid-audit.test.mjs`. Für A1, A5 und A6 fehlen Tests.

---

## Laufende Bewertungsschleifen

| Schleife | Seit | Datenstand | Bemerkung |
|---|---|---|---|
| Tagesbenchmark Open-Meteo (5 Modelle) | Nov. 2026 | 14 verifizierte Tage | Zeitfenster zu grob für 0–12 / 12–24 h |
| ICON-D2 RUC (stündliches Modell) | 9.12.2026 | 5 Tage, 13 Läufe | Zelle `nearest` (A2), Lücken (A6) |
| O’Higgins verifizierte Paare | 9.12.2026 | 156 Paare | nur globale Modelle |
| Cádiz AEMET | Dez. 2026 | im Aufbau | |

## Reihenfolge der Umsetzung (Vorschlag)
1. A2: Gitterwahl in Benchmark und RUC an die App angleichen. Danach beginnt eine neue, saubere Messreihe; Altdaten bleiben getrennt markiert.
2. A6: RUC-Sammeln zuverlässig machen.
3. A5/A1: feinere Zeitfenster im Benchmark, dann die Modellwahl in der App, gesteuert durch die Benchmark-Datei, mit Rückfall auf den Median.
4. A4/A7: Messreferenz und Welle.
