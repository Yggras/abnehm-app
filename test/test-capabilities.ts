// Zentrale Registry der Testfähigkeiten (Spezifikation 0, Abschnitt 12; #112, #114). Sie führt jede
// Fähigkeit, die es nur in Test- und Development-Artefakten geben darf: Seed, Testuhr, Serveruhr,
// Fehler-Adapter, Transport-Fehlermodus, On-Device-Suite, Health-Attrappe, Fake der Produktquelle, Testfoto, LogBox-Schalter und ihr gemeinsames Gerüst. Test-Artefakte der App sind der
// Development Build und der E2E-Build (`APP_VARIANT=e2e`, ein Release-Binary für Maestro).
// `test/release-sperren.test.ts` prüft für jede registrierte Fähigkeit, dass weder das
// Produktions-Image des Backends noch das Produktions-Bundle der App sie enthält (Gegenprobe: die
// Development-Artefakte und das E2E-Bundle enthalten sie) und dass jede Datei in den Ordnern der
// Testfähigkeiten hier genau einer Fähigkeit gehört.
//
// Neue Testfähigkeit: Eintrag hier ergänzen (Module, Einstiege, Marker). Damit erhält sie ihre
// eigenen negativen Produktionsartefakt-Tests. Code der App erreicht sie nur über
// `apps/mobile/src/build-capabilities.ts`, Code des Backends nur aus `apps/backend/dev/`.

export type TestCapability = Readonly<{
  key: string;
  description: string;
  /** Repo-relative Dateien oder Ordner (mit `/` am Ende), die ausschließlich zu dieser Fähigkeit gehören. */
  modules: readonly string[];
  /** Einstiege, die es in Produktion nicht geben darf. */
  entries: Readonly<{
    /** HTTP-Routen des Development-Backends, `METHODE /pfad`. */
    backendRoutes?: readonly string[];
    /** Pfade der Deep Links in Development- und E2E-Build (`abnehmapp-dev://<pfad>`, `abnehmapp-e2e://<pfad>`). */
    deepLinks?: readonly string[];
    /** Server-Kommandos (Datei im Development-Image). */
    commands?: readonly string[];
  }>;
  /**
   * Zeichenfolgen aus dem Code der Fähigkeit, die auch ein minifiziertes Bundle behält, etwa
   * Routenpfade und Meldungstexte. Ihr Fehlen im Produktionsartefakt ist der zweite Nachweis neben den
   * Modulpfaden.
   */
  markers: readonly string[];
}>;

/**
 * Modul, das die Deep Links der Testfähigkeiten annimmt; es nennt jeden registrierten Pfad. Fehlt es im
 * Produktions-Bundle, kann dort kein Deep Link eine Testfähigkeit erreichen.
 */
export const deepLinkHandler = 'apps/mobile/src/test-capabilities/links.ts';

/** Gehört die repo-relative Datei zu einem der Module (Ordner mit `/` am Ende, sonst genau die Datei)? */
export const belongsTo = (file: string, modules: readonly string[]) =>
  modules.some((module) => (module.endsWith('/') ? file.startsWith(module) : file === module));

/** Ordner, deren Dateien vollständig Testfähigkeiten gehören (ohne Testdateien). */
export const testCapabilityRoots = ['apps/backend/dev/', 'apps/mobile/src/test-capabilities/', 'packages/contracts/seeds/'] as const;

