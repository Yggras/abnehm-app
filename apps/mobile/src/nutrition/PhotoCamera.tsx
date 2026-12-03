import { CameraView, useCameraPermissions } from 'expo-camera';
import { useEffect, useRef, useState } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';

import { Button, color, Notice, radius, Skeleton, space, Text } from '../design';
import { CameraDenied } from './CameraDenied';
import type { CapturedPhoto } from './photo-analysis';
import { nutritionTexts } from './texts';

// Kamera der KI-Fotoerfassung (Spezifikation 2, Abschnitt 8; #163): „Foto aufnehmen“ öffnet sie direkt, ohne
// vorgeschalteten Hinweis und ohne Galerie-Import. „Auslösen“ nimmt mit `takePictureAsync` auf, erst nachdem
// `onCameraReady` gemeldet hat (https://docs.expo.dev/versions/v58.0.0/sdk/camera/). Die Freigabe erfragt sie beim
// ersten Öffnen über `useCameraPermissions`; abgelehnt führt `CameraDenied` zu den Systemeinstellungen.
// Ein Testfoto der Testfähigkeiten ersetzt sie ganz; das entscheidet der Hinzufügen-Bildschirm (`PhotoCapture`).

const texts = nutritionTexts.photoCapture;

export function PhotoCamera({ onCaptured, onCancel }: { onCaptured: (photo: CapturedPhoto) => void; onCancel: () => void }) {
  const [permission, requestPermission] = useCameraPermissions();
  const camera = useRef<CameraView>(null);
  const [ready, setReady] = useState(false);
  const [taking, setTaking] = useState(false);
  const [problem, setProblem] = useState<'start' | 'aufnahme' | null>(null);
  const asked = useRef(false);
  // Die Vorschau nimmt höchstens 40 % der Fensterhöhe ein, damit „Auslösen“ auch auf dem iPhone SE ohne Scrollen
  // sichtbar bleibt (Gerätelauf #163; Designwert, nicht belegt).
  const viewportHeight = Math.round(useWindowDimensions().height * 0.4);

  useEffect(() => {
    // Erst beim ersten Öffnen fragen, und nur einmal; danach entscheidet die Person über den Knopf.
    if (asked.current || permission === null || permission.granted || permission.status !== 'undetermined') return;
    asked.current = true;
    void requestPermission();
  }, [permission, requestPermission]);

  const take = async () => {
    const view = camera.current;
    if (view === null || !ready || taking) return;
    setTaking(true);
    setProblem(null);
    try {
      const picture = await view.takePictureAsync();
      onCaptured({ uri: picture.uri, width: picture.width, height: picture.height });
    } catch {
      setTaking(false);
      setProblem('aufnahme');
    }
  };

  return (
    <View style={styles.camera} testID="foto-kamera">
      <Text variant="title" accessibilityRole="header">
        {nutritionTexts.slots.foto}
      </Text>
      {problem === 'start' ? (
        <Notice tone="problem" cause="technik" text={texts.cameraFailed} />
      ) : permission === null || permission.status === 'undetermined' ? (
        <Skeleton height={320} radius="lg" />
      ) : permission.granted ? (
        <>
          <Text variant="label" tone="inkMuted">
            {texts.hint}
          </Text>
          <View style={[styles.viewport, { height: viewportHeight }]}>
            <CameraView
              ref={camera}
              style={StyleSheet.absoluteFill}
              facing="back"
              onCameraReady={() => setReady(true)}
              onMountError={() => setProblem('start')}
              accessible
              accessibilityLabel={texts.camera}
            />
          </View>
          {problem === 'aufnahme' ? <Notice tone="problem" cause="technik" text={texts.takeFailed} /> : null}
          {/* Bis die Kamera bereit ist und während der Aufnahme zeigt der Auslöser drei Punkte statt deaktiviert zu sein. */}
          <Button label={texts.shutter} icon="camera" block loading={!ready || taking} onPress={() => void take()} />
        </>
      ) : (
        <CameraDenied permission={permission} hint={texts.permissionHint} denied={texts.denied} onRequest={() => void requestPermission()} />
      )}
      <Button variant="text" label={texts.cancel} block onPress={onCancel} />
    </View>
  );
}

const styles = StyleSheet.create({
  camera: { gap: space[4] },
  viewport: {
    width: '100%',
    borderRadius: radius.lg,
    overflow: 'hidden',
    backgroundColor: color.surfaceInverse,
  },
});
