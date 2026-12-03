import type { InstallationMemory } from '../installation-memory';

/** Installationsspeicher im Arbeitsspeicher, wie auf einer frischen Installation; nur in Jest. */
export type MemoryInstallationMemory = InstallationMemory & {
  /** Der aktuelle Inhalt, etwa um ihn nach einem Testschritt wiederherzustellen. */
  snapshot(): ReadonlyMap<string, string>;
  restore(entries: ReadonlyMap<string, string>): void;
};

export function createMemoryInstallationMemory(): MemoryInstallationMemory {
  const memory = new Map<string, string>();
  return {
    getItemSync: (key) => memory.get(key) ?? null,
    setItemSync: (key, value) => void memory.set(key, value),
    snapshot: () => new Map(memory),
    restore(entries) {
      memory.clear();
      for (const [key, value] of entries) memory.set(key, value);
    },
  };
}
