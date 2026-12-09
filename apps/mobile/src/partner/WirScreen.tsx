import { Fragment, useEffect, useRef, useState } from 'react';
import { StyleSheet, View, type ScrollViewInstance } from 'react-native';

import { Button, Card, color, Icon, Notice, size, Skeleton, space, Text, useLargeTextLayout, useReducedMotion } from '../design';
import { openTarget, setTargetParams, type RouteScreenProps } from '../navigation';
import { MomoFigure } from '../momo';
import { areaIcons } from '../shell/area-icons';
import { ScreenFrame } from '../shell/ScreenFrame';
import { useReceivedEncouragement, usePartner, useWirPartner, useWirShared } from './app-partner';
import { EncourageCard, usePermissionHint } from './WirEncourage';
import { PartnerAvatar } from './PartnerAvatar';
import { PartnerStage } from './PartnerStage';
import { partnerActions, type CoupledPartner, type WirPartner } from './partner-view';
import { areaNames, partnerHeadline, partnerTexts, standText, summaryText, type Spoken } from './texts';
import type { WirShared } from './wir-shared';
import { PhotosRow, useTodayPhotos, type TodayPhotos } from './WirPhotos';
import { Responses, SharedSections } from './WirShared';

// Tab „Wir“ (Spezifikation 5, Abschnitt 2; #121, #124): ohne Kopplung der Leerzustand „Momo wartet im Ei“,
// gekoppelt antwortbedürftige Vorgänge, Partnerübersicht, Anfeuern-Karte, Challenge, Gemeinschaftsprojekt und
// „Neu bei euch“. „Fotos von heute“ (#122) steht beim Bereich Ernährung; die erhaltene Anfeuerung von heute samt
// „Danke“ und der einmalige Hinweis auf Mitteilungen (#126) stehen in der Anfeuern-Karte. `focus:
// "received_encouragement"` holt diese Karte in den Blick.
// Partnerinhalte tragen die Partnerfarbe und stehen nie neben eigenen Werten.


export function WirScreen({ target }: RouteScreenProps<'partner'>) {
  const partner = usePartner();
  const state = useWirPartner(partner);
  const shared = useWirShared(partner);
  const photos = useTodayPhotos(partner?.photos ?? null, state.type === 'coupled' && state.online);
  const scroll = useFocusScroll(target.focus === 'received_encouragement');
  // Pull-to-Refresh startet den Sync und lädt „Fotos von heute“ neu (Spezifikation 5, Abschnitt 2).
  const refresh = partner === null ? undefined : () => Promise.all([partner.refresh(), photos.reload()]);
  return (
    <ScreenFrame title={partnerTexts.title} presentation="tab" onRefresh={refresh} scrollRef={scroll.ref}>
      <WirContent state={state} shared={shared} photos={photos} onEncourageLayout={scroll.onLayout} />
    </ScreenFrame>
  );
}

/**
 * Fokus auf die Anfeuern-Karte (`focus: "received_encouragement"`, Spezifikation 5, Abschnitt 3): Sobald die Karte
 * ihre Lage kennt, scrollt „Wir“ zu ihr und nimmt den Fokus aus der Route, damit ein späterer Besuch oben beginnt.
 */
function useFocusScroll(focused: boolean) {
  const ref = useRef<ScrollViewInstance>(null);
  const reduceMotion = useReducedMotion();
  const [top, setTop] = useState<number | null>(null);
  useEffect(() => {
    if (!focused || top === null) return;
    ref.current?.scrollTo({ y: Math.max(0, top - space[4]), animated: !reduceMotion });
    setTargetParams('partner', { focus: undefined });
  }, [focused, top, reduceMotion]);
  return { ref, onLayout: setTop };
}

function WirContent({ state, shared, photos, onEncourageLayout }: {
  state: WirPartner;
  shared: WirShared;
  photos: TodayPhotos;
  onEncourageLayout: (top: number) => void;
}) {
  switch (state.type) {
    case 'loading':
      return (
        <View accessible accessibilityLabel={partnerTexts.loading} style={styles.group}>
          <Skeleton width="100%" height={120} />
          <Skeleton width="100%" height={96} />
        </View>
      );
    case 'solo':
      return <Solo />;
    case 'coupled':
      return <Coupled partner={state} shared={shared} photos={photos} onEncourageLayout={onEncourageLayout} />;
  }
}

/** Leerzustand „ohne Partner“: Momo in der Laichkugel, Tracker allein vollständig, zwei Wege zur Kopplung. */
function Solo() {
  return (
    <Card variant="empty">
      <View testID="wir-solo" style={styles.solo}>
        <MomoFigure mood="neugierig" size={size.momoToday} />
        <Text variant="title" accessibilityRole="header" style={styles.center}>
          {partnerTexts.soloTitle}
        </Text>
        <Text style={styles.center}>{partnerTexts.soloBody}</Text>
        <View style={styles.actions}>
          <Button block label={partnerTexts.invite} onPress={() => openTarget(partnerActions.invite.target)} />
          <Button block variant="text" label={partnerTexts.redeem} onPress={() => openTarget(partnerActions.redeem.target)} />
        </View>
      </View>
    </Card>
  );
}

