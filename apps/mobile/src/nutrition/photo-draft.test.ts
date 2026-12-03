/** @jest-environment node */
import { EntityId, Instant } from '@abnehm/contracts/base';
import type { NutritionSnapshot, PhotoAnalysisResult } from '@abnehm/contracts/nutrition';

import {
  addComponent,
  changeAmount,
  componentTotals,
  confirmationComponents,
  draftTotals,
  isPhotoDraftExpired,
  photoDraftOf,
  removeComponent,
  renameComponent,
  replaceComponent,
  type PhotoDraft,
} from './photo-draft';

// Der Fotoentwurf als reines Modell (Spezifikation 2, Abschnitt 8; #163): Bestandteile aus der Analyse,
// Umbenennen, Menge ändern (KI-Nährwerte skalieren linear), Löschen, Ergänzen und Ersetzen durch ein
// Suchergebnis, das die geschätzte Menge übernimmt, sofern die Einheit passt. Die Summen rechnet es aus
// denselben Regeln wie jeden Eintrag.

const analysis: PhotoAnalysisResult = {
  draftId: EntityId.parse('5c7e9a1b-3d5f-4a7c-9e1b-5d7f9a1c3e03'),
  expiresAt: Instant.parse('2026-10-15T10:24:00.000Z'),
  components: [
    { name: 'Bratkartoffeln', baseUnit: 'g', baseAmount: 180_000, milliKcal: 270_000, proteinMg: 4_000, carbsMg: 32_000, fatMg: 13_000 },
    { name: 'Spiegelei', baseUnit: 'g', baseAmount: 60_000, milliKcal: 110_000, proteinMg: 7_500, carbsMg: 400, fatMg: 8_800 },
    { name: 'Apfelschorle', baseUnit: 'ml', baseAmount: 330, milliKcal: 82_500, proteinMg: 0, carbsMg: 19_800, fatMg: 0 },
  ],
};

/** Ein BLS-Treffer je 100 g mit einer Stück-Umrechnung. */
const friedEgg: NutritionSnapshot = {
  name: 'Hühnerei gebraten',
  baseUnit: 'g',
  referenceAmount: 100_000,
  milliKcal: 196_000,
  proteinMg: 13_600,
  carbsMg: 700,
  fatMg: 15_300,
  portions: [{ unit: 'stueck', baseAmount: 55_000, label: null }],
  source: 'bls',
  attribution: 'Bundeslebensmittelschlüssel (BLS) 4.0',
};
const eggRef = { type: 'bls', key: 'E111200' } as const;

/** Ein Getränk je 100 ml. */
const juice: NutritionSnapshot = {
  name: 'Orangensaft',
  baseUnit: 'ml',
  referenceAmount: 100,
  milliKcal: 43_000,
  proteinMg: 700,
  carbsMg: 8_800,
  fatMg: 200,
  portions: [],
  source: 'bls',
  attribution: 'Bundeslebensmittelschlüssel (BLS) 4.0',
};
const juiceRef = { type: 'bls', key: 'F610100' } as const;

const names = (draft: PhotoDraft) => draft.components.map(({ snapshot }) => snapshot.name);
const keyOf = (draft: PhotoDraft, name: string) => draft.components.find(({ snapshot }) => snapshot.name === name)!.key;