export const testCapabilities: readonly TestCapability[] = [
  {
    key: 'seed',
    description: 'Seed-Mechanismus: Manifeste, Seed-Route und Seed-Kommando des Development-Backends, Seed-Deep-Link der App',
    modules: [
      'packages/contracts/seeds/',
      'apps/backend/dev/seed/',
      'apps/backend/dev/seed-command.ts',
      'apps/mobile/src/test-capabilities/seed/',
    ],
    entries: { backendRoutes: ['POST /dev/seed'], deepLinks: ['seed'], commands: ['apps/backend/dev/seed-command.ts'] },
    // Szenarien der Bereiche liegen als Module in `packages/contracts/seeds/`; `frisches_konto` (#138),
    // `solo-energie` und `rollenwahl-offen` (#180), `tage_ohne_app_oeffnung` und `zeitzonen_reisen`
    // (#131), `haelfte-voll` und `doppelausgabe` (#191), die Szenarien der Einstellungsseite „Ziele“ (#147) sowie
    // `feldkonflikt` (#194), `ereignisse-voll` (#202), `einladung-nach-entkopplung` (#120), `levelaufstieg-ausstehend` (#200), `formwechsel` (#204), `gebiet-43` und `endlos-49` (#205) sowie
    // `challenge-vorgeschlagen`, `challenge-verfallen` und `challenge-passt-nicht` (#210), `challenge-aktiv`, `challenge-geschafft`,
    // `challenge-abgelaufen` und `challenge-beendet` (#211), `projekt-abschluss` (#208), `momo-schrank` (#206) sowie
    // `budgetvorschlag-senken` und `budgetvorschlag-anheben` (#150), `onboarding-unterbrochen` und `zweites-geraet` (#146) sowie `zielgewicht-erreicht` (#152) prüft der Release-Test zusätzlich über ihre Schlüssel. `rollenwahl-offen` schreibt sich mit Bindestrich, weil `rollenwahl_offen` als Leer-Grund
    // von `momo.character` zu Recht im Produktions-Bundle steht.
    markers: [
      '/dev/seed', 'momo-insel-testpasswort', 'frisches_konto', 'solo-energie', 'rollenwahl-offen', 'tage_ohne_app_oeffnung', 'zeitzonen_reisen',
      'haelfte-voll', 'doppelausgabe', 'solo-haltemodus-schwanger', 'solo-haltemodus-essstoerung', 'solo-haltemodus-untergewicht', 'solo-budget-angehoben', 'solo-ziele-ab-morgen',
      'feldkonflikt', 'ereignisse-voll', 'einladung-nach-entkopplung', 'levelaufstieg-ausstehend', 'formwechsel', 'gebiet-43', 'endlos-49',
      'challenge-vorgeschlagen', 'challenge-verfallen', 'challenge-passt-nicht', 'challenge-aktiv', 'challenge-geschafft', 'challenge-abgelaufen',
      'challenge-beendet', 'projekt-abschluss', 'momo-schrank',
      'budgetvorschlag-senken', 'budgetvorschlag-anheben',
      'onboarding-unterbrochen', 'zweites-geraet',
      'zielgewicht-erreicht',
    ],
  },
  {
    key: 'testuhr',
    description: 'Steuerbare Testuhr: `@abnehm/clock/testing`, Konformitäts-Testkit und die Testuhr der App, die ein Seed stellt und der Uhr-Link vorstellt',
    modules: ['packages/clock/src/testing.ts', 'packages/clock/src/conformance.ts', 'apps/mobile/src/test-capabilities/clock.ts'],
    entries: { deepLinks: ['uhr'] },
    markers: ['@abnehm/clock/testing'],
  },
  {
    // #271: Das Development-Backend liest sie statt der Systemuhr; ihr Vertrag `ServerClockRequest`
    // liegt bei den Manifesten in `packages/contracts/seeds/` (Fähigkeit `seed`).
    key: 'serveruhr',
    description:
      'Steuerbare Serveruhr des Development-Backends: Seed-Route und Seed-Kommando stellen sie auf die Uhr des Manifests, `POST /dev/uhr` auf einen Zeitpunkt; die App stellt sie mit jeder Stellung ihrer Testuhr mit',
    modules: ['apps/backend/dev/server-clock.ts', 'apps/mobile/src/test-capabilities/server-clock.ts'],
    entries: { backendRoutes: ['POST /dev/uhr'] },
    markers: ['/dev/uhr'],
  },
  {
    key: 'fehler-adapter',
    description: 'Deterministisch steuerbare Transport-, Server-, Auth- und Storage-Fehler der App',
    modules: ['apps/mobile/src/test-capabilities/faults.ts'],
    entries: { deepLinks: ['fehler'] },
    markers: ['Fehler-Adapter'],
  },
  {
    // #113: benannte Profile über Fehler-Adapter und Testuhr; Registry samt Tests in `test/seed-varianten.ts`.
    key: 'laufzeitprofile',
    description: 'Benannte, deterministische Zeit-, Transport-, Auth-, Storage- und Serverfehler über Fehler-Adapter und Testuhr, gestellt per Link `profil`',
    modules: ['apps/mobile/src/test-capabilities/profiles.ts'],
    entries: { deepLinks: ['profil'] },
    markers: ['transport-antwort-verloren'],
  },
  {
    // #114: Maestros `setAirplaneMode` gibt es nur auf Android (https://docs.maestro.dev/api-reference/commands/setairplanemode).
    key: 'transport-fehlermodus',
    description: 'iOS-Ersatz für den Flugmodus im E2E-Build: `fehler?transport=offline` meldet dem Sync zusätzlich kein Netz, die Rückkehr zu `ok` eine Netzrückkehr',
    modules: ['apps/mobile/src/test-capabilities/network.ts'],
    entries: {},
    markers: ['Transport-Fehlermodus'],
  },
  {
    key: 'geraetetest',
    description: 'On-Device-Suite mit expo-sqlite (#114): Migration, Transaktionsrollback, Persistenz nach Neustart, Pull-Seite und Cursor atomar',
    modules: ['apps/mobile/src/test-capabilities/device-suite/'],
    entries: { deepLinks: ['geraetetest'] },
    markers: ['geraetetest_neustart'],
  },
  {
    // #161: Fake des `MealVisionAnalyzer` mit Erfolg, leerer Liste, Refusal, Schemaverstoß und
    // Zeitüberschreitung. Das produktive Backend baut seinen Analyzer nur aus dem Claude-Adapter.
    key: 'fake-fotoanalyse',
    description: 'Fake der KI-Fotoanalyse (`MealVisionAnalyzer`) für Tests und das Development-Backend, umstellbar über `POST /dev/fotoanalyse`',
    modules: ['apps/backend/dev/meal-vision/'],
    entries: { backendRoutes: ['POST /dev/fotoanalyse'] },
    markers: ['fake_fotoanalyse'],
  },
  {
    // #142: Fake des Expo-Push-Ports mit steuerbaren Tickets, Quittungen, Verbindungs- und Teilfehlern. Die
    // Integrationstests des Zustellers nutzen ihn direkt; das Development-Backend sendet wie das produktive
    // über den HTTP-Adapter, damit Gerätetests echte Pushes erhalten.
    key: 'fake-expo-push',
    description: 'Fake des Expo-Push-Ports für die Tests des Push-Zustellers; nur in Test-Artefakten, ohne Route und ohne Schalter',
    modules: ['apps/backend/dev/push/'],
    entries: {},
    markers: ['fake_expo_push'],
  },
  {
    // #183: Attrappe des Health-Plattform-Adapters mit den Szenarien aus Spezifikation 3, Abschnitt 9. Die
    // Integrationstests nutzen sie direkt, Development- und E2E-Build per Link `health`; im Produktionsbuild
    // gilt der Adapter der Plattform.
    key: 'health-attrappe',
    description: 'Deterministisch steuerbare Health-Attrappe (Plattform-Adapter) mit Szenarien, gestellt per Link `health?szenario=<name>`',
    modules: [
      'apps/mobile/src/health/testing/',
      'apps/mobile/src/test-capabilities/health.ts',
      'apps/mobile/src/test-capabilities/health-scenarios.ts',
    ],
    entries: { deepLinks: ['health'] },
    markers: ['health_attrappe'],
  },
  {
    // #160: Fake der `FoodProductSource` mit `found`, `not_found`, `incomplete`, 429/503 und Zeitüberschreitung
    // (Spezifikation 2, Abschnitt 13). Die Modultests nutzen ihn direkt, Development- und E2E-Build per Link
    // `produkt`, der auch einen Barcode für den nächsten Scanner hinterlegt; im Produktionsbuild fragt die App
    // nur Open Food Facts.
    key: 'fake-produktquelle',
    description: 'Fake der Produktquelle (Open Food Facts) samt Test-Scan, gestellt per Link `produkt?ergebnis=<modus>[&scan=<barcode>]`',
    modules: ['apps/mobile/src/nutrition/testing/fake-food-product-source.ts', 'apps/mobile/src/test-capabilities/food-products.ts'],
    entries: { deepLinks: ['produkt'] },
    markers: ['fake_produktquelle'],
  },
  {
    // #163: Testfoto der KI-Fotoerfassung. Der Link `foto?aufnahme=testbild` hinterlegt ein synthetisches JPEG,
    // das die nächste Kamera wie eine Aufnahme übernimmt: Der iOS-Simulator hat keine Kamera. Im Produktionsbuild
    // nimmt die App nur mit `takePictureAsync` auf.
    key: 'testfoto',
    description: 'Testfoto für die nächste Kamera der KI-Fotoerfassung, hinterlegt per Link `foto?aufnahme=testbild`',
    modules: ['apps/mobile/src/test-capabilities/test-photo.ts', 'apps/mobile/src/test-capabilities/test-photo-jpeg.ts'],
    entries: { deepLinks: ['foto'] },
    markers: ['testfoto_aufnahme'],
  },
  {
    // #354: blendet im Development Build die LogBox aus, damit ihre Meldungen Maestro-Abläufe im Dev-Modus
    // (`scripts/e2e-run --dev`) nicht verdecken. Im Release-Build gibt es keine LogBox.
    key: 'logbox',
    description: 'LogBox-Meldungen bis zum Neustart ausblenden, per Link `logbox?anzeige=aus`',
    modules: ['apps/mobile/src/test-capabilities/logbox.ts'],
    entries: { deepLinks: ['logbox'] },
    markers: ['logbox_aus'],
  },
  {
    // #125: speicherbasierter Fake des Mitteilungs-Ports (Spezifikation 5, Abschnitt 8). In Test-Artefakten
    // schaltet der Link `mitteilungen` bzw. ein Seed mit `notificationPermission` die App auf ihn um.
    key: 'mitteilungen',
    description:
      'Fake-Mitteilungs-Port mit steuerbarer Erlaubnis und steuerbaren Fehlern; in Test-Artefakten per Link `mitteilungen?erlaubnis=…` oder Seed statt des echten Ports',
    modules: ['apps/mobile/src/test-capabilities/notifications.ts'],
    entries: { deepLinks: ['mitteilungen'] },
    markers: ['Fake-Mitteilungs-Port'],
  },
  {
    // #187: Galerie des Momo-Rigs für Geräteprüfung und Impeccable-Critique; Momo selbst ist Produktcode.
    key: 'momo-galerie',
    description: 'Momo-Galerie: beide Formen in allen Stimmungen mit Accessoires und Momo im Insel-Canvas, per Link `momo-galerie?ansicht=heute|insel`',
    modules: ['apps/mobile/src/test-capabilities/momo-gallery/'],
    entries: { deepLinks: ['momo-galerie'] },
    markers: ['Momo-Galerie'],
  },
  {
    key: 'testgeruest',
    description: 'Gemeinsames Gerüst: Development-Server und -App des Backends, Eingang, Deep Links und Wirt der App-Testfähigkeiten',
    modules: [
      'apps/backend/dev/main.ts',
      'apps/backend/dev/app.ts',
      'apps/mobile/src/test-capabilities/index.tsx',
      'apps/mobile/src/test-capabilities/inbox.ts',
      'apps/mobile/src/test-capabilities/links.ts',
      'apps/mobile/src/test-capabilities/TestCapabilityHost.tsx',
      // Nur für Tests: Eingang mit neutralen Adaptern (#354); keine App-Datei importiert ihn.
      'apps/mobile/src/test-capabilities/testing/test-inbox.ts',
    ],
    entries: {},
    markers: ['Seed fehlgeschlagen'],
  },
];
