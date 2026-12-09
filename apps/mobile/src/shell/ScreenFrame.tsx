import { useIsFocused } from 'expo-router';
import { createContext, useContext, useLayoutEffect, useState, type ReactNode, type Ref } from 'react';
import { RefreshControl, ScrollView, StyleSheet, View, type ScrollViewInstance } from 'react-native';
import { SafeAreaView, useSafeAreaInsets, type Edge } from 'react-native-safe-area-context';

import { Button, color, IconButton, space, Text } from '../design';
import { closeRoute, type Presentation } from '../navigation';
import { MessageSlot } from './MessageHost';
import { shellTexts } from './texts';
import { SyncWarning } from './SyncWarning';
import { useSyncRefresh } from './SyncRefresh';

export type ScreenFrameProps = {
  title: string;
  presentation: Presentation;
  children: ReactNode;
  /** Auf Heute trägt der Personen-Kopf die große Überschrift; der Tabtitel bleibt klein zugänglich. */
  compactTabTitle?: boolean;
  onRefresh?: () => Promise<unknown>;
  /** Die scrollende Fläche, etwa um einen fokussierten Bereich in den Blick zu holen (`partner` mit `focus`, #126). */
  scrollRef?: Ref<ScrollViewInstance>;
};

/**
 * Kennung der scrollenden Inhaltsfläche jedes Bildschirmrahmens (`ScreenFrame`, `OnboardingFrame`).
 * Der Maestro-Teilablauf `e2e/teilablaeufe/link.yaml` wartet darauf, bevor er einen Deep Link öffnet (#276).
 */
export const screenScrollId = 'screen-scroll';

/** Kennung des festen Fußbereichs eines Bildschirmrahmens (`ScreenFooter`). */
export const screenFooterId = 'screen-footer';

/** Der Inhalt des Fußbereichs samt dem `ScreenFooter`, der ihn gesetzt hat. */
type Footer = Readonly<{ owner: object; content: ReactNode }>;
type PlaceFooter = (update: (current: Footer | null) => Footer | null) => void;

const FooterContext = createContext<PlaceFooter | null>(null);

/**
 * Fester Fußbereich des umgebenden `ScreenFrame`, etwa für Summe und Hauptaktion eines langen Entwurfs (#350):
 * Er steht unter der scrollenden Fläche und bleibt sichtbar, während der Inhalt darüber scrollt. Ein Bildschirm
 * wählt ihn, indem er `ScreenFooter` irgendwo in seinem Inhalt rendert; ohne `ScreenFooter` hat der Rahmen keinen
 * Fußbereich. So kann auch ein Schritt tief im Inhalt (der Fotoentwurf im Hinzufügen-Bildschirm) ihn setzen.
 * Der Inhalt wird im Rahmen gerendert, nicht an der Stelle von `ScreenFooter`: Kontexte, die erst der Inhalt des
 * Rahmens bereitstellt, sieht er nicht. Es gibt höchstens einen Fußbereich; der zuletzt gesetzte gilt.
 */
export function ScreenFooter({ children }: { children: ReactNode }) {
  const place = useContext(FooterContext);
  if (place === null) throw new Error('Integrationsfehler: ScreenFooter steht außerhalb eines ScreenFrame.');
  const [owner] = useState(() => ({}));
  // Vor dem Zeichnen, damit kein Bild ohne Fußbereich entsteht. Jeder Render des Bildschirms setzt den Inhalt neu
  // und rendert den Rahmen; dessen `children` sind dabei dasselbe Element, deshalb rendert React den Bildschirm
  // nicht erneut, und es entsteht keine Schleife. Den Owner braucht das Abmelden: Es entfernt nur den eigenen Inhalt.
  useLayoutEffect(() => place(() => ({ owner, content: children })), [place, owner, children]);
  useLayoutEffect(() => () => place((current) => (current?.owner === owner ? null : current)), [place, owner]);
  return null;
}

// Tabs enden über der Tab-Leiste, die den unteren sicheren Bereich selbst freihält.
const edges: Record<Presentation, Edge[]> = {
  tab: ['top', 'left', 'right'],
  page: ['top', 'left', 'right', 'bottom'],
  modal: ['top', 'left', 'right', 'bottom'],
  flow: ['top', 'left', 'right', 'bottom'],
};

