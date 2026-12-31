# ANDIsGREENed – Tagebuch

Änderungsprotokoll der App. Versionierung: **Major.Minor.Patch**
(Patch = Fehlerbehebung/Kleinigkeit, Minor = neue Funktion, Major = größerer Umbau).
Aktuelle Version: **6.3.0** (Verteilpaket `ANDIsGREENed_Verteilpaket_5.5.0.zip`, Repository `andisgreened/andisgreened.github.io`)

## 6.3.0
- Genauere Welle: Rund um Tarifa/Conil, an der dänischen Westküste bis Hanstholm und in Mecklenburg von Kägsdorf bis zum Darß nutzt die App jetzt ECMWF WAM statt DWD EWAM. An den Messbojen dort war der Fehler über Wochen 18–51 % kleiner. Vor Sylt und überall sonst bleibt EWAM. Eine eigene Wellenwahl je Spot geht vor.
- Wind unverändert (Median): Die gewichtete Mischung wäre an Spots ohne eigene DWD-Station schlechter. Die Freigabeprüfung erkennt das jetzt (V7).
- Sammler: Relais bis 31.01.2027 verlängert. Wellenvorhersagen bleiben dauerhaft roh gespeichert, der Bestand ab 14.12. ist wiederhergestellt. Einzelheiten und Fahrplan ab 25.01. in `ANFORDERUNGEN.md`.

## 6.2.2
- Entfernungen gelten ab dem eingestellten Standort. Ist keiner eingestellt, fragt die App beim Start nach dem tatsächlichen Standort (GPS) statt still Lübeck zu nehmen; Lübeck bleibt nur der Ersatz ohne Freigabe.
- Nach einem Standortwechsel wird die Liste sofort neu berechnet. Bisher blieben Entfernungen und Auswahl bis zur nächsten Suche beim alten Standort.
- Knöpfe Standort/Karte/Favoriten: Breite richtet sich nach dem Text, bei großer Schrift ragt nichts mehr heraus.

## 6.2.1
- Das Herz steht auf der Spot-Kachel immer in der ersten Zeile direkt nach dem Kamerasymbol, auch bei langen Namen.

## 6.2.0
- Persönliche Favoriten: Das Herz neben dem Spotnamen markiert einen Spot. Die Karte zeigt Favoriten als rotes Herz statt als gelben Punkt. Gespeichert wird nur auf dem eigenen Gerät; Die Reihenfolge der Liste bleibt unverändert.
- Schalter „Favoriten“ neben Standort und Karte: Liste, Wochenbalken und Karte zeigen dann nur Favoriten im eingestellten Umkreis; es werden auch nur deren Daten geladen. Die Wahl bleibt gespeichert.

## 6.1.1
- Ein auf der Karte angetippter Spot öffnet sich immer. Passt er nicht zu den Filtern, steht der Grund oben auf der Kachel. Bisher sprang die App dann zum ersten Spot der Liste oder zeigte nichts. Bei der nächsten Suche verschwindet er wieder.

## 6.1.0
- Wochenbalken zeigen immer den Wind der Region. Passt kein Spot, ist der Balken blass; „–“ heißt nur noch: keine Daten oder keine drei Tagesstunden mehr übrig.
- Statt der leeren Liste steht der Grund: „Windrichtung passt nicht (OSO).“ oder „Wind oder Welle außerhalb deiner Filter.“
- Sind bei einem Spot zwei benachbarte Haupt-/Nebenrichtungen eingetragen (O + SO), gilt auch die Richtung dazwischen (OSO). Spots mit fein eingetragenen oder selbst geänderten Richtungen bleiben unverändert.
- Region Cádiz mit Spotführern abgeglichen (surf-magazin.de, windsurf.co.uk, unplug-kitesurf.com, kitefuntarifa.com): Richtungen von Conil, El Palmar, Caños de Meca, Bolonia, Getares und vier Tarifa-Spots ergänzt; neu: Valdevaqueros, Arte Vida, Zahara de los Atunes, La Barrosa, Sancti Petri, Cortadura, Valdelagrana, Punta Candor, Palmones. Alle weiterhin als ungeprüft markiert.

## 6.0.31
- Geschützte Flachwasserspots (Gold, Orth, Lemkenhafen und elf weitere) zeigen nicht mehr die Welle der offenen See, sondern die örtlich berechnete Windwelle aus Wind, Windrichtung, Windwirklänge und Wassertiefe. Einzelheiten in `ANFORDERUNGEN.md` A11.
- An Flachwasserspots im Ringkøbing Fjord und an niederländischen Dammseen entfällt die Wellenangabe, weil dort die Nordseewelle angezeigt wurde.

## Stationsvalidierung 23.12.2026 (App unverändert, Version 6.0.30)
- Erste belastbare Auswertung über 26 Tage: Eine nach Vorlauf gewichtete Mischung bringt in der Ostsee rund 4 %, versagt aber in der Nordsee an Stationen, die beim Lernen fehlten. Kein Gebiet ist freigegeben, die App behält den Median. Zahlen in `ANFORDERUNGEN.md`.
- Freigabe verschärft: Der Vorteil muss auch an einer ungelernten Station halten.
- DWD MOSMIX, das die App in Deutschland in den Median einrechnet, fehlte im Vergleich und wird jetzt an den Stationen gesammelt.

## Stationsvalidierung 22.12.2026 (App unverändert, Version 6.0.30)
- Modelle werden nur noch dort verglichen, wo gemessen wird: Vorhersage für den Stationsstandort gegen die Messung derselben Station (12 Stationen, Vorlauf 1–48 h in 1-h-Schritten). Der Vergleich Spot gegen entfernte Station ist abgeschaltet, seine Daten bleiben erhalten.
- Archivierte Modellläufe werden bis 60 Tage rückwirkend geladen. Rohdaten bleiben dauerhaft im Zweig `sampler-state`, die Auswertung wird jedes Mal neu gerechnet.
- RUC steckt bereits in ICON seamless; frühere Aussagen über einen Vorsprung von RUC gegenüber ICON sind hinfällig.
- `ANFORDERUNGEN.md` neu gefasst: Grundregeln, Stationsliste, Freigabekriterien, Fahrplan.

## Sammler-Infrastruktur 22.12.2026 (App unverändert, Version 6.0.30)
- Neue Messreihe nach Vorlaufzeit für Wind und Welle: 1-h-Schritte bis 12 h, 3-h-Schritte bis 48 h, Vorlauf ab Abruf, alle Modelle einschließlich RUC zu denselben Stunden. Neue Modellläufe werden alle 3 h geprüft und nur dann geladen. Die bisherigen Reihen laufen weiter.
- Die Sammlerstatus-Seite zeigt den Vorhersagefehler je Vorlaufstunde.
- Messreferenz korrigiert (A4): Bright Sky lieferte für manche Spots Wind aus einer weiter entfernten Station als angegeben (Kägsdorf: Warnemünde statt Bastorf). Jetzt feste Station je Spot mit nachgewiesenem Wind. Fehlerwerte der deutschen Regionen vor dem 22.12. sind nicht belastbar.
- Strategie für die Übergänge zwischen den Zeitfenstern festgelegt: Gewichte werden überblendet, siehe `ANFORDERUNGEN.md` A1.
- Kägsdorf: Der Wellenstern gilt nur bei Südwest (213–236°). Der Test prüft das jetzt inhaltlich statt auf feste Kommazahlen.

## Sammler-Infrastruktur 17.12.2026 (App unverändert, Version 6.0.30)
- Pudumaps und AEMET pausieren gestaffelt, wenn die Quelle nur alte Messwerte liefert (10, 31, 61, höchstens 121 min, nie kürzer als das normale Intervall). Anlass: Pudumaps lieferte seit 16.12. 08:00 nichts Neues.
- Beobachtet: Die Boje Darßer Schwelle meldet seit 16.12. 00:30 UTC nicht mehr an Copernicus. Der Wellensammler nimmt sie automatisch wieder auf, sobald Daten kommen. RUC am 16.12.: 24 von 24 Läufen archiviert.

## Sammler-Infrastruktur 15.12.2026 (App unverändert, Version 6.0.30)
- Bündelung der Zeitpläne zurückgenommen: Nach der Umstellung vom 14.12. lief von 22:17 bis 08:00 UTC nichts. Der einzige verbliebene Zeitplan wurde von GitHub in 21 h einmal gestartet, und vom Wächter gestartete Sammelläufe lösen den Wächter nicht erneut aus. Alle Sammler haben wieder ihren eigenen Zeitplan; die zentrale Prüfung inklusive RUC bleibt zusätzlich bestehen.
- Sammler-Relais (`ruc-relay.yml`), befristet bis 14.01.2027: stößt alle 15 min den Wächter an und startet sich nach knapp 6 h selbst neu, damit RUC stündlich gesammelt wird. Der Wächter startet das Relais neu, falls es nicht läuft.

## Sammler-Infrastruktur 14.12.2026, Teil 3 (App unverändert, Version 6.0.30)
- Eine Zellregel für Tagesbenchmark und RUC-Sammler (A2): Küstenspots nutzen die Meereszelle, grobe Modelle an Binnengewässern den Landpunkt, Binnenspots den Landpunkt. Die Zuordnung je Spot steht fest in `docs/data/spot-cells.json` (aus dem Gitter-Audit, keine Zusatzabfragen).
- Jede Vorhersage trägt ihre Qualitätsstufe: Meereszelle bis 8 km A, bis 12 km B, weiter C, Landzelle L. Die neue Messreihe heißt `A2-v1` und wird getrennt von den Altdaten ausgewertet.
- Küstenspots, die das Namensmuster der Regionen verfehlte (z. B. Januskopf, Norddorf), zählen jetzt zu ihrer Küstenregion.
- Der Tagesbenchmark holt DWD-Messungen je Spot für einen ganzen Zeitraum in einer Abfrage statt je Tag (A10). Mit der 3-Sekunden-Regel war er auf 26 Minuten gewachsen; das Zeitlimit beträgt jetzt 45 Minuten.

