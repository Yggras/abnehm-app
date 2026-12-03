import type { AppType } from '@abnehm/backend/rpc';
import { hc } from 'hono/client';

import type { EntityId } from '@abnehm/contracts/base';
import { PhotoAnalysisError, PhotoAnalysisResult, type PhotoAnalysisErrorCode } from '@abnehm/contracts/nutrition';

import type { OnlineResult } from '../online/online-result';

// KI-Fotoanalyse in der App (Spezifikation 2, Abschnitt 8; #163): Das Kamerafoto wird verkleinert, über den
// Endpunkt aus #161 hochgeladen und danach lokal gelöscht, auch wenn der Upload scheitert. Die Analyse ist ein
// flüchtiger Online-Ablauf: Nichts davon landet in SQLite; erst „Mahlzeit hinzufügen“ schreibt über
// `confirmPhotoDraft`. „Verwerfen“ bittet den Server, den Entwurf zu löschen (Best Effort).
//
// Die Datei hat bewusst keine React- oder React-Native-Importe: Der Integrationstest des Backends prüft sie
// gegen den echten Server. Verkleinern und Löschen liefert `PhotoFiles` (auf dem Gerät `device-photo-files.ts`).

/** Ein Foto der Kamera (`takePictureAsync`): lokale Datei und Abmessungen in Pixeln. */
export type CapturedPhoto = Readonly<{ uri: string; width: number; height: number }>;

/**
 * Die Datei für `FormData`: ein `Blob`. Auf dem Gerät ist das `File` aus expo-file-system, das `Blob` implementiert
 * (https://docs.expo.dev/versions/v58.0.0/sdk/filesystem/). Expo ersetzt `fetch` durch `expo/fetch`, und dessen
 * `FormData`-Umwandlung nimmt nur Text, `Blob` und Objekte mit `bytes()`, nicht die React-Native-Form
 * `{ uri, name, type }` (`convertFormData.ts` im Paket `expo`, SDK 58; Fehler „Unsupported FormDataPart
 * implementation“, beobachtet im Development Build am 03.12.2026). In Node-Tests ein gewöhnlicher `Blob`.
 */
export type UploadPart = Blob;

/** Das verkleinerte Foto: seine lokale Datei und der Teil für den Upload. */
export type PreparedPhoto = Readonly<{ uri: string; part: UploadPart }>;

/** Lokale Bilddateien der Fotoanalyse. */
export type PhotoFiles = Readonly<{
  /** Verkleinert auf eine lange Kante von höchstens 1.280 px und speichert als JPEG mit `compress` 0,8. */
  prepare(photo: CapturedPhoto): Promise<PreparedPhoto>;
  /** Löscht eine lokale Datei; eine fehlende ist kein Fehler. */
  remove(uri: string): void;
}>;

/** Ausgang einer Analyse: der Fotoentwurf oder ein Fehlercode des Endpunkts. */
export type PhotoAnalysisOutcome = OnlineResult<PhotoAnalysisResult, PhotoAnalysisErrorCode>;

/** Naht der Fotoanalyse im Ernährungsmodul; Bildschirmtests geben einen Fake. */
export type MealPhotoAnalysis = Readonly<{
  /** Verkleinert, lädt hoch und löscht beide lokalen Dateien, wie auch immer die Analyse ausgeht. */
  analyze(photo: CapturedPhoto): Promise<PhotoAnalysisOutcome>;
  /** „Verwerfen“: Der Server löscht den Entwurf samt Bild; scheitert das, räumt sein Job ihn nach 24 Stunden ab. */
  discard(draftId: EntityId): Promise<void>;
}>;

/** Zeitüberschreitung der Analyse: 60 s laut Spezifikation 2, Abschnitt 8, die sie selbst als Designwert ohne Beleg führt („Further Notes“). */
export const photoAnalysisTimeoutMs = 60_000;

/** Längste Wartezeit beim Verwerfen; danach bleibt der Entwurf dem Aufräumjob (Designwert, nicht belegt). */
const DISCARD_TIMEOUT_MS = 10_000;

/** Was die Analyse von einer Antwort liest. */
type Reply = Pick<Response, 'status' | 'json'>;

/**
 * `fetch` ist das des Auth-Moduls (`AppAuth.fetch`): Es hängt die Sitzung an und sperrt bei `401`. Ohne Netz ist
 * das Ergebnis `offline` („Braucht Internet“). Antwortet der Server nicht binnen 60 s oder ohne Fehlercode mit
 * einem Serverfehler, gilt `photo_analysis_unavailable`; ein Foto, das sich nicht verkleinern lässt,
 * `photo_invalid_image`.
 */
export function createHttpPhotoAnalysis({
  baseUrl,
  fetch,
  files,
  timeoutMs = photoAnalysisTimeoutMs,
}: {
  baseUrl: string;
  fetch: typeof globalThis.fetch;
  files: PhotoFiles;
  timeoutMs?: number;
}): MealPhotoAnalysis {
  const nutrition = hc<AppType>(baseUrl, { fetch }).v1.nutrition;

  async function upload(part: UploadPart): Promise<PhotoAnalysisOutcome> {
    const abort = new AbortController();
    const timeout = setTimeout(() => abort.abort(), timeoutMs);
    let reply: Reply;
    let body: unknown;
    try {
      // Der RPC-Typ verlangt `File`; jeder `Blob` landet als Datei im Formular.
      reply = await nutrition['photo-analysis'].$post({ form: { photo: part as File } }, { init: { signal: abort.signal } });
      body = await reply.json().catch(() => undefined);
    } catch (error) {
      // Nur der Fehler des Transports, nie Bild oder Antwort (#22).
      console.warn('[fotoanalyse] Upload ohne Antwort', error);
      return abort.signal.aborted ? { type: 'rejected', code: 'photo_analysis_unavailable' } : { type: 'offline' };
    } finally {
      clearTimeout(timeout);
    }
    if (reply.status === 201) {
      const result = PhotoAnalysisResult.safeParse(body);
      return result.success ? { type: 'ok', value: result.data } : { type: 'failed' };
    }
    if (reply.status === 401) return { type: 'unauthorized' };
    const error = PhotoAnalysisError.safeParse(body);
    if (error.success) return { type: 'rejected', code: error.data.code };
    return reply.status >= 500 ? { type: 'rejected', code: 'photo_analysis_unavailable' } : { type: 'failed' };
  }

  return {
    async analyze(photo) {
      try {
        let prepared: PreparedPhoto;
        try {
          prepared = await files.prepare(photo);
        } catch {
          return { type: 'rejected', code: 'photo_invalid_image' };
        }
        try {
          return await upload(prepared.part);
        } finally {
          files.remove(prepared.uri);
        }
      } finally {
        files.remove(photo.uri);
      }
    },
    async discard(draftId) {
      const abort = new AbortController();
      const timeout = setTimeout(() => abort.abort(), DISCARD_TIMEOUT_MS);
      try {
        await nutrition['photo-drafts'][':id'].$delete({ param: { id: draftId } }, { init: { signal: abort.signal } });
      } catch {
        // Best Effort: Ohne Netz räumt der Server den Entwurf nach 24 Stunden selbst ab.
      } finally {
        clearTimeout(timeout);
      }
    },
  };
}
