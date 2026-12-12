import type { EntityId } from '@abnehm/contracts/base';
import { ScrollView, StyleSheet, View } from 'react-native';

import { boxShadow, Button, color, radius, size, space, Text } from '../design';
import type { IncomingGift, StorageItem, StorageKind } from './object-options';
import { ObjectPreview } from './ObjectPreview';
import { objectTexts } from './texts';

// Inhalt des Lager-Sheets (Spezifikation 4, Abschnitt 7; #194), geöffnet über „Lager“ in der Leiste:
// eingelagerte und verdrängte Objekte, Geschenke, Challenge-Deko und Deko, jeweils mit „Platzieren“.
// Platzieren startet den Modus, in dem die passenden freien eigenen Felder leuchten; es ist kostenlos.
// Gibt es kein passendes freies Feld, steht das neutral in der Zeile. Wie das Bau-Sheet in voller Höhe mit
// scrollender Liste (#192).
//
// Deko schenken (#198): Deko bietet zusätzlich „Verschenken“. Ein vorgemerktes Stück trägt den Vermerk für den
// Partner und bietet statt „Platzieren“ nur „Zurückziehen“. Geschenke des Partners stehen oben unter „Geschenke für
// dich“ mit Annehmen und Ablehnen; dorthin führt die Karte auf „Wir“. Gebautes ist nie verschenkbar.

export type StorageSheetProps = Readonly<{
  items: readonly StorageItem[];
  incoming: readonly IncomingGift[];
  partnerName: string;
  onPlace(item: StorageItem): void;
  onGift(item: StorageItem): void;
  onWithdrawGift(actionId: EntityId): void;
  onAcceptGift(gift: IncomingGift): void;
  onDeclineGift(gift: IncomingGift): void;
}>;

export function StorageSheet({ items, incoming, partnerName, onPlace, onGift, onWithdrawGift, onAcceptGift, onDeclineGift }: StorageSheetProps) {
  return (
    <View style={styles.sheet}>
      <Text variant="title" accessibilityRole="header">
        {objectTexts.storageTitle}
      </Text>
      {items.length === 0 && incoming.length === 0 ? (
        <Text tone="inkMuted">{objectTexts.storageEmpty}</Text>
      ) : (
        <ScrollView testID="lager" style={styles.scroll} contentContainerStyle={styles.list}>
          {incoming.length > 0 && (
            <>
              <Text variant="bodyStrong" accessibilityRole="header">
                {objectTexts.incomingTitle}
              </Text>
              {incoming.map((gift) => (
                <View key={gift.actionId} style={[styles.row, styles.incoming]} testID="geschenk-fuer-dich">
                  <ObjectPreview art={gift.art} />
                  <View style={styles.text}>
                    <Text variant="bodyStrong">{gift.name}</Text>
                    <Text variant="label" tone="inkMuted">
                      {gift.accepted ? objectTexts.giftAccepted : objectTexts.kind.geschenk(gift.from)}
                    </Text>
                  </View>
                  {!gift.accepted && (
                    <View style={styles.actions}>
                      <Button compact label={objectTexts.acceptGift} accessibilityLabel={objectTexts.acceptGiftLabel(gift.name)} onPress={() => onAcceptGift(gift)} />
                      <Button compact variant="secondary" label={objectTexts.declineGift} accessibilityLabel={objectTexts.declineGiftLabel(gift.name)} onPress={() => onDeclineGift(gift)} />
                    </View>
                  )}
                </View>
              ))}
              {items.length > 0 && (
                <Text variant="bodyStrong" accessibilityRole="header">
                  {objectTexts.ownTitle}
                </Text>
              )}
            </>
          )}
          {items.map((item) => {
            const { gift } = item;
            return (
              <View key={item.id} style={styles.row}>
                <ObjectPreview art={item.art} />
                <View style={styles.text}>
                  <Text variant="bodyStrong">{item.name}</Text>
                  <Text variant="label" tone={gift.type === 'vorgemerkt' ? 'hint' : 'inkMuted'}>
                    {gift.type === 'vorgemerkt' ? objectTexts.reservedFor(partnerName) : kindText(item.kind)}
                  </Text>
                </View>
                <View style={styles.actions}>
                  {gift.type === 'vorgemerkt' ? (
                    <Button
                      compact
                      variant="secondary"
                      label={objectTexts.withdrawGift}
                      accessibilityLabel={objectTexts.withdrawGiftLabel(item.name)}
                      onPress={() => onWithdrawGift(gift.actionId)}
                    />
                  ) : (
                    <>
                      {item.canPlace ? (
                        <Button compact variant="secondary" label={objectTexts.place} accessibilityLabel={objectTexts.placing(item.name)} onPress={() => onPlace(item)} />
                      ) : (
                        <Text variant="label" tone="inkMuted" style={styles.noField}>
                          {objectTexts.noFieldForItem}
                        </Text>
                      )}
                      {gift.type === 'verschenkbar' && (
                        <Button compact variant="text" label={objectTexts.gift} accessibilityLabel={objectTexts.giftLabel(item.name, partnerName)} onPress={() => onGift(item)} />
                      )}
                    </>
                  )}
                </View>
              </View>
            );
          })}
        </ScrollView>
      )}
    </View>
  );
}

function kindText(kind: StorageKind): string {
  switch (kind.type) {
    case 'gebaut':
      return objectTexts.kind.gebaut(kind.level);
    case 'geschenk':
      return objectTexts.kind.geschenk(kind.from);
    case 'challenge':
      return objectTexts.kind.challenge;
    case 'deko':
      return objectTexts.kind.deko;
  }
}

const styles = StyleSheet.create({
  sheet: { flex: 1, gap: space[4] },
  scroll: { flex: 1 },
  // Platz unten für die Sockelkante der letzten Zeile (`boxShadow` zählt nicht zur Höhe).
  list: { gap: space[2], paddingBottom: size.plinthDepth },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: space[3],
    minHeight: size.touchMin,
    paddingHorizontal: space[3],
    paddingVertical: space[2],
    borderRadius: radius.md,
    backgroundColor: color.surfaceCard,
    boxShadow: boxShadow.card,
  },
  // Ein Geschenk des Partners in der Farbe des Partners (`partnerSoft`).
  incoming: { backgroundColor: color.partnerSoft },
  text: { flexGrow: 1, flexShrink: 1, flexBasis: 120, gap: space[1] },
  actions: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'flex-end', gap: space[2], flexGrow: 1 },
  noField: { textAlign: 'right' },
});
