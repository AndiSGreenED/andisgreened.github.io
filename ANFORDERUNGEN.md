# Anforderungen – Wind- und Wellenvorhersage

Ziel: die genaueste **Nahvorhersage** für die eigenen Spots. Entscheidend sind die nächsten **12 h**, danach 24 h, danach 48 h. Alles darüber hinaus ist Ausblick.

Jede Anforderung hat ein prüfbares Abnahmekriterium und einen automatischen Test. Der Status beruht nur auf Belegen aus Code, Daten oder Workflow-Läufen.

Stand: 31.12.2026 · Status: ✅ erfüllt · ⚠️ teilweise · ❌ nicht erfüllt

## Grundregeln (22.12.2026, gelten vor allem anderen)

1. **Verglichen wird nur am selben Ort.** Vorhersage für den Standort der Messstation gegen die Messung dieser Station. Nie Vorhersage Spot X gegen Messung Ort Y.
2. **Gesammelte Daten werden nie verworfen.** Vorhersagen und Messungen liegen roh im Zweig `sampler-state`. Jede Auswertung wird daraus vollständig neu gerechnet. Eine neue Auswertungsregel darf nie verlangen, dass die Sammlung von vorn beginnt.
3. **Erst belegen, dann einbauen.** Eine neue Modellmischung kommt nur in die App, wenn sie auf Tagen, mit denen sie nicht berechnet wurde, besser ist als der heutige Median.
4. **Ein Fehler einer Quelle hält die anderen nicht auf.**

---

## A1 Modellwahl nach Vorlaufzeit ❌
Für jede Stunde gewichtet die App die Modelle nach **Gebiet und Vorlaufzeit**. Der Vorlauf zählt ab jetzt, nicht ab dem Start des Modelllaufs.

- **Auflösung:** 1-h-Schritte von 0 bis 48 h, mit Schwerpunkt auf 0–12 h.
- **Übergänge ohne Sprung:** Gewichte 1/MAE² je Vorlaufstunde, geglättet über die Nachbarstunden (bis 12 h ±1 h, danach ±3 h).
- **Freigabe je Gebiet** (`released` in `station-validation.json`), alle Punkte müssen erfüllt sein; sonst bleibt der Median:
  1. mindestens 21 Messtage und 200 Fälle je Vorlaufstunde
  2. auf ungelernten Tagen (5 Zeitblöcke) mindestens 2 % genauer als der Median und an mindestens 60 % der Tage besser, jeweils für 1–12 h und 13–24 h
  3. dasselbe an einer Station, die beim Lernen fehlte; nur so ist die Übertragung auf einen Spot belegt
  4. dasselbe, wenn DWD MOSMIX am geprüften Ort von der nächsten Nachbarstation kommt (V7, seit 31.12.2026). Ein Spot hat keine eigene Station; ohne diese Prüfung zählt ein Vorteil, den es nur direkt an der Station gibt
  5. verglichen wird mit genau den Modellen, aus denen die App dort ihren Median bildet, in Deutschland also einschließlich DWD MOSMIX
- Die Schwellen aus Punkt 2 und 3 sind am 23.12.2026 nach Sicht der ersten Auswertung festgelegt worden.
- **Abnahme:** Tests V3 und V4 in `scripts/station-validation.test.mjs`; vor dem App-Einbau zusätzlich ein App-Test mit fester Datei, einschließlich Rückfall auf den Median. Die App zeigt an, welche Regel gegriffen hat.
- **Ist:** Die App nimmt für jede Stunde den Median aller aktiven Modelle (`scoreRows`, `medianModelEntry`).

## A2 Richtiger Gitterpunkt für Küstenspots ⚠️
**Entschieden 14.12.2026:** App, Tagesbenchmark und RUC-Sammler verwenden dieselbe Zellregel. Mit der Umstellung beginnt eine neue Messreihe; die Altdaten bleiben getrennt markiert.

**Abstufung je Modell (vom besten zum schlechtesten Fall):**
1. Meereszelle bis 8 km → Qualität A
2. Meereszelle bis 12 km → Qualität B
3. Meereszelle weiter als 12 km → Qualität C (besser als kein Wert, wird markiert)
4. Keine Meereszelle → Landzelle, Qualität L

