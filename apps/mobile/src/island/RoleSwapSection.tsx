import type { EntityId } from '@abnehm/contracts/base';
import type { IslandRole } from '@abnehm/contracts/island';
import { otherRole } from '@abnehm/game-rules/hatching';
import { StyleSheet, View } from 'react-native';

import { Button, space, Text } from '../design';
import type { RoleSwap, RoleSwapOutcome } from './role-swap';
import { roleSwapTexts } from './texts';

/** Die Befehle des Rollentauschs aus dem Spieldienst (`GameService.proposeRoleSwap` usw., #196). */
export type RoleSwapCommands = Readonly<{
  propose(): RoleSwapOutcome;
  accept(actionId: EntityId): RoleSwapOutcome;
  decline(actionId: EntityId): RoleSwapOutcome;
  withdraw(actionId: EntityId): RoleSwapOutcome;
}>;

/**
 * Rollentausch im Momo-Sheet (Spezifikation 4, Abschnitt 7; #196): die aktuelle Verteilung und „Rollen tauschen“.
 * Für die beantragende Person neutral „Vorschlag gesendet“ mit „Zurückziehen“; für den Partner Annehmen und
 * Ablehnen, wohin auch die Karte auf „Wir“ führt. Eine vorgemerkte Annahme bleibt bis zum Sync sichtbar. Lässt der
 * lokale Stand einen Befehl nicht zu, etwa nach einem Pull, meldet der Abschnitt das über `onRefused`.
 */
export function RoleSwapSection({
  ownRole,
  partnerName,
  swap,
  commands,
  onRefused,
}: {
  ownRole: IslandRole;
  partnerName: string;
  swap: RoleSwap | null;
  commands: RoleSwapCommands;
  onRefused(): void;
}) {
  const run = (outcome: RoleSwapOutcome) => {
    if (outcome !== 'vorgemerkt') onRefused();
  };
  return (
    <View style={styles.section} testID="rollen">
      <Text variant="bodyStrong" accessibilityRole="header">{roleSwapTexts.title}</Text>
      <Text>{roleSwapTexts.split(ownRole, partnerName, otherRole(ownRole))}</Text>
      {swap === null ? (
        <>
          <Text tone="inkMuted">{roleSwapTexts.keeps}</Text>
          <Button block variant="secondary" label={roleSwapTexts.propose} onPress={() => run(commands.propose())} />
        </>
      ) : swap.by === 'self' ? (
        <>
          <Text variant="bodyStrong">{roleSwapTexts.sent}</Text>
          <Text tone="inkMuted">{roleSwapTexts.decidesInWir(partnerName)}</Text>
          <Button block variant="secondary" label={roleSwapTexts.withdraw} onPress={() => run(commands.withdraw(swap.actionId))} />
        </>
      ) : swap.accepted ? (
        <>
          <Text variant="bodyStrong">{roleSwapTexts.accepted}</Text>
          <Text tone="inkMuted">{roleSwapTexts.acceptedHint}</Text>
        </>
      ) : (
        <>
          <Text variant="bodyStrong">{roleSwapTexts.proposedBy(partnerName)}</Text>
          <Text tone="inkMuted">{roleSwapTexts.afterwards(otherRole(ownRole))}</Text>
          <Button block label={roleSwapTexts.accept} onPress={() => run(commands.accept(swap.actionId))} />
          <Button block variant="secondary" label={roleSwapTexts.decline} onPress={() => run(commands.decline(swap.actionId))} />
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  section: { gap: space[2] },
});