## Sammler-Infrastruktur 14.12.2026, Teil 2 (App unverändert, Version 6.0.30)
- Neuer Wellenvergleich (`scripts/wave_benchmark.py`): Messungen von Copernicus Marine In Situ (Darßer Schwelle, Fjaltring, Sylt, Tarifa), Vorhersagen von EWAM, Best Match und den drei Einzelmodellen dahinter. Auswertung je Modell, Messpunkt und Vorlaufzeit. Ersetzt die leeren REOLA- und Kystatlas-Abfragen.
- RUC fragt die Favoriten bei jedem Lauf und zuerst ab, die übrigen Spots höchstens alle 3 h.

## Sammler-Infrastruktur 14.12.2026 (App unverändert, Version 6.0.30)
- Neue Datei `ANFORDERUNGEN.md` mit prüfbaren Anforderungen für die Nahvorhersage (A1–A9) und belegtem Ist-Stand.
- Gitterpunkt-Audit (`scripts/grid-audit.mjs`, Workflow „Grid audit“, Bericht `docs/data/grid-audit.json`): Die App nutzt an Küstenspots die Meereszelle. Der RUC-Sammler nutzt bei 27 Küstenspots die Landzelle, der Tagesbenchmark wertet 10 Küstenspots als Binnenspots. Angleichung folgt.
- Nur noch der zentrale Wächter hat einen GitHub-Zeitplan und startet alle Sammler, jetzt auch RUC und die Download-Statistik, auch nach abgeschlossenen Sammelläufen. Grund: Jeder Workflow mit Zeitplan erhielt nur 1–5 Starts pro Tag, reihum verteilt. Jede Quelle wird weiterhin einzeln geprüft; ein Fehler setzt die anderen nicht außer Kraft.
- Abrufregeln: höchstens ein Abruf alle 3 Sekunden; nach je 3 erfolglosen Versuchen Pausen von 10, 31, 61 und höchstens 121 Minuten, gespeichert im Zustand der Quelle. Ersetzt die feste 60-Minuten-Pause.

## 6.0.30
- O’Higgins kann jetzt mit einem einzigen Spot bewertet werden, wenn dafür eine geeignete nahe Messstation existiert. Die DMC-Station Pichilemu aeródromo liegt rund 0,92 km vom Spot Pichilemu entfernt; weiter entfernte Spots werden nicht in diesen Messvergleich aufgenommen.

## 6.0.29
- Der Forecast-Benchmark archiviert passende Vorhersage-/Messwertpaare für O’Higgins einschließlich UTC-Zielstunde, Ausgabezeit, Messalter, Windwerten und Stationsabdeckung. Veraltete DMC-Snapshots können so rückblickend mit der zu genau dieser Stunde ausgegebenen Prognose verglichen werden, ohne sie als aktuelle Messung zu behandeln.
- Verifizierte Paare bleiben 90 Tage erhalten und werden nach Modell, Vorhersagehorizont, Region und Stationsnähe nachvollziehbar.

## 6.0.28
- Die Sammlerstatus-Seite versieht die Statusdaten-Abfrage mit einer eindeutigen URL, damit ein vorgeschalteter CDN-Cache keine veralteten JSON-Daten ausliefert.

## 6.0.27
- Pudumaps liefert nun auch gültige, aber veraltete Wind-Snapshots ins deduplizierte 90-Tage-Archiv. Leere/veraltete/futuristische Messzeiten werden als eigener letzter Abrufzustand dokumentiert; eine erfolgreiche HTTP-Antwort mit altem Snapshot löst keine drei erfolglosen 19-Minuten-Wiederholungen mehr aus. Netzwerk-/HTTP-Fehler behalten ihre begrenzten Wiederholungen.
- Die öffentliche Sammlerstatus-Seite zeigt Pudumaps-Antwortzeit, Antwortanzahl, Messalter und den vom Dienst gemeldeten Aktualisierungszeitpunkt, sofern geliefert.
- Der Wächter aktualisiert den Status zusätzlich nach Abschluss von AEMET-, Pudumaps-, Wellen- und Benchmark-Läufen. Diese Ereignisse aktualisieren nur die Statusseite; die Fälligkeitsdispatches bleiben dem Zeitplan, Push und APK-Statistiklauf vorbehalten.

