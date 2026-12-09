# Impeccable-Kritik Fotoentwurf · #350

09.12.2026 · iPhone-SE-Simulator (3. Generation, iOS 27.0) und Android-Emulator `medium_phone` (1080 × 2400). **Keine physischen Geräte.** Die Bilder stammen aus dem Maestro-Ablauf `apps/mobile/e2e/ki-foto.yaml` gegen die E2E-Binaries (`scripts/e2e-run ios|android --ablauf ki-foto`; iOS-Artefakt `sha256:3e1f867f…` aus Commit `6603e3c`, Android-Artefakt `sha256:174dc0e0…` aus Commit `87a75cf`). Die Bestandteile des langen Entwurfs sind Platzhalter des Fakes (Verhalten `viele`), keine Nährwerte.

Method: design review only (detector not applicable, native platform)

Hauptaufgabe: **eine KI-Schätzung prüfen, korrigieren und als Mahlzeit hinzufügen.** Gesamt **33/40**, keine P0/P1. Vorher 31/40 ([PR #349](https://github.com/Yggras/abnehm-app/pull/349)).

## Bilder

| iPhone SE | Android-Emulator |
| --- | --- |
| ![iPhone SE: Entwurf mit 15 Bestandteilen, Summe und „Mahlzeit hinzufügen“ im Fußbereich](iphone-se-3-15-bestandteile.png) | ![Android: Entwurf mit 15 Bestandteilen, Summe und „Mahlzeit hinzufügen“ im Fußbereich](android-emulator-15-bestandteile.png) |
| ![iPhone SE: Bestandteil prüfen, Mengenfeld mit „g“, ohne Einheiten-Chip](iphone-se-3-bestandteil.png) | ![Android: Bestandteil prüfen, Mengenfeld mit „g“, ohne Einheiten-Chip](android-emulator-bestandteil.png) |

Weitere Bilder: [3 Bestandteile, oben](iphone-se-3-entwurf.png), [3 Bestandteile, unten](iphone-se-3-entwurf-unten.png), [15 Bestandteile, unten](iphone-se-3-15-bestandteile-unten.png), [nach Ändern und Ersetzen, iPhone SE](iphone-se-3-ersetzt.png) und [Android](android-emulator-ersetzt.png).

## Bewertung

| # | Heuristik | Wert | Wichtigster Befund |
|---|-----------|------|--------------------|
| 1 | Systemstatus | 3 | Die Summe im Fußbereich folgt jeder Korrektur sofort (463 → 529 kcal); das Skelett nennt keine Zeiterwartung |
| 2 | Passung zur realen Welt | 4 | g/ml und kcal wie auf dem Teller |
| 3 | Kontrolle und Freiheit | 3 | „Verwerfen“, „Fertig“, „Zurück zum Entwurf“ |
| 4 | Konsistenz | 4 | Chips nur, wo es eine Wahl gibt; fester Aktionsbereich wie in der Mengenansicht eines Eintrags |
| 5 | Fehlervermeidung | 3 | Menge und Name mit Lösungsweg geprüft |
| 6 | Wiedererkennen | 3 | Zeilen nennen Menge, kcal, „KI-Schätzung“ |
| 7 | Effizienz | 3 | Hauptaktion ohne Scrollen; jede Korrektur braucht weiter Sheet, Tippen, „Übernehmen“ |
| 8 | Minimalismus | 3 | „KI-Schätzung“ im Hinweis und in jeder Zeile |
| 9 | Fehlerbehebung | 4 | Jeder Fehler mit drei Wegen |
| 10 | Hilfe | 3 | Kamerahinweis „von oben, mit allem darauf“ |
| **Gesamt** | | **33/40** | gut |

## Was trägt

- **Summe und Hauptaktion sind ein fester Abschluss.** Auf dem iPhone SE stehen sie mit 3 wie mit 15 Bestandteilen im ersten Bild, auf Android über der Gestenleiste. Die Liste scrollt darüber, der Scrollbalken endet am Fußbereich. Die Person sieht beim Korrigieren jederzeit, was sie gleich hinzufügt.
- **Die Mengenansicht ist ruhiger.** Ohne den einzelnen „g“-Chip nennt nur das Mengenfeld die Einheit; das Auge geht von der Menge direkt zu den 270 kcal. Wo es eine Wahl gibt (Bircher-Müsli mit „1 Glas“), bleiben die Chips.
- **Der Fußbereich bleibt im Material der App:** Sand als Grund, eine Linie in `line` als Kante, der Primär-Button mit Sockelkante. Es entsteht keine fremde Leiste.

## Offene Befunde

- **[P3] Summe und Zeilenwerte liegen nah beieinander.** Die Summe steht in `numberM` (20 pt), die Zeilen-kcal halbfett in 16 pt (`bodyStrong` in `ListRow`). Die Summe ist dadurch nur wenig größer als ein einzelner Bestandteil. Mögliche Lösung: Summe in der `number-xl`-Familie kleiner gestaffelt oder Zeilenwerte in Normalgewicht. Ein Fall für `/impeccable typeset`.
- **[P3] Der Fußbereich schneidet „Bestandteil hinzufügen“ an** (iPhone SE, 3 Bestandteile, erstes Bild). Das zeigt, dass mehr kommt. Eine feine Kante, sobald Inhalt unter dem Fußbereich liegt (etwa `elevation-sheet`), würde die Ebene klarer trennen. Ein Fall für `/impeccable polish`.

Weiter offen aus #349, hier nicht im Umfang: **[P3]** Skelett ohne Form des Entwurfs und ohne Hinweis bei langer Analyse; **[P3]** „KI-Schätzung“ doppelt (Hinweis und jede Zeile).

## Nicht geprüft

Echte Geräte (iPhone SE, Galaxy A34), VoiceOver/TalkBack und Schriftfaktor 2,0 auf dem Gerät. Zugänglichkeit ist laut [#249](https://github.com/Yggras/abnehm-app/issues/249) kein V1-Abnahmekriterium; Bildschirmtests prüfen 48 dp und Schriftfaktor 2,0 trotzdem.

<sub style="color:#8a8a8a">AI-assisted</sub>
