import { and, countDistinct, eq, isNull } from 'drizzle-orm';

import { nutritionEntry } from '../db/schema/index.ts';
import type { PartnerSummaryProjector } from '../partner-projections/projector.ts';

// Partner-Zusammenfassung `ernaehrung` (#167; Spezifikation 2, Abschnitt 10; Spezifikation 0, Abschnitt 5).
// Gezählt werden die verschiedenen Mahlzeiten mit mindestens einem nicht gelöschten Ernährungseintrag am
// lokalen Tag des Zeitraums, also 0–4; Lebensmittel, Einträge, kcal und Makros gibt der Projector nicht
// heraus. Den Tag bestimmt das Fundament in der Zeitzone der Eigentümerin. Ein Eintrag behält den lokalen
// Tag seiner Erfassung, damit Reisen und Zeitzonenwechsel die Zuordnung nicht rückwirkend verschieben
// (Spezifikation 0, Abschnitt 8). Dieselbe Zählung liefert der `IntakeReader` der App
// (`apps/mobile/src/nutrition/entry-repository.ts`). Der Projector liest nur die Tabelle seines Bereichs;
// die Importgrenze dafür prüft `npm run lint`.

/** Der Projector des Bereichs `ernaehrung`; ohne Einträge 0 Mahlzeiten, nie „noch nichts zu zeigen“. */
export function nutritionPartnerSummaryProjector(): PartnerSummaryProjector<'ernaehrung'> {
  return {
    area: 'ernaehrung',
    async project(tx, { ownerPersonId, period }) {
      const [row] = await tx
        .select({ meals: countDistinct(nutritionEntry.meal) })
        .from(nutritionEntry)
        .where(and(eq(nutritionEntry.personId, ownerPersonId), eq(nutritionEntry.localDate, period.localDate), isNull(nutritionEntry.deletedAt)));
      return { recordedMealCategories: row?.meals ?? 0 };
    },
  };
}