describe('Fotoentwurf (#163)', () => {
  it('übernimmt die Bestandteile der Analyse als KI-Schätzungen mit ihrer Menge in g bzw. ml', () => {
    const draft = photoDraftOf(analysis);
    expect(draft).toMatchObject({ draftId: analysis.draftId, expiresAt: analysis.expiresAt });
    expect(draft.components.map(({ foodRef, snapshot, displayUnit, displayAmountMilli }) => ({ foodRef, source: snapshot.source, displayUnit, displayAmountMilli }))).toEqual([
      { foodRef: null, source: 'ki', displayUnit: 'g', displayAmountMilli: 180_000 },
      { foodRef: null, source: 'ki', displayUnit: 'g', displayAmountMilli: 60_000 },
      { foodRef: null, source: 'ki', displayUnit: 'ml', displayAmountMilli: 330_000 },
    ]);
    expect(new Set(draft.components.map(({ key }) => key)).size).toBe(3);
    expect(draftTotals(draft)).toEqual({ milliKcal: 462_500, proteinMg: 11_500, carbsMg: 52_200, fatMg: 21_800 });
  });

  it('eine geänderte Menge skaliert die Nährwerte eines KI-Bestandteils linear, die Summe folgt sofort', () => {
    const draft = photoDraftOf(analysis);
    const changed = changeAmount(draft, keyOf(draft, 'Bratkartoffeln'), 'g', 270_000);
    expect(componentTotals(changed.components[0]!)).toEqual({ milliKcal: 405_000, proteinMg: 6_000, carbsMg: 48_000, fatMg: 19_500 });
    expect(draftTotals(changed).milliKcal).toBe(597_500);
  });

  it('umbenennen ändert nur den Namen, nicht die Werte', () => {
    const draft = photoDraftOf(analysis);
    const renamed = renameComponent(draft, keyOf(draft, 'Apfelschorle'), '  Apfelsaftschorle ');
    expect(names(renamed)).toEqual(['Bratkartoffeln', 'Spiegelei', 'Apfelsaftschorle']);
    expect(draftTotals(renamed)).toEqual(draftTotals(draft));
  });

  it('löschen nimmt den Bestandteil samt Werten heraus', () => {
    const draft = photoDraftOf(analysis);
    const removed = removeComponent(draft, keyOf(draft, 'Spiegelei'));
    expect(names(removed)).toEqual(['Bratkartoffeln', 'Apfelschorle']);
    expect(draftTotals(removed).milliKcal).toBe(352_500);
  });

  it('ersetzen übernimmt die geschätzte Menge, wenn die Einheit passt, und erhält Referenz und Snapshot', () => {
    const draft = photoDraftOf(analysis);
    const replaced = replaceComponent(draft, keyOf(draft, 'Spiegelei'), { ref: eggRef, snapshot: friedEgg }, { displayUnit: 'stueck', displayAmountMilli: 1_000 });
    expect(replaced.components[1]).toMatchObject({ key: keyOf(draft, 'Spiegelei'), foodRef: eggRef, snapshot: friedEgg, displayUnit: 'g', displayAmountMilli: 60_000 });
    expect(componentTotals(replaced.components[1]!).milliKcal).toBe(117_600);
  });

  it('ersetzen mit anderer Einheit nimmt die Vorbelegung des Suchergebnisses', () => {
    const draft = photoDraftOf(analysis);
    const replaced = replaceComponent(draft, keyOf(draft, 'Spiegelei'), { ref: juiceRef, snapshot: juice }, { displayUnit: 'ml', displayAmountMilli: 100_000 });
    expect(replaced.components[1]).toMatchObject({ foodRef: juiceRef, displayUnit: 'ml', displayAmountMilli: 100_000 });
  });

  it('die Menge eines ersetzten Bestandteils folgt dem neuen Snapshot, auch in Stück', () => {
    const draft = photoDraftOf(analysis);
    const replaced = replaceComponent(draft, keyOf(draft, 'Spiegelei'), { ref: eggRef, snapshot: friedEgg }, { displayUnit: 'g', displayAmountMilli: 100_000 });
    const twoEggs = changeAmount(replaced, keyOf(draft, 'Spiegelei'), 'stueck', 2_000);
    expect(componentTotals(twoEggs.components[1]!).milliKcal).toBe(215_600);
  });

  it('ergänzt einen Bestandteil aus der Suche am Ende, mit eigenem Schlüssel', () => {
    const draft = photoDraftOf(analysis);
    const added = addComponent(draft, { ref: juiceRef, snapshot: juice }, { displayUnit: 'ml', displayAmountMilli: 200_000 });
    expect(names(added)).toEqual(['Bratkartoffeln', 'Spiegelei', 'Apfelschorle', 'Orangensaft']);
    expect(new Set(added.components.map(({ key }) => key)).size).toBe(4);
    expect(draftTotals(added).milliKcal).toBe(548_500);
  });

  it('ab expiresAt nimmt der Server den Entwurf nicht mehr an', () => {
    const draft = photoDraftOf(analysis);
    expect(isPhotoDraftExpired(draft, Instant.parse('2026-10-15T10:23:59.999Z'))).toBe(false);
    expect(isPhotoDraftExpired(draft, Instant.parse('2026-10-15T10:24:00.000Z'))).toBe(true);
  });

  it('liefert die Bestandteile für „Mahlzeit hinzufügen“: KI ohne Referenz, Ersatz mit Referenz', () => {
    const draft = photoDraftOf(analysis);
    const replaced = replaceComponent(draft, keyOf(draft, 'Spiegelei'), { ref: eggRef, snapshot: friedEgg }, { displayUnit: 'g', displayAmountMilli: 100_000 });
    expect(confirmationComponents(replaced)).toEqual([
      { foodRef: null, snapshot: draft.components[0]!.snapshot, displayUnit: 'g', displayAmountMilli: 180_000 },
      { foodRef: eggRef, snapshot: friedEgg, displayUnit: 'g', displayAmountMilli: 60_000 },
      { foodRef: null, snapshot: draft.components[2]!.snapshot, displayUnit: 'ml', displayAmountMilli: 330_000 },
    ]);
  });
});
