import type { CanonicalChange } from '@abnehm/contracts/sync';
import type { BuildRefusal, GiftDecision, PlaceDecision, UpgradeRefusal } from '@abnehm/game-rules/building';
import type { ContributionDecision } from '@abnehm/game-rules/projects';

import { CommandRejection } from '../sync/commands.ts';

// Fachliche Ablehnung eines Spielbefehls (Spezifikation 4, Abschnitt 4; Spezifikation 0, Abschnitt 10): Ein
// unbekannter Katalogschlüssel ist `unknown_catalog_key`, jeder andere Grund der Spielregeln `conflict`.
// Bauen (#191), Aufwerten und Platzieren (#194), Einzahlen (#208) und Verschenken (#198) lehnen gleich ab.

/** Was die Spielregeln beim Bauen, Aufwerten, Platzieren, Einzahlen oder Verschenken ablehnen. */
export type GameRefusal =
  | BuildRefusal
  | UpgradeRefusal
  | Exclude<PlaceDecision, { type: 'erlaubt' }>
  | Exclude<ContributionDecision, { type: 'erlaubt' }>
  | Exclude<GiftDecision, { type: 'erlaubt' }>;

/** Die Ablehnung zum Grund der Spielregeln, auf Wunsch mit dem kanonischen Datensatz der betroffenen Entität. */
export function gameRejection(refusal: GameRefusal, canonical: CanonicalChange | null = null): CommandRejection {
  return new CommandRejection(refusal.reason === 'unbekannter_schluessel' ? 'unknown_catalog_key' : 'conflict', canonical);
}
