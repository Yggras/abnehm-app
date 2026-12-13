import { useEffect, useState } from 'react';

import { isTestArtifact } from '../test-artifact';
import { MissingTodayContributionError, type TodayRegistry, type TodaySlot, type TodayState } from './today-registry';

/**
 * Beobachtet einen Steckplatz von „Heute“: `null`, bis seine Quelle den ersten Zustand meldet. `retry` meldet
 * den Steckplatz neu an, sodass seine Quelle neu liest. Fehlt die Quelle, ist das im Release ein
 * Integrationsfehler (er wirft), in Test-Artefakten bleibt es bei `null` (docs/entwicklung.md › „Grenze für
 * E2E-Builds“). Genutzt von „Heute“ und von Bildschirmen, die einen Beitrag mitlesen, etwa der Feier
 * „Zielgewicht erreicht“ (#152).
 */
export function useTodayContribution<K extends TodaySlot>(registry: TodayRegistry, key: K): readonly [TodayState<K> | null, () => void] {
  const [snapshot, setSnapshot] = useState<{ registry: TodayRegistry; value: TodayState<K> } | null>(null);
  const [attempt, setAttempt] = useState(0);
  // Im Release ist eine fehlende Quelle ein Integrationsfehler, nicht ein dauerhaftes Lade-Skelett.
  if (!isTestArtifact()) registry.read(key);
  useEffect(() => {
    try { return registry.subscribe(key, (value) => setSnapshot({ registry, value })); }
    catch (error) { if (!(error instanceof MissingTodayContributionError) || !isTestArtifact()) throw error; }
  }, [registry, key, attempt]);
  return [snapshot?.registry === registry ? snapshot.value : null, () => setAttempt((count) => count + 1)] as const;
}