/**
 * Feste Reihenfolge nach Spezifikation 5, Abschnitt 2: antwortbedürftige Vorgänge, Partnerübersicht (mit dem
 * neutralen Offline-Hinweis darüber), Anfeuern, Challenge, Gemeinschaftsprojekt, „Neu bei euch“.
 */
function Coupled({ partner, shared, photos, onEncourageLayout }: {
  partner: Readonly<{ type: 'coupled' } & CoupledPartner>;
  shared: WirShared;
  photos: TodayPhotos;
  onEncourageLayout: (top: number) => void;
}) {
  const stand = partner.age === null ? null : standText(partner.age, partner.stale);
  const partnerArea = usePartner();
  const received = useReceivedEncouragement(partnerArea);
  const permissionHint = usePermissionHint(partnerArea, received);
  return (
    <>
      <Responses shared={shared} partnerName={partner.displayName} />
      {partner.stale ? <Notice tone="neutral" icon="offline" text={stand?.shown ?? partnerTexts.offline} /> : null}
      <Overview partner={partner} stand={stand} photos={photos} />
      <View testID="anfeuern-karte-lage" onLayout={(event) => onEncourageLayout(event.nativeEvent.layout.y)}>
        <EncourageCard
          partnerName={partner.displayName}
          received={received.type === 'ready' ? received.received : null}
          permissionHint={permissionHint}
          onThank={() => partnerArea?.thank()}
        />
      </View>
      <SharedSections shared={shared} />
    </>
  );
}

/**
 * Partnerübersicht: Avatar, Name, grober Tageszielstand und je freigegebenem Bereich eine Zeile. „Fotos von heute“
 * steht beim Bereich Ernährung, also direkt nach dessen Zeile oder, ohne Ernährungsfreigabe, an ihrer Stelle.
 */
function Overview({ partner, stand, photos }: { partner: CoupledPartner; stand: Spoken | null; photos: TodayPhotos }) {
  const singleColumn = useLargeTextLayout();
  const name = partner.displayName;
  const stage = partner.dailyGoal?.stage ?? null;
  const spokenStand = stand === null ? '' : `, ${stand.spoken}`;
  const nutritionIndex = partner.summaries.findIndex((summary) => summary.type === 'ernaehrung');
  const photosRow = <PhotosRow today={photos} name={name} />;
  const withoutNutrition = nutritionIndex === -1;
  return (
    <Card>
      <View testID="wir-partneruebersicht" style={styles.group}>
        <View accessible accessibilityRole="header" accessibilityLabel={partnerHeadline(name, stage, stand)} style={styles.person}>
          <PartnerAvatar displayName={name} />
          <View style={styles.flex}>
            <Text variant="headline">{name}</Text>
            {stage === null ? null : <PartnerStage stage={stage} />}
          </View>
        </View>
        {/* Ohne Ernährungsfreigabe stehen die Fotos an der Stelle der Ernährungszeile, vor allen Bereichen. */}
        {withoutNutrition ? photosRow : null}
        {partner.summaries.map((summary, index) => {
          const value = summaryText(summary);
          const area = areaNames[summary.type];
          return (
            <Fragment key={summary.type}>
              <View
                testID={`wir-bereich-${summary.type}`}
                accessible
                accessibilityLabel={`${name}, ${area}: ${value.spoken}${spokenStand}`}
                style={[styles.row, singleColumn && styles.stacked]}
              >
                <View style={styles.rowLabel}>
                  <Icon name={areaIcons[summary.type]} tone="partner" />
                  <Text variant="label" tone="inkMuted">
                    {area}
                  </Text>
                </View>
                <Text style={!singleColumn && styles.value}>
                  {value.shown}
                </Text>
              </View>
              {index === nutritionIndex ? photosRow : null}
            </Fragment>
          );
        })}
        {stand !== null && !partner.stale ? (
          <Text variant="caption" tone="inkMuted">
            {stand.shown}
          </Text>
        ) : null}
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  group: { gap: space[3] },
  solo: { alignItems: 'center', gap: space[3] },
  center: { textAlign: 'center' },
  actions: { alignSelf: 'stretch', gap: space[2] },
  person: { flexDirection: 'row', alignItems: 'center', gap: space[3] },
  flex: { flex: 1 },
  row: { flexDirection: 'row', alignItems: 'center', gap: space[3], minHeight: size.touchMin, borderTopWidth: 1, borderTopColor: color.line, paddingTop: space[2] },
  stacked: { flexDirection: 'column', alignItems: 'flex-start', gap: space[1] },
  rowLabel: { flexDirection: 'row', alignItems: 'center', gap: space[2], flexShrink: 0 },
  value: { flex: 1, textAlign: 'right' },
});
