import { devicePhotoFiles, resizeTarget } from './device-photo-files';

// Verkleinern und Löschen auf dem Gerät (#163) gegen Attrappen von expo-image-manipulator und expo-file-system:
// lange Kante 1.280 px, JPEG mit `compress` 0,8, nichts hochgerechnet, native Objekte freigegeben, Löschen
// ohne Fehler bei fehlender Datei. Das echte Verkleinern prüft der Gerätelauf.

const mockNative = {
  calls: [] as unknown[][],
  existing: new Set<string>(),
  deleted: [] as string[],
  failRender: false,
};

jest.mock('expo-image-manipulator', () => ({
  SaveFormat: { JPEG: 'jpeg', PNG: 'png', WEBP: 'webp' },
  ImageManipulator: {
    manipulate(uri: string) {
      mockNative.calls.push(['manipulate', uri]);
      const context = {
        resize(size: unknown) {
          mockNative.calls.push(['resize', size]);
          return context;
        },
        async renderAsync() {
          mockNative.calls.push(['renderAsync']);
          if (mockNative.failRender) throw new Error('Bild nicht lesbar');
          return {
            async saveAsync(options: unknown) {
              mockNative.calls.push(['saveAsync', options]);
              return { uri: 'file:///cache/ImageManipulator/verkleinert.jpg', width: 1280, height: 960 };
            },
            release: () => mockNative.calls.push(['image.release']),
          };
        },
        release: () => mockNative.calls.push(['context.release']),
      };
      return context;
    },
  },
}));

jest.mock('expo-file-system', () => ({
  File: class {
    mockUri: string;
    constructor(mockUri: string) {
      this.mockUri = mockUri;
    }
    get exists() {
      return mockNative.existing.has(this.mockUri);
    }
    delete() {
      if (!mockNative.existing.delete(this.mockUri)) throw new Error('Datei fehlt');
      mockNative.deleted.push(this.mockUri);
    }
  },
}));

beforeEach(() => Object.assign(mockNative, { calls: [], existing: new Set(), deleted: [], failRender: false }));

describe('Fotodateien auf dem Gerät (#163)', () => {
  it.each([
    [{ width: 4032, height: 3024 }, { width: 1280 }],
    [{ width: 3024, height: 4032 }, { height: 1280 }],
    [{ width: 2000, height: 2000 }, { width: 1280 }],
    [{ width: 1280, height: 720 }, null],
    [{ width: 640, height: 480 }, null],
  ])('Foto %o wird auf %o verkleinert', (photo, target) => {
    expect(resizeTarget(photo)).toEqual(target);
  });

  it('verkleinert auf die lange Kante, speichert JPEG mit compress 0,8 und gibt die nativen Objekte frei', async () => {
    const prepared = await devicePhotoFiles.prepare({ uri: 'file:///cache/Camera/aufnahme.jpg', width: 3024, height: 4032 });

    expect(prepared.uri).toBe('file:///cache/ImageManipulator/verkleinert.jpg');
    // Hochgeladen wird die Datei selbst als `File` aus expo-file-system.
    expect(prepared.part).toMatchObject({ mockUri: 'file:///cache/ImageManipulator/verkleinert.jpg' });
    expect(mockNative.calls).toEqual([
      ['manipulate', 'file:///cache/Camera/aufnahme.jpg'],
      ['resize', { height: 1280 }],
      ['renderAsync'],
      ['saveAsync', { compress: 0.8, format: 'jpeg' }],
      ['image.release'],
      ['context.release'],
    ]);
  });

  it('ein kleines Foto wird nicht hochgerechnet; ein Fehler gibt den Kontext trotzdem frei', async () => {
    await devicePhotoFiles.prepare({ uri: 'file:///klein.jpg', width: 800, height: 600 });
    expect(mockNative.calls.map(([name]) => name)).not.toContain('resize');

    mockNative.calls = [];
    mockNative.failRender = true;
    await expect(devicePhotoFiles.prepare({ uri: 'file:///kaputt.jpg', width: 4032, height: 3024 })).rejects.toThrow('Bild nicht lesbar');
    expect(mockNative.calls.at(-1)).toEqual(['context.release']);
  });

  it('löscht eine vorhandene Datei; eine fehlende ist kein Fehler', () => {
    mockNative.existing.add('file:///cache/Camera/aufnahme.jpg');
    devicePhotoFiles.remove('file:///cache/Camera/aufnahme.jpg');
    devicePhotoFiles.remove('file:///cache/Camera/aufnahme.jpg');
    expect(mockNative.deleted).toEqual(['file:///cache/Camera/aufnahme.jpg']);
  });
});
