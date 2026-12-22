# Anforderungen – Wind- und Wellenvorhersage (Entwurf)

Ziel: die genaueste **Nahvorhersage** für die eigenen Spots. Entscheidend sind die nächsten **12 h**, danach die nächsten **24 h**. Alles darüber hinaus ist Ausblick.

Jede Anforderung hat ein prüfbares Abnahmekriterium und einen automatischen Test. Der Status beruht nur auf Belegen aus Code, Daten oder Workflow-Läufen; die Belege stehen dabei.

Stand: 14.12.2026 · Status: ✅ erfüllt · ⚠️ teilweise · ❌ nicht erfüllt · ❓ Entscheidung offen

---

## A1 Modellwahl nach Vorlaufzeit ❌
Für jede Stunde wählt die App die Modelle nach **Region und Vorlaufzeit**: 0–6 h, 6–12 h, 12–24 h, 24–48 h, über 48 h. Grundlage ist die Messbewertung (A5). Wenn dafür noch zu wenige Daten vorliegen, gilt der Median der aktiven Modelle wie bisher.

- **Abnahme:** Ein Test mit fester Benchmark-Datei zeigt je Region und Zeitfenster die gewählten Modelle bzw. Gewichte. Ohne ausreichende Daten zeigt er den Rückfall auf den Median. Die App zeigt je Stunde, welche Regel gegriffen hat.
- **Ist:** Die App nimmt für jede Stunde den Median aller aktiven Modelle, unabhängig vom Vorlauf (`scoreRows`, `medianModelEntry` in `docs/index.html`). `forecast-benchmark.json` wird von der App nicht gelesen.

### Messreihe nach Vorlaufzeit und Strategie für die Übergänge (22.12.2026)
Umgesetzt in `scripts/lead-benchmark.mjs` (Wind) und `scripts/wave_benchmark.py` (Welle). Ergebnisse: `docs/data/lead-benchmark.json` und `leadRows` in `docs/data/wave-benchmark.json`. Die App ist unverändert.

1. **Vorlauf zählt ab dem Abruf**, nicht ab dem Start des Modelllaufs und nicht ab Mitternacht. „In 5 h“ heißt für alle Modelle dasselbe. Das Alter eines Modelllaufs steckt damit im Fehler.
2. **Bis 12 h voraus wird jede Stunde neu bewertet**, mit der Vorhersage, die bis dahin vorlag. Dadurch kommt jeder 1-h-Schritt zu allen 24 Tagesstunden vor. Weiter voraus genügt eine Bewertung alle 3 h. Geladen wird alle 3 h und nur, wenn ein Modell einen neuen Lauf hat (A10); einmal täglich alle Modelle mit 7 Tagen.
3. **Gleiche Bedingungen:** Alle Modelle werden zum selben Zeitpunkt, für dieselben Stunden und Stationen verglichen, auch RUC. Verglichen werden nur Modelle mit mindestens 90 % der größten Stichprobe.
4. **Gespeichert und ausgewertet wird in 1-h-Schritten bis 12 h** (Wunsch vom 22.12.2026), danach in 3-h-Schritten bis 48 h. Für die Modellwahl werden sie zu 0–6, 6–12, 12–24, 24–48 und 48+ h zusammengefasst. Anzeige: `docs/sammler.html`.
5. **Übergänge ohne Sprung:** Jeder Bereich gilt voll in seiner Mitte (3, 9, 18, 36, 72 h); dazwischen werden die Modellgewichte linear überblendet. Referenz mit Test: `blendedWeights`.
6. **Freigabe** je Region und Bereich ab 21 Messtagen und 200 Werten (A5), sonst Median. Die Zählung beginnt am 22.12.2026, die Freigabe ist damit frühestens Mitte Januar 2027 möglich.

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
- **Offen in der App:** Die App nimmt ICON-D2 und DMI nur bis 8 km und verwirft sie darüber, statt sie mit B oder C zu kennzeichnen. Eine Anpassung ändert sichtbare Werte und braucht eine neue App-Version.
- **Ist:**
  - Die **App** setzt die Regel um (`docs/index.html`, Kommentar 5.17.0, „Küstenspot = ICON-Wasserzelle höchstens 8 km entfernt“). ICON-D2 und DMI nutzen die Meereszelle nur innerhalb von 8 km.
  - Der **Tagesbenchmark** fragt `cell_selection=sea` für alle Nicht-Binnen-Regionen ab, ohne Abstandsprüfung. Ob ein Spot Küste ist, entscheidet ein Namensmuster (`regionForSpot`), nicht die 8-km-Regel.
  - Der **RUC-Sammler** fragt `cell_selection=nearest` ab (`scripts/ruc-forecast-sampler.mjs`). An Küstenspots kann das eine Landzelle sein. RUC wird damit nicht unter denselben Bedingungen bewertet wie die anderen Modelle. Vollständiger Audit-Lauf vom 14.12.2026 (`docs/data/grid-audit.json`, 138 Spots, alle Abfragen erfolgreich):
  - **App:** 0 Küstenspots ohne Meereszelle.
  - **RUC:** 27 Küstenspots bekommen mit `nearest` die Landzelle statt der Meereszelle, darunter Altenteil, Heiligenhafen, Kägsdorf, Kühlungsborn, Hohwacht, Ahrenshoop, Prerow und List Königshafen. Die Landzelle liegt meist nur wenige hundert Meter näher am Spot.
  - **Benchmark:** 10 Spots, die die App als Küste wertet, landen wegen des Namensmusters in „inland“ und werden mit Landzelle bewertet, darunter Norddorf (Amrum), Januskopf (Norderney), Møns Klint und Ückeritz Achterwasser. Außerdem liegt die ECMWF-Meereszelle bei 36 Benchmark-Spots weiter als 8 km entfernt (GFS: 6).
  - **App:** Für ECMWF und GFS nimmt sie die Meereszelle „egal wie grob“. Das sind 56 Fälle mit mehr als 12 km Abstand, bis 35 km (Eckernförde Südstrand). Nach der Abstufung oben ist das künftig Qualität C und wird markiert.