Jeder Wert trägt seine Qualitätsstufe. Der Benchmark wertet die Stufen getrennt aus.

Ein **Küstenspot** ist ein Spot mit einer ICON-Meereszelle in höchstens 8 km Entfernung, der kein Binnengewässer ist. Für Küstenspots verwenden **alle Modelle in allen drei Pfaden** – App, Tagesbenchmark und RUC-Sammler – die **Meereszelle**. Binnenspots und Binnenseen folgen der App-Regel: ICON nimmt die Seezelle, die groben Modelle nehmen den Landpunkt.

- **Abnahme:** `scripts/grid-audit.mjs` meldet 0 Abweichungen (Workflow „Grid audit“, Bericht `docs/data/grid-audit.json`).
- **Umgesetzt in den Sammlern (14.12.2026):**
  - Die feste Zuordnung `docs/data/spot-cells.json` wird aus dem vollständigen Audit erzeugt, ohne zusätzliche Abfragen. Ein neues vollständiges Audit (Workflow „Grid audit“, manuell) erneuert sie.
  - Tagesbenchmark und RUC-Sammler fragen je Spot `sea` oder `land` nach derselben Regel ab (`scripts/spot-cells.mjs`).
  - Küstenspots, die das Namensmuster verfehlt, kommen in ihre Küstenregion, z. B. Januskopf und Norddorf → Nordsee.
  - Neue Werte tragen `cellRule: A2-v1` und die schlechteste Qualitätsstufe der Spotgruppe. Sie bilden eine eigene Messreihe; Altdaten bleiben unverändert und an der fehlenden `cellRule` erkennbar.
  - Stand der Qualitätsstufen bei den Benchmark-Spots: ICON, ICON-D2, DMI und RUC durchweg A. ECMWF: 9 A, 20 B, 25 C. GFS: 45 A, 6 B, 3 C. Binnenspots: L.
- **Offen in der App:** Die App nimmt ICON-D2 und DMI nur bis 8 km und verwirft sie darüber, statt sie mit B oder C zu kennzeichnen. Eine Anpassung ändert sichtbare Werte und braucht eine neue App-Version. **Geprüft 31.12.2026:** Kein Küstenspot im Gitter-Audit ist betroffen, deshalb keine Änderung nötig.
- **Ist:**
  - Die **App** setzt die Regel um (`docs/index.html`, Kommentar 5.17.0, „Küstenspot = ICON-Wasserzelle höchstens 8 km entfernt“). ICON-D2 und DMI nutzen die Meereszelle nur innerhalb von 8 km.
  - Der **Tagesbenchmark** fragt `cell_selection=sea` für alle Nicht-Binnen-Regionen ab, ohne Abstandsprüfung. Ob ein Spot Küste ist, entscheidet ein Namensmuster (`regionForSpot`), nicht die 8-km-Regel.
  - Der **RUC-Sammler** fragt `cell_selection=nearest` ab (`scripts/ruc-forecast-sampler.mjs`). An Küstenspots kann das eine Landzelle sein. RUC wird damit nicht unter denselben Bedingungen bewertet wie die anderen Modelle. Vollständiger Audit-Lauf vom 14.12.2026 (`docs/data/grid-audit.json`, 138 Spots, alle Abfragen erfolgreich):
  - **App:** 0 Küstenspots ohne Meereszelle.
  - **RUC:** 27 Küstenspots bekommen mit `nearest` die Landzelle statt der Meereszelle, darunter Altenteil, Heiligenhafen, Kägsdorf, Kühlungsborn, Hohwacht, Ahrenshoop, Prerow und List Königshafen. Die Landzelle liegt meist nur wenige hundert Meter näher am Spot.
  - **Benchmark:** 10 Spots, die die App als Küste wertet, landen wegen des Namensmusters in „inland“ und werden mit Landzelle bewertet, darunter Norddorf (Amrum), Januskopf (Norderney), Møns Klint und Ückeritz Achterwasser. Außerdem liegt die ECMWF-Meereszelle bei 36 Benchmark-Spots weiter als 8 km entfernt (GFS: 6).
  - **App:** Für ECMWF und GFS nimmt sie die Meereszelle „egal wie grob“. Das sind 56 Fälle mit mehr als 12 km Abstand, bis 35 km (Eckernförde Südstrand). Nach der Abstufung oben ist das künftig Qualität C und wird markiert.

