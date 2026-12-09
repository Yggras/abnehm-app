import { levelContent } from './define.ts';

// Level-Freischaltungen der Rolle Natur (Spezifikation 4, Abschnitte 4 und 5): je Level ab 2 ein Bauplan der
// Herkunft `level`. Level 2–20 kommen aus #217, 21–40 und 41–60 aus den Schwester-Tickets #218 und #219.
// Motive und Namen sind Designwerte aus #217, nicht belegt: Beete, Sträucher und Bäume, die auf ein Feld passen
// und mit dem Level größer werden, dazu zwei Behausungen für Insekten. Sie wiederholen keinen vorhandenen
// Bauplan beider Rollen. Die Grafiken zeichnet die App (`apps/mobile/src/island/art-levels-natur.ts`).

export const naturLevels = levelContent('natur', [
  [2, 'tulpenbeet', 'Tulpenbeet'],
  [3, 'buchskugel', 'Buchskugel'],
  [4, 'kraeuterbeet', 'Kräuterbeet'],
  [5, 'farn', 'Farn'],
  [6, 'erdbeerbeet', 'Erdbeerbeet'],
  [7, 'rosenbusch', 'Rosenbusch'],
  [8, 'gemuesebeet', 'Gemüsebeet'],
  [9, 'insektenhotel', 'Insektenhotel'],
  [10, 'hortensie', 'Hortensie'],
  [11, 'bachlauf', 'Bachlauf'],
  [12, 'bienenkorb', 'Bienenkorb'],
  [13, 'birke', 'Birke'],
  [14, 'bambus', 'Bambus'],
  [15, 'kirschbaum', 'Kirschbaum'],
  [16, 'palme', 'Palme'],
  [17, 'tanne', 'Tanne'],
  [18, 'trauerweide', 'Trauerweide'],
  [19, 'kastanie', 'Kastanie'],
  [20, 'eiche', 'Eiche'],
]);
