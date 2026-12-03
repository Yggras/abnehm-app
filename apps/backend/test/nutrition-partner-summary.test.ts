import { describe, expect, it } from 'vitest';

import { nutritionPartnerSummaryProjector } from '../src/nutrition/partner-summary.ts';
import { partnerProjectorConformanceCases } from './support/partner-projector-conformance.ts';
import { testRecorders } from './support/partner-projectors.ts';

// Der Partner-Projector `ernaehrung` (#167; Spezifikation 2, Abschnitt 10; Spezifikation 0, Abschnitt 5).
// Das Konformitäts-Testkit aus #106 prüft Zählregeln, Keine-Daten-Regel und „keine zusätzlichen
// Partnerwerte“. Schreibwege, Tagesgrenze, Zeitzonenwechsel und Freigabe belegt
// `nutrition-partner-summary-app.test.ts` über die echte Hono-App.

describe('Konformitäts-Testkit mit dem Projector für Ernährung', () => {
  for (const { name, run } of partnerProjectorConformanceCases('ernaehrung', { projector: () => nutritionPartnerSummaryProjector(), record: testRecorders.ernaehrung })) {
    it(name, run);
  }
});

// Dass der Projector nur die Tabelle seines Bereichs liest, erzwingt `npm run lint` (Importgrenze in
// `eslint.config.js`, belegt in `test/lint-grenzen.test.ts`).
describe('Anmeldung', () => {
  it('gehört zum Bereich ernaehrung', () => {
    expect(nutritionPartnerSummaryProjector().area).toBe('ernaehrung');
  });
});
