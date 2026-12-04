import { mealFavoriteNameMaxLength } from '@abnehm/contracts/nutrition';

import { nutritionTexts } from './texts';

// Eingaberegel für den Namen eines Mahlzeitenfavoriten (#159), gemeinsam für „Als Mahlzeitenfavorit speichern“ und
// „Umbenennen“. Die Grenze kommt aus dem Vertrag; das Modul prüft dieselbe noch einmal vor dem Schreiben.

/** Satz mit Lösungsweg für einen ungültigen Namen; `undefined`, wenn er passt. */
export function mealFavoriteNameProblem(name: string): string | undefined {
  const length = [...name.trim()].length;
  if (length === 0) return nutritionTexts.mealFavorites.nameEmpty;
  return length > mealFavoriteNameMaxLength ? nutritionTexts.mealFavorites.nameTooLong(mealFavoriteNameMaxLength) : undefined;
}
