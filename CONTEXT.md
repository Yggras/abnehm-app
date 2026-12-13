# Abnehm-App

Gemeinsame Sprache für die fachlichen Konzepte der Abnehm-App.

## Konto und Person

**Konto**:
Die serverseitige Anmeldeidentität mit E-Mail, Passwort und Sitzungen. Ein Konto gehört genau einer Person, ist aber von deren Fachdaten getrennt.
_Avoid_: Nutzer, Profil

**Person**:
Der fachliche Akteur mit Anzeigename, Körperdaten, Zielen, Einträgen und Einstellungen.
_Avoid_: Konto, Nutzer

## Ziele und Onboarding

**Kalorienbudget**:
Die tägliche Kalorienmenge, die eine Person aufnehmen soll: Gesamtumsatz minus gewähltem Defizit, nie unter der Untergrenze.
_Avoid_: Kalorienziel, Kalorienlimit, Tagesbedarf

**Gesamtumsatz**:
Der geschätzte tägliche Energieverbrauch einer Person: Grundumsatz × Aktivitätsstufe.
_Avoid_: TDEE, Leistungsumsatz

**Aktivitätsstufe**:
Eine von drei Stufen der Alltagsaktivität, die den Grundumsatz zum Gesamtumsatz hochrechnet.
_Avoid_: PAL-Wert (nur intern), Aktivitätslevel

**Untergrenze**:
Der niedrigste zulässige Wert für das Kalorienbudget: 1200 kcal bzw. der Grundumsatz, je nachdem, was höher ist.
_Avoid_: Minimum, Mindestkalorien

**Tempo**:
Die gewählte Abnehmgeschwindigkeit, ausgedrückt als tägliches Defizit: „entspannt“ oder „zügiger“.
_Avoid_: Abnehmrate, Defizitstufe

**Haltemodus**:
Der Zustand ohne Defizit, in dem das berechnete Kalorienbudget dem Gesamtumsatz entspricht, nie unter der Untergrenze. Im gewählten Haltemodus kann die Person das Kalorienbudget von Hand anpassen, im erzwungenen nicht.
_Avoid_: Erhaltungsphase, Maintenance

**Zielgewicht**:
Das von einer Person selbst gesetzte Gewicht, das sie erreichen möchte.
_Avoid_: Wunschgewicht, Endgewicht

**Budgetvorschlag**:
Eine aus dem Gewichtstrend abgeleitete Anpassung des Kalorienbudgets, die erst nach Bestätigung gilt.
_Avoid_: Auto-Anpassung, Nachjustierung

**Zielversion**:
Eine ab einem lokalen Kalendertag geltende Fassung der persönlichen Ziele. Änderungen erzeugen eine neue Fassung, statt frühere Zielwerte zu überschreiben.
_Avoid_: Zielstand, Zieleinstellung

**Sicherheits-Check**:
Die Onboarding-Fragen, die bei einem Risiko (Schwangerschaft/Stillzeit, Essstörung, Untergewicht) den Haltemodus statt eines Defizits erzwingen.
_Avoid_: Gesundheitsfragebogen, Ausschlusskriterien

## Momo und Wochenplan

**Baustein**:
Eine Art von Tagesziel aus einem festen Katalog (Ernährung erfasst, Im Kalorienbudget, Wasserziel, Sporteinheit, Gewogen).
_Avoid_: Zieltyp, Aufgabe

**Tagesziel**:
Ein für einen lokalen Kalendertag festgeschriebener Baustein auf einem der drei Momo-Plätze einer Person. Es bewahrt die an diesem Tag geltenden Zielwerte; spätere Änderungen wirken nicht rückwirkend.
_Avoid_: Quest, Mission, Challenge

**Tageszielerfüllung**:
Das dauerhaft festgehaltene erstmalige Erfüllen eines Tagesziels. Spätere Korrekturen können den aktuellen Zielzustand ändern, nehmen aber weder Tageszielerfüllung noch daraus entstandene Belohnungen zurück.
_Avoid_: aktueller Zielzustand, Energiegutschrift

