import { useMemo } from 'react';

import { useUndoableMessage, type UndoableOutcome } from '../shell/use-undoable-message';
import type { Trackers } from './trackers';

// Ein Befehl des Tracker-Moduls an der Oberfläche (Spezifikation 3, Abschnitt 4): Er läuft, danach zeigt
// der Meldungs-Host seine Meldung mit „Rückgängig“. Scheitert er, sieht die Person „Das hat nicht
// geklappt …“, und nichts schließt sich.

/** Ergebnis eines Tracker-Befehls: Meldung, Werte und flüchtiger Undo-Token. */
type TrackerOutcome = UndoableOutcome & Readonly<{ undoToken: string }>;

/** Führt `command` aus, ruft bei Erfolg `onDone` (etwa „Sheet schließen“) und zeigt die Meldung mit „Rückgängig“. */
export type RunTrackerCommand = (command: () => TrackerOutcome) => void;

export function useTrackerCommand(trackers: Pick<Trackers, 'undo' | 'expire'>, onDone?: () => void): RunTrackerCommand {
  const message = useUndoableMessage();
  return useMemo(
    () => (command) => {
      let outcome;
      try {
        outcome = command();
      } catch (error) {
        // Die Eingaben sind vorher geprüft; scheitert der Befehl trotzdem, etwa weil der Eintrag inzwischen
        // gelöscht ist, sieht die Person „Das hat nicht geklappt …“.
        return message.failed(error);
      }
      const { undoToken } = outcome;
      onDone?.();
      message.show(outcome, { run: () => trackers.undo(undoToken), expire: () => trackers.expire(undoToken) });
    },
    [message, trackers, onDone],
  );
}