/**
 * Rahmen eines Bildschirms je Darstellung: Tabs mit großem Titel, Seiten mit „Zurück“, modale
 * Abläufe mit „Fertig“, eigenständige Abläufe ohne beides. „Zurück“ und „Fertig“ kehren wie
 * System-Zurück zum Aufrufer zurück. Auf Wunsch hat er einen festen Fußbereich (`ScreenFooter`).
 * Seiten und modale Abläufe verdecken die Tab-Leiste; solange sie im Fokus sind, steht die
 * Meldung des Meldungs-Hosts deshalb an ihrem unteren Rand.
 */
export function ScreenFrame({ title, presentation, children, compactTabTitle = false, onRefresh, scrollRef }: ScreenFrameProps) {
  const [refreshing, setRefreshing] = useState(false);
  const refresh = useSyncRefresh();
  const pullToRefresh = onRefresh ?? (presentation === 'tab' || presentation === 'page' ? refresh : null);
  const focused = useIsFocused();
  const insets = useSafeAreaInsets();
  const [footer, setFooter] = useState<Footer | null>(null);
  const [footerHeight, setFooterHeight] = useState(0);
  return (
    <SafeAreaView edges={edges[presentation]} style={styles.screen}>
      {/* Auf iOS weicht der Inhalt der Tastatur aus (`automaticallyAdjustKeyboardInsets` gibt es nur dort; #119).
          `handled`: Ein Tipp auf einen Button oder Treffer wirkt auch bei offener Tastatur, statt sie nur zu
          schließen (https://reactnative.dev/docs/scrollview; #119, #155). */}
      <ScrollView ref={scrollRef} testID={screenScrollId} contentContainerStyle={styles.content} automaticallyAdjustKeyboardInsets keyboardShouldPersistTaps="handled" refreshControl={pullToRefresh ? (
        <RefreshControl refreshing={refreshing} onRefresh={() => {
          setRefreshing(true);
          void pullToRefresh().finally(() => setRefreshing(false));
        }} />
      ) : undefined}>
        {presentation === 'tab' ? (
          <Text variant={compactTabTitle ? 'label' : 'display'} accessibilityRole="header" style={compactTabTitle ? styles.compactTabTitle : styles.tabTitle}>
            {title}
          </Text>
        ) : (
          <View style={styles.bar}>
            {presentation === 'page' ? (
              <IconButton icon="back" accessibilityLabel={shellTexts.back} onPress={closeRoute} />
            ) : null}
            <Text variant="title" accessibilityRole="header" style={styles.barTitle}>
              {title}
            </Text>
            {presentation === 'modal' ? <Button label={shellTexts.done} variant="text" onPress={closeRoute} /> : null}
          </View>
        )}
        <SyncWarning />
        <FooterContext.Provider value={setFooter}>{children}</FooterContext.Provider>
      </ScrollView>
      {footer === null ? null : (
        <View testID={screenFooterId} style={styles.footer} onLayout={(event) => setFooterHeight(event.nativeEvent.layout.height)}>
          {footer.content}
        </View>
      )}
      {/* Die Meldung steht über dem Fußbereich, damit sie seine Hauptaktion nicht verdeckt. */}
      {presentation !== 'tab' && focused ? (
        <View style={[styles.messages, { bottom: insets.bottom + space[4] + (footer === null ? 0 : footerHeight) }]} pointerEvents="box-none">
          <MessageSlot />
        </View>
      ) : null}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: color.surfaceBase },
  content: { padding: space[4], gap: space[4] },
  tabTitle: { paddingTop: space[4] },
  compactTabTitle: { paddingTop: space[2] },
  bar: { flexDirection: 'row', alignItems: 'center', gap: space[3] },
  barTitle: { flex: 1 },
  footer: {
    gap: space[3],
    paddingHorizontal: space[4],
    paddingVertical: space[3],
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: color.line,
    backgroundColor: color.surfaceBase,
  },
  messages: { position: 'absolute', left: 0, right: 0 },
});
