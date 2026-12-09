import { useEffect, useState } from 'react';
import { Animated, StyleSheet, View } from 'react-native';

import { encouragementMessages } from '@abnehm/contracts/notification-texts';

import { Button, Card, Icon, Notice, radius, space, Text, color, useMotion, type Motion } from '../design';
import { openTarget } from '../navigation';
import { useNotificationPermission, useNotifications } from '../notifications';
import type { NotificationPermission } from '../notifications';
import type { Partner, ReceivedView } from './partner';
import { partnerActions } from './partner-view';
import type { ReceivedEncouragement } from './received-encouragements';
import { partnerTexts } from './texts';

// Anfeuern-Karte in „Wir“ (Spezifikation 5, Abschnitte 2 und 4; #123, #126): Primäraktion „Anfeuern“, darunter die
// neueste erhaltene Anfeuerung von heute mit „Danke ❤️“, solange sie unbedankt ist. Nach dem Tipp bleibt bis zum
// Verlassen von „Wir“ stehen, dass gedankt ist; das Herz federt, unter „Bewegung reduzieren“ blendet die Zeile kurz
// über. Keine Haptik: Sie bleibt den Erfolgen vorbehalten (Abschnitt 12). Beim ersten Erhalt ohne erlaubte
// Mitteilungen steht hier einmalig der Hinweis, sie zu erlauben.

/** Der Hinweis auf Mitteilungen, wie er in diesem Besuch von „Wir“ erscheint; `null` ohne Hinweis. */
type PermissionHint = Exclude<NotificationPermission, 'granted'> | null;

/**
 * Entscheidet einmalig über den Hinweis auf Mitteilungen ([#37](https://github.com/Yggras/abnehm-app/issues/37),
 * Abschnitt 9), sobald eine Anfeuerung lokal erhalten und die Erlaubnis gelesen ist: Ist sie nicht erteilt, erscheint
 * er; das Einmal-Flag wird in jedem Fall gesetzt. Der Hinweis bleibt, bis „Wir“ verschwindet oder die Erlaubnis
 * erteilt ist.
 */
export function usePermissionHint(partner: Partner | null, received: ReceivedView): PermissionHint {
  const permission = useNotificationPermission();
  const [shown, setShown] = useState<PermissionHint>(null);
  const decide = received.type === 'ready' && received.permissionHintPending && permission !== null && partner !== null;
  // Der Hinweis gilt ab der Entscheidung für diesen Besuch, auch wenn das gesetzte Flag `pending` gleich beendet.
  if (decide && permission !== 'granted' && shown === null) setShown(permission);
  useEffect(() => {
    if (decide) partner?.decidePermissionHint();
  }, [decide, partner]);
  return permission === 'granted' ? null : shown;
}

export function EncourageCard({ partnerName, received, permissionHint, onThank }: {
  partnerName: string;
  received: ReceivedEncouragement | null;
  permissionHint: PermissionHint;
  onThank: () => void;
}) {
  // Gedankt in diesem Besuch: Die Anfeuerung ist dann nicht mehr unbedankt, ihre Zeile bleibt als Bestätigung.
  const [thanked, setThanked] = useState(false);
  // Die Karte liest „Bewegung reduzieren“ vorab; die Bestätigung erscheint erst nach dem Tipp.
  const motion = useMotion('bounce');
  const thank = () => {
    setThanked(true);
    onThank();
  };
  return (
    <Card>
      <View testID="wir-anfeuern" style={styles.group}>
        <Text variant="headline" accessibilityRole="header">
          {partnerTexts.encourage}
        </Text>
        {/* Die erhaltene Anfeuerung steht vor dem eigenen Anfeuern: Der Hinweis auf „Heute“ führt zu ihr (Impeccable-Kritik, #126). */}
        {received !== null ? (
          <ReceivedRow partnerName={partnerName} received={received} onThank={thank} />
        ) : thanked ? (
          <ThankedRow partnerName={partnerName} motion={motion} />
        ) : null}
        <Text>{partnerTexts.encourageBody(partnerName)}</Text>
        <Button label={partnerTexts.encourage} onPress={() => openTarget(partnerActions.encourage.target)} />
        {permissionHint === null ? null : <PermissionHintNotice permission={permissionHint} partnerName={partnerName} />}
      </View>
    </Card>
  );
}

