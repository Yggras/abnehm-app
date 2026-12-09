import { usePreventRemove } from 'expo-router';
import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { Button, Sheet, space, Text } from '../design';
import { goalTexts as texts } from './texts';

export type LeaveGuardProps = {
  /** Es gibt ungesicherte Änderungen; nur dann fragt „Zurück“ nach. */
  changed: boolean;
  /** Die Änderungen ließen sich so übernehmen. */
  valid: boolean;
  /** Übernimmt die Änderungen ab morgen; liefert, ob das gelang. */
  onSave: () => boolean | Promise<boolean>;
  /** Satz unter der Frage; ohne Angabe der der Seite „Ziele“. */
  text?: string;
};

/**
 * Rückfrage beim Verlassen einer Bearbeitung mit ungesicherten Änderungen: übernehmen und gehen, verwerfen
 * und gehen oder weiter bearbeiten. Gemeinsam für „Ziele ändern“ (#147), „Körperdaten & Neuberechnung“ (#148)
 * und den Wochenplan (#149).
 */
export function LeaveGuard({ changed, valid, onSave, text = texts.leave.text }: LeaveGuardProps) {
  const [leaving, setLeaving] = useState<Readonly<{ repeat: () => void; confirmed: boolean }> | null>(null);
  usePreventRemove(changed && leaving?.confirmed !== true, ({ repeat }) => setLeaving({ repeat, confirmed: false }));
  useEffect(() => {
    if (leaving?.confirmed) leaving.repeat();
  }, [leaving]);
  const leave = () => setLeaving((current) => current && { ...current, confirmed: true });

  return (
    <Sheet visible={leaving !== null && !leaving.confirmed} onClose={() => setLeaving(null)}>
      <View style={styles.sheet}>
        <Text variant="title" accessibilityRole="header">
          {texts.leave.title}
        </Text>
        <Text>{text}</Text>
        <Button
          label={texts.save}
          block
          disabled={!valid}
          onPress={async () => {
            if (await onSave()) leave();
            else setLeaving(null);
          }}
        />
        <Button label={texts.leave.discard} variant="secondary" block onPress={leave} />
        <Button label={texts.leave.stay} variant="text" block onPress={() => setLeaving(null)} />
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  sheet: { gap: space[4] },
});