## A3 Validierung an Messstationen ⚠️
Umgesetzt in `scripts/station-validation.mjs`, Workflow „Station validation“ (alle 3 h), Ergebnis `docs/data/station-validation.json`, Anzeige `docs/sammler.html`.

| Nr. | Anforderung | Test |
|---|---|---|
| V1 | Vorhersage an den Koordinaten der Station, Messung derselben Station. | ja |
| V2 | Alle Modelle an identischen Fällen: je Messstunde und Vorlauf 1–48 h der neueste Lauf, der damals schon verfügbar war. Fehlt ein Modell, zählt der Fall für keines. | ja |
| V3 | Gewichte lernen auf den älteren zwei Dritteln der Tage, prüfen auf dem jüngsten Drittel. | ja |
| V4 | Gewichte ohne Sprung zwischen Vorlaufstunden. | ja |
| V6 | DWD MOSMIX wird an den Stationen mitgesammelt. Freigabe nur, wenn die Mischung auch an einer ungelernten Station besser ist. | ja |
| V7 | Übertragung auf Spots: MOSMIX kommt am geprüften Ort von der nächsten Nachbarstation. | ja |
| V5 | Neueste Läufe zuerst, jeder Lauf nur einmal, Abstand mindestens 3 s, höchstens 4.800 Ortsabrufe pro Stunde. Rohdaten werden nur ergänzt. | ja |

