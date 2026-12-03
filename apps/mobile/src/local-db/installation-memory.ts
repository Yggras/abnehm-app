import { SQLiteStorage } from 'expo-sqlite/kv-store';

// Installationsspeicher: kontounabhängig, anders als der Gerätezustand (`device_state`), der in der
// Kontodatenbank liegt und mit ihr beim Abmelden verschwindet. Kontodaten gehören nie hinein; bisher
// steht darin nur, ob auf der Installation schon einmal ein Konto angemeldet war (Onboarding, #140).
// Gespeichert wird mit `expo-sqlite/kv-store` in einer eigenen Datei
// (https://docs.expo.dev/versions/v58.0.0/sdk/sqlite/, „Key-value storage“), also im App-Speicher und
// nicht in SecureStore: Dessen Einträge überdauern auf iOS eine Neuinstallation mit derselben Bundle-ID
// (https://docs.expo.dev/versions/v58.0.0/sdk/securestore/, „Data persistence“). App-eigene Dateien
// löscht Android beim Deinstallieren (https://developer.android.com/training/data-storage/app-specific);
// dass iOS die Datei beim Löschen der App entfernt, ist nicht belegt.

/** Die synchronen Zugriffe des Key-Value-Speichers. */
export type InstallationMemory = {
  getItemSync(key: string): string | null;
  setItemSync(key: string, value: string): void;
};

let storage: SQLiteStorage | null = null;

/** Der Installationsspeicher; die Datei öffnet `expo-sqlite` erst beim ersten Zugriff. Nur für den Composition Root. */
export function installationMemory(): InstallationMemory {
  storage ??= new SQLiteStorage('installation.db');
  return storage;
}