/** Die neueste erhaltene Anfeuerung von heute auf `partner-soft` mit „Danke ❤️“. */
function ReceivedRow({ partnerName, received, onThank }: { partnerName: string; received: ReceivedEncouragement; onThank: () => void }) {
  const message = encouragementMessages[received.messageKey];
  return (
    <View testID="wir-anfeuerung-erhalten" style={styles.received}>
      <View accessible accessibilityLabel={`${partnerTexts.received(partnerName)}: ${message}`} style={styles.receivedText}>
        <Icon name="heart" tone="partner" />
        <View style={styles.flex}>
          <Text variant="label">{partnerTexts.received(partnerName)}</Text>
          <Text>{message}</Text>
        </View>
      </View>
      <Button variant="secondary" label={partnerTexts.thank} accessibilityLabel={partnerTexts.thankSpoken(partnerName)} onPress={onThank} />
    </View>
  );
}

/** Bestätigung nach „Danke“: Das Herz federt einmal, unter „Bewegung reduzieren“ blendet die Zeile kurz über. */
function ThankedRow({ partnerName, motion }: { partnerName: string; motion: Motion }) {
  const [scale] = useState(() => new Animated.Value(motion.type === 'spring' ? 0.6 : 1));
  const [opacity] = useState(() => new Animated.Value(motion.type === 'spring' ? 1 : 0));
  useEffect(() => {
    appear(motion, { scale, opacity });
    // Die Bewegung gilt für das Erscheinen; ein späterer Wechsel der Einstellung animiert nichts neu.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <Animated.View testID="wir-anfeuerung-bedankt" accessible accessibilityLiveRegion="polite" style={[styles.received, styles.receivedText, { opacity }]}>
      <Animated.View style={{ transform: [{ scale }] }}>
        <Icon name="heart" tone="partner" />
      </Animated.View>
      <Text variant="label" style={styles.flex}>
        {partnerTexts.thanked(partnerName)}
      </Text>
    </Animated.View>
  );
}

/** Feder für das Herz, sonst eine kurze Überblendung der Zeile; ohne Bewegung sofort sichtbar. */
function appear(motion: Motion, { scale, opacity }: Readonly<{ scale: Animated.Value; opacity: Animated.Value }>) {
  if (motion.type === 'spring') {
    Animated.spring(scale, { toValue: 1, ...motion.config, useNativeDriver: true }).start();
    return;
  }
  Animated.timing(opacity, { toValue: 1, duration: motion.type === 'crossfade' ? motion.duration : 0, useNativeDriver: true }).start();
}

/** Einmaliger Hinweis: unentschieden zum Erklär-Bildschirm, verweigert in die Systemeinstellungen. */
function PermissionHintNotice({ permission, partnerName }: { permission: Exclude<NotificationPermission, 'granted'>; partnerName: string }) {
  const notifications = useNotifications();
  const action =
    permission === 'undetermined'
      ? { label: partnerTexts.allowNotifications, onPress: () => openTarget({ type: 'notifications.permission' }), below: true }
      : { label: partnerTexts.allowInSystemSettings, onPress: () => void notifications.openSettings(), below: true };
  return (
    <View testID="wir-mitteilungshinweis">
      <Notice tone="hint" icon="bell" text={partnerTexts.permissionHint(partnerName)} action={action} />
    </View>
  );
}

const styles = StyleSheet.create({
  group: { gap: space[3] },
  flex: { flex: 1 },
  received: { gap: space[3], padding: space[3], borderRadius: radius.md, backgroundColor: color.partnerSoft },
  receivedText: { flexDirection: 'row', alignItems: 'center', gap: space[3] },
});
