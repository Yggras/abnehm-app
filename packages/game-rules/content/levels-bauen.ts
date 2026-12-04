import { levelContent } from './define.ts';

// Level-Freischaltungen der Rolle Bauen (Spezifikation 4, Abschnitte 4 und 5): je Level ab 2 ein Bauplan der
// Herkunft `level`. Level 2–20 kommen aus #214, 21–40 und 41–60 aus den Schwester-Tickets #215 und #216.
// Motive und Namen sind Designwerte aus #214, nicht belegt: kleine Bauwerke aus Holz und Stein, die auf ein
// Feld passen und mit dem Level größer werden. Sie wiederholen keinen vorhandenen Bauplan und lassen
// Wahrzeichen wie den Leuchtturm den Gemeinschaftsprojekten (#209). Die Grafiken zeichnet die App
// (`apps/mobile/src/island/art-levels-bauen.ts`).

export const bauenLevels = levelContent('bauen', [
  [2, 'gartenzaun', 'Gartenzaun'],
  [3, 'kistenstapel', 'Kistenstapel'],
  [4, 'schubkarre', 'Schubkarre'],
  [5, 'regentonne', 'Regentonne'],
  [6, 'gartentisch', 'Gartentisch'],
  [7, 'haengematte', 'Hängematte'],
  [8, 'gartentor', 'Gartentor'],
  [9, 'wasserpumpe', 'Wasserpumpe'],
  [10, 'werkbank', 'Werkbank'],
  [11, 'geraeteschuppen', 'Geräteschuppen'],
  [12, 'litfasssaeule', 'Litfaßsäule'],
  [13, 'pavillon', 'Pavillon'],
  [14, 'sonnenuhr', 'Sonnenuhr'],
  [15, 'marktstand', 'Marktstand'],
  [16, 'backofen', 'Backofen'],
  [17, 'gewaechshaus', 'Gewächshaus'],
  [18, 'glockenstuhl', 'Glockenstuhl'],
  [19, 'baumhaus', 'Baumhaus'],
  [20, 'aussichtsturm', 'Aussichtsturm'],
]);