## A3 Bewertet wird, was die App zeigt ⚠️
Der Benchmark verwendet dieselben Modell-IDs, dieselbe Zellwahl (A2) und dieselben Spotpositionen wie die App, einschließlich `spot-updates.json`.

- **Abnahme:** Ein Test vergleicht die Modell-IDs und Zellregeln aus `docs/index.html` mit denen der Bewertungsskripte.
- **Ist:** Die Modell-IDs stimmen überein (`icon_seamless`, `gfs_seamless`, `ecmwf_ifs025`, `icon_d2`, `dmi_harmonie_arome_europe`). Die Zellwahl folgt seit 14.12.2026 der gemeinsamen Regel (A2); Ausnahme siehe dort. RUC gibt es in der App nicht.

## A4 Messreferenz ⚠️
**Umgesetzt 22.12.2026:** Jeder deutsche Spot hat eine feste DWD-Station, und zwar die nächste mit nachgewiesenen Windwerten bis 25 km (`docs/data/wind-stations.json`, erzeugt mit `scripts/wind-stations.mjs`). Abgefragt wird je Station, nicht mehr nach Koordinaten.

- **Anlass:** Bright Sky ergänzte fehlenden Wind still aus weiter entfernten Stationen und wählte je nach Zeitraum andere. Kägsdorf galt als „1,3 km entfernt gemessen“, der Wind kam aber aus Warnemünde (27 km). Einstufungen wie „near“ und die Fehlerwerte der deutschen Regionen vor dem 22.12.2026 sind deshalb nicht belastbar.
- **Neue Werte** tragen `stationRule: S1` und werden getrennt gezählt. Eine Stunde wird erst gewertet, wenn alle Stationen der Gruppe gemeldet haben; manche liefern erst nach 1–2 Tagen.
- **Ostsee-Favoriten:** Kägsdorf und Kühlungsborn → Bastorf-Kägsdorf (1,3 und 4,3 km), Altenteil → Westermarkelsdorf (1,0 km), Dazendorf und Heiligenhafen → Putlos (9,5 und 12,6 km), Dahmeshöved und Kellenhusen → Pelzerhaken (16–19 km).
- **Cádiz:** Conil → Vejer de la Frontera (11,9 km), Bolonia → Barbate (17,0 km; Tarifa liegt 17,1 km entfernt).

Gegen welche Messungen wird bewertet, und ist das für Wind über dem Wasser repräsentativ?