- **Rückwirkend:** Die [Single Runs API](https://open-meteo.com/en/docs/single-runs-api) von Open-Meteo liefert archivierte Modellläufe. Damit werden 60 Tage nachgeladen, statt 21 Tage zu warten.
- **Modelle:** ICON seamless, DMI (nicht Cádiz), ECMWF, GFS. RUC ist in ICON seamless bereits enthalten: Die ersten rund 27 h sind identisch (Abgleich 22.12.2026). Ein eigener RUC-Vergleich entfällt, das RUC-Archiv bleibt.
- **Messwert:** DWD meldet das Mittel der vergangenen Stunde, deshalb wird mit dem Mittel aus Vorhersage t−1 und t verglichen. DMI und AEMET melden Mittel zur vollen Stunde.
- **Offen:** O’Higgins fehlt, weil Pudumaps seit 17.12.2026 nichts Neues liefert und davor nur wenige Werte.
- **Ersetzt:** den bisherigen Spot-Benchmark (`forecast-benchmark.yml`, nur noch von Hand startbar). Seine Daten bleiben erhalten, steuern aber keine Modellwahl.

## A4 Messstationen ✅

| Gebiet | Station | Repräsentativ für |
|---|---|---|
| Ostsee | Bastorf-Kägsdorf 06101 | Kägsdorf, Kühlungsborn |
| Ostsee | Westermarkelsdorf 05516 | Altenteil |
| Ostsee | Putlos 05877 | Dazendorf, Heiligenhafen |
| Ostsee | Pelzerhaken 03897 | Dahmeshöved, Kellenhusen |
| Ostsee | Warnemünde 04271, Darßer Ort 06097 | zusätzliche Validierung |
| Nordsee | List auf Sylt 03032, St. Peter-Ording 04393 | zusätzliche Validierung |
| Hanstholm | DMI 06021 | Hanstholm Middles, Fischfabrik |
| Cádiz | Vejer 5995B | Conil |
| Cádiz | Barbate 5996B, Tarifa 6001 | Bolonia (17 km zu beiden) |
| Cádiz | San Fernando 5972Y (seit 30.12.2026) | zusätzliche Validierung; für keinen Spot repräsentativ belegt, alle Modelle liegen dort 2,6–4,1 kn über der Messung |

- **Übertragen wird nur die Modellgewichtung des Gebiets**, nie ein Messwert oder Korrekturfaktor einer Station auf einen Spot.
- **Leuchtturm Dahmeshöved:** Windfinder zeigt dort Messwerte. Betreiber, Messhöhe und eine freie Schnittstelle sind nicht genannt, in den DWD-Daten von Bright Sky kommt die Station nicht vor. Sie wird deshalb nicht verwendet. Ein Faktor von etwa 0,8 ist plausibel, aber nicht belegt.

## A5 Entscheidungsreife der Daten ⚠️
Die Freigabe steht je Gebiet in `station-validation.json`: `ready` (21 Tage, 200 Fälle je Vorlaufstunde) und `check` (Prüfung auf ungelernten Tagen).

## A6 Zuverlässiges Sammeln ⚠️
Der stündliche RUC-Lauf wird an mindestens 20 von 24 Läufen pro Tag archiviert. Jede Quelle meldet Lücken sichtbar auf der Sammlerstatus-Seite. **Ein Fehler bei einer Quelle setzt die anderen nicht außer Kraft:** Jede Quelle wird für sich geprüft und gestartet.

- **Abnahme:** `sampler-status.json` weist die RUC-Läufe der letzten 24 h aus. Tests prüfen, dass der zentrale Wächter alle Quellen einschließlich RUC einzeln prüft (`scripts/ruc-watchdog.test.mjs`).
- **Ist:**
  - Archiviert wurden 2, 2, 4, 3 und 2 RUC-Läufe am 9., 10., 11., 12. und 13.12.
  - **Ursache, belegt mit `gh run list` (24 h bis 14.12., 11:15 MEZ):** GitHub führt die Zeitpläne nur sporadisch aus. Der RUC-Wächter (`*/15`) lief 2-mal statt 96-mal, der zentrale Wächter per Zeitplan 2-mal statt 96-mal, Pudumaps 4-mal statt 48-mal. Der zentrale Wächter wirkt nur deshalb zuverlässig, weil er zusätzlich nach jedem abgeschlossenen Sammellauf startet (10 von 12 Läufen). Den RUC-Sampler stieß bisher nur sein eigener Wächter an.
  - Außerdem startete der zentrale Wächter nach abgeschlossenen Sammelläufen bisher keine fälligen Sammler (Tagebuch 6.0.27).
- **Beobachtung (11.–14.12.2026, `gh run list --event schedule`):** Jeder Workflow mit Zeitplan bekam nur 1–5 Zeitplan-Starts pro Tag, unabhängig vom geplanten Takt.
- **Fehlversuch 14.12.2026:** Ich hatte alle Zeitpläne beim zentralen Wächter gebündelt, in der Annahme, GitHub verteile die Starts reihum. Das war falsch:
  - Der gebündelte Zeitplan startete in 21 h genau einmal (14.12., 22:17 UTC).
  - Sammelläufe, die der Wächter selbst startet, lösen über `workflow_run` keinen neuen Wächter-Lauf aus. Belegt am 14.12. um 22:17 UTC: 4 Sammler liefen, danach kein Wächter-Lauf.
  - Ergebnis: von 22:17 bis 08:00 UTC kein einziger Lauf.
  - Am 15.12. zurückgenommen.
- **Stand seit 15.12.2026:** Jeder Sammler hat wieder seinen eigenen Zeitplan. Der zentrale Wächter prüft zusätzlich alle Quellen einschließlich RUC und startet fällige Sammler, und zwar bei jedem seiner Läufe. Jede Quelle wird einzeln geprüft; ein Fehler setzt die anderen nicht außer Kraft. Ein Test stellt sicher, dass alle Sammler ihren Zeitplan behalten.
- **Relais (seit 15.12.2026, am 31.12.2026 verlängert bis 31.01.2027):** `ruc-relay.yml` läuft knapp 6 h und stößt alle 15 min den zentralen Wächter an, der nur Fälliges startet. Danach startet es sich selbst neu. Läuft es nicht, startet der Wächter es wieder. Nach der Frist endet es von selbst. Das belegt dauerhaft einen GitHub-Runner (für öffentliche Repos kostenlos, aber nicht der vorgesehene Einsatz von Actions); deshalb ist es befristet.
- **Geplanter Backup:** ein externer Zeitgeber, der den Wächter stündlich anstößt, falls das Relais ausfällt.

## A7 Welle ⚠️
Auch die Wellenvorhersage (EWAM, Best Match, ECMWF WAM) wird gegen Messungen bewertet. Dafür braucht es eine verlässliche, frei abrufbare Messquelle nahe den Favoriten.

- **Ist:** Der bisherige Wellensammler (REOLA Andalusien, Kystatlas DK) liefert seit mindestens 06.12.2026 keine Messwerte (`docs/data/waves/status.json`: 0 von 7 Stationen).
- **Erkundung 14.12.2026** (Workflow „Wave source probe“ im Zweig `wellenquelle`, Berichte unter `docs/data/waves/source-probe*.json`):
  - EMODnet-Physics-ERDDAP: keine Zeitreihen von Wellenmessstationen gefunden. Der Copernicus-ERDDAP `nrt.cmems-du.eu` liefert nur noch eine HTML-Seite.
  - **Copernicus Marine In Situ NRT:** Der Ordner mit den neuesten Messdateien ist ohne Login lesbar, Lizenz „public and free of charge“. Messpunkte mit aktuellen Wellenhöhen (VHM0, mit Qualitätskennzeichen) am 14.12.2026:

| Revier | Messpunkt | Betreiber | Lage | Werte heute | Letzter Wert (UTC) |
|---|---|---|---|---|---|
| Ostsee (Mecklenburg) | Boje Darßer Schwelle 6600367 | BSH | 54,69 N 12,69 E | halbstündlich | 07:30, 0,47 m |
| Hanstholm (Ersatz) | Fjaltring | Kystdirektoratet | 56,48 N 8,05 E, rund 75 km SW | stündlich | 09:00, 1,28 m |
| Sylt | Boje Sylt 6202602 | LKN.SH | 54,92 N 8,09 E | halbstündlich | 09:32, 0,91 m |
| Cádiz/Bolonia | Tarifa Küstenboje | Puertos del Estado | 36,00 N 5,59 W | stündlich | 09:00, 0,34 m |

  - Heiligenhafen und Kühlungsborn erscheinen dort ebenfalls, melden aber keine Wellen, nur Wasserstand. Die Boje Golfo de Cádiz und Algeciras hatten am 14.12. keine gültigen Wellenwerte.
  - Für Fehmarn, die Kieler Bucht und O’Higgins gibt es keine aktuelle Wellenmessung in dieser Quelle.
  - Die Daten kommen rund 2–4 h verzögert an. Das reicht für die Bewertung, nicht für eine Live-Anzeige.
- **Umgesetzt (14.12.2026, `scripts/wave_benchmark.py`, Workflow „Wave observation sampler“):**
  - **Messungen:** Die vier Copernicus-Messpunkte, nur VHM0 mit Qualitätskennzeichen 1. Eine Tagesdatei wird nur geladen, wenn sich ihr ETag geändert hat (A10). Archiv: `docs/data/waves/copernicus-JJJJ-MM.json`.
  - **Vorhersagen:** Open-Meteo Marine an den Messpunkten mit denselben Modellen wie die App (EWAM, Best Match) sowie die drei Einzelmodelle hinter Best Match (ECMWF WAM, Météo-France, NCEP GFS-Wave). Jeder Modelllauf wird genau einmal mit seiner Ausgabezeit archiviert; ob es einen neuen gibt, sagt die `meta.json` des Modells (A10).
  - **Vergleich:** Jede archivierte Vorhersagestunde wird mit der Messung derselben Stunde (±30 min) verglichen. Ausgewertet wird MAE, RMSE und Bias je Modell × Messpunkt × Vorlaufzeit (0–6, 6–12, 12–24, 24–48, 48+ h). `docs/data/wave-benchmark.json` nennt das beste Modell je Messpunkt und Vorlaufzeit, sobald mindestens 24 Vergleiche vorliegen.
  - **Zuordnung zu den Favoriten:** Kühlungsborn und Kägsdorf → Darßer Schwelle (rund 60 km). Bolonia → Tarifa (rund 15 km). Nur regional übertragen: die Fehmarn-Favoriten → Darßer Schwelle (rund 100 km), Hanstholm → Fjaltring (rund 75 km), Conil → Tarifa (rund 40 km).
  - REOLA und Kystatlas entfallen (Entscheidung 14.12.2026).
- **Ergebnis und Einbau (31.12.2026, App 6.3.0):** Rückblick über 92 Tage (`scripts/wave_backfill.py`, Auswertung `scripts/wave_compare.py`), alle Modelle an denselben Stunden. Entscheidend sind die Tage vor dem 14.12., weil der Befund aus der Messreihe danach stammt:

| Boje | EWAM (bisher) | Best Match | ECMWF WAM | ECMWF besser als EWAM |
|---|---|---|---|---|
| Darßer Schwelle | 0,136 m | 0,147 m | 0,111 m (−18 %) | 44 von 58 Tagen |
| Fjaltring | 0,209 m | 0,149 m | 0,113 m (−46 %) | 52 von 75 Tagen |
| Tarifa | 0,285 m | 0,298 m | 0,139 m (−51 %) | 64 von 75 Tagen |
| Sylt | 0,266 m | 0,223 m | 0,267 m (±0) | 26 von 75 Tagen |

  - **Regel:** Bis 90 km um Darßer Schwelle, Fjaltring und Tarifa ist ECMWF WAM die Standardquelle, sofern die Boje Sylt nicht näher liegt. Überall sonst bleibt EWAM. Eine eigene Wahl je Spot geht vor.
  - **Sylt:** Best Match ist im Mittel 16 % besser, aber nur an 30 von 75 Tagen. Das reicht nicht (Schwelle 60 %).
  - **Grenzen:** Der Rückblick nutzt kurze Vorläufe. Für 1–48 h bestätigt die laufende Messreihe die Reihenfolge an allen drei Bojen (18 Tage). Die Bojen liegen im freien Wasser; für Buchten ist die Übertragung nicht belegt. Conil liegt 54 km von der Boje, Hanstholm rund 80 km, Kühlungsborn und Kägsdorf knapp 90 km.
- **Rohdaten:** Jede Wellenvorhersage bleibt seit 31.12.2026 dauerhaft in `docs/data/waves/forecasts/`. Vorher wurden sie nach dem Vergleich gelöscht; der Bestand ab 14.12. ist aus der Git-Historie wiederhergestellt.
- **Lücken und wartende Stationen** (Copernicus-Index `index_platform.txt` und `index_history.txt`, 14.12.2026):
  - **Heiligenhafen-Boje** (LKN.SH, 54,40 N 10,93 E): bis 20.02.2024.
  - **Stohl-Boje** (LKN.SH, Kieler Bucht): bis 20.02.2024.
  - **Kiel Leuchtturm** (BSH, 1000044): bis 26.06.2026.
  - **Hanstholm-Waverider** (Kystdirektoratet, 3 km vom Spot): bis 16.03.2021.
  - Alle vier sind im Sammler als „wartend“ eingetragen und werden automatisch genutzt, sobald sie wieder in den Tagesordnern erscheinen. Das kostet keine zusätzlichen Abrufe. Laut [BSH-Stationsliste](https://www.bsh.de/DE/DATEN/Klima-und-Meer/Seegang/_Anlagen/Downloads/BSH_sea_state_station_and_sensor_list_en.pdf?__blob=publicationFile&v=5) gehören Heiligenhafen und Stohl zum Seegangsbestand des BSH; Zugang über das [BSH-Insitu-Portal](https://login.bsh.de/fachverfahren/).
  - **O’Higgins:** Der Copernicus-Index enthält keinen Messpunkt im Umkreis von 200 km. Die [SHOA-Bojenseite](https://www.shoa.cl/php/boyas?idioma=es) ist durch eine Captcha-Prüfung geschützt und wird deshalb nicht automatisch abgefragt; Zugang nur auf Anfrage bei SHOA.

## A8 Testbarkeit ⚠️
Jede Anforderung hat mindestens einen automatischen Test. Die Tests laufen bei jedem Push auf jedem Zweig (`tests.yml`).

- **Ist:** Die Testinfrastruktur ist vorhanden. Für A2 gibt es jetzt `scripts/grid-audit.test.mjs`. Für A1, A5 und A6 fehlen Tests.

## A9 Rücksichtsvolle Abrufe ⚠️
Damit keine Quelle die Sammler sperrt, gelten für alle automatischen Abrufe (Actions-Sammler, Benchmark, Audit):

1. Zwei Abrufe starten nie in weniger als **3 Sekunden** Abstand.
2. Nach **3 erfolglosen Versuchen** folgt eine **Pause von 10 Minuten**.
3. Jeder weitere Block von 3 erfolglosen Versuchen verlängert die Pause: **10 → 31 → 61 → 121 Minuten**. Danach bleibt sie bei 121 Minuten (entschieden 14.12.2026).
4. Ein erfolgreicher Abruf setzt die Zählung zurück.
5. Die Pause wird im Zustand der Quelle gespeichert (`lastAttempt.failedAttempts`, `nextAttemptAt`). Sie gilt deshalb auch über einzelne Workflow-Läufe hinweg, und Wächter halten sie ein.

Begründung: Open-Meteo begrenzt kostenlose Abrufe je IP auf 600 pro Minute, 5.000 pro Stunde und 10.000 pro Tag ([Bedingungen](https://open-meteo.com/en/terms)). Nach 10 bzw. 61 Minuten ist das Minuten- bzw. Stundenfenster sicher abgelaufen. Bei einem Tageslimit kosten 121-Minuten-Pausen höchstens 3 Abrufe alle 2 h. Die +1 Minute verhindert, dass Wiederholungen im Takt der stündlichen Modellläufe liegen.

- **Abnahme:** Tests in `scripts/sampler-retry.test.mjs` prüfen Abstand, Zählung, Staffel und Rücksetzen.
- **Ist (im Zweig):** Umgesetzt in `scripts/sampler-retry.mjs` (`throttledFetch`, `samplerFailureMetadata`) und eingebunden in Pudumaps, AEMET, Wellen, RUC, Benchmark und Gitter-Audit. Die vorherige feste Pause von 60 Minuten nach einem Fehlschlag entfällt. Der Wellensammler schreibt noch keinen Pausen-Zustand; das fehlt noch.

## A10 Nicht öfter fragen als nötig ⚠️
Eine Quelle wird erst wieder abgefragt, wenn dort neue Daten zu erwarten sind. Favoriten kommen zuerst, damit sie auch bei einem Limit oder Ausfall gesichert sind.

- **Ist je Quelle:**
  - **RUC:** fragt zuerst die Modell-Metadaten ab und lädt einen Lauf nur, wenn er neu und seit 10 Minuten verfügbar ist. ✅ Neu im Zweig: Favoriten in einer eigenen ersten Abfrage. Scheitern nur die übrigen Spots, bleiben die Favoriten archiviert.
  - **Stationsvalidierung:** alle 3 h; jeder Modelllauf wird genau einmal geladen. ✅
  - **AEMET:** alle 6 h; AEMET liefert die letzten 12 h. ✅
  - **Pudumaps und AEMET:** Liefert die Quelle nur alte Messwerte, greift seit 17.12.2026 dieselbe Pausenstaffel wie bei Fehlern (je 3 veraltete Abrufe eine Stufe: 10, 31, 61, höchstens 121 min), nie kürzer als das normale Intervall. Ein frischer Wert setzt die Zählung zurück. Anlass: Pudumaps lieferte seit 16.12. 08:00 nichts Neues, wurde aber weiter stündlich abgefragt. ✅
  - **Wellen:** Messdateien nur bei geändertem ETag, Vorhersagen nur bei neuem Modelllauf. ✅
  - **App:** Daten gelten, bis das Modell einen neuen Lauf veröffentlicht, höchstens 3 h (Version 5.17.0). ✅
- **Entschieden 14.12.2026:** RUC fragt die Favoriten bei jedem Lauf ab. Die übrigen Spots folgen nur, wenn ihr letzter Abruf mindestens 3 h zurückliegt (Test in `scripts/ruc-forecast-sampler.test.mjs`).

## A11 Welle an geschützten Flachwasserspots ⚠️
Seegangsmodelle (EWAM, Best Match) kennen kleine Buchten nicht und liefern dort die Welle der offenen See. Beispiel Gold am 24.12.2026: Best Match 0,7–0,8 m.

- **Regel:** An geschützten Spots zeigt die App die örtliche Windwelle aus Medianwind, Windrichtung, Windwirklänge und Wassertiefe. Verfahren Young & Verhagen (1996), Tiefen EMODnet Bathymetry (rund 115 m Raster), erzeugt mit `scripts/local_wave.py`. Die Modellwerte bleiben in den Einzelwerten sichtbar.
- **Spots:** Gold, Orth, Lemkenhafen, Großenbrode Westufer, Wormshöfter Noor, Füsing, Ückeritz Achterwasser, Ummanz, Ludwigsburg, Sennels (2), Thisted Fjord, Amtoft, Krik Vig.
- **Keine Wellenangabe** an Flachwasserspots im Ringkøbing Fjord und an den niederländischen Dammseen (Veerse Meer, Oostvoornse Meer, Haringvliet, Amstelmeer, Gooimeer, De Punt): Die Tiefendaten dort sind lückenhaft.
- **Abnahme:** `scripts/local-wave.test.mjs`.
- **Offen:** Es gibt dort keine Wellenmessung. Die Höhen sind gerechnet, nicht validiert; Wasserstand und Seegras fehlen. Plausibilität: Das surf-Magazin nennt für Gold höchstens etwa einen halben Meter.

---

## Ergebnis 23.12.2026 (26 Tage, Cádiz 23; ohne DWD MOSMIX)

Mittlerer Fehler 1–12 h in kn, ungelernte Tage. „Fremde Station“: Gewichte ohne die geprüfte Station berechnet.

| Gebiet | Median | Mischung | Mischung, fremde Station | Freigabe |
|---|---|---|---|---|
| Ostsee | 2,07 | 1,98 (−4 %) | 1,98 (−4 %) | offen: Vergleich mit MOSMIX fehlt |
| Nordsee | 2,23 | 1,90 (−15 %) | 2,53 (+13 %) | nein, nicht übertragbar |
| Hanstholm | 1,83 | 1,83 (±0 %) | nur eine Station | nein |
| Conil/Bolonia | 2,27 | 2,20 (−3 %) | 2,24 (−1 %) | nein, Vorteil zu klein |

Die App behält deshalb den Median. Er ist im jüngsten Drittel der Tage in Ostsee, Hanstholm und Cádiz etwa so gut wie das beste Einzelmodell oder besser.

## Ergebnis 31.12.2026 (67 Tage, Cádiz 31; DWD MOSMIX 9 Tage)

Mittlerer Fehler 1–12 h in kn auf ungelernten Tagen, Mischung ohne die geprüfte Station gelernt.

| Gebiet | Median | Mischung | Entscheidung |
|---|---|---|---|
| Ostsee ohne MOSMIX | 2,42 | 2,29 (−5 %) | gilt nicht für die App, sie rechnet dort mit MOSMIX |
| Ostsee mit MOSMIX der eigenen Station | 2,35 | 1,82 (−23 %) | sieht gut aus, gilt aber nur direkt an der Station |
| Ostsee mit MOSMIX der Nachbarstation (27–43 km) | 2,70 | 3,06 (**+13 %**) | nein, an einem Spot schlechter |
| Nordsee | 2,24 | 2,43 (+9 %) | nein |
| Hanstholm | 2,08 | nur eine Station | nein, Übertragung nicht belegt |
| Conil/Bolonia | 2,58 | 2,53 (−1,9 %) | nein, knapp unter der Schwelle von 2 % |

**Die App behält beim Wind den Median.** Mit der alten Prüfung wäre die Ostsee um den 13.01. vermutlich freigegeben worden, obwohl die Mischung an Spots ohne eigene Station schadet. Deshalb gibt es jetzt V7.

**Offene Idee:** MOSMIX ist an der eigenen Station mit Abstand das beste Modell (1,5 kn), 27 km weiter das schlechteste (4,0 kn). Vielversprechend ist deshalb ein Gewicht nach Entfernung zur DWD-Station. Neun Tage reichen dafür nicht.

## Fahrplan

1. Bis 31.01.2027 läuft alles automatisch weiter: Modellläufe, MOSMIX, Messungen, RUC, Wellen. Danach endet nur das Relais; die eigenen Zeitpläne der Sammler bleiben.
2. Ab 25.01.2027 auswerten: MOSMIX hat dann rund 33 Tage.
   - Wind: Freigabe je Gebiet einschließlich V7 lesen (`station-validation.json`, Feld `app.spot`).
   - Wind: Gewicht von MOSMIX nach Entfernung zur Station prüfen.
   - Wind: Conil/Bolonia erneut prüfen, dann mit rund 55 Tagen.
   - Welle: Workflow „Wave backfill“ von Hand starten, dann `scripts/wave_compare.py` mit Stichtag 31.12.2026. So wird die neue Regel an neuen Tagen geprüft.
3. Nur bei Freigabe: Gewichte in die App einbauen, mit Test und Rückfall auf den Median.
