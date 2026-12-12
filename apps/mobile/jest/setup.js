/* global jest */
// Worklets, Reanimated und Gesture Handler im Test (#182), jeweils nach der Doku des Pakets:
// - Worklets mit ihrer Jest-Attrappe (https://docs.swmansion.com/react-native-worklets/docs/guides/testing);
//   sie liefert auch die UI-Laufzeit, die Gesture Handler beim Laden anbindet;
// - Reanimated über `setUpTests` (https://docs.swmansion.com/react-native-reanimated/docs/guides/testing);
// - Gesture Handler mit den Attrappen seines Pakets (`react-native-gesture-handler/jestSetup`).
jest.mock('react-native-worklets', () => require('react-native-worklets/src/mock'));
require('react-native-reanimated').setUpTests();
require('react-native-gesture-handler/jestSetup');

// Skia zeichnet im Test nur, wo eine Testdatei CanvasKit lädt (`jest/skia-environment.js`) und Skia
// selbst mockt, etwa `src/island/IslandView.test.tsx`. Alle anderen Tests, auch die echte App in
// `src/shell/AppShell.test.tsx`, bekommen eine Attrappe ohne Zeichnung. Neue Skia-Bausteine gehören
// hier dazu.
jest.mock('@shopify/react-native-skia', () => {
  const { View } = require('react-native');
  const nothing = () => null;
  const { createElement } = require('react');
  // Die Strichelung bleibt als View mit ihren Intervallen sichtbar, etwa für das Zielgewicht im Gewichtsdiagramm (#177).
  const DashPathEffect = (props) => createElement(View, { testID: 'skia-dash-path-effect', ...props });
  return { Canvas: View, Circle: nothing, DashPathEffect, Fill: nothing, Group: nothing, Oval: nothing, Path: nothing, PathOp: {}, Skia: { Path: { MakeFromSVGString: nothing, MakeFromOp: nothing } }, useFont: nothing };
});

// Victory Native (#177) zeichnet mit Skia; im Test ersetzt es eine Attrappe ohne Zeichnung. Sie ruft die
// Zeichenfunktion des Diagramms mit den Punkten der übergebenen Daten auf (x und y unskaliert) und legt das
// Diagramm und jede Reihe (`Line`, `Scatter`) als View mit ihren Eigenschaften ab. So prüfen Tests die
// übergebenen Reihen, keine Pixel.
jest.mock('victory-native', () => {
  const { createElement } = require('react');
  const { View } = require('react-native');
  const series = (type) =>
    function Series({ children, ...props }) {
      return createElement(View, { testID: `victory-${type}`, ...props }, children);
    };
  function CartesianChart({ data, xKey, yKeys, domain, children }) {
    const points = Object.fromEntries(yKeys.map((key) => [key, data.map((row) => ({ x: row[xKey], xValue: row[xKey], y: row[key], yValue: row[key] }))]));
    const bounds = { left: 0, right: 0, top: 0, bottom: 0 };
    const scale = (value) => value;
    return createElement(View, { testID: 'victory-chart', domain }, children({ points, chartBounds: bounds, xScale: scale, yScale: scale, xTicks: [], yTicks: [], canvasSize: { width: 0, height: 0 } }));
  }
  return { CartesianChart, Line: series('line'), Scatter: series('scatter') };
});

// Mitteilungs-Port (#125): Die Jest-Attrappe von expo-notifications ist unvollständig (etwa
// `setNotificationHandler`). Tests mit der echten App, etwa `src/shell/AppShell.test.tsx`, sprechen
// deshalb mit dem Fake der Testfähigkeit `mitteilungen` wie ein frisch installiertes Gerät.
// `src/notifications/expo-port.test.ts` prüft den echten Adapter gegen eine eigene Attrappe.
jest.mock('../src/notifications/expo-port', () => ({
  expoNotificationPort: require('../src/test-capabilities/notifications').createFakeNotificationPort({ permission: 'undetermined' }),
}));

// Health-Plattform des Geräts (#193): HealthKit lädt beim Import ein natives Nitro-Modul, das es in Jest
// nicht gibt. Tests mit der echten App bekommen deshalb eine Plattform ohne Health; den HealthKit-Adapter
// prüft `src/health/healthkit.test.ts` mit einer Attrappe des Clients, den Import die Attrappe der Naht.
jest.mock('../src/health/device-platform', () => ({
  deviceHealthPlatform: () => require('../src/health/platform').unavailableHealthPlatform('apple_health'),
}));

// Installationsspeicher (#140): `expo-sqlite/kv-store` braucht das native Modul. Tests mit der echten App
// bekommen den Speicher im Arbeitsspeicher wie eine frische Installation; das Onboarding-Modul prüft
// `src/onboarding/onboarding.test.ts` mit dem eigenen Speicher des Testgeräts (`testing/harness.ts`).
jest.mock('../src/local-db/installation-memory', () => {
  const memory = require('../src/local-db/testing/installation-memory').createMemoryInstallationMemory();
  return { installationMemory: () => memory };
});
