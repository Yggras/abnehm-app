import { SQLiteStorage } from 'expo-sqlite/kv-store';

// Gerätespeicher außerhalb der kontogetrennten Datenbanken: Er überdauert das Abmelden, das die
// Kontodatenbank löscht, aber keine Neuinstallation, weil er in der Sandbox der App liegt. Kontodaten
// gehören nie hinein; bisher steht darin nur, ob auf dem Gerät schon einmal ein Konto angemeldet war
// (Onboarding, #140). Gespeichert wird mit `expo-sqlite/kv-store` in einer eigenen Datei
// (https://docs.expo.dev/versions/v58.0.0/sdk/sqlite/, „Key-value storage“).

/** Die synchronen Zugriffe des Key-Value-Speichers. */
export type DeviceMemory = {
  getItemSync(key: string): string | null;
  setItemSync(key: string, value: string): void;
};

let storage: SQLiteStorage | null = null;

/** Der Gerätespeicher; die Datei öffnet `expo-sqlite` erst beim ersten Zugriff. Nur für den Composition Root. */
export function deviceMemory(): DeviceMemory {
  storage ??= new SQLiteStorage('geraet.db');
  return storage;
}