## 6.0.26
- AEMET- und Pudumaps-Windarchive sowie ausstehende Benchmark-Vorhersagen werden im Repository-Zweig `sampler-state` gesichert; bestehende Actions-Artefakte dienen zur einmaligen Übernahme und bleiben zusätzliche Kopien. Die Wind-Arbeitsarchive enthalten weiterhin 90 Tage, ältere Zustände bleiben in der Git-Historie. Bei fehlgeschlagener Wiederherstellung wird nicht still ein leeres Archiv angelegt.
- Vor einem fälligen Benchmark werden aktive Wind-Sammler abgewartet und fällige Sammler gegebenenfalls angefordert. Nach höchstens drei Minuten wird mit den verfügbaren Daten und den bestehenden Frischewarnungen gerechnet; GitHub-Zeitpläne bleiben unverbindlich.
- Die neue [Sammlerstatus-Seite](docs/sammler.html) zeigt Workflow-Läufe getrennt von tatsächlichen Sammlungen, Messzeitpunkten, Wellenquellen und Benchmark-Frische. Ein veralteter Statusstand weist darauf hin, dass auch der Wächter nicht gestartet wurde.
- Die dänischen Stationen Agger 1053 und Hirtshals W 1043 sind laut [amtlicher Stationskarte](https://gisportal.mst.dk/server/rest/services/ekstern/KDI_Boelgemaalere/MapServer/0) stillgelegt. Ersetzt durch Nymindegab 2041 und Fanø Bugt 3071, die aktuelle Messdaten liefern; beide liegen weit von Hanstholm entfernt. Quellzeit und Datenqualität sind weiterhin ungeprüft.
- Für Chile ist eine [historische SHOA-Boje-Sammlung von 2024/25](https://www.armada.cl/tecnologia-al-servicio-de-la-navegacion-shoa-monitorea-oleaje-en-tiempo) öffentlich verfügbar, aber keine aktuelle geeignete, frei abrufbare Wellenquelle für die Favoriten bestätigt. IFOP bietet öffentliche Bojen, jedoch keine nachgewiesenen spotnahen Wellenmessungen; Modellwerte werden nicht als Messwerte ausgegeben.

## 6.0.25
- Der Wellensammler fragt zusätzlich die offiziell gelisteten dänischen Kystatlas-Stationen Agger (1053) und Hirtshals W (1043) ab. Ob sie aktuell liefern, ist noch nicht bestätigt; sie sind keine Hanstholm-Spotmessungen. Die Abfrage umfasst überlappend 30 Tage und dokumentiert leere, ungültige und fehlgeschlagene Antworten.
- Plausible Daten werden nach Station und ursprünglicher Messzeit monatsweise archiviert. Die Zeitzone des CSV-Zeitstempels ist noch ungeklärt und wird nicht erfunden; aktuelle Werte sind laut [Quelle](https://mst.dk/erhverv/kyster-og-klimatilpasning/hav-og-anlaeg/maalinger-og-data/boelgemaalinger/webtjeneste-for-boelgedata) zunächst nicht qualitätsgeprüft. Ein automatischer Vorhersagevergleich bleibt bis zur Klärung von Zeit, Stationsstatus und Eignung deaktiviert.

## 6.0.24
- Ein separater Wellen-Sammler prüft stündlich fünf REOLA-Bojen in Andalusien und protokolliert je Station leere, fehlerhafte, veraltete und verfügbare Antworten. GitHub-Zeitpläne und der Wächter sind Best Effort; die Zeitstempel zeigen tatsächliche Abfragen und mögliche Lücken.
- Plausible, nicht als ungültig markierte REOLA-Wellenmessungen werden nach Station und Messzeit dedupliziert dauerhaft monatsweise unter `docs/data/waves/` archiviert. Quelle: Junta de Andalucía, REOLA, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/); [Datensatz und Felder](https://ws229.juntadeandalucia.es/agenciaagrariaypesquera/pleamar/marabierto/dataset/boyas-del-proyecto-reola). Prüfprotokolle in `status.json` bleiben 90 Tage erhalten.
- Der dänische Kystatlas wird mit einem historischen Beispiel auf Erreichbarkeit geprüft; es ist keine aktuelle Hanstholm-Messung. REOLA-Hafenmessungen sind nicht automatisch repräsentativ für Surfspots. Ohne bestätigte Stationen, Datenqualität und ausreichende Vergleichsreihe gibt es noch keine automatische Wellen-Modellbewertung.

## 6.0.23
- Wochenbalken behalten beim Vor- und Zurückblättern ihre tagesbezogenen Daten und verwenden für jeden Tag dessen eigene Startzeit. Nach dem ersten Besuch eines Tages wird seine Vorhersage für zehn Minuten wiederverwendet; „Suchen“ und „Neu laden“ aktualisieren die Ansicht.
- Kurzfristige Zusatzmodelle werden auch bei Auswahl weiter entfernter Tage für die Wochenvorschau geladen. Fehlende Modelle bleiben als Warnung sichtbar; neue Vorhersagen oder geänderte Filter können die Balken weiterhin verändern.

## 6.0.22
- Ein GitHub-interner Forecast-Wächter prüft mehrfach pro Stunde und zusätzlich nach der Download-Statistik, ob Pudumaps, AEMET oder der tägliche Benchmark fällig sind. Die bestehenden Zeitpläne bleiben als zusätzliche Startmöglichkeiten erhalten.
- Unter der jeweiligen Workflow-Sperre wird die Fälligkeit erneut geprüft: Nach einer erfolgreichen Sammlung wird Pudumaps für eine Stunde, AEMET für sechs Stunden und der Benchmark für 24 Stunden zurückgestellt. Manuelle Starts und Push-Starts bleiben erzwungen.
- Messungen müssen auch tatsächlich aktuell sein: Pudumaps höchstens vier Stunden, AEMET höchstens acht Stunden alt. Fehlende oder alte Winddaten lösen die vorhandenen Wiederholungen aus. GitHub-Zeitpläne bleiben Best Effort und garantieren keine lückenlose Sammlung.

## 6.0.21
- Pudumaps- und AEMET-Sammler haben versetzte zweite GitHub-Zeitpläne und wiederholen fehlgeschlagene bzw. datenlose Abfragen bis zu viermal im Abstand von 19 Minuten. Authentifizierungsfehler werden sofort gemeldet; der tägliche Forecast-Benchmark bleibt unverändert.
- Der Tagesbenchmark protokolliert und veröffentlicht den Messwert-Zeitstempel sowie eine Frischewarnung, wenn DMC-Daten älter als vier Stunden oder AEMET-Daten älter als acht Stunden sind. GitHub-Zeitpläne bleiben best effort; verworfene Trigger können auch mit Wiederholungen innerhalb eines gestarteten Laufs nicht nachgeholt werden.

## 6.0.20
- Tagespfeile laden und bewerten jetzt wieder die ausgewählte Vorhersage.
- Veraltete Antworten schnellerer bzw. langsamer Tagessprünge können die aktuell gewählte Tagesansicht nicht mehr überschreiben. (Verteilpaket `ANDIsGREENed_Verteilpaket_5.5.0.zip`, Repository `andisgreened/andisgreened.github.io`)

## 6.0.19
- Wartende Forecast-Benchmark-Läufe holen beim Start den aktuellen Stand von `main` und vermeiden so Konflikte mit den Ergebnissen des vorherigen Laufs.

## 6.0.18
- Die AEMET-Sammlung erkennt die tatsächlich gelieferte UTC-Zeitzonenangabe `+0000` und kann so Stationsmessungen korrekt archivieren.

## 6.0.17
- Der AEMET-Sammler meldet Stationsabstände und Datenverfügbarkeit, um fehlende Messwerte besser eingrenzen zu können.

## 6.0.16
- Für Cádiz werden AEMET-Windmessungen separat alle sechs Stunden abgerufen und bis zu 90 Tage archiviert. AEMET liefert hierfür stündliche Messungen der letzten zwölf Stunden; Ausfälle können dennoch Lücken verursachen.
- Der tägliche Modellbenchmark nutzt nur Messstationen innerhalb von 25 km und vergleicht dieselben Stationen wie bei der Ausgabe der Prognose. Verfügbare Stationsabdeckung und Aussagekraft müssen im Betrieb geprüft werden.

## 6.0.15
- Der DMC-Windbenchmark für O’Higgins nutzt einen separaten stündlichen Pudumaps-Sammler. Der tägliche Prognosebenchmark bleibt unverändert; Beobachtungen werden bis zu 90 Tage in Actions-Artefakten archiviert, damit Vorhersagen gegen Messwerte bewertet werden können.
- O’Higgins und Cádiz sind als getrennte Favoritengruppen angelegt. Für Übersee werden zunächst nur globale Modelle verglichen; Cádiz bleibt ohne passende Stationsbeobachtungen vorerst unbewertet.
- Die Lead-Time-Auswertung hebt den gewünschten 0–30-h-Zeitraum separat hervor; 30–48 h und längere Vorläufe bleiben getrennt.
- Historische DMC-Windwerte entstehen erst ab Beginn der Sammlung. Ein einzelner aktueller Pudumaps-Snapshot wird nicht als historische Verifikation ausgegeben.

## 6.0.14
- Conil de la Frontera (Cádiz, Spanien) ergänzt und der bereits vorhandene Spot „Bucht von Bolonia“ auf „Bolonia“ vereinheitlicht. Matanzas und Pichilemu bleiben enthalten; Topocalma ist als Punta Topocalma mit präziserer Position aufgeführt.
- Richtungen der neuen Spots sind noch vorläufig und deshalb nicht als geprüft markiert.

## 6.0.13
- Der Forecast-Benchmark gruppiert neue Windvergleiche nach 0–24, 24–36, 36–48, 48–72 und 72+ Stunden und zählt eindeutige Beobachtungstage separat zu den stündlichen Stichproben.
- Der tägliche Lauf bleibt bestehen; zusätzliche Tagesläufe liefern keine neuen unabhängigen Beobachtungstage.
- Die Wellenabfrage verwendet die dokumentierte Spot-Präferenz konsistent (standardmäßig EWAM, Best Match als Ersatz) und zeigt fehlgeschlagene Marine-API-Abfragen statt sie still zu verschlucken.
- Wellenmessungen werden nicht mit Modell-/Reanalysewerten als vermeintliche Wahrheit gleichgesetzt. DMI-OceanObs bietet in der geprüften Stationsliste keine Wellenhöhen; BSH-Seegangsportal erfordert Registrierung. Eine automatische Wellenbewertung wartet auf zugängliche Bojenmessungen.

## 6.0.12
- Die GoatCounter-Aufrufübermittlung wurde korrigiert; Datenschutzhinweise und Consent-Verhalten wurden dazu angepasst.

## 6.0.11
- Der Windbenchmark vergleicht zusätzlich die ausgewählten Ostsee-Favoriten und beide Hanstholm-Spots in getrennten Gruppen; die bisherige regionale Stichprobe bleibt unverändert.
- Für Hanstholm werden nahe DMI-Windmessungen verwendet. Veröffentlichte Werte bleiben Gruppenkennzahlen; Hanstholm umfasst zwei Spots und eine gemeinsame Messstation.
- Veröffentlichte Spot-Positionsänderungen werden für die Favoriten berücksichtigt. Ändert sich eine Gruppen-Zusammensetzung, werden ältere Vorhersagemittel nicht mit einer anderen Gruppe verglichen.

## 6.0.10
- Der Forecast-Benchmark wiederholt vorübergehende Modellabfragefehler begrenzt und meldet die technische Ursache.
- Fehlen Modell- oder Regionsdaten, schlägt der Lauf jetzt ausdrücklich fehl statt unvollständige Ergebnisse als Erfolg zu melden; bestehende Messdaten bleiben erhalten.

## 6.0.9
- Cookiefreie, aggregierte Seitenaufrufe werden über GoatCounter erfasst.
- Geräte können über einen lokalen Opt-out auf der Datenschutzerklärung oder mit `?analytics=off` ausgeschlossen werden.
- APK-Downloads werden künftig täglich aus der öffentlichen GitHub-Release-Statistik ausgewertet.

## 6.0.8
- Gegenläufige mittlere Modellrichtungen werden bei nahezu aufgehobenem Richtungsvektor als unbekannt behandelt.
- Android-Intents werden auf Windfinder und Google Maps sowie die vorgesehenen Zielpakete begrenzt.
- Wetterabrufe brechen bei einem Timeout jetzt über `AbortController` ab.

## 6.0.7
- Das gesamte CSS wurde unverändert aus `docs/index.html` in `docs/styles.css` ausgelagert.
- Der Service Worker speichert das Stylesheet jetzt gezielt mit der App-Oberfläche im Cache.
- Die automatisierten Tests prüfen Änderungen an CSS und Stylesheet-Anbindung.

## 6.0.6
- Spotkarten, Stundenleisten, Windbereich und Windrose verwenden dieselbe aktive Modellauswahl wie das Ranking statt fest auf ICON, GFS und ECMWF begrenzt zu sein.
- DMI- oder Google-only-Auswahl wird durch einen Regressionstest abgesichert.
- Tests laufen jetzt auch bei Änderungen am Webmanifest, Datenschutztext oder an der Android-Konfiguration.

## 6.0.5
- Wochenbalken und Tageskacheln verwenden jetzt dieselbe aktive Modellauswahl; ein per Balkenklick ausgezeichneter Spot kann dadurch nicht durch abweichende Modellmediane aus der Trefferliste fallen.
- Beim Datumswechsel wird die alte Karten-Scrollposition nicht mehr auf einen unpassenden Spot übertragen. Fehlt der ausgewählte Spot nach einer aktualisierten Vorhersage, landet die Ansicht am Anfang der aktuellen Ergebnisliste.
- Der Zwischenspeicher der Wochenbalken wurde für die korrigierte Spotzuordnung erneuert.

## 6.0.4
- Mindestwind und Mindestwelle begrenzen die Wochenbalken nicht mehr; Richtung, Spotwahl, Uhrzeit sowie die jeweiligen Maximalwerte bleiben wirksam.
- Über jedem Wochenbalken zeigt eine blaue Zahl die größte Welle innerhalb des zugehörigen 3-Stunden-Fensters an.

## 6.0.3
- Das Wochenbalkendiagramm berücksichtigt jetzt dieselben Wind-, Wellen-, Richtungs- und Uhrzeitfilter wie die Spotbewertung. Dadurch können nur noch Spots mit tatsächlich drei zusammenhängenden Trefferstunden einen Balken bestimmen.
- Irrelevante Spots werden beim Wechsel über das Wochenbalkendiagramm nicht mehr zwangsweise in die Ergebnisliste aufgenommen.

## 6.0.2
- Ein erfolgreich verwendeter GitHub-Schlüssel bleibt für eine Stunde auch über ein Neuladen erhalten, damit weitere Spotänderungen ohne erneute Eingabe veröffentlicht werden können.
- Solange der Schlüssel gültig ist, werden die dazugehörigen Eingabefelder ausgeblendet; beim Ablauf werden sie automatisch wieder angeboten.

## 6.0.1
- Der GitHub-Schlüssel wird im Dev-Modus direkt im geöffneten Spot-Editor angezeigt und bleibt beim Neuzeichnen der Karte im Seitenspeicher erhalten.
- Die tägliche Prognoseprüfung wertet historische DWD-Messwerte jetzt korrekt aus; zuvor wurden deren interne Felder nicht als Windwerte erkannt und der Kennzahlenstand blieb leer.
- Beim Veröffentlichen bleibt der Editor nach einem Fehler geöffnet, sodass Schlüssel und Änderung sofort korrigiert bzw. erneut gesendet werden können.

## 5.18.11
- Ein Veröffentlichungsbuild bündelt die geprüften Spotpositionen und Binnenwasser-/Zellkorrekturen aus 5.18.10 mit dem gestarteten Modellbenchmark.
- Keine spekulative Windmodell- oder Wellenquellen-Umschaltung; die Auswahl folgt nach ausreichenden Messwerten aus dem täglichen Benchmark.

## Laufender Modellbenchmark
- Täglicher GitHub-Actions-Benchmark für DWD/Bright-Sky-Messungen und Open-Meteo-Windmodelle eingerichtet.
- Zwischengespeicherte Regionalmittel liegen in einem GitHub-Actions-Artefakt mit sieben Tagen Aufbewahrung und gelangen nicht in die Git-Historie. Öffentlich committed werden nur aggregierte Fehlerkennzahlen nach Modell, Region und Vorlaufzeit.
- Anfragen sind sequenziell auf mindestens 1,1 Sekunden Abstand begrenzt. Gewertet werden nur historische/aktuelle DWD-Windwerte von Stationen bis 25 km, mit mindestens 80 % Datenabdeckung.
- Erste Modellwahl erfolgt erst nach ausreichender Messreihe; fehlende Beobachtungsabdeckung wird nicht als Modellfehler ausgelegt.

## 5.18.10
- 312 Basispositionen mit mehr als 500 m Abweichung auf den DailyDose-Kartenmarker gesetzt; eine gespeicherte Einzelposition ebenfalls korrigiert.
- Grobe Wind- und Wellenzellen für erkannte Binnengewässer, Flüsse und Lagunen ausgeschlossen; zusätzlich deren Spotname, Gebiet und Typ berücksichtigt.
- Zellabstände für 468 eindeutige Positionen geprüft: ICON max. 7,98 km, GFS 18,47 km, ECMWF 34,63 km; Best-Match-Wellenzelle bei 94 von 404 Küsten-Spots mehr als 10 km entfernt (max. 22,56 km). Zellabstand ist kein Prognosefehlermaß.
- Best Match lieferte Zellkoordinaten für 468 Positionen; DWD EWAM wurde wegen fehlender Modelldaten nur teilweise geprüft (14 von 312 abgefragten Positionen ohne Daten).
- Gemeinsam genutzte Kartenquellen mit abweichenden Teilspot-Punkten und Spots ohne auswertbaren Kartenmarker unverändert gelassen.

## 5.18.9
- Spotnamen aus den Wochenbalken entfernt; der Tooltip zeigt stattdessen den Wert und die Startzeit des besten 3-Stunden-Fensters. Klick-Zuordnung bleibt erhalten.

## 5.18.8
- Wochenbalken, Stundenstreifen und Windbereich einer Spotkarte verwenden dieselbe Modellbasis (aktive Hauptmodelle ICON/GFS/ECMWF), damit der angezeigte Best-Spot zum Balkenwert passt.

## 5.18.7
- Außenabstände des Wochenverlaufs erneut halbiert; kompakte Suchansicht gilt jetzt auf allen Mobilgeräten, auch bei höherem Viewport.

## 5.18.6
- Wochenbalken um ca. 2 mm gekürzt; Abstände darüber und darunter halbiert. Bei kleinen Displays wird das Suchfeld kompakter dargestellt, damit der Suchen-Knopf vollständig sichtbar bleibt.
- Schaltfläche „Hier“ heißt jetzt „Karte“.

## 5.18.5
- Wochenbalken-Klick wählt den Tag aus, sortiert den angezeigten Best-Spot an den Anfang und scrollt zu dessen Karte.

## 5.18.4
- Wochenbalken nutzen nur die durchgehend verfügbaren Hauptmodelle ICON, GFS und ECMWF. Dadurch bleiben sie beim Wechsel des gewählten Tages stabil; tagabhängig geladene Zusatzmodelle änderten zuvor die Balkenwerte.

## 5.18.3
- Wochenverlauf zeigt je Tag den stärksten 3-Stunden-Median eines Spots mit passender Windrichtung statt des Medians über alle Spots; der ausgewählte Spot wird benannt.

---

## 5.18.2
- Wochenverlauf ganz oben, ohne Erklärtexte; zeigt beim Start den Stand der letzten Suche, bis wieder gesucht wird.
- Entfernung nur noch per Schieber (ganz rechts = alle Spots), Dropdown und Beschriftungen „Tag“, „Uhrzeit“, „Maximale Entfernung“ entfernt.
- Knöpfe „📍 Standort“ und „🗺️ Hier“ nebeneinander; die Karte ist immer verfügbar (nicht nur im Dev-Modus).
- Der Suchen-Knopf zeigte nach dem Laden wieder „Live-Daten laden und vergleichen“. Jetzt bleibt es „Suchen“.

## 5.18.1
- Fehlerbehebung „Wo bin ich“: Karte blieb leer (Kartenausschnitt wurde falsch berechnet).

## 5.18.0
- Wochenverlauf über den Ergebnissen: je Tag (heute bis +7) der Median der besten 3 zusammenhängenden Stunden, gemittelt über alle Spots im eingestellten Umkreis (Median der Spots), als farbiger Balken in Knoten. Farbskala wie Vorgabe (m/s) in Knoten umgerechnet. Antippen springt zum Tag. Rechnet aus den ohnehin geladenen Daten, keine zusätzlichen Abfragen.
- Entfernung: zusätzlich zum Dropdown ein Schieber (5–500 km, 5er-Schritte); der Wert erscheint im Dropdown als „… km (eigen)“ und bleibt gespeichert.
- Dev-Modus: „🗺️ Wo bin ich“ öffnet eine Karte (Leaflet/OpenStreetMap) mit Standort, Umkreis und allen Spots im Umkreis.

## 5.17.7
- „Ich steh am Strand“ fragt vor dem Übernehmen nach (alt/neu, Abstand in m); vorher wurde die Position sofort gesetzt.
- Neuer Knopf „Position zurücksetzen“: setzt auf die gespeicherte Position (spot-updates.json), sonst auf den Grundwert.

## 5.17.6
- Fehlerbehebung: In 5.17.5 waren HTML-Anführungszeichen vertauscht (Dev-Modus, Segel-Editor u. a. ohne Funktion, App startete nicht). Behoben.

## 5.17.5
- „⛵ Meine Segel" als erster Unterpunkt in „Hinweise & Datenquellen" verschoben.

## 5.17.4
- „Bestes Fenster"-Kasten: Label zu „Beste Zeit", „Uhr" entfernt.

## 5.17.3
- „Bestes Fenster": Uhrzeit und Label enger zusammengerückt, Kasten kompakter.

## 5.17.2
- Segeltabelle: Wing 5 m² (10–14 kn) und Wing 4 m² (15–17 kn) vorbelegt; unveränderte alte Tabellen werden ergänzt.

## 5.17.1
- Binnenseen: ICON nimmt die Seezelle, GFS/ECMWF (zu grob für Seen) den Landpunkt statt der Ostsee.
- Hinweis „nicht rechtzeitig geladen“ nennt nur die tatsächlich fehlenden Zusatzquellen.

## 5.17.0
- **Wind für alle Spots einheitlich:** Küstenspot = ICON-Wasserzelle höchstens 8 km entfernt. Dann nehmen ICON, GFS und ECMWF immer den nächsten Wasser-Gitterpunkt (vorher fiel z. B. Heiligenhafen bei ECMWF auf den Landpunkt zurück, weil die Wasserzelle 13 km entfernt war). Binnenspots nehmen bei allen Modellen den Landpunkt. „ICON See“ entfällt (wäre jetzt doppelt).
- **Wind · Einzelwerte:** je Stunde eine Zeile mit Temperatur, Niederschlag und Segelempfehlung; darunter alle Modelle, nicht gewertete grau.
- **Segelempfehlung:** eigene Tabelle unter „⛵ Meine Segel“ (je Gerät), Empfehlung im Feld „Bestes Fenster“.
- **Gestern auswählbar:** Modellwerte von gestern, DWD-Messwerte (Bright Sky, grau, nicht gewertet) und die gespeicherte Vorhersage vom Vortag zum Vergleich.
- **Speicher:** Daten gelten, bis das Modell einen neuen Lauf veröffentlicht (höchstens 3 h, bei Ausfall 3 h 10 min), und bleiben nach dem Schließen erhalten. „Neu laden“ leert alles.
- Bewertung: ohne Winddaten der aktiven Modelle kein Ersatzwert mehr aus abgewählten Modellen.
- „Speichern“ verschwindet nach erfolgreichem Verteilen.
- Hinweistexte (Einheiten, Datenquellen, Längstes Fenster) entfernt.

## 5.16.0
- **ICON, GFS, ECMWF nehmen den Wind jetzt vom nächsten Wasser-Gitterpunkt** statt vom Landpunkt (z. B. Kühlungsborn: ECMWF lag 17 km im Inland und zeigte 16 statt ~24 kn). Binnenspots (Wasserzelle > 12 km entfernt) behalten den Landpunkt.

## 5.15.2
- **Windfinder-Links korrigiert:** Kühlungsborn öffnete Bastorf-Kägsdorf (Windfinder-Kennung „kuehlungsborn“ gehört zu Kägsdorf) → jetzt Kühlungsborn Uptalsboom. Außerdem Gold, Orth, Grüner Brink, Großenbrode, Fehmarnsund, Burgtiefe, Burger Binnensee, Meeschendorf (2), Dahmeshöved, Insel Poel Timmendorf, Agger, Klitmøller Bucht (vorher ungültige Seiten).
- Punkte-Fenster: Stunden ohne Punkte zeigen trotzdem Modell, Wind, Richtung und Welle (grau), zählen aber nicht.

## 5.15.1
- Punkte-Fenster: Grund pro Stunde konkret, z. B. „Wind 19 kn unter Minimum 20 kn (ICON)“ statt „ICON: Wind außerhalb Filter“.
- Punkte-Fenster: nur die Tabelle scrollt seitlich, der Erklärtext bleibt stehen (vorher leerer Kasten in der App).
- Zusatzmodelle (ICON-D2, DMI, ICON See, DWD) dürfen 20 s statt 8 s laden; kommen sie nicht rechtzeitig, erscheint ein Hinweis unter Datenstand.

## 5.15.0
- Tippen auf den Spotnamen (und „auf Karte prüfen“) öffnet auf Android direkt die Google-Maps-App; ohne App die Webseite.
- Fehlt bei einem Modell ein Stundenwert, wird er nicht mehr als 0 kn gewertet, sondern ausgelassen.
- Kühlungsborn am 13.11. geprüft: alle Modelle und Wellenwerte vollständig.

## 5.14.2
- Position: Koordinaten mit deutschem Komma („54,5307, 11,0831“) und in Grad/Minuten/Sekunden werden jetzt erkannt.
- „auf Karte prüfen“ als schlichter Link in eigener Zeile (vorher verrutschter Rahmen).

## 5.14.1
- Knopf heißt jetzt „📍 Ich steh am Strand 😀“.

## 5.14.0
- **Koordinaten geprüft (Lübecker Bucht, Ostholstein, Fehmarn, Dänemark, 80 Spots)** gegen Windfinder-Spotpunkte und OpenStreetMap (Nominatim). 33 korrigiert, u. a.: Altenteil (lag im Wasser westlich), Gold (lag in Westerbergen), Flügger Leuchtturm (5,5 km), Klausdorfer Strand (lag im Inland, 7 km), Orth, Fehmarnsund Miramar, Katharinenhof, Staberhuk, Marienleuchte, Mommark (5 km), Gammelmark (5 km), Vemmingbund, Kegnæs, Vangså/Vangsa (bis 8 km), Stenbjerg, Amtoft Havn (10 km), Krik Vig, Blåvand, Hamborg, Ristinge Havn, Vandet Sø (12 km), Vigsø (16 km), Skaven Strand. Abweichungen unter ca. 1,5 km blieben unverändert.
- Nicht sicher prüfbar (unverändert): Sennels, Sennels Strand, Havstokken, Thorup Sande/Thorupstrand, Meeschendorf, Burger Binnensee.
- Windfinder-Links ohne gültige Seite (404): Gold, Großenbrode, Grüner Brink, Fehmarnsund, Burgtiefe, Burger Binnensee, Agger, Amtoft Havn, Klitmøller Bucht (noch offen).
- **Position auf der Karte ändern (Dev-Modus → Bearbeiten):** Google-Maps-Link oder Koordinaten einfügen oder „📍 Ich steh am Strand 😀“; Link „auf Karte prüfen“. Wird wie Richtungen mit „Speichern“ an alle verteilt.

## 5.13.3
- Teichhof (Fehmarn): Koordinaten korrigiert von 54.54/11.06 (lag in der Ostsee westlich) auf 54.528/11.116 (Strand Teichhof bei Wenkendorf, Nordküste; abgeglichen mit Windfinder und unplug-kitesurf). Betrifft Entfernung, Karte und Wetterzelle.

## 5.13.2
- Ø-Kasten ohne Einheiten in der Zahl („26,8 · 2,1“), Einheiten stehen in der Beschriftung („Ø Wind kn · Welle m“).

## 5.13.1
- Handy: weniger Innenabstand der Karte und der Kästen, schmalerer Trenner im Ø-Kasten, damit „20,5kn · 1,5m“ auch bei großer Systemschrift ganz passt.

## 5.13.0
- **Welle: DWD EWAM ist jetzt Standard,** Best Match nur noch Ersatz (z. B. nach ca. 3 Tagen, wenn EWAM endet). Anlass: Freitag 13.11. Altenteil EWAM 1,9–2,2 m (wie Windfinder ~2 m), Best Match 1,1 m; ähnlich Gold/Heiligenhafen (1,3–1,7 vs. 0,9–1,0 m) und Kühlungsborn (1,8–2,3 vs. 1,4–1,5 m). Best Match lieferte zudem fast konstante Werte.
- **Wellenquelle je Spot wählbar (Dev-Modus):** unter „Welle · Einzelwerte“ Schalter DWD EWAM / Best Match; wird mitverteilt („Welle: …“ in der Nachfrage).
- Fehler behoben: In der Wellentabelle war bei EWAM als Ersatz „verwendet“ nicht markiert.

## 5.12.1
- Beim Umschalten von Modellen (und anderen Änderungen auf der Karte) bleiben aufgeklappte Bereiche offen und die Karte bleibt an ihrer Stelle; vorher klappte alles zu und die Seite sprang.
- **Modellwahl je Spot wird mitverteilt:** Nach dem Umschalten heißt der Knopf auf der Karte „Speichern“; die Modellwahl geht mit an alle und erscheint in der Nachfrage („Modelle: …“ bzw. „Standardmodelle“). Übernehmen setzt sie beim anderen Nutzer. Ältere Änderungen ohne Modellangabe lassen dessen Modellwahl unverändert.

## 5.12.0
- **Speichern direkt auf der Karte:** Nach einer Änderung heißt der Knopf „Speichern“. Antippen schließt den Editor und verteilt die Änderung sofort an alle (Meldung unten eingeblendet). Fehlt der GitHub-Schlüssel, erscheint auf der Karte ein Feld, um ihn einmalig einzufügen. Der Bereich unter „Hinweise & Datenquellen“ bleibt als Alternative.

## 5.11.2
- Windrose: Stufen deutlicher unterscheidbar (aus fast schwarz, möglich dunkelgrün, gut mittelgrün, beste hellgrün, Stern gelb). „Möglich“ war vorher kaum von „aus“ zu unterscheiden.

## 5.11.1
- Wellenstern-Kasten nur noch, wenn er zutrifft: In einer passenden Stunde kommt das mittlere Modell aus der Stern-Richtung. Im Dev-Modus erscheint er immer, bei „nicht aktiv“ blass und gestrichelt mit Hinweis.

## 5.11.0
- **Ein Maßstab für alles: das mittlere Modell.** Je Stunde zählt das Modell mit dem mittleren Windwert aller aktiven Modelle (Median). Danach richten sich: ob die Stunde passt (Wind, Welle, Richtung), die Punkte, die Stundenleiste und die Windrose. Vorher reichte für „passt“ ein beliebiges Modell, und die Punkte nahmen je Stunde das punktbeste Modell; dadurch zeigte z. B. Kühlungsborn in der Stundenleiste W, bewertet wurde aber WNW mit ×4.
- Hauptrichtung ×2 jetzt ab 3 zusammenhängenden Stunden, in denen das mittlere Modell aus dieser Richtung kommt.
- Folge: weniger, dafür verlässlichere Treffer (offener Punkt 1 „irgendein Modell reicht“ damit erledigt).

## 5.10.4
- Fehler behoben: Die aufgeklappte Punkte-Tabelle ragte seit 5.9.0 links aus der Karte und ließ sich nicht zurückscrollen. Sie nutzt jetzt die volle Kartenbreite und scrollt bei Bedarf innerhalb der Karte.

## 5.10.3
- Der gewählte Tag wird gemerkt (auch nach Schließen der App), bis er vorbei ist; danach startet die App wieder mit heute.

## 5.10.2
- Rahmen der Kästen Welle und Ø deutlicher.

## 5.10.1
- „Verbindung prüfen“ wieder volle Breite im Stil der übrigen Knöpfe, App-Version darunter.

## 5.10.0
- **Richtungen in vier Stufen** (Ranking-Faktor je Stunde): aus · möglich ×0,5 · gut ×1 · beste ×2 (Hauptwindrichtung, weiter erst ab 3 zusammenhängenden Stunden im selben Modell). Wellenstern zusätzlich ×2. Bisherige Richtungen gelten als „gut“.
- Editor: Tippen schaltet aus → möglich → gut → beste → aus. „Möglich“ gestrichelt, in der Windrose blass, in Texten „(mögl.)“.
- Neue Stufe wird gespeichert, veröffentlicht, bei der Übernahme-Nachfrage angezeigt und ist in Export/Import enthalten (`weakDirs`).
- Alle Kästen der Karte haben einen Rahmen (Fenster-Kasten weiter gold).

## 5.9.2
- Nach „Suchen“ scrollt die App automatisch zum ersten Vorschlag.
- Kästen: Einheiten klein und ohne Leerzeichen (z. B. „18,1kn · 0,8m“), nichts wird mehr abgeschnitten, Werte immer einzeilig.
- Entfernung steht vor der Region („90 km · Schwansen, Ostsee“), damit sie beim Abkürzen sichtbar bleibt.

## 5.9.1
- Datenschutz- und Wetterdaten-Links stehen am Ende von „Datenquellen und Infos“. Ganz unten: Knopf „Verbindung prüfen“, daneben die App-Version.

## 5.9.0
- **Spotkarte:** „Bester Wind“ entfällt (steht in der Stundenleiste). Kästen: Wind (Farbverlauf wie die Stundenleiste, von schwächster zu stärkster Stunde) · **Bestes Fenster** (gleiches Fenster wie in der Stundenleiste hervorgehoben, weitere Fenster klein „auch …“) · Welle · Ø Wind und Welle. Die separate Zeile mit Zeitfenstern entfällt.
- **Windrose unter den Punkten:** 16 Sektoren, passende Richtungen hellgrün, beste kräftig grün, Wellenstern gelb, Wind im besten Fenster als roter Strich bzw. rotes Tortenstück, wenn er dreht.
- **Region einzeilig:** abgekürzt (z. B. „Meckl. Ostseeküste“, Länderzusätze als „(NL)“, „(DK)“), sonst mit „…“.
- **Stern mit Freitext:** Im Richtungs-Editor erscheint bei gesetztem Stern ein Textfeld (z. B. „beste Welle bei WNW“).
- **Suchen:** Knopf heißt „Suchen“, „Hinweise & Datenquellen“ klappt beim Suchen zu, Hinweis „Bedingungen einstellen und vergleichen“ entfällt.
- **Hinweise & Datenquellen aufgeräumt:** einklappbar: Relevante Windmodelle (mit Google-Schlüssel, nur wenn Google angehakt), Windfinder-App, Eigene Spots, Webcam, Spots sichern, Änderungen verteilen, Datenquellen und Infos. Bereich „Wellenstern einem Spot hinzufügen“ entfällt (auf der Karte bearbeitbar). Google wird nur abgefragt, wenn als relevantes Modell angehakt. Ganz unten eine Zeile: Version · Datenschutz · Wetterdaten Open-Meteo (CC BY 4.0, Namensnennung nötig), DWD/Bright Sky.

## 5.8.1
- Zählzeile kurz und einzeilig: „36 von 76 Spots passen“.
- Eingeklappter Datenstand zeigt nur noch „▸ Datenstand 12:20 ⚠“; die Warnungen stehen beim Aufklappen.
- Google-Limit (HTTP 429) wurde fälschlich als „Open-Meteo-Limit“ gemeldet, jetzt „Google-Abfragelimit erreicht“.

## 5.8.0
- **Richtungen direkt auf der Karte bearbeiten (Dev-Modus):** „Bearbeiten“ zeigt alle 16 Richtungen. Tippen schaltet reihum: möglich → beste → aus → möglich. Es gibt genau eine beste Richtung (Hauptwindrichtung); wird eine andere „beste“, wird die bisherige „möglich“. Mindestens eine Richtung bleibt.
- **Stern:** Knopf „★ Stern setzen“, dann tippen setzt/entfernt den Stern auf zusammenhängenden Richtungen (wird als Wellenstern gespeichert). Sternrichtungen stehen in der Anzeige vorne (★ONO, …).
- **Ranking:** Stunden mit Windrichtung im Stern-Bereich zählen zusätzlich ×2 (zusätzlich zur Hauptwindrichtung).
- **Verteilen:** Dev-Bereich „Spot-Änderungen an alle verteilen“: GitHub-Schlüssel (fine-grained, nur Contents dieses Repositorys) eintragen, „Änderungen ins Repository speichern“ schreibt `docs/spot-updates.json`. Alle anderen sehen beim Öffnen „Neue Spot-Änderungen (n) … Übernehmen / Ablehnen“. Abgelehnte Änderungen werden nicht erneut gefragt; eigene unveröffentlichte Änderungen werden nicht überschrieben.
- Service Worker lädt `spot-updates.json` immer frisch.
- Getestet im Browser (simulierte Wetterdaten und simulierte GitHub-Schnittstelle): Bearbeiten, Stern, Speichern mit Schlüssel, Nachfrage bei einem zweiten Nutzer, Übernehmen, keine erneute Nachfrage.

## 5.7.2
- Fehler behoben: Der Service Worker lieferte für jede Seite unter der Adresse die App aus, auch für `datenschutz.html` und `robots.txt`. Jetzt nur noch für die Startseite; andere Seiten kommen aus dem Netz (offline aus dem Speicher).

## 5.7.1
- **Kein Store, nur Weitergabe per Link an Bekannte** (Entscheidung 11.11.2026). Store-Anmeldungen entfallen.
- **Android-App wieder im Modus „online“:** lädt die Oberfläche von https://andisgreened.github.io/, Updates ohne neue APK. Gespeicherte Daten bleiben erhalten (gleiche Herkunft wie 5.7.0). Versionsnummer online = eingebaut + 1 (5.7.1 → 60507011), installiert sich über 5.7.0. APK-Bau nur noch bei Änderungen in `apk/`.
- **Nicht in Suchmaschinen:** `robots.txt` (alles gesperrt) und `noindex` in App- und Datenschutzseite; Quellcode-Link aus der App entfernt. Hinweis: Das Repository ist für GitHub Pages öffentlich; wer die Adresse kennt, kann die App öffnen.
- Bleibt bestehen: MIT-Lizenz, Datenschutzseite, neutrale Spotliste, Store-Texte in `fastlane/` (ungenutzt, für später).

## 5.7.0
- **Weg in freie App-Kataloge (kostenlos):** IzzyOnDroid (Android, F-Droid-kompatibel) und Murena App Lounge (PWA-Katalog). Google Play (25 $) und Apple vorerst nicht.
- **MIT-Lizenz** (`LICENSE`), Quellcode- und Datenschutz-Link in „Hinweise & Datenquellen“, neue Seite `datenschutz.html` (keine Konten, keine Werbung, kein Tracking).
- **Android-App enthält die Oberfläche jetzt selbst** (Modus „eingebaut“, Vorgabe von IzzyOnDroid: keine reine Webseiten-Hülle). Gleicher Hostname wie die Web-Adresse, daher bleiben gespeicherte Spots und Einstellungen beim Wechsel erhalten. Folge: Änderungen an der Oberfläche brauchen jetzt eine neue APK. Das passiert automatisch: Jede neue `APP_VERSION` erzeugt ein Release `v<Version>` mit `ANDIsGREENed-<Version>.apk` (für IzzyOnDroid) und aktualisiert `apk-latest`. Versionsnummer der APK: 60000000 + Version (5.7.0 → 60507000).
- APK ohne verschlüsselte Google-Abhängigkeitsdaten im Signaturblock (IzzyOnDroid-Vorgabe).
- **Spotliste neutral:** Hinweis „anhand der Daily-Dose-Spotcharakter-Angabe geprüft“ entfernt („Richtungen geprüft/vorläufig“), Link heißt „Spotguide ↗“. Alle Spots, Richtungen, Links und Angaben bleiben erhalten.
- **Store-Texte und Bilder** unter `fastlane/metadata/android/` (Deutsch, Englisch): Titel, Kurz- und Langbeschreibung, Icon, Grafik 1024×500, Änderungstext. Bildschirmfotos fehlen noch.

## 5.6.2
- Kopfzeile: Logo ohne weißen Hintergrund (transparent, `icons/logo.png`).
- Tag-Anzeige („Heute · Mi 11.11.“) immer einzeilig, Schrift passt sich der Breite an.

## 5.6.1
- **Neues Icon (Variante B):** SurfsApp-Logo umgefärbt, Segel grün, Board orange, Welle türkis wie bei der SurfsApp. Weißer Hintergrund mit Rand, damit Android nichts abschneidet und das Logo nicht zu groß wirkt. Gilt für Web-App (Startbildschirm, Kopfzeile, Maskable) und Android-App (Symbol rund/eckig/adaptiv, Startbild). Android-App wird neu gebaut (Version 5.6.1).
- Statuszeile: leeres „Tageslicht“ wird ausgeblendet.

## 5.6.0
- **Kopfzeile kompakt:** App-Symbol statt 🌊, Name einzeilig und kleiner (auf dem Handy brach „ANDIsGREENed 🌊“ in zwei Zeilen um).
- **Texte:** „Uhrzeit“ ohne Zusatz; „Zwischenspeicher“ heißt jetzt „Speicher“ (Knopf „Neu laden (Speicher leeren)“, Status „aus Speicher“).
- **Datenstand eingeklappt:** Sichtbar ist nur „▸ Datenstand hh:mm“. Gibt es Warnungen (⚠), stehen sie gelb direkt dahinter. Antippen zeigt Modellläufe, Tageslicht usw.
- **Warnungen konkret statt „Zusatzquellen teils nicht verfügbar“:** z. B. „⚠ Google ohne Daten für 69 Spots (HTTP 403: …)“ mit der Fehlermeldung von Google. Ohne Google-Schlüssel erscheint Google gar nicht mehr in der Statuszeile.
- Getestet im Browser (Handy-Ansicht, simulierte Daten und simulierter Google-Fehler 403): keine Skriptfehler, Kopfzeile einzeilig, Ein-/Ausklappen funktioniert.

## 5.5.0
- **Prüfung von 5.4.0** (Befunde, Grundlage dieser Version): Update-Hinweis beim Start der geschlossenen App nur in etwa der Hälfte der Fälle (8 von 16); Updates kamen nur bei geänderter `sw.js` an; APK-Hülle: Windfinder-Knopf, „Meinen Standort verwenden“ und „Als Datei speichern“ ohne Funktion, Standard-Symbol von Capacitor, Debug-Signatur.
- **Update-Hinweis zuverlässig:** Die Seite fragt den Service Worker, welche Version er zwischengespeichert hat. Bei jedem Start wird `index.html` im Hintergrund neu geladen. Getestet: offene App, Kaltstart nur mit neuer `index.html` (6/6) und Kaltstart mit neuem Service Worker (12/12), jeweils Hinweis und danach neue Version; kein Fehlalarm ohne Update.
- **Updates ohne `sw.js`:** Eine neue `index.html` genügt. Der Hinweis erscheint, wenn sich `APP_VERSION` ändert.
- **Härtung Service Worker:** WLAN-Anmeldeseiten (Hotel, Bahn) überschreiben die gespeicherte App nicht mehr (getestet); fehlgeschlagene Installation lässt die alte Version aktiv; Maskable-Icon wird mitgespeichert; nur der eigene Zwischenspeicher wird verwendet.
- **Android-App neu (Capacitor 8.5, Android 16 / API 36, Play-Store-tauglich):** eigenes Plugin für Windfinder-App (intent-Links), „Als Datei speichern“ (Speicherort wählbar) und „Teilen“; Standortberechtigung; ANDIsGREENed-Symbol und dunkles Startbild; Seite „Keine Internetverbindung“ mit automatischem Neustart; Versionsanzeige mit Build-Nummer; feste Signatur über GitHub-Secrets (Updates installieren sich über die alte Version); zusätzlich AAB für den Play Store; Modus „eingebaut“ (Oberfläche in der App) für App-Stores.
- **Neu in der Web-App:** Knopf „Teilen (z. B. per Messenger)“ für Spotlisten (Datei, sonst Text); genauere Standort-Fehlermeldungen (verweigert / kein Signal / App-Einstellungen); Favicon, iPhone-Startbildschirm-Titel.
- **Verteilung:** GitHub-Konto `andisgreened`, Repository `andisgreened.github.io`, App unter https://andisgreened.github.io/ (ohne Unterordner).
- **Live seit 10.11.2026:** https://andisgreened.github.io/ (GitHub-Konto `AndiSGreenED`). Live-Test mit echten Daten: 10 passende Spots in 5,5 s, alle Modellläufe erkannt (ICON, ICON-D2, GFS, ECMWF, DMI), Service Worker aktiv.
- **APK gebaut** (GitHub Actions, erster Lauf erfolgreich, Build 50500001): fest signiert mit dem eigenen Schlüssel (Zertifikat im Signaturblock geprüft), Standortberechtigungen, Plugin `AndisNative` enthalten, Adresse https://andisgreened.github.io/ und Offline-Seite korrekt eingetragen. Download: Releases → `apk-latest` (`ANDIsGREENed.apk`, zusätzlich `ANDIsGREENed.aab`). Noch nicht auf einem echten Handy getestet.
- Getestet im Browser (Chromium, Handy-Ansicht, simulierte Wetterdaten): Start, 31 Karten, Installierbarkeit, Offline-Start, Updates, Datenerhalt, App-Modus mit nachgebildeten nativen Funktionen. Nicht lokal testbar: APK-Bau (läuft auf GitHub) und echtes Android-Gerät.

## 5.4.0
- **Verteilung an Freunde ohne Anmeldung:** Verteilpaket mit Hosting-Ordner `docs/` (GitHub Pages: ein Konto nur für den Betreiber, die Freunde brauchen keins), APK-Hülle `apk/` und GitHub-Workflow, der den APK baut und als Download (Release `apk-latest`) bereitstellt. Die APK-App lädt ihre Oberfläche von der gehosteten Seite, Updates kommen dadurch automatisch.
- **Updates:** Der Service Worker erkennt eine neue Version (Versionsnummer in `sw.js`), lädt sie im Hintergrund und zeigt „Neue Version verfügbar – tippen zum Neuladen“. Einstellungen, eigene Spots, Webcams, Wellensterne und Modellwahl bleiben erhalten. Zukünftige Updates kommen als `ANDIsGREENed_Update_x.y.z.zip` (Dateien in `docs/` ersetzen).
- **Versionsanzeige** unter „Hinweise & Datenquellen“ („Version 5.4.0 · als App installiert“).
- Getestet im Browser: Installation, Offline-Start, Update von 5.4.0 auf 5.4.1 mit Hinweis und erhaltenen Einstellungen. Nicht getestet: GitHub-Einrichtung, APK-Bau, Geräte der Freunde.
- Die Einzeldateien für PWA und APK-Bauset aus 5.3.0 sind im Verteilpaket aufgegangen.

## 5.3.0
- **Modellauswahl je Spot (Dev-Modus):** Die Modell-Schalter auf der Karte wirken jetzt nur noch für den jeweiligen Spot (vorher für alle Spots). Mindestens ein Modell muss aktiv bleiben. Weicht die Wahl von der Standardauswahl ab, erscheint auf der Karte „↺ Standardmodelle“. Die globale Standardauswahl (Einstellungen) bleibt bestehen und gilt für alle Spots ohne eigene Wahl. Die Sortierung berücksichtigt die Modellwahl je Spot.
- **Export/Import:** Die Modellwahl je Spot (`models`) ist im Export enthalten und wird beim Import (mit Häkchen „Vorhandene Spots aktualisieren“) übernommen, auch für neu angelegte Spots. Rückmeldung z. B. „Modellwahl für 1 Spot übernommen“.
- **Wellenstern im Dev-Modus einem Spot hinzufügen:** Neuer Bereich „Wellenstern einem Spot hinzufügen“: Spot wählen, Bezeichnung (Standard „Beste Welle“), Himmelsrichtung wählen (setzt Von/Bis automatisch ±11,25°) oder Von-/Bis-Grad von Hand eintragen, speichern oder entfernen. Die Karte zeigt danach „★ Beste Welle · <Richtung>“, wenn eine Stunde passt. Gilt für Standard- und eigene Spots, bleibt nach Neuladen erhalten und ist im Export/Import enthalten.
- Installierbare App (PWA) und APK-Bauset auf 5.3.0 aktualisiert.

## 5.2.0
- **Export/Import erweitert (Format 2):** Zusätzlich zu Name, Region, Koordinaten, Richtungen, Hauptrichtung, Windfinder-/Daily-Dose-Link und Webcam jetzt auch **Wellenstern** (Richtungsbereich „Beste Welle“), **Typ** und die **aktive Modellauswahl** (ICON, GFS, ECMWF, … als Gesamteinstellung). Beim Import mit Häkchen „Vorhandene Spots aktualisieren“ werden sie übernommen, bei Standard-Spots als gespeicherte Änderung (bleibt nach Neuladen), bei neuen Spots direkt. Ungültige Wellensterne werden ignoriert. Ältere Exporte (Format 1) bleiben importierbar.
- Hinweis: Eine Modellauswahl je einzelnem Spot gibt es in der App nicht, die Auswahl gilt gesamt. Als „spezielle Modelle je Spot“ wurden daher Wellenstern und Typ behandelt.
- **Auslieferung:** installierbare App (PWA, mit Service Worker, Icons, Offline-Oberfläche) und APK-Bauset (Capacitor + GitHub-Workflow). Ein fertiger APK konnte nicht kompiliert werden (kein Android-SDK, kein Netzwerk in der Entwicklungsumgebung).

## 5.1.0 (Basis: hochgeladene 5.0.4)
- **Webcam-Anbindung ersetzt:** Der alte Link `windy.com/webcams/<Breite>/<Länge>` war ungültig. Windy-Webcam-Seiten werden über eine Kamera-ID angesprochen, nicht über Koordinaten. Das Webcam-Symbol auf der Karte führt jetzt zu einem eigenen Webcam-Link des Spots, sonst zu einer Google-Suche „<Spot> <Region> Webcam live“ (ergibt nie einen toten Link).
- **Eigene Webcam je Spot (Dev-Modus):** Im Bereich „Eigene Spots“ gibt es „Webcam-Link einem Spot zuordnen“ (Spot aus der Liste wählen, https-Link eintragen, speichern oder entfernen). Spots mit eigenem Link zeigen das Symbol grün. Nur https-Links werden akzeptiert.
- Webcam-Links sind in Export/Import (Feld `cam`) enthalten und bleiben nach Neuladen erhalten.
- Hinweis: Die Versionen 4.x bis 5.0.4 wurden nicht von mir erstellt und hier nicht im Einzelnen dokumentiert.

## 3.6.3
- **Alle Spots zugelassen:** Die Schutzregel aus 3.6.2 ist entfernt. Auch Spots mit nicht unabhängig geprüften Richtungen (und eigene Spots) erscheinen bei aktivem Richtungsfilter, sofern ihre eingetragene Richtung passt. Texte und Banner entsprechend angepasst („vorläufig, aber berücksichtigt“). Abweichungen werden vom Nutzer selbst korrigiert (Dev-Modus).
- Titel zeigt die richtige Version.
- Statuszeile meldet ausgefallene Modelle („⚠ Modelle fehlen: ECMWF“).
- Leerhinweis bei Totalausfall lautet „Keine Daten geladen …“ statt der Filter-Meldung.
- Modelllauf-Anzeige: Zeiten in der Zukunft (falsche Geräteuhr) werden ignoriert, Wartezeit auf 10 min begrenzt.
- Netzwerkfehler und Zeitüberschreitungen werden einmal nach 2 s wiederholt (429 weiter bis zu drei Versuche).
- Ortssuche: Bei genau einem Treffer wird der Standort direkt gesetzt.
- Nachtest im echten Browser plus unabhängige Zweitprüfung: 1.644 Karten, 0 harte Abweichungen (siehe Prüfbericht).

## 3.6.2 (Richtungen abgesichert, vom Nutzer geliefert)
- Schutzregel: Spots ohne geprüfte Richtungen werden bei aktivem Richtungsfilter ausgeschlossen (nie eine Empfehlung auf Basis unbekannter Richtungen). Nur 5 Spots gelten als geprüft (Altenteil, Bojendorf, Gold, Heiligenhafen, Grömitz), vorher 253.
- Hinweisbanner zur Richtungsprüfung, angepasste Texte auf der Karte („Richtungen nicht unabhängig geprüft“).
- **Prüfung durchgeführt** (Details: `ANDIsGREENed_3.6.2_Pruefbericht.md`): keine JS-Fehler, Tageslicht inkl. Zeitumstellung korrekt, Zwischenspeicher, Rate-Limit-Wiederholung, Export/Import in Ordnung.
- Befunde: eigene Spots erscheinen bei aktivem Richtungsfilter nie; Titel meldet noch „3.6.1“; ausgefallene Einzelmodelle werden nicht gemeldet; irreführender Leerhinweis bei Totalausfall; Modelllauf-Anzeige bei falscher Geräteuhr.

## 3.6.1
- **Rückmeldung sichtbar:** Die Meldung der Spot-Suche stand weit unten im Formular, deshalb wirkte es, als passiere nichts. Sie steht jetzt direkt unter dem Suchbutton, größer und farbig.
- **Link einfügen startet die Suche sofort:** Beim Einfügen eines Google-Maps-Links oder von Koordinaten läuft die Auswertung automatisch, ohne Button. Adressen werden weiter erst per Button gesucht.
- Kurzlink-Hinweis nennt drei konkrete Auswege.
- Befund zu Kurzlinks: Ob ein aufgelöster Link Koordinaten enthält, hängt vom Link ab. Beispiel „Strand Brodau“ enthält sie (54.10256, 10.89990), eine Straßenadresse nicht. Automatisches Auflösen im Browser ist weiterhin nicht möglich.

## 3.6.0
- **Eigene Spots: eigenes Suchfeld für Adresse, Ort, Google-Maps-Link oder Koordinaten** (vorher nur im Namensfeld versteckt). Darunter ein großer Button „Suchen und Koordinaten eintragen“; auch die Enter-Taste startet die Suche.
- **Treffer zur Auswahl:** OpenStreetMap (Straßen, Adressen) und Open-Meteo (Orte) werden parallel abgefragt, doppelte Treffer zusammengefasst, bis zu sechs Treffer zum Antippen. Bei genau einem Treffer wird direkt übernommen. Region und, wenn leer, Name werden mitgefüllt.
- Fehler je Quelle werden angezeigt statt stillschweigend zu scheitern.
- Behoben: Das Link-Feld löste beim Verlassen von selbst aus und leerte sich, bevor der Button greifen konnte.
- Reihenfolge im Formular: Name, Region, Suche, Koordinaten, Richtungen.

## 3.5.0
- **Namenssuche mit Rückfall auf OpenStreetMap (Nominatim):** Findet die Open-Meteo-Ortssuche nichts (z. B. bei Straßen oder Adressen wie „Brodauer Str., Schashagen-Bliesdorf“), fragt „Koordinaten suchen“ OpenStreetMap ab. Ergebnis mit Hinweis, dass der Punkt bei Straßen einige hundert Meter abweichen kann.
- **Google-Kurzlinks (`maps.app.goo.gl/…`) bleiben technisch nicht auswertbar:** Der Browser darf sie nicht auflösen. Zusätzlich enthält die aufgelöste Seite oft keine Koordinaten, nur den Ortsnamen (am Beispiel eines Kurzlinks geprüft: Ergebnis war nur „Brodauer Str., Schashagen-Bliesdorf“). Die Hinweistexte erklären jetzt den Ausweg: Adresse ins Namensfeld oder Koordinaten per langem Tippen in Google Maps kopieren.

## 3.4.1
- **Button „Koordinaten suchen (Link oder Name)“:** Prüft zuerst das Feld für den Google-Maps-Link, dann ein im Namensfeld eingefügtes Link/Koordinaten, erst danach wird der Name gesucht. Gefundene Werte landen in den Feldern Breite, Länge und (wenn leer) Name.
- Windfinder-Weblinks im Feld „Windfinder-Name“ werden automatisch auf den Namen gekürzt (z. B. `…/forecast/kaegsdorf` → `kaegsdorf`).
- Hinweis, wenn nach dem Link noch der Name fehlt.

## 3.4.0
- **Google-Maps-Link wird unterstützt (neue Funktion):** Beim Anlegen eigener Spots (Dev-Modus) gibt es ein Feld „Google-Maps-Link oder Koordinaten einfügen“. Es füllt Breite und Länge und, wenn leer, den Namen aus dem Link.
- Dasselbe funktioniert im Feld „Ort suchen“ für den Standort: Link oder Koordinaten einfügen, der Standort wird sofort gesetzt.
- Erkannt werden `…/@lat,lon,15z`, `…/place/Name/@…!3d…!4d…` (genauer Ortspunkt), `?q=`, `?ll=`, `?query=`, `geo:` und reine Koordinaten.
- Grenze: Kurzlinks (`maps.app.goo.gl`, `goo.gl/maps`) lassen sich im Browser nicht auflösen. Dann die lange Adresse aus Google Maps kopieren oder lange auf den Punkt tippen und die Koordinaten übernehmen.

## 3.3.0
- **Gesamt-Export und -Import aller Spots (neue Funktion, Dev-Modus):** Unter *Hinweise & Datenquellen* → „Spots sichern und übertragen“. Export wahlweise „Alle Spots (inkl. deiner Änderungen)“ oder „Nur eigene Spots“, als Text oder als Datei (`ANDIsGREENed_Spots_<Datum>.json`). Import als Text oder per „Datei laden“.
- Enthalten sind Name, Region, Koordinaten, passende Richtungen, Hauptwindrichtung, Windfinder- und Daily-Dose-Link, Typ, Prüfstatus.
- **Zusammenführen statt Überschreiben:** Unbekannte Spots werden als eigene Spots angelegt. Bei vorhandenen Spots (Name als Schlüssel) werden mit dem Häkchen „Vorhandene Spots aktualisieren“ Richtungen, Hauptrichtung, Region, Koordinaten und Windfinder-Link übernommen. Änderungen an Standard-Spots werden getrennt gespeichert und bleiben erhalten. Rückmeldung z. B. „1 neu, 1 aktualisiert, 1 unverändert“.
- Grenze: Es gibt keinen automatischen Abgleich zwischen Geräten. Der Austausch läuft über Datei oder Text. Gelöschte Spots werden beim Import nicht entfernt.

## 3.2.0
- **Tageslicht selbst berechnet (Fehlerbehebung):** Sonnenauf- und -untergang werden aus Breite, Länge und Datum berechnet (Genauigkeit etwa ±2 Minuten) und gegen die tatsächliche Uhrzeit jeder Stunde geprüft. Dadurch stimmt das Tageslichtfenster auch am Tag der Zeitumstellung (25.10.: 07:01–17:00 MEZ statt Sommerzeitwerte). Eine Stunde zählt ab 15 Minuten Tageslicht. Polartag und Polarnacht werden berücksichtigt.
- **Eigene Spots im Dev-Modus (neue Funktion):** Unter *Hinweise & Datenquellen* erscheint bei aktivem Dev-Kästchen der Bereich „Eigene Spots hinzufügen“: Name, Region, Koordinaten (optional per Namenssuche), passende Windrichtungen zum Antippen, Hauptwindrichtung, optionaler Windfinder-Name.
- Eigene Spots werden im Browser gespeichert, lassen sich einzeln löschen und über ein Textfeld exportieren bzw. importieren (JSON), z. B. zum Sichern oder für ein anderes Gerät.
- Eigene Spots erscheinen als „vorläufig“ (nicht von Daily Dose geprüft).

## 3.1.3
- **Windfinder-App (Android):** Intent ohne Browser-Rückfall. Startet die App nicht, bleibt ANDIsGREENed unverändert offen (vorher wurde der Tab durch die Webseite überschrieben).
- Neue Auswahl „Windfinder-App (Android)“ unter *Hinweise & Datenquellen*: Play-Store-Version, alte Pro-Version, Automatisch. Wahl wird gemerkt.

## 3.1.2
- Windfinder-Paketname auf die Play-Store-Version (`com.studioeleven.windfinder`) geändert, Link ohne neuen Tab.
- „Spot-Windrichtungen berücksichtigen“ und „Ort suchen“ nach *Hinweise & Datenquellen* verschoben (unter das Dev-Kästchen).
- Legende „Stündlich · wischen ↔ · grün = passt“ unter die Stundenanzeige verschoben.
- „ab Standort“ aus der Karte entfernt (nur noch z. B. „46 km“).

## 3.1.1
- „Stärkster passender Wind“ umbenannt in „Bester Wind“.
- Dev-Kästchen nach *Hinweise & Datenquellen* verschoben.
- Waagerechten Balken auf der Karte entfernt.
- Link „Web-Forecast“ entfernt.
- Android-Erkennung für den Windfinder-Button funktioniert jetzt auch bei „Desktop-Website“ im Browser.

## 3.1.0
- **Neu:** Ortssuche über die Open-Meteo-Geocoding-API als Ersatz für GPS (funktioniert bei lokal geöffneter Datei). Auswahl wird mit Ortsname gemerkt.
- Fehlermeldung beim GPS-Button verweist auf die Ortssuche.
- Hintergrund: Browser erlauben GPS nur auf HTTPS-Seiten, nicht bei lokal geöffneten Dateien.

## 3.0.8
- „Faktor ×2 bei Treffer“ nur noch im Dev-Modus sichtbar.

## 3.0.7
- Button „Bearbeiten“ (Hauptwindrichtung) nur noch im Dev-Modus sichtbar.

## 3.0.6
- Windfinder-App-Button: Android-Intent wiederhergestellt, öffnet in neuem Fenster, ANDIsGREENed bleibt offen.

## 3.0.5
- **Zwischenspeicher repariert:** Er wurde bei jedem Lauf geleert und arbeitete je Abruf-Adresse. Jetzt je Standort und Modell, 10 Minuten gültig.
- Button „Neu laden (Zwischenspeicher leeren)“.
- Statuszeile zeigt „aus Zwischenspeicher“ bzw. „frisch geladen“ und den **Datenstand** (Alter der ältesten verwendeten Daten).
- Grenze: Speicher nur im Arbeitsspeicher, nach Neuladen der Seite leer.

## 3.0.4
- Karte oben rechts: nur noch Ranking-Punkte („12,3 Pkt“) statt „X von y h“.
- Zeile „Ranking-Score … gewichtete Stunden“ in die Details verschoben, doppelte Angaben entfernt.
- Windfinder-Link als normaler Link (später in 3.0.6 wieder als Intent).

## 3.0.3
- **Modelllauf-Anzeige repariert:** alte Abfrage `/v1/model-runs` ersetzt durch `meta.json` je Modell (Adresse nicht belegt, mehrere übliche Varianten werden probiert).
- Abfrage läuft parallel zum Wetterabruf und blockiert nie; Fehlschläge werden 30 Minuten nicht wiederholt, Erfolge 5 Minuten gemerkt.
- Statuszeile zeigt Läufe („ICON 12Z · GFS 06Z …“), markiert frische (< 10 min) und überfällige Läufe.
- Statt Wartezeit jetzt Hinweis „in ca. x min erneut laden“.

## 3.0.2
- Mehrere Wettermodelle (ICON, GFS, ECMWF) plus Zusatzquellen (ICON-D2, DMI-Harmonie, DWD/Bright Sky), Wellen über Open-Meteo Marine.
- Diagnose „Verbindungen prüfen“ mit Messzeiten.
- Ranking mit Wind-, Wellen- und Richtungsfaktor, Hauptwindrichtung ×2 bei mindestens 3 zusammenhängenden Stunden im selben Modell.

## 3.0.1
- Aktualität: Modelllauf ermitteln und Verteilungszeit von 10 Minuten berücksichtigen; Metadatenabfragen parallel mit Zeitlimit.
- Befund: Alle fünf Modelllaufprüfungen schlugen fehl (behoben in 3.0.3).

## 3.0.0
- API-Optimierung nach HTTP-429-Fehlern bei Open-Meteo: Anfragen bündeln, Daten zwischenspeichern, bei Rate-Limit mit Wartezeit erneut versuchen, verfügbare Modelle bei Teilausfällen erhalten.

---

## Vorgeschichte (vor 3.0.0, ohne Versionsnummer)
- Erste Datei gesichtet und geprüft: Wellendaten optional gemacht (Bewertung nur nach Wind, wenn keine Wellendaten), Zeitfenster statt Einzelstunde, Datum auf 8 Vorhersagetage begrenzt.
- Periode, Böen und Uhrzeitfilter entfernt, Bewertung nur bei Tageslicht (Sonnenauf-/untergang von Open-Meteo).
- Netzwerkfehler behoben: Abrufe gebündelt, `AbortSignal` entfernt (in eingebetteten Ansichten nicht übertragbar), Timeout per `Promise.race`.
- Spotliste erweitert: 85 Orte (Ostsee, Nordsee, Binnenseen, Dänemark) als Zusammenfassung der Daily-Dose-Liste mit geschätzten Koordinaten.
- Später eigene Spotliste mit 475 Einträgen geprüft: englische Richtungskürzel (E, NE, SE …) auf deutsche vereinheitlicht, Abruf in Blöcken zu 40, Zeitzone pro Spot, Entfernungsauswahl „Alle Spots“ korrigiert.
- Standard-Umkreis 100 km, Standort-Button und Ortseingabe, Stundenleiste und Diagnosezeile auf der Karte, Richtungsfilter abschaltbar.

---

## Offene Punkte
1. ~~„Passend“ = irgendein Modell reicht~~ – erledigt in 5.11.0 (mittleres Modell).
2. **Richtungslisten der Spots** (z. B. Kägsdorf nur SW, WSW, W): nicht verifiziert, bei Stammspots gegen Erfahrung prüfen.
3. **Windfinder-App im Opera-Browser (Android):** Übergabe per Intent noch nicht bestätigt; Test mit anderer App-Variante bzw. Chrome steht aus.
4. **Metadaten-Adresse (`meta.json`)** für Modelläufe nicht belegt, Funktion bei Fehlschlag nur eingeschränkt.

## Hinweis zur Prüfung
Geprüft wurden jeweils Syntax und Logik, teils mit simulierten Wetterdaten. Live-Abrufe gegen Open-Meteo, Windfinder-Übergabe und Standortfunktionen konnten im Entwicklungsumfeld nicht getestet werden.
