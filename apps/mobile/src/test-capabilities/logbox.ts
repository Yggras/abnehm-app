import { LogBox } from 'react-native';

// LogBox aus in Test-Artefakten (#354), Testfähigkeit `logbox` (`test/test-capabilities.ts`): Der Link
// `logbox?anzeige=aus` blendet die Meldungen der LogBox bis zum nächsten Neustart der App aus. Anlass: Im
// Development Build unter Android verdeckte die Meldung „[sitzung] Error: Unable to get Firebase Messaging …“
// die Tab-Leiste, und Maestro tippte auf sie statt auf „Heute“ (03.12.2026). `scripts/e2e-run --dev` öffnet
// den Link deshalb vor jedem Ablauf (`apps/mobile/e2e/teilablaeufe/link.yaml`). Abschalten per
// `LogBox.ignoreAllLogs()` nach https://reactnative.dev/docs/debugging. Im Release-Build, also auch im
// E2E-Build, gibt es keine LogBox (gleiche Quelle); `ignoreAllLogs` ist dort ein leerer Stub
// (`react-native/Libraries/LogBox/LogBox.js`, Zweig ohne `__DEV__`, react-native 0.88.0).

/**
 * Kennung der Testfähigkeit und zugleich der Status, den der Eingang nach dem Link meldet (`inbox.ts`); der
 * Release-Test sucht sie als Marker im Produktions-Bundle.
 */
export const logBoxMarker = 'logbox_aus';

export type TestLogBox = Readonly<{
  /** Blendet alle LogBox-Meldungen aus, bis die App neu startet. */
  silence(): void;
}>;

export const testLogBox: TestLogBox = {
  silence() {
    LogBox.ignoreAllLogs(true);
  },
};