- **Ist:** Für DE werden DWD-Stationen über Bright Sky bis 25 km Entfernung verwendet, je in den Stufen „near“ (bis 10 km) und „extended“. Für Hanstholm DMI 06021, für O’Higgins DMC über Pudumaps, für Cádiz AEMET. Ob eine Station an der Küste oder im Binnenland steht, wird nicht gespeichert.
- **Offen:** Sollen Küstenspots nur gegen Küstenstationen bewertet werden? Darf ein systematischer Fehler (Bias) korrigiert werden, oder zählt nur die Rangfolge der Modelle?

## A5 Entscheidungsreife der Daten ❌
Eine Modellrangfolge je Region und Zeitfenster darf die App erst steuern, wenn genug unabhängige Messtage vorliegen.

- **Entschieden 14.12.2026:** mindestens 21 verifizierte Tage und mindestens 200 Stundenwerte je Region, Modell und Zeitfenster. Darunter bleibt der Median.
- **Ist** (`docs/data/forecast-benchmark.json`):
  - Tagesbenchmark (Open-Meteo): verifizierte Tage vom 30.11. bis 13.12.2026, also 14 Tage. Die Zeitfenster sind 0–30, 30–48, 48–72 und 72+ h; die geforderte Trennung von 0–12 und 12–24 h fehlt.
  - RUC: 5 Tage (9.–13.12.2026).
  - O’Higgins: 156 verifizierte Paare ab 9.12.2026.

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
- **Relais (15.12.2026, befristet bis 14.01.2027):** `ruc-relay.yml` läuft knapp 6 h und stößt alle 15 min den zentralen Wächter an, der nur Fälliges startet. Danach startet es sich selbst neu. Läuft es nicht, startet der Wächter es wieder. Nach der Frist endet es von selbst. Das belegt dauerhaft einen GitHub-Runner (für öffentliche Repos kostenlos, aber nicht der vorgesehene Einsatz von Actions); deshalb ist es befristet.
- **Geplanter Backup:** ein externer Zeitgeber, der den Wächter stündlich anstößt, falls das Relais ausfällt.

## A7 Welle ❌
Auch die Wellenvorhersage (EWAM, Best Match) wird gegen Messungen bewertet. Dafür braucht es eine verlässliche, frei abrufbare Messquelle nahe den Favoriten.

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
  - **Tagesbenchmark:** einmal pro Tag. ✅
  - **AEMET:** alle 6 h; AEMET liefert die letzten 12 h. ✅
  - **Pudumaps und AEMET:** Liefert die Quelle nur alte Messwerte, greift seit 17.12.2026 dieselbe Pausenstaffel wie bei Fehlern (je 3 veraltete Abrufe eine Stufe: 10, 31, 61, höchstens 121 min), nie kürzer als das normale Intervall. Ein frischer Wert setzt die Zählung zurück. Anlass: Pudumaps lieferte seit 16.12. 08:00 nichts Neues, wurde aber weiter stündlich abgefragt. ✅
  - **Wellen:** Messdateien nur bei geändertem ETag, Vorhersagen nur bei neuem Modelllauf. ✅
  - **App:** Daten gelten, bis das Modell einen neuen Lauf veröffentlicht, höchstens 3 h (Version 5.17.0). ✅
- **Entschieden 14.12.2026:** RUC fragt die Favoriten bei jedem Lauf ab. Die übrigen Spots folgen nur, wenn ihr letzter Abruf mindestens 3 h zurückliegt (Test in `scripts/ruc-forecast-sampler.test.mjs`).

---

## Laufende Bewertungsschleifen

| Schleife | Seit | Datenstand | Bemerkung |
|---|---|---|---|
| Tagesbenchmark Open-Meteo (5 Modelle) | Nov. 2026 | 14 verifizierte Tage | Zeitfenster zu grob für 0–12 / 12–24 h |
| ICON-D2 RUC (stündliches Modell) | 9.12.2026 | 5 Tage, 13 Läufe | Zelle `nearest` (A2), Lücken (A6) |
| O’Higgins verifizierte Paare | 9.12.2026 | 156 Paare | nur globale Modelle |
| Cádiz AEMET | Dez. 2026 | im Aufbau | |

## Reihenfolge der Umsetzung
1. ~~A2: Gitterwahl in Benchmark und RUC an die App angleichen~~ – erledigt 14.12.2026, neue Messreihe `A2-v1`.
2. A6: RUC-Sammeln zuverlässig machen.
3. A5/A1: feinere Zeitfenster im Benchmark, dann die Modellwahl in der App, gesteuert durch die Benchmark-Datei, mit Rückfall auf den Median.
4. A4/A7: Messreferenz und Welle.
