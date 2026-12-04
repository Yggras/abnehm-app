import { entryAmount, entryTotals, type DisplayUnit, type EntryTotals, type NutritionSnapshot } from '@abnehm/contracts/nutrition';

// Summen geprüfter, noch nicht gespeicherter Mengen: Fotoentwurf (#163) und Prüfliste eines Mahlzeitenfavoriten
// (#159) zeigen kcal und Makros so, wie sie als Einträge gespeichert würden (`entryAmount`, `entryTotals`).

/** Ein Lebensmittel mit eingegebener Menge in Tausendsteln der Anzeigeeinheit. */
export type AmountOf = Readonly<{ snapshot: NutritionSnapshot; displayUnit: DisplayUnit; displayAmountMilli: number }>;

const noTotals: EntryTotals = { milliKcal: 0, proteinMg: 0, carbsMg: 0, fatMg: 0 };

/** kcal und Makros einer Menge; ohne gültige Menge 0 (die Mengenansicht lässt keine zu). */
export function amountTotals({ snapshot, displayUnit, displayAmountMilli }: AmountOf): EntryTotals {
  const amount = entryAmount(snapshot, displayUnit, displayAmountMilli);
  return amount.type === 'menge' ? entryTotals(snapshot, amount.amount) : noTotals;
}

/** Summe mehrerer Mengen, je Menge wie `amountTotals`. */
export function sumTotals(amounts: readonly AmountOf[]): EntryTotals {
  return amounts.map(amountTotals).reduce(
    (sum, totals) => ({
      milliKcal: sum.milliKcal + totals.milliKcal,
      proteinMg: sum.proteinMg + totals.proteinMg,
      carbsMg: sum.carbsMg + totals.carbsMg,
      fatMg: sum.fatMg + totals.fatMg,
    }),
    noTotals,
  );
}
