import { render, screen } from '@testing-library/react-native';

import { CalorieRing } from './CalorieRing';
import { color, size } from './tokens';

// Kalorienring des Design-Systems (research/design-system.md, Komponenten und Regeln): Zustände leer, Teil,
// erreicht und drüber. Über dem Budget bleibt der Ring voll, und ein zweiter Bogen in `neutral` zeigt den
// Überschuss, höchstens 30 % des Umfangs; nie Rot.

const radius = (size.ringSize - size.ringStroke) / 2;
const circumference = 2 * Math.PI * radius;
/** Farbe, wie `react-native-svg` sie an der Form ablegt: deckend als ARGB-Zahl. */
const stroke = (hex: string) => ({ type: 0, payload: parseInt(`FF${hex.slice(1)}`, 16) });
/** Länge des gezeichneten Bogens als Anteil am Umfang; `null`, wenn der Bogen fehlt. */
const arc = (testID: string) => {
  const element = screen.queryByTestId(testID, { includeHiddenElements: true });
  if (element === null) return null;
  const [length] = String(element.props.strokeDasharray).split(/[ ,]+/).map(Number);
  return Math.round((length! / circumference) * 100) / 100;
};

test('Teil: der Bogen in `self` zeigt den Anteil am Budget; Name und Wert der Ansage kommen vom Aufrufer', async () => {
  await render(<CalorieRing label="Kalorien heute" intakeKcal={605} budgetKcal={2420} valueText="605 von 2.420 kcal" />);

  expect(screen.getByRole('progressbar', { name: 'Kalorien heute' })).toHaveAccessibilityValue({ min: 0, max: 2420, now: 605, text: '605 von 2.420 kcal' });
  expect(arc('kalorienring-aufnahme')).toBe(0.25);
  expect(screen.getByTestId('kalorienring-aufnahme', { includeHiddenElements: true })).toHaveProp('stroke', stroke(color.trackerCalories));
  expect(arc('kalorienring-drueber')).toBeNull();
});

test('leer: nur die Spur, ohne Punkt einer leeren Kappe', async () => {
  await render(<CalorieRing label="Kalorien heute" intakeKcal={0} budgetKcal={1620} valueText="0 von 1.620 kcal" />);

  expect(arc('kalorienring-aufnahme')).toBeNull();
  expect(screen.getByTestId('kalorienring-spur', { includeHiddenElements: true })).toHaveProp('stroke', stroke(color.surfaceSunken));
});

test('erreicht: der Ring ist genau voll', async () => {
  await render(<CalorieRing label="Kalorien heute" intakeKcal={1620} budgetKcal={1620} valueText="1.620 von 1.620 kcal" />);

  expect(arc('kalorienring-aufnahme')).toBe(1);
  expect(arc('kalorienring-drueber')).toBeNull();
});

test('drüber: voller Ring und ein zweiter Bogen in `neutral`, nie Rot; der Wert bleibt beim Budget', async () => {
  await render(<CalorieRing label="Kalorien heute" intakeKcal={1782} budgetKcal={1620} valueText="1.782 von 1.620 kcal, 162 kcal drüber" />);

  expect(arc('kalorienring-aufnahme')).toBe(1);
  expect(arc('kalorienring-drueber')).toBe(0.1);
  expect(screen.getByTestId('kalorienring-drueber', { includeHiddenElements: true })).toHaveProp('stroke', stroke(color.neutral));
  expect(screen.getByRole('progressbar')).toHaveAccessibilityValue({ now: 1620, text: '1.782 von 1.620 kcal, 162 kcal drüber' });
});

test('drüber: der zweite Bogen endet bei 30 % des Umfangs', async () => {
  await render(<CalorieRing label="Kalorien heute" intakeKcal={3000} budgetKcal={1500} valueText="3.000 von 1.500 kcal, 1.500 kcal drüber" />);

  expect(arc('kalorienring-drueber')).toBe(0.3);
});
