import sharp from 'sharp';
import { describe, expect, it } from 'vitest';

import { EntityId } from '@abnehm/contracts/base';

import { createHttpPhotoAnalysis, type CapturedPhoto, type PhotoFiles } from '../../mobile/src/nutrition/photo-analysis.ts';
import { photoDraft } from '../src/db/schema/index.ts';
import { createTestBackend, testBaseUrl, type TestBackend } from './support/app.ts';
import type { Device } from './support/auth-client.ts';
import { personWithSession } from './support/authorization.ts';

// Fotoanalyse der App (`createHttpPhotoAnalysis`, #163) gegen die echte Hono-App mit Postgres und dem Fake
// des `MealVisionAnalyzer`: Entwurf und jeder Fehlercode kommen als `OnlineResult` an, beide lokalen Dateien
// sind danach gelöscht, wie auch immer die Analyse ausgeht, und „Verwerfen“ löscht den Entwurf.

/** `fetch` eines Geräts über `app.request`, wie das Auth-Modul es mit der Sitzung versieht. */
function deviceFetch(backend: TestBackend, device: Device, network: { online: boolean; hang?: boolean } = { online: true }): typeof globalThis.fetch {
  return async (input, init) => {
    if (!network.online) throw new TypeError('Network request failed');
    if (network.hang === true) {
      return new Promise<Response>((_, reject) => init?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError'))));
    }
    const headers = new Headers(init?.headers);
    headers.set('authorization', `Bearer ${device.token ?? ''}`);
    headers.set('x-forwarded-for', device.ip);
    return backend.app.request(String(input), { ...init, headers });
  };
}

const camera: CapturedPhoto = { uri: 'file:///cache/Camera/aufnahme.jpg', width: 4032, height: 3024 };

/** Lokale Dateien als Attrappe: `prepare` liefert die gegebenen Bytes, `remove` merkt sich jede gelöschte Datei. */
function fakeFiles(bytes: () => Promise<Uint8Array>, { failing = false } = {}) {
  const removed: string[] = [];
  const prepared: CapturedPhoto[] = [];
  const files: PhotoFiles = {
    async prepare(photo) {
      prepared.push(photo);
      if (failing) throw new Error('Bild nicht lesbar');
      return { uri: 'file:///cache/ImageManipulator/verkleinert.jpg', part: new Blob([new Uint8Array(await bytes())], { type: 'image/jpeg' }) };
    },
    remove: (uri) => void removed.push(uri),
  };
  return { files, removed, prepared };
}

const jpeg = () => sharp({ create: { width: 64, height: 48, channels: 3, background: { r: 210, g: 160, b: 90 } } }).jpeg({ quality: 80 }).toBuffer();
const bothFiles = [camera.uri, 'file:///cache/ImageManipulator/verkleinert.jpg'];

async function world() {
  const backend = await createTestBackend();
  const anna = await personWithSession(backend, 'anna@example.test');
  return { backend, anna };
}

describe('Fotoanalyse der App', () => {
  it('liefert den Fotoentwurf mit den Bestandteilen und löscht beide lokalen Dateien', async () => {
    const { backend, anna } = await world();
    const { files, removed, prepared } = fakeFiles(jpeg);
    const analysis = createHttpPhotoAnalysis({ baseUrl: testBaseUrl, fetch: deviceFetch(backend, anna.device), files });

    const outcome = await analysis.analyze(camera);

    if (outcome.type !== 'ok') throw new Error(`Entwurf erwartet: ${JSON.stringify(outcome)}`);
    expect(outcome.value.components.map(({ name, baseUnit, baseAmount }) => ({ name, baseUnit, baseAmount }))).toEqual([
      { name: 'Bratkartoffeln', baseUnit: 'g', baseAmount: 180_000 },
      { name: 'Spiegelei', baseUnit: 'g', baseAmount: 60_000 },
      { name: 'Apfelschorle', baseUnit: 'ml', baseAmount: 330 },
    ]);
    expect(await backend.database.db.select({ id: photoDraft.id }).from(photoDraft)).toEqual([{ id: outcome.value.draftId }]);
    expect(prepared).toEqual([camera]);
    expect(removed.toSorted()).toEqual(bothFiles.toSorted());
  });

  it.each([
    ['leer', 'photo_no_food_detected'],
    ['refusal', 'photo_analysis_failed'],
    ['schemaverstoss', 'photo_analysis_failed'],
    ['zeitueberschreitung', 'photo_analysis_unavailable'],
  ] as const)('Fake %s ergibt %s; die Dateien sind trotzdem gelöscht', async (behavior, code) => {
    const { backend, anna } = await world();
    backend.fakeMealVision.behave(behavior);
    const { files, removed } = fakeFiles(jpeg);
    const analysis = createHttpPhotoAnalysis({ baseUrl: testBaseUrl, fetch: deviceFetch(backend, anna.device), files });

    expect(await analysis.analyze(camera)).toEqual({ type: 'rejected', code });
    expect(removed.toSorted()).toEqual(bothFiles.toSorted());
  });

  it('ein Bild, das der Server nicht dekodiert, ergibt photo_invalid_image', async () => {
    const { backend, anna } = await world();
    const { files } = fakeFiles(async () => new TextEncoder().encode('kein Bild'));
    const analysis = createHttpPhotoAnalysis({ baseUrl: testBaseUrl, fetch: deviceFetch(backend, anna.device), files });

    expect(await analysis.analyze(camera)).toEqual({ type: 'rejected', code: 'photo_invalid_image' });
  });

  it('nach 20 Analysen am Tag ergibt die nächste photo_analysis_limit_reached', async () => {
    const { backend, anna } = await world();
    const analysis = createHttpPhotoAnalysis({ baseUrl: testBaseUrl, fetch: deviceFetch(backend, anna.device), files: fakeFiles(jpeg).files });
    for (let n = 1; n <= 20; n++) expect((await analysis.analyze(camera)).type, `Analyse ${n}`).toBe('ok');

    expect(await analysis.analyze(camera)).toEqual({ type: 'rejected', code: 'photo_analysis_limit_reached' });
  });

  it('ein Foto, das sich nicht verkleinern lässt, ergibt photo_invalid_image, ohne Upload; die Aufnahme ist gelöscht', async () => {
    const { backend, anna } = await world();
    const { files, removed } = fakeFiles(jpeg, { failing: true });
    const analysis = createHttpPhotoAnalysis({ baseUrl: testBaseUrl, fetch: deviceFetch(backend, anna.device), files });

    expect(await analysis.analyze(camera)).toEqual({ type: 'rejected', code: 'photo_invalid_image' });
    expect(removed).toEqual([camera.uri]);
    expect(backend.fakeMealVision.received).toHaveLength(0);
  });

  it('ohne Netz ist das Ergebnis offline, ohne Sitzung unauthorized; die Dateien sind gelöscht', async () => {
    const { backend, anna } = await world();
    const offline = fakeFiles(jpeg);
    expect(await createHttpPhotoAnalysis({ baseUrl: testBaseUrl, fetch: deviceFetch(backend, anna.device, { online: false }), files: offline.files }).analyze(camera)).toEqual({
      type: 'offline',
    });
    expect(offline.removed.toSorted()).toEqual(bothFiles.toSorted());

    const signedOut = createHttpPhotoAnalysis({ baseUrl: testBaseUrl, fetch: deviceFetch(backend, { ip: anna.device.ip }), files: fakeFiles(jpeg).files });
    expect(await signedOut.analyze(camera)).toEqual({ type: 'unauthorized' });
  });

  it('antwortet der Server nicht in der Frist, gilt photo_analysis_unavailable', async () => {
    const { backend, anna } = await world();
    const { files, removed } = fakeFiles(jpeg);
    const analysis = createHttpPhotoAnalysis({ baseUrl: testBaseUrl, fetch: deviceFetch(backend, anna.device, { online: true, hang: true }), files, timeoutMs: 20 });

    expect(await analysis.analyze(camera)).toEqual({ type: 'rejected', code: 'photo_analysis_unavailable' });
    expect(removed.toSorted()).toEqual(bothFiles.toSorted());
  });

  it('„Verwerfen“ löscht den eigenen Entwurf; ohne Netz scheitert es still', async () => {
    const { backend, anna } = await world();
    const analysis = createHttpPhotoAnalysis({ baseUrl: testBaseUrl, fetch: deviceFetch(backend, anna.device), files: fakeFiles(jpeg).files });
    const outcome = await analysis.analyze(camera);
    if (outcome.type !== 'ok') throw new Error('Entwurf erwartet');

    const offline = createHttpPhotoAnalysis({ baseUrl: testBaseUrl, fetch: deviceFetch(backend, anna.device, { online: false }), files: fakeFiles(jpeg).files });
    await expect(offline.discard(outcome.value.draftId)).resolves.toBeUndefined();
    expect(await backend.database.db.select({ id: photoDraft.id }).from(photoDraft)).toHaveLength(1);

    await analysis.discard(outcome.value.draftId);
    expect(await backend.database.db.select({ id: photoDraft.id }).from(photoDraft)).toEqual([]);
    await expect(analysis.discard(EntityId.parse('5c7e9a1b-3d5f-4a7c-9e1b-5d7f9a1c3e03'))).resolves.toBeUndefined();
  });
});
