import type { EntityId, Instant } from '@abnehm/contracts/base';
import {
  entryAmount,
  entryTotals,
  photoDraftSnapshot,
  type DisplayUnit,
  type EntryTotals,
  type FoodRef,
  type NutritionSnapshot,
  type PhotoAnalysisResult,
} from '@abnehm/contracts/nutrition';

import { baseDisplayMilli } from './amount-input';
import type { AmountPrefill } from './amount-prefill';
import type { PhotoMealComponent } from './meal-photos';

// Der Fotoentwurf in der App (Spezifikation 2, Abschnitt 8; #163): die Bestandteile einer Fotoanalyse, die
// die Person prüft und korrigiert, bevor sie „Mahlzeit hinzufügen“ tippt. Der Entwurf lebt nur im
// Bildschirm; gespeichert wird er erst als Mahlzeit über `Nutrition.confirmPhotoDraft`. Mengen und Summen
// folgen denselben Regeln wie jeder Eintrag (`entryAmount`, `entryTotals`): Ein KI-Bestandteil hat seine
// geschätzte Menge als Bezugsmenge, eine geänderte Menge skaliert seine Nährwerte deshalb linear.

/** Ein Bestandteil des Entwurfs; `key` bleibt beim Umbenennen, Ändern und Ersetzen gleich. */
export type DraftComponent = PhotoMealComponent & Readonly<{ key: string }>;

export type PhotoDraft = Readonly<{
  draftId: EntityId;
  /** Ab dann nimmt der Server den Entwurf nicht mehr an; die Mahlzeit entsteht dann ohne Foto. */
  expiresAt: Instant;
  components: readonly DraftComponent[];
  /** Nächster freier Schlüssel für einen ergänzten Bestandteil. */
  nextKey: number;
}>;

/** Ein Lebensmittel aus der Suche: Referenz und aktuelle Fassung. */
export type DraftChoice = Readonly<{ ref: FoodRef; snapshot: NutritionSnapshot }>;

/** Der Entwurf zu einer Fotoanalyse: jeder Bestandteil als KI-Schätzung mit der geschätzten Menge in g bzw. ml. */
export function photoDraftOf(result: PhotoAnalysisResult): PhotoDraft {
  return {
    draftId: result.draftId,
    expiresAt: result.expiresAt,
    components: result.components.map((component, index) => ({
      key: String(index),
      foodRef: null,
      snapshot: photoDraftSnapshot(component),
      displayUnit: component.baseUnit,
      displayAmountMilli: baseDisplayMilli(component.baseUnit, component.baseAmount),
    })),
    nextKey: result.components.length,
  };
}

function update(draft: PhotoDraft, key: string, change: (component: DraftComponent) => DraftComponent): PhotoDraft {
  return { ...draft, components: draft.components.map((component) => (component.key === key ? change(component) : component)) };
}

/**
 * Ob der Server den Entwurf zu diesem Zeitpunkt nicht mehr annimmt (`photo_draft_expired`): Die Mahlzeit entsteht
 * dann ohne Foto. Den Zeitpunkt liest der Aufrufer von der Uhr.
 */
export function isPhotoDraftExpired(draft: Pick<PhotoDraft, 'expiresAt'>, now: Instant): boolean {
  return Date.parse(now) >= Date.parse(draft.expiresAt);
}

/** Benennt einen Bestandteil um; Werte und Referenz bleiben. Den Namen prüft das Eingabefeld. */
export function renameComponent(draft: PhotoDraft, key: string, name: string): PhotoDraft {
  return update(draft, key, (component) => ({ ...component, snapshot: { ...component.snapshot, name: name.trim() } }));
}

/** Ändert Menge und Einheit eines Bestandteils; die Menge hat die Mengenansicht geprüft. */
export function changeAmount(draft: PhotoDraft, key: string, displayUnit: DisplayUnit, displayAmountMilli: number): PhotoDraft {
  return update(draft, key, (component) => ({ ...component, displayUnit, displayAmountMilli }));
}

export function removeComponent(draft: PhotoDraft, key: string): PhotoDraft {
  return { ...draft, components: draft.components.filter((component) => component.key !== key) };
}

/**
 * Ersetzt einen Bestandteil durch ein Suchergebnis: Referenz und Snapshot des Ergebnisses. Die bisherige Menge
 * bleibt, wenn die Basiseinheit passt (Spezifikation 2, Abschnitt 8); sonst gilt `prefill` des Ergebnisses.
 */
export function replaceComponent(draft: PhotoDraft, key: string, choice: DraftChoice, prefill: AmountPrefill): PhotoDraft {
  return update(draft, key, (component) => {
    const current = entryAmount(component.snapshot, component.displayUnit, component.displayAmountMilli);
    const kept =
      current.type === 'menge' && component.snapshot.baseUnit === choice.snapshot.baseUnit
        ? { displayUnit: choice.snapshot.baseUnit, displayAmountMilli: baseDisplayMilli(choice.snapshot.baseUnit, current.amount.baseAmount) }
        : prefill;
    return { key, foodRef: choice.ref, snapshot: choice.snapshot, ...kept };
  });
}

/** Ergänzt ein Suchergebnis mit der geprüften Menge als letzten Bestandteil. */
export function addComponent(draft: PhotoDraft, choice: DraftChoice, amount: AmountPrefill): PhotoDraft {
  const component: DraftComponent = { key: String(draft.nextKey), foodRef: choice.ref, snapshot: choice.snapshot, ...amount };
  return { ...draft, components: [...draft.components, component], nextKey: draft.nextKey + 1 };
}

const noTotals: EntryTotals = { milliKcal: 0, proteinMg: 0, carbsMg: 0, fatMg: 0 };

/** kcal und Makros eines Bestandteils; ohne gültige Menge 0 (die Mengenansicht lässt keine zu). */
export function componentTotals(component: DraftComponent): EntryTotals {
  const amount = entryAmount(component.snapshot, component.displayUnit, component.displayAmountMilli);
  return amount.type === 'menge' ? entryTotals(component.snapshot, amount.amount) : noTotals;
}

/** Gesamtsumme des Entwurfs: die Summen der Bestandteile, wie sie als Einträge gespeichert würden. */
export function draftTotals(draft: PhotoDraft): EntryTotals {
  return draft.components.map(componentTotals).reduce(
    (sum, totals) => ({
      milliKcal: sum.milliKcal + totals.milliKcal,
      proteinMg: sum.proteinMg + totals.proteinMg,
      carbsMg: sum.carbsMg + totals.carbsMg,
      fatMg: sum.fatMg + totals.fatMg,
    }),
    noTotals,
  );
}

/** Die Bestandteile für `Nutrition.confirmPhotoDraft`, in der Reihenfolge des Entwurfs. */
export function confirmationComponents(draft: PhotoDraft): PhotoMealComponent[] {
  return draft.components.map(({ foodRef, snapshot, displayUnit, displayAmountMilli }) => ({ foodRef, snapshot, displayUnit, displayAmountMilli }));
}
