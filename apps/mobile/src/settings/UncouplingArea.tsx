import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { Button, Notice, Sheet, space, Text } from '../design';
import type { Partner, SharingView } from '../partner/partner';
import { uncouplingTexts as texts } from '../partner/texts';
import { useMessageHost } from '../shell/MessageHost';

/**
 * „Kopplung beenden“ am Ende von „Partner & Freigaben“ (Spezifikation 5, Abschnitt 5; #130). Der Button sitzt
 * abgesetzt wie „Abmelden“ auf „Konto“; das Designsystem kennt kein Rot für Destruktives. Der Bestätigungsdialog nennt
 * die Folgen, die sichere Wahl „Gekoppelt bleiben“ ist die Hauptaktion. Bestätigt, ist die Entkopplung vorgemerkt, bis
 * der Server sie annimmt; danach zeigt die Seite den Solo-Zustand. Ohne Netz sagt der Hinweis, dass der Partner die
 * Daten noch sieht. „Zurückziehen“ steht nur da, solange die Operation nicht gesendet wird.
 */
export function UncouplingArea({ partner, sharing }: { partner: Partner; sharing: Extract<SharingView, { type: 'coupled' }> }) {
  const { showMessage } = useMessageHost();
  const [confirming, setConfirming] = useState(false);
  const name = sharing.partnerDisplayName;
  const pending = sharing.uncoupling;

  function uncouple() {
    setConfirming(false);
    // `nicht_gekoppelt`: Die Kopplung endete inzwischen, etwa durch den Partner; die Seite zeigt gleich solo.
    if (partner.uncouple() === 'nicht_gekoppelt') showMessage({ messageKey: 'shell.nicht_geklappt', values: {} });
  }

  return (
    <View style={styles.area}>
      {pending === null ? (
        <Button label={texts.uncouple} variant="secondary" onPress={() => setConfirming(true)} block />
      ) : (
        <Notice
          tone="hint"
          icon={sharing.online ? undefined : 'offline'}
          text={sharing.online ? texts.pendingOnline : texts.pendingOffline(name)}
          // Unter dem Satz: daneben brach er auf dem iPhone SE in fünf schmale Zeilen um (Impeccable-Kritik, #130).
          action={pending.withdrawable ? { label: texts.withdraw, onPress: () => void partner.withdrawUncoupling(), below: true } : undefined}
        />
      )}
      <Sheet visible={confirming && pending === null} onClose={() => setConfirming(false)}>
        <View style={styles.sheet}>
          <Text variant="title" accessibilityRole="header">
            {texts.confirmTitle(name)}
          </Text>
          <View style={styles.consequences}>
            {texts.consequences(name).map((line) => (
              <Text key={line}>{line}</Text>
            ))}
          </View>
          <Button label={texts.stay} onPress={() => setConfirming(false)} block />
          <Button label={texts.confirm} variant="text" onPress={uncouple} block />
        </View>
      </Sheet>
    </View>
  );
}

const styles = StyleSheet.create({
  // Abgesetzt am Seitenende, nicht als Folgeaktion der Schalter (wie „Abmelden“, #119).
  area: { gap: space[3], marginTop: space[6] },
  sheet: { gap: space[4] },
  consequences: { gap: space[2] },
});
