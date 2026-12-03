import { defineConfig, globalIgnores } from 'eslint/config';
import expoConfig from 'eslint-config-expo/flat.js';
import tseslint from 'typescript-eslint';

import abnehm from './eslint/abnehm-plugin.js';

// Globale Objekte für Netzwerk, Plattform und Laufzeitumgebung. Im Vertragsmodul und in der Uhr
// verboten; die tsconfig beider Pakete kennt sie ohnehin nicht (keine DOM- und Node-Typen).
const platformGlobals = [
  'fetch',
  'XMLHttpRequest',
  'WebSocket',
  'EventSource',
  'window',
  'document',
  'navigator',
  'localStorage',
  'sessionStorage',
  'process',
  'Buffer',
  'require',
  '__dirname',
  '__filename',
].map((name) => ({ name, message: 'Plattform- und Netzwerk-APIs gehören nicht in dieses Paket.' }));

/** Erlaubt nur die genannten Pakete und relative Importe; alles andere ist verboten. */
function onlyImports(allowed, message) {
  const alternatives = [...allowed.map((name) => `${name.replace('/', '\\/')}(?:\\/|$)`), '\\.{1,2}\\/'];
  return {
    'no-restricted-imports': ['error', { patterns: [{ regex: `^(?!${alternatives.join('|')})`, message }] }],
    'no-restricted-globals': ['error', ...platformGlobals],
    'no-restricted-syntax': [
      'error',
      { selector: 'ImportExpression', message: 'Dynamische Importe umgehen die Importgrenze.' },
    ],
  };
}

const testOnlyClock = {
  group: ['@abnehm/clock/testing', '@abnehm/clock/conformance'],
  message: 'Testuhr und Konformitäts-Testkit sind nur in Testdateien erlaubt.',
};

const testOnlyFixtures = {
  group: ['@abnehm/contracts/fixtures', '@abnehm/game-rules/fixtures'],
  message: 'Fixtures von Vertragsmodul und Spielregeln sind nur in Testdateien erlaubt.',
};

const gameRulesImports = onlyImports(
  ['@abnehm/contracts'],
  'Die Spielregeln sind rein: nur das Vertragsmodul und eigene Dateien, keine Bibliotheks-, Netzwerk- oder Plattform-APIs.',
);

/** Ausdrücke, die Zeitpunkt oder Zone der Laufzeit lesen. */
const readsCurrentTime = {
  now: "CallExpression[callee.object.name='Date'][callee.property.name='now']",
  date: "NewExpression[callee.name='Date'][arguments.length=0], CallExpression[callee.name='Date']",
  zone: "CallExpression[callee.property.name='resolvedOptions']",
};

const testOnlySeeds = {
  group: ['@abnehm/contracts/seeds'],
  message: 'Seed-Manifeste gibt es nur in Tests und Testfähigkeiten (apps/backend/dev/, apps/mobile/src/test-capabilities/).',
};

/** App-Code erreicht die Testfähigkeiten nur über die Compile-time-Grenze `src/build-capabilities.ts` (#112). */
const testCapabilitiesViaGate = {
  regex: '(^|/)test-capabilities(/|$)',
  allowTypeImports: true,
  message: 'Testfähigkeiten nur über `testCapabilities` aus src/build-capabilities.ts; sonst gelangen sie ins Produktions-Bundle.',
};

/** Produktionscode des Backends kennt das Development-Backend nicht; das Produktions-Image hat es nicht (#112). */
const noDevelopmentBackend = {
  regex: '^(\\.\\./)+dev(/|$)',
  message: 'apps/backend/dev/ gehört nur ins Development-Image.',
};

const backendTypesOnly = {
  group: ['@abnehm/backend', '@abnehm/backend/*'],
  allowTypeImports: true,
  message: 'Die App nutzt vom Backend nur Typen (Hono RPC), nie Laufzeitcode.',
};

