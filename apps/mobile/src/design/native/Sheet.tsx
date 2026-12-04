import { BottomSheet, RNHostView } from '@expo/ui';
import { useState, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { color, size, space } from '../tokens';

export type SheetProps = {
  visible: boolean;
  /** Wird aufgerufen, wenn die Person das Sheet wegwischt, die Abdunklung antippt oder zurück geht. */
  onClose: () => void;
  /** Gebrandeter Inhalt; höchstens eine Primär-Aktion, keine Sheets in Sheets. */
  children: ReactNode;
  /** `full` für Formulare mit Tastatur oder langen Inhalten; ohne Angabe passt es sich dem Inhalt an. */
  height?: 'content' | 'full';
};

/**
 * Sheet-Container über `@expo/ui`: Griff, Abdunklung und Wischgeste sind nativ, der Inhalt ist
 * gebrandet (https://docs.expo.dev/versions/v58.0.0/sdk/ui/universal/bottomsheet/).
 *
 * Der Inhalt steht in einem `RNHostView`: Das Sheet liegt in einem eigenen Fenster, in dem sonst
 * niemand Berührungen an React Native weitergibt. Bei `content` nimmt der Host die Breite des
 * Sheets und die Höhe des Inhalts, sodass das Sheet weder zu hoch noch zu schmal wird. Sockelkanten
 * (`boxShadow`) zählen nicht zur gemessenen Höhe; Platz dafür hält der Host unten frei.
 */
export function Sheet({ visible, onClose, children, height = 'content' }: SheetProps) {
  const full = height === 'full';
  return (
    <BottomSheet
      isPresented={visible}
      onDismiss={onClose}
      containerColor={color.surfaceCard}
      scrimColor={color.surfaceOverlay}
      contentPadding={space[5]}
      snapPoints={full ? ['full'] : undefined}
    >
      {full ? (
        <FullHeightContent>{children}</FullHeightContent>
      ) : (
        <RNHostView matchContents={{ vertical: true }}>
          <View style={styles.content}>{children}</View>
        </RNHostView>
      )}
    </BottomSheet>
  );
}

/**
 * Inhalt eines Sheets in voller Höhe. Im eigenen Fenster misst `RNHostView` den React-Native-Inhalt an sich
 * selbst: Mit `flex: 1` wurde er so hoch wie eine lange Liste, das native Sheet schnitt ihn ab, und eine
 * `ScrollView` darin hatte nichts zu scrollen (Gerätelauf #214: 1997 dp Inhalt bei 915 dp Bildschirm im
 * Emulator `medium_phone`; ebenso im Simulator iPhone SE). Ohne Inhalt meldet der Host über `onLayout` die
 * Größe des nativen Containers. Der Inhalt kommt deshalb erst mit dieser Höhe dazu und folgt ihr danach
 * (beobachtet: 801, 788, dann 777,5 dp beim Öffnen auf Android; 607 pt auf dem iPhone SE). Mit Inhalt von
 * Anfang an griff eine spätere feste Höhe nicht mehr, und ein Neuanlegen blieb auf Android leer.
 */
function FullHeightContent({ children }: { children: ReactNode }) {
  const [height, setHeight] = useState<number | null>(null);
  return (
    <RNHostView matchContents={false} onLayout={(event) => setHeight(event.nativeEvent.layout.height)}>
      {height === null ? <View style={styles.fill} /> : <View style={{ height }}>{children}</View>}
    </RNHostView>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  content: { paddingBottom: size.plinthDepth },
});
