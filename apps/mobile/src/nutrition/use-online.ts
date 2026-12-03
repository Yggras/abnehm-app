import { useEffect, useState } from 'react';

import type { Nutrition } from './nutrition';

/**
 * Ob das Gerät Internet hat, laut Ernährungsmodul; `null`, solange der Stand unbekannt ist. Protokoll-Fotos (#164) und
 * „Foto aufnehmen“ (#163) richten sich danach.
 */
export function useNutritionOnline(nutrition: Pick<Nutrition, 'observeOnline'>): boolean | null {
  const [online, setOnline] = useState<boolean | null>(null);
  useEffect(() => nutrition.observeOnline(setOnline), [nutrition]);
  return online;
}