/** Importgrenze eines Partner-Projectors, der nur die Tabellen `ownTables` seines Bereichs lesen darf. */
function projectorBoundary(file, ownTables) {
  return {
    files: [file],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            testOnlyClock,
            testOnlyFixtures,
            testOnlySeeds,
            noDevelopmentBackend,
            {
              group: ['../db/schema/index.ts'],
              allowImportNames: ownTables,
              message: 'Ein Projector liest nur die Tabellen seines Bereichs, keine fremden Bereichstabellen.',
            },
            {
              regex: '^\\.\\.?/(?!db/schema/index\\.ts$|partner-projections/projector\\.ts$)',
              message: 'Ein Projector bekommt fremde Module als Reader-Port injiziert, statt sie zu importieren.',
            },
          ],
        },
      ],
    },
  };
}

export default defineConfig([
  globalIgnores([
    '**/node_modules/',
    '**/.expo/',
    'apps/mobile/ios/',
    'apps/mobile/android/',
    'prototypes/',
    'spikes/',
    '.claude/',
    '.pi/',
  ]),

  {
    files: ['**/*.{js,mjs,cjs,ts}'],
    ignores: ['apps/mobile/**'],
    extends: [tseslint.configs.recommended],
  },
  {
    files: ['apps/mobile/**/*.{js,jsx,ts,tsx}'],
    extends: [expoConfig],
    settings: { 'import/resolver': { typescript: { project: 'apps/mobile/tsconfig.json' } } },
  },
  {
    files: ['**/*.{ts,tsx}'],
    rules: {
      '@typescript-eslint/consistent-type-imports': ['error', { fixStyle: 'inline-type-imports' }],
    },
  },

  // Importgrenzen
  {
    files: ['packages/contracts/src/**', 'packages/contracts/fixtures/**'],
    rules: onlyImports(
      ['zod'],
      'Das Vertragsmodul ist frameworkarm: nur Zod und eigene Dateien, keine React-, Drizzle-, Netzwerk- oder Plattform-APIs.',
    ),
  },
  {
    files: ['packages/clock/src/**'],
    rules: onlyImports(
      ['@abnehm/contracts'],
      'Die Uhr nutzt nur das Vertragsmodul und den Sprachstandard (Date, Intl).',
    ),
  },
  {
    // Spielregeln und Spielkatalog (#179): kein I/O, auch keine Uhr; Zeitpunkte kommen als Fakten herein.
    files: ['packages/game-rules/src/**', 'packages/game-rules/content/**', 'packages/game-rules/fixtures/**'],
    rules: {
      ...gameRulesImports,
      'no-restricted-syntax': [
        ...gameRulesImports['no-restricted-syntax'],
        {
          selector: Object.values(readsCurrentTime).join(', '),
          message: 'Die Spielregeln lesen weder Uhr noch Zone; Zeitpunkt und lokaler Tag kommen als Fakten herein.',
        },
      ],
    },
  },
  {
    files: ['apps/backend/src/**'],
    rules: { 'no-restricted-imports': ['error', { patterns: [testOnlyClock, testOnlyFixtures, testOnlySeeds, noDevelopmentBackend] }] },
  },
  // Partner-Projectors (Spezifikation 0, Abschnitt 5): nur die Tabellen ihres Bereichs und der Projector-Vertrag;
  // alles andere, etwa der `PlanReader`, kommt als injizierter Reader-Port. Tracker seit #181, Ernährung seit #167.
  projectorBoundary('apps/backend/src/trackers/partner-summaries.ts', ['sportEntry', 'waterEntry', 'weightEntry']),
  projectorBoundary('apps/backend/src/nutrition/partner-summary.ts', ['nutritionEntry']),
  {
    // Development-Backend (#112): darf die Seed-Manifeste nutzen, aber weder Testuhr noch Vertrags-Fixtures.
    files: ['apps/backend/dev/**'],
    rules: { 'no-restricted-imports': ['error', { patterns: [testOnlyClock, testOnlyFixtures] }] },
  },
  {
    // Bereichscode liest Zeitpunkt, Zone und lokalen Tag nur über die Uhr (`@abnehm/clock`).
    // Einzige Ausnahme ist der Geräteadapter der App, der Systemzeit und Gerätezone kapselt.
    files: ['apps/*/src/**', 'apps/backend/dev/**'],
    ignores: ['**/*.test.{ts,tsx}', 'apps/mobile/src/clock/**'],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector: readsCurrentTime.now,
          message: 'Die aktuelle Zeit kommt aus der Uhr (useClock() bzw. Clock), nicht aus Date.now().',
        },
        {
          selector: readsCurrentTime.date,
          message: 'Die aktuelle Zeit kommt aus der Uhr (useClock() bzw. Clock), nicht aus Date().',
        },
        {
          selector: readsCurrentTime.zone,
          message: 'Die Zeitzone kommt aus der Uhr (reading.timeZone), nicht aus Intl.',
        },
      ],
    },
  },
  // Die App: vom Backend nur Typen; Testuhr nur in Tests; die Gerätezone nur im Geräteadapter.
  // Spätere Blöcke ersetzen die Regel der früheren für dieselbe Datei vollständig.
  {
    files: ['apps/mobile/src/**'],
    rules: { 'no-restricted-imports': ['error', { patterns: [backendTypesOnly, testOnlyClock, testOnlyFixtures, testOnlySeeds, testCapabilitiesViaGate] }] },
  },
  {
    files: ['apps/mobile/src/**'],
    ignores: ['apps/mobile/src/clock/**', '**/*.test.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [{ name: 'expo-localization', message: 'Die Gerätezone kommt aus der Uhr (useClock()).' }],
          patterns: [backendTypesOnly, testOnlyClock, testOnlyFixtures, testOnlySeeds, testCapabilitiesViaGate],
        },
      ],
    },
  },
  {
    // Die Grenze selbst lädt die Testfähigkeiten; im Produktions-Bundle fallen sie weg, weil `__DEV__` und
    // `EXPO_PUBLIC_E2E_BUILD` dort konstant falsch sind (#112, #114).
    files: ['apps/mobile/src/build-capabilities.ts'],
    rules: { 'no-restricted-imports': ['error', { patterns: [backendTypesOnly, testOnlyClock, testOnlyFixtures, testOnlySeeds] }] },
  },
  {
    // Testfähigkeiten der App (#112): Seed-Manifeste und Testuhr erlaubt, Vertrags-Fixtures nicht.
    files: ['apps/mobile/src/test-capabilities/**'],
    ignores: ['**/*.test.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [{ name: 'expo-localization', message: 'Die Gerätezone kommt aus der Uhr (useClock()).' }],
          patterns: [backendTypesOnly, testOnlyFixtures],
        },
      ],
    },
  },
  {
    // Test-Helfer unter `testing/` dürfen die Test-Entitäten aus den Vertrags-Fixtures nutzen; App-Code
    // importiert sie nie, so gelangen sie nicht ins Bundle.
    files: ['apps/mobile/src/**/testing/**'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [{ name: 'expo-localization', message: 'Die Gerätezone kommt aus der Uhr (useClock()).' }],
          patterns: [backendTypesOnly, testOnlyClock],
        },
      ],
    },
  },
  // Design-System: Farben nur aus den Tokens; Plattformbibliotheken nur hinter ihrem Projektmodul.
  {
    files: ['apps/mobile/src/**/*.{ts,tsx}'],
    ignores: ['**/*.test.{ts,tsx}', 'apps/mobile/src/design/tokens.ts'],
    plugins: { abnehm },
    rules: {
      'abnehm/token-farben': 'error',
      'abnehm/bibliotheksgrenzen': [
        'error',
        [
          {
            modules: ['expo-haptics'],
            allowedIn: ['apps/mobile/src/haptics/'],
            message: 'Haptik läuft über `Haptics.feedback(kind)` aus apps/mobile/src/haptics/.',
          },
          {
            modules: ['@expo/ui'],
            allowedIn: ['apps/mobile/src/design/native/'],
            message: 'Native Elemente kommen als Hüllen aus dem Design-System (Sheet, Switch, DateTimePicker, ContextMenu).',
          },
          {
            modules: ['expo-font', '@expo-google-fonts'],
            allowedIn: ['apps/mobile/src/design/fonts.ts'],
            message: 'Schriften lädt `useDesignFonts()`; Texte nutzen `Text` mit einem Textstil.',
          },
          {
            // Auch `useLiveQuery` von Drizzle: Beobachtet wird über `LocalDatabase.observe`, das den Kontowechsel kennt.
            modules: ['expo-sqlite', 'drizzle-orm/expo-sqlite'],
            allowedIn: [
              'apps/mobile/src/local-db/expo-connection.ts',
              'apps/mobile/src/local-db/migrate.ts',
              'apps/mobile/src/local-db/CatalogProvider.tsx',
              'apps/mobile/src/local-db/installation-memory.ts',
            ],
            message: 'Die lokale Datenbank läuft über `LocalDatabases`, Kataloge über `CatalogProvider`, der Installationsspeicher über `installationMemory` aus apps/mobile/src/local-db/.',
          },
          {
            modules: ['better-sqlite3', 'drizzle-orm/better-sqlite3'],
            allowedIn: ['apps/mobile/src/local-db/testing/'],
            message: 'better-sqlite3 ist in der App nur der Test-Adapter der lokalen Datenbank (local-db/testing/); außerhalb von src/ baut es den BLS-Katalog (scripts/bls-catalog/).',
          },
          {
            // Nur flüchtige Orchestrierung der Online-Abläufe; Fachdaten liegen in SQLite, nie im Query-Cache.
            modules: ['@tanstack/react-query'],
            allowedIn: ['apps/mobile/src/online/'],
            message: 'Online-Abläufe laufen über die Hooks aus apps/mobile/src/online/.',
          },
          {
            // Spezifikation 2, Abschnitt 8 (#163): Verkleinern und Löschen des Fotos nur im Geräte-Adapter der
            // Fotoanalyse; das Testfoto der Testfähigkeiten schreibt seine Datei ebenfalls in den Cache.
            modules: ['expo-image-manipulator', 'expo-file-system'],
            allowedIn: ['apps/mobile/src/nutrition/device-photo-files.ts', 'apps/mobile/src/test-capabilities/test-photo.ts'],
            message: 'Fotodateien laufen über `PhotoFiles` (apps/mobile/src/nutrition/device-photo-files.ts).',
          },
          {
            modules: ['expo-secure-store'],
            allowedIn: ['apps/mobile/src/auth/secure-session-store.ts'],
            message: 'Die Sitzung liegt nur über das Auth-Modul in SecureStore (apps/mobile/src/auth/).',
          },
          {
            // Spezifikation 5, Abschnitt 8: der Mitteilungs-Port ist die einzige Stelle mit Zugriff darauf (#125).
            modules: ['expo-notifications'],
            allowedIn: ['apps/mobile/src/notifications/expo-port.ts'],
            message: 'Mitteilungen laufen über den Mitteilungs-Port aus apps/mobile/src/notifications/.',
          },
          {
            // Spezifikation 3, Abschnitt 2 (#195): Bibliothekstypen bleiben im Adapter, hinaus gehen nur normalisierte Datensätze.
            modules: ['react-native-health-connect'],
            allowedIn: ['apps/mobile/src/health/health-connect.ts', 'apps/mobile/src/health/device-platform.android.ts'],
            message: 'Health Connect läuft über den Health-Plattform-Adapter aus apps/mobile/src/health/.',
          },
          {
            // Spezifikation 3, Abschnitt 2 (#193): wie Health Connect; Bibliothekstypen bleiben im Adapter.
            modules: ['@kingstinct/react-native-healthkit', '@react-native-healthkit/core', 'react-native-nitro-modules'],
            allowedIn: ['apps/mobile/src/health/healthkit.ts', 'apps/mobile/src/health/device-platform.ts', 'apps/mobile/src/app-config.test.ts'],
            message: 'HealthKit läuft über den Health-Plattform-Adapter aus apps/mobile/src/health/.',
          },
        ],
      ],
    },
  },
  {
    // Auch die System-Einstellungen öffnet nur der Mitteilungs-Port (Spezifikation 5, Abschnitt 8; #125).
    files: ['apps/mobile/src/**/*.{ts,tsx}'],
    ignores: ['**/*.test.{ts,tsx}', 'apps/mobile/src/notifications/expo-port.ts'],
    rules: {
      'no-restricted-properties': [
        'error',
        { object: 'Linking', property: 'openSettings', message: 'Die System-Einstellungen öffnet `useNotifications().openSettings()` über den Mitteilungs-Port (apps/mobile/src/notifications/).' },
      ],
    },
  },
  {
    // Tests dürfen Testuhr und Testkit nutzen und expo-localization mocken.
    files: ['apps/mobile/src/**/*.test.{ts,tsx}'],
    rules: { 'no-restricted-imports': ['error', { patterns: [backendTypesOnly] }] },
  },
]);
