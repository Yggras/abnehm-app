import { Canvas, Group } from '@shopify/react-native-skia';
import { StyleSheet, View } from 'react-native';

import type { MomoSlot } from '@abnehm/contracts/island';
import type { ArtKey } from '@abnehm/game-rules/catalog';

import { color, radius, size } from '../design';
import { RigShape } from './MomoRig';
import { accessoryArt } from './rig/accessories';

// Vorschau eines Momo-Accessoires im Schrank und bei Momos Wunsch (#206): dieselbe Zeichnung wie am Rig, ohne
// Momo, mittig auf einer Kachel so groß wie die Objektvorschau. Hinter- und Vorderteil liegen übereinander.

const preview = size.islandTile;
/** Ausschnitt in Rig-Einheiten um den Steckplatz; Kopfstücke sitzen darüber, Halsstücke darunter (Designwert). */
const viewBox = 40;
const centerOffset: Readonly<Record<MomoSlot, number>> = { kopf: 5, hals: -4 };

export function AccessoryPreview({ art, slot }: Readonly<{ art: ArtKey; slot: MomoSlot }>) {
  const drawn = accessoryArt[art];
  const shapes = drawn === undefined ? [] : [...(drawn.hinten ?? []), ...drawn.vorn];
  const scale = preview / viewBox;
  return (
    <View style={styles.preview}>
      <Canvas style={styles.canvas}>
        <Group transform={[{ scale }, { translateX: viewBox / 2 }, { translateY: viewBox / 2 + centerOffset[slot] }]}>
          {shapes.map((shape, index) => (
            <RigShape key={index} shape={shape} />
          ))}
        </Group>
      </Canvas>
    </View>
  );
}

const styles = StyleSheet.create({
  preview: { width: preview, height: preview, borderRadius: radius.md, backgroundColor: color.surfaceSunken, overflow: 'hidden' },
  canvas: { width: preview, height: preview },
});
