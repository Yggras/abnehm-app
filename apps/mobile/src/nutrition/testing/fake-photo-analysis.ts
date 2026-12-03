import { EntityId, Instant } from '@abnehm/contracts/base';
import type { PhotoAnalysisResult } from '@abnehm/contracts/nutrition';

import type { CapturedPhoto, MealPhotoAnalysis, PhotoAnalysisOutcome } from '../photo-analysis';

// Fake der Fotoanalyse (#163) für Bildschirmtests: Ohne Vorgabe liefert jede Analyse denselben Entwurf wie
// der Fake des `MealVisionAnalyzer` auf dem Server (Bratkartoffeln, Spiegelei, Apfelschorle). `respond` legt
// die nächsten Ausgänge fest, `hold` hält die nächste Analyse bis zur Freigabe an, damit die Skelett-Ansicht
// prüfbar ist. `discarded` nennt jeden verworfenen Entwurf.

export const fakePhotoDraftId = EntityId.parse('5c7e9a1b-3d5f-4a7c-9e1b-5d7f9a1c3e03');

/** Die Schätzung von `erfolg` aus `apps/backend/dev/meal-vision/fake-analyzer.ts` in Vertragseinheiten. */
export const fakePhotoAnalysisResult: PhotoAnalysisResult = {
  draftId: fakePhotoDraftId,
  expiresAt: Instant.parse('2026-10-15T10:24:00.000Z'),
  components: [
    { name: 'Bratkartoffeln', baseUnit: 'g', baseAmount: 180_000, milliKcal: 270_000, proteinMg: 4_000, carbsMg: 32_000, fatMg: 13_000 },
    { name: 'Spiegelei', baseUnit: 'g', baseAmount: 60_000, milliKcal: 110_000, proteinMg: 7_500, carbsMg: 400, fatMg: 8_800 },
    { name: 'Apfelschorle', baseUnit: 'ml', baseAmount: 330, milliKcal: 82_500, proteinMg: 0, carbsMg: 19_800, fatMg: 0 },
  ],
};

export type FakePhotoAnalysis = MealPhotoAnalysis & {
  /** Jedes Foto, das analysiert werden sollte, in Reihenfolge. */
  readonly analyzed: readonly CapturedPhoto[];
  readonly discarded: readonly EntityId[];
  /** Die nächsten Ausgänge in Reihenfolge; danach wieder der Entwurf. */
  respond(...outcomes: PhotoAnalysisOutcome[]): void;
  /** Hält die nächste Analyse an; die zurückgegebene Funktion gibt sie frei. */
  hold(): () => void;
};

export function fakePhotoAnalysis(): FakePhotoAnalysis {
  const analyzed: CapturedPhoto[] = [];
  const discarded: EntityId[] = [];
  const queued: PhotoAnalysisOutcome[] = [];
  const held: Promise<void>[] = [];
  return {
    analyzed,
    discarded,
    respond: (...outcomes) => void queued.push(...outcomes),
    hold() {
      let release = () => {};
      held.push(new Promise<void>((resolve) => (release = resolve)));
      return () => release();
    },
    async analyze(photo) {
      analyzed.push(photo);
      const gate = held.shift();
      if (gate !== undefined) await gate;
      return queued.shift() ?? { type: 'ok', value: fakePhotoAnalysisResult };
    },
    async discard(draftId) {
      discarded.push(draftId);
    },
  };
}