**Tagesbonus**:
Die zusätzliche Energie-Gutschrift, wenn an einem lokalen Kalendertag alle drei Tagesziele einer Person erfüllt sind; hängt eine Erfüllung vom Tagesende ab, folgt auch der Bonus erst dann.
_Avoid_: Streak-Bonus, Tagesprämie

**Wochenplan**:
Die persönliche Belegung der drei Momo-Plätze für jeden Wochentag. Änderungen gelten ab dem nächsten lokalen Kalendertag.
_Avoid_: Trainingsplan, Zeitplan

**Sporttag**:
Ein im Wochenplan markierter Wochentag, an dem der Baustein Sporteinheit gilt.
_Avoid_: Trainingstag

**Wiegetag**:
Ein im Wochenplan markierter Wochentag, an dem der Baustein Gewogen gilt.
_Avoid_: Messtag

## Momos Insel

**Momo**:
Das gemeinsame Wesen des Paars, ein Lagunenling; wartet ohne Kopplung als Laichkugel, schlüpft mit der Kopplung und wächst mit dem Level durch seine Entwicklungsformen. Momo zeigt Stimmungen, ist aber nie traurig, krank oder schwächer.
_Avoid_: Pet, Haustier, Avatar, Maskottchen

**Entwicklungsform**:
Eine der acht festen Gestalten von Momo, jeweils ab Level 1, 4, 8, 13, 19, 26, 34 und 43; jede neue Form ab Level 4 schaltet ein Gebiet frei. Ab Level 43 behält Momo seine Endform.
_Avoid_: Evolution, Stufe, Skin

**Momo-Accessoire**:
Ein rein kosmetisches Stück, das Momo am Kopf oder Hals trägt, höchstens eines je Stelle; kommt aus Momos Wunsch, gehört dem Paar gemeinsam und kann von jeder Person an- oder abgelegt werden.
_Avoid_: Item, Kleidung, Deko

