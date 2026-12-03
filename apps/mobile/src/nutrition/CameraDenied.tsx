import type { PermissionResponse } from 'expo-camera';
import { StyleSheet, View } from 'react-native';

import { Button, space, Text } from '../design';
import { useNotifications } from '../notifications';
import { nutritionTexts } from './texts';

// Abgelehnte Kamerafreigabe in Scanner (#160) und Fotoaufnahme (#163): Darf das System noch einmal fragen, gibt
// es „Kamera erlauben“; bei jeder Ablehnung führt ein Weg zu den Systemeinstellungen der App
// (https://docs.expo.dev/versions/v58.0.0/sdk/camera/). Die öffnet in der App nur der Mitteilungs-Port (#125,
// Lint-Regel in `eslint.config.js`); es ist dieselbe Einstellungsseite der App, auf der auch die Kamera steht.

export function CameraDenied({
  permission,
  hint,
  denied,
  onRequest,
}: {
  permission: Pick<PermissionResponse, 'canAskAgain'>;
  /** Warum die App die Kamera braucht, solange das System noch fragen darf. */
  hint: string;
  /** Satz mit Lösungsweg, wenn das System nicht mehr fragt. */
  denied: string;
  onRequest: () => void;
}) {
  const notifications = useNotifications();
  return (
    <View style={styles.denied}>
      <Text>{permission.canAskAgain ? hint : denied}</Text>
      {permission.canAskAgain ? <Button label={nutritionTexts.barcode.allowCamera} block onPress={onRequest} /> : null}
      {/* Bei jeder Ablehnung führt ein Weg zu den Systemeinstellungen, auch wenn das System noch einmal fragen dürfte. */}
      <Button
        variant={permission.canAskAgain ? 'text' : 'primary'}
        label={nutritionTexts.barcode.openSettings}
        icon="gear"
        block
        onPress={() => void notifications.openSettings()}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  denied: { gap: space[3] },
});
