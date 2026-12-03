import { File, Paths } from 'expo-file-system';

import type { CapturedPhoto } from '../nutrition';
import { testPhotoJpegBase64, testPhotoSize } from './test-photo-jpeg';

// Testfoto der KI-Fotoerfassung in Test-Artefakten (#163), Testfähigkeit `testfoto` (`test/test-capabilities.ts`):
// Der Link `foto?aufnahme=testbild` hinterlegt ein Foto, das die nächste geöffnete Kamera wie eine Aufnahme
// übernimmt, ohne Kamera und Freigabe. Der iOS-Simulator hat keine Kamera
// (https://docs.expo.dev/versions/v58.0.0/sdk/camera/), und Maestro kann keinen Teller fotografieren. Das Foto
// entsteht als JPEG im Cache wie eine Aufnahme von `takePictureAsync`; danach läuft derselbe Weg wie mit der
// Kamera: verkleinern, hochladen, lokal löschen.

/** Kennung der Testfähigkeit; der Release-Test sucht sie als Marker im Produktions-Bundle. */
export const testPhotoMarker = 'testfoto_aufnahme';

export type TestPhotos = Readonly<{
  /** Hinterlegt das Testfoto für die nächste Kamera. */
  apply(): void;
  /** Das hinterlegte Testfoto höchstens einmal, als Schritt, der es in den Cache schreibt; sonst `null`. */
  take(): (() => Promise<CapturedPhoto>) | null;
}>;

export function createTestPhotos(): TestPhotos {
  let pending = false;
  let count = 0;
  return {
    apply() {
      pending = true;
    },
    take() {
      if (!pending) return null;
      pending = false;
      return async () => {
        count += 1;
        const file = new File(Paths.cache, `${testPhotoMarker}-${count}.jpg`);
        file.create({ overwrite: true });
        await file.write(testPhotoJpegBase64, { encoding: 'base64' });
        return { uri: file.uri, ...testPhotoSize };
      };
    },
  };
}