**Schrank**:
Die Momo-Accessoires einer Insel, gezeigt im Momo-Sheet; dort legt jede Person Momo ein Stück an oder ab ([#206](https://github.com/Yggras/abnehm-app/issues/206)).
_Avoid_: Inventar, Garderobe, Lager

**Insel**:
Die gemeinsame Spielwelt des Paars, in der Momo lebt; entsteht beim Schlüpfen und wird beim Entkoppeln zusammen mit Momo archiviert.
_Avoid_: Welt, Garten, Spielfeld

**Energie**:
Die persönliche Spielwährung einer Person, die nur aus erfüllten Tageszielen und dem Tagesbonus entsteht, nie verfällt und nicht übertragbar ist.
_Avoid_: Punkte, Münzen, Coins

**Rolle**:
Die in der Rollenwahl festgelegte Zuständigkeit einer Person auf der Insel: Bauen (Häuser, Wege, Brücken) oder Natur (Pflanzen, Bäume, Tiere); tauschbar nur mit Zustimmung beider.
_Avoid_: Klasse, Beruf

**Rollenwahl**:
Der Vorschlag einer Person, welche Rolle sie und welche ihr Partner übernimmt, den der Partner annehmen oder ablehnen kann; mit der Annahme schlüpft Momo. Der Vorschlag hat keine Frist und lässt sich zurückziehen.
_Avoid_: Rollenzuweisung, Rollentausch

**Rollentausch**:
Der Antrag einer Person, nach dem Schlüpfen die Rollen beider zu tauschen, den der Partner annehmen oder ablehnen kann. Felder und Gebautes bleiben bei ihrer Person; für neue Bauten und Einzahlungen gilt die neue Rolle. Der Antrag lässt sich zurückziehen.
_Avoid_: Rollenwechsel, Rollenwahl

**Eigene Ecke**:
Der Inselbereich einer Person, den sie unabhängig von ihrer Rolle allein frei gestalten kann.
_Avoid_: Privatbereich, Inselhälfte

**Energiebuchung**:
Ein unveränderlicher Eintrag in der Energie-Buchungsliste einer Person: eine Gutschrift für ein Tagesziel bzw. den Tagesbonus oder eine Ausgabe für Bauen, Aufwerten oder Einzahlen; der Kontostand ist die Summe aller Buchungen. Eine Gutschrift bleibt bestehen, auch wenn das Tagesziel durch eine Korrektur wieder unerfüllt ist.
_Avoid_: Transaktion, Punktestand

**Tagesende-Gutschrift**:
Die Energie-Gutschrift für ein Tagesziel, das sich erst nach Ablauf des Kalendertags entscheiden lässt (Im Kalorienbudget), und für den Tagesbonus an solchen Tagen; alle übrigen Tagesziele werden sofort beim Erfüllen gutgeschrieben.
_Avoid_: Nachgutschrift, Abrechnung

**Lager**:
Der persönliche Vorrat einer Person an Inselobjekten, die gerade auf keinem Feld stehen, z. B. erhaltene Deko oder ein bei einem Sync-Konflikt verdrängtes Objekt; Platzieren aus dem Lager kostet keine Energie.
_Avoid_: Inventar, Rucksack

**Bauplan**:
Ein durch Levelaufstieg, Gebiet oder Insel-Ereignis freigeschaltetes Objekt, das mit Energie gebaut werden kann.
_Avoid_: Rezept, Item

**Feld**:
Ein Platz auf der Insel, auf dem genau ein gebautes Objekt steht; jede Person hat eine begrenzte Zahl, die mit jedem Gebiet wächst.
_Avoid_: Kachel, Tile, Slot

**Gebiet**:
Ein Inselbereich, den Momo mit einer neuen Entwicklungsform freischaltet; bringt neue Felder und Entdeckungs-Baupläne. Nach dem siebten Gebiet (Level 43) folgt ohne neue Entwicklungsform alle sechs Level ein weiteres.
_Avoid_: Zone, Region, Welt

**Aufwerten**:
Ein gebautes Objekt mit Energie auf die nächste Stufe heben (höchstens Stufe 3), ohne ein neues Feld zu belegen; zählt wie Bauen für den Levelbalken.
_Avoid_: Upgrade, Ausbauen

**Gemeinschaftsprojekt**:
Ein großes Inselprojekt mit je einem Bau- und einem Natur-Anteil, die jede Person mit eigener Energie ohne Frist füllt; fertig, wenn beide Anteile voll sind. Es gibt immer genau eines; die Projekte folgen einer festen Reihenfolge.
_Avoid_: Challenge, Gruppenquest

**Wahrzeichen**:
Das auf der Insel sichtbare Bauwerk eines fertigen Gemeinschaftsprojekts.
_Avoid_: Monument, Trophäe

**Ausbau**:
Ein Gemeinschaftsprojekt nach dem letzten Projekt der festen Reihenfolge: Es entsteht aus einer wiederverwendbaren Ausbau-Vorlage, vergrößert fertig ein vorhandenes Wahrzeichen sichtbar und braucht keinen eigenen Platz. Nicht zu verwechseln mit **Aufwerten**, das ein eigenes Objekt eine Stufe hebt. Im Code heißt die Ausbau-Vorlage `ProjectExpansion` (Katalogart `ausbauvorlage`).
_Avoid_: Erweiterung, Upgrade

**Gerüst**:
Was auf dem Bauplatz des aktiven Gemeinschaftsprojekts steht, bis es fertig ist; es wächst sichtbar mit der gemeinsamen Stufe.
_Avoid_: Baustelle, Fortschrittsbalken

**Gemeinschaftsplatz**:
Der gemeinsame Inselbereich, auf dem Gemeinschaftsprojekte entstehen und ihre Wahrzeichen stehen; dort baut keine Person einzeln.
_Avoid_: Marktplatz, Gemeinschaftsfeld

**Insel-Ereignis**:
Ein freiwilliges, nicht verfallendes Vorkommnis auf der Insel – Besucher mit Wunsch, Momos Wunsch, Inselwetter oder Entdeckung –, das Baupläne, Deko oder ein Momo-Accessoire bringt.
_Avoid_: Event, Quest, Mission, Fundstück

**Wunsch**:
Ein Insel-Ereignis, das erst belohnt wird, wenn ein bestimmtes Objekt gebaut oder etwas in die eigene Ecke gestellt wurde; gehört genau einer Person, die es allein erfüllen kann, und bleibt ohne Frist offen.
_Avoid_: Auftrag, Aufgabe

**Deko**:
Ein Inselobjekt aus einem Insel-Ereignis, das ohne Energie platziert wird und als einziges Inselobjekt an den Partner verschenkt werden kann.
_Avoid_: Item, Geschenk (für Deko an sich; ein Geschenk ist ein verschenktes Stück)

**Deko schenken**:
Die gemeinsame Aktion, mit der eine Person ein Stück Deko aus ihrem Lager dem Partner schenkt; Gebautes und Challenge-Deko lassen sich nicht verschenken. Bis der Partner annimmt oder ablehnt, ist das Stück vorgemerkt: Es bleibt im Lager der schenkenden Person und lässt sich nicht platzieren. Nimmt der Partner an, wechselt es in sein Lager; lehnt er ab oder wird das Geschenk zurückgezogen, ist es wieder frei.
_Avoid_: Tauschen, Übertragen

**Geschenk**:
Ein Stück Deko, das eine Person dem Partner über „Deko schenken“ schenkt: offen, solange der Partner nicht entschieden hat, danach im Lager der beschenkten Person als „Geschenk von ‹Name›“.
_Avoid_: Präsent, Gabe

**Jahreszeiten-Deko**:
Deko aus dem Inselwetter einer Jahreszeit; kommt jedes Jahr wieder, sodass Verpasstes nachgeholt werden kann.
_Avoid_: Saison-Item, Limited Edition

**Level**:
Momos gemeinsame Entwicklungsstufe; steigt, wenn beide Personen ihre Hälfte des Levelbalkens mit selbst verbauter Energie gefüllt haben, und schaltet Baupläne und Gebiete frei.
_Avoid_: XP, Erfahrungspunkte, Stufe

## Gemeinsame Challenges

**Gemeinsame Challenge**:
Ein freiwillig von beiden bestätigtes, zeitlich begrenztes und rein kooperatives Gesundheitsvorhaben des Paars. Es startet mit der Annahme, läuft höchstens sieben Tage und endet bei Zielerreichung sofort. Beiträge entstehen ausschließlich aus während der Laufzeit erfüllten persönlichen Tageszielen; es gibt weder Rangliste noch Gewinner oder Vergleich untereinander.
_Avoid_: Wettbewerb, Duell, Gemeinschaftsprojekt

**Challenge-Vorschlag**:
Die Einladung einer Person an ihren Partner, gemeinsam eine bestimmte Challenge-Vorlage zu starten. Sie benötigt die Zustimmung beider, verfällt nach 48 Stunden und ist auf höchstens einen offenen Vorschlag begrenzt.
_Avoid_: Zuweisung, Aufforderung

**Challenge-Vorlage**:
Eine vorgegebene, automatisch messbare Art gemeinsamer Challenge. Der V1-Katalog umfasst Gemeinsam dranbleiben, Ernährung im Blick, Gut getrunken und Aktive Woche.
_Avoid_: freie Challenge, eigene Challenge

**Challenge-Anteil**:
Die beim Start festgeschriebene Hälfte des Challenge-Ziels, die eine Person mit ihren eigenen Tageszielen erfüllt und die der Partner nicht übernehmen kann.
_Avoid_: Partnerquote, Einzelwertung

**Challenge-Deko**:
Ein zur Challenge-Vorlage passendes, rein kosmetisches Inselobjekt, das nach einem gemeinsamen Erfolg in das Insel-Inventar gelegt und bei Wiederholungen erneut verdient wird.
_Avoid_: Preis, Bonus, Spielvorteil

## Partner

**Partner**:
Die eine andere Person, mit der ein Konto gekoppelt ist und Momo teilt.
_Avoid_: Freund, Kontakt, Mitglied

**Kopplung**:
Die archivierungsfähige Verbindung genau zweier Personen, Voraussetzung dafür, dass Momo schlüpft. Jede der beiden Personen kann sie jederzeit allein beenden (Entkopplung), ohne Zustimmung des Partners. Nach einer Entkopplung reaktiviert eine erneute Kopplung derselben Personen ihre bisherige Insel; mit einer anderen Person entsteht eine neue Kopplung und Insel.
_Avoid_: Verknüpfung, Pairing, Freundschaft

**Gemeinsame Aktion**:
Ein Vorgang einer Person, der die Kopplung betrifft: Rollenwahl, Rollentausch oder Deko schenken, über die der Partner entscheidet, oder die Entkopplung, die ohne Zustimmung sofort wirkt.
_Avoid_: Anfrage (für die Entkopplung), Request

**Einladungscode**:
Ein kurzlebiger, einmal verwendbarer Code, mit dem eine Person eine Kopplung herstellt.
_Avoid_: Einladungslink, Partnercode

**Partnerfreigabe**:
Die Einstellung einer Person, ob ihr Partner für einen Gesundheitsbereich eine Zusammenfassung sehen darf. Mahlzeitenfotos werden davon unabhängig über die Fotofreigabe freigegeben.
_Avoid_: Berechtigung, Sichtbarkeit, Zugriffsstufe

**Fotofreigabe**:
Die Einstellung einer Person, ob ihr Partner ihre Mahlzeitenfotos des aktuellen Tages sehen darf, unabhängig von den Partnerfreigaben. Einzelne Mahlzeitenfotos lassen sich zusätzlich vom Teilen ausnehmen; sichtbar ist ein Foto nur, wenn beides es erlaubt.
_Avoid_: Fotoberechtigung, Fotosichtbarkeit, Bildfreigabe

**Zusammenfassung**:
Die für den Partner sichtbare verdichtete Darstellung eines Gesundheitsbereichs ohne einzelne Einträge; beim Gewicht umfasst sie nur Trend und Veränderung, nie den absoluten Wert.
_Avoid_: Detailansicht, Rohdaten

**Anfeuern**:
Die einzige Partner-Ermutigungsaktion: eine aus festen Kurzbotschaften gewählte Ermutigung an den Partner, die höchstens dreimal am Tag als Push ankommt und keine Energie bringt.
_Avoid_: Stupsen, Stupser, Nudge, Erinnern

## Benachrichtigungen

**Tages-Check-in**:
Eine von zwei täglichen, lokal geplanten Benachrichtigungen (Mittag und Abend), die alle gerade hinterherhinkenden Tracker bündelt und entfällt, wenn nichts offen ist.
_Avoid_: Reminder, Erinnerung, Push

## Ernährungserfassung

**Tagesprotokoll**:
Die nach Mahlzeiten gegliederte Übersicht aller Ernährungseinträge eines Kalendertags.
_Avoid_: Tagebuch, Tagesansicht

**Mahlzeit**:
Eine Kategorie des Tagesprotokolls: Frühstück, Mittagessen, Abendessen oder Snacks.
_Avoid_: Essenszeit, Mahlzeitenart

**Ernährungseintrag**:
Ein einer Mahlzeit zugeordnetes Lebensmittel oder Gericht mit erfasster Menge und Nährwerten.
_Avoid_: Kalorieneintrag, Essen

**Eigenes Lebensmittel**:
Ein vom Nutzer angelegter oder korrigierter Nährwertdatensatz, der unabhängig von den externen Quelldaten gespeichert wird.
_Avoid_: Benutzerprodukt, korrigiertes Produkt

**Herkunftsreferenz**:
Das BLS-Lebensmittel oder der Barcode, den ein eigenes Lebensmittel korrigiert; solange es besteht, überdeckt es diese Quelle in der Suche.
_Avoid_: Herkunft (bezeichnet die Quelle eines Wasser-, Sport- oder Gewichtseintrags)

**Fotoentwurf**:
Eine noch nicht bestätigte, kurzlebige KI-Schätzung, die eine fotografierte Mahlzeit in einzeln änderbare Bestandteile mit Mengen und Nährwerten zerlegt.
_Avoid_: KI-Eintrag, Fotoergebnis

**Mahlzeitenfoto**:
Das nach Bestätigung eines Fotoentwurfs aufbewahrte Bild. Es kann mehreren daraus erzeugten Ernährungseinträgen zugeordnet und unabhängig von ihnen gelöscht werden.
_Avoid_: Fotoentwurf, Ernährungseintrag

**Fotoablage**:
Der geschützte Speicher des Servers für die Bilder der Mahlzeitenfotos, je Foto als Vorschau und vergrößerte Fassung. Die Bilder sind nur über die angemeldete Schnittstelle abrufbar, nie auf dem Gerät gespeichert.
_Avoid_: Fotospeicher, Bildordner

**Verwaistes Mahlzeitenfoto**:
Ein nicht gelöschtes Mahlzeitenfoto, das mit keinem nicht gelöschten Ernährungseintrag mehr verknüpft ist. Bis zu 24 Stunden lang kann „Rückgängig“ es wieder verknüpfen, danach löscht der Server es.
_Avoid_: herrenloses Foto, Fotoleiche

**Lebensmittelfavorit**:
Ein als häufig verwendet markiertes einzelnes Lebensmittel. Er folgt Änderungen am referenzierten Lebensmittel, bleibt durch seine letzte bekannte Fassung aber auch ohne die Quelle nutzbar.
_Avoid_: Favorit, sofern dadurch eine Zusammenstellung gemeint sein könnte

**Mahlzeitenfavorit**:
Eine benannte, wiederverwendbare Zusammenstellung mehrerer Lebensmittel mit ihren üblichen Mengen. Seine Bestandteile folgen Änderungen an den referenzierten Lebensmitteln, bleiben durch ihre letzte bekannte Fassung aber auch ohne die Quellen nutzbar. Das Übernehmen erzeugt unabhängige Ernährungseinträge und verändert den Favoriten nicht.
_Avoid_: Rezept, Vorlage

## Wasser, Sport und Gewicht

**Herkunft**:
Die Quelle eines Wasser-, Sport- oder Gewichtseintrags: manuell, Apple Health oder Health Connect. Importierte Einträge sind in ihren Werten schreibgeschützt; korrigiert wird in der Quell-App.
_Avoid_: Quelle (für den Eintrag), Datenquelle

**Ausgeblendeter Eintrag**:
Ein importierter Eintrag, den die Person aus der App entfernt hat. Er zählt nicht mehr und wird beim nächsten Import nicht wieder angelegt.
_Avoid_: gelöschter Import

**Ersetzter Eintrag**:
Ein manueller Sporteintrag, der sich zu mindestens 50 % mit einem importierten Training überschneidet und deshalb nicht mehr zählt; er bleibt sichtbar und kann reaktiviert werden.
_Avoid_: Duplikat, zusammengeführter Eintrag

**Tagesgewicht**:
Die früheste Gewichtsmessung eines lokalen Kalendertags; Grundlage für Gewichtstrend, Verlauf und Budgetvorschlag. Weitere Messungen desselben Tags bleiben gespeichert.
_Avoid_: Tageswert (ohne Bezug), Durchschnittsgewicht

**Gewichtstrend**:
Das zeitgewichtet exponentiell geglättete Tagesgewicht (Glättungskonstante 0,9 je Tag); wird ab drei Tagesgewichten angezeigt und ist Grundlage der Wochenveränderung.
_Avoid_: Durchschnitt, Trendgewicht (nur als UI-Beschriftung)
