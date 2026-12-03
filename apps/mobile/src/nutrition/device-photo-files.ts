import { File } from 'expo-file-system';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';

import type { CapturedPhoto, PhotoFiles } from './photo-analysis';

// Lokale Bilddateien der Fotoanalyse auf dem Gerät (Spezifikation 2, Abschnitt 8; #163). Das Kamerafoto wird
// auf eine lange Kante von 1.280 px verkleinert und als JPEG mit `compress` 0,8 im Cache gespeichert
// (`ImageManipulator.manipulate` → `resize` → `renderAsync` → `saveAsync`,
// https://docs.expo.dev/versions/v58.0.0/sdk/imagemanipulator/). Nach dem Upload löscht `remove` beide Dateien
// (`File.delete`, https://docs.expo.dev/versions/v58.0.0/sdk/filesystem/). Nur diese Datei und das Testfoto der
// Testfähigkeiten greifen auf die beiden Bibliotheken zu (Regel `abnehm/bibliotheksgrenzen`).

/** Lange Kante des hochgeladenen Fotos (Designwert, nicht belegt). */
export const photoLongEdgePx = 1_280;
/** JPEG-Kompression des hochgeladenen Fotos, 1 heißt ohne Kompression (Designwert, nicht belegt). */
export const photoJpegCompress = 0.8;

/**
 * Zielgröße für `resize`: Die lange Kante wird 1.280 px, die andere folgt dem Seitenverhältnis. Ein Foto, das
 * schon kleiner ist, bleibt, wie es ist (`null`), damit nichts hochgerechnet wird.
 */
export function resizeTarget({ width, height }: Pick<CapturedPhoto, 'width' | 'height'>): { width: number } | { height: number } | null {
  if (Math.max(width, height) <= photoLongEdgePx) return null;
  return width >= height ? { width: photoLongEdgePx } : { height: photoLongEdgePx };
}

export const devicePhotoFiles: PhotoFiles = {
  async prepare(photo) {
    const context = ImageManipulator.manipulate(photo.uri);
    try {
      const target = resizeTarget(photo);
      if (target !== null) context.resize(target);
      const image = await context.renderAsync();
      try {
        const saved = await image.saveAsync({ compress: photoJpegCompress, format: SaveFormat.JPEG });
        // `File` ist ein `Blob` mit Name und MIME-Typ der Datei (`image/jpeg`); so lädt `expo/fetch` ihn hoch.
        return { uri: saved.uri, part: new File(saved.uri) };
      } finally {
        image.release();
      }
    } finally {
      context.release();
    }
  },
  remove(uri) {
    try {
      const file = new File(uri);
      if (file.exists) file.delete();
    } catch (error) {
      // Liegt die Datei im Cache, räumt das System sie spätestens selbst ab; ein Fehler hier darf die Analyse nicht kippen.
      console.warn('[fotoanalyse] Lokale Datei ließ sich nicht löschen', error);
    }
  },
};
