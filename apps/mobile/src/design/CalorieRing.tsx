import { View } from 'react-native';
import Svg, { Circle } from 'react-native-svg';

import { color, size } from './tokens';

export type CalorieRingProps = {
  /** Name für Screenreader, etwa „Kalorien heute“. */
  label: string;
  /** Tagesaufnahme in kcal. */
  intakeKcal: number;
  /** Kalorienbudget in kcal; im Haltemodus der Gesamtumsatz. */
  budgetKcal: number;
  /** Aufnahme und Budget als deutscher Text, etwa „296 von 2.417 kcal“; über dem Budget mit „… kcal drüber“. */
  valueText: string;
};

/** Der zweite Bogen über dem Budget endet bei diesem Anteil des Umfangs (research/design-system.md, Annahme 4). */
const maxOverShare = 0.3;
const radius = (size.ringSize - size.ringStroke) / 2;
const circumference = 2 * Math.PI * radius;
const center = size.ringSize / 2;

/**
 * Kalorienring des Design-Systems „Lagune“ (research/design-system.md, Komponenten und Regeln): Der Bogen in
 * `tracker-calories` zeigt die Aufnahme als Anteil am Budget. Über dem Budget bleibt der Ring voll, und ein
 * zweiter Bogen in `neutral` zeigt den Überschuss, höchstens 30 % des Umfangs; nie Rot. Die große Zahl steht
 * beim Aufrufer neben dem Ring: Vierstellig passt sie in `number-xl` nicht in 108 dp Innendurchmesser, und mit
 * großer Schrift erst recht nicht (Impeccable-Kritik von #168). Für Screenreader ist der Ring eine
 * Fortschrittsanzeige mit Aufnahme und Budget.
 */
export function CalorieRing({ label, intakeKcal, budgetKcal, valueText }: CalorieRingProps) {
  const share = budgetKcal > 0 ? Math.min(Math.max(intakeKcal / budgetKcal, 0), 1) : 0;
  const overShare = budgetKcal > 0 ? Math.min(Math.max(intakeKcal - budgetKcal, 0) / budgetKcal, maxOverShare) : 0;
  return (
    <View
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={label}
      accessibilityValue={{ min: 0, max: budgetKcal, now: Math.min(Math.max(intakeKcal, 0), budgetKcal), text: valueText }}
    >
      <Svg width={size.ringSize} height={size.ringSize} viewBox={`0 0 ${size.ringSize} ${size.ringSize}`}>
        <Circle testID="kalorienring-spur" cx={center} cy={center} r={radius} fill="none" stroke={color.surfaceSunken} strokeWidth={size.ringStroke} />
        {share > 0 ? <Arc testID="kalorienring-aufnahme" share={share} stroke={color.trackerCalories} /> : null}
        {overShare > 0 ? <Arc testID="kalorienring-drueber" share={overShare} stroke={color.neutral} /> : null}
      </Svg>
    </View>
  );
}

/** Bogen ab 12 Uhr im Uhrzeigersinn; ein voller Bogen schließt ohne Kappe. */
function Arc({ testID, share, stroke }: { testID: string; share: number; stroke: string }) {
  return (
    <Circle
      testID={testID}
      cx={center}
      cy={center}
      r={radius}
      fill="none"
      stroke={stroke}
      strokeWidth={size.ringStroke}
      strokeDasharray={`${share * circumference} ${circumference}`}
      strokeLinecap={share < 1 ? 'round' : 'butt'}
      transform={`rotate(-90 ${center} ${center})`}
    />
  );
}
