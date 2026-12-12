import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import type { MomoAppearance } from '@abnehm/contracts/island';

import { Button, Notice, Skeleton, space, Text } from '../design';
import { MomoAppearanceProvider, MomoFigure } from '../momo';
import { closeRoute, type RouteScreenProps } from '../navigation';
import { useAppPlan, useGoalSettings, type GoalReachedView, type Plan } from '../plan';
import { useMessageHost } from '../shell/MessageHost';
import { appTodayRegistry } from '../shell/app-today';
import { ScreenFrame } from '../shell/ScreenFrame';
import { MissingTodayContributionError } from '../shell/today-registry';
import { titleOf } from '../shell/texts';
import { GoalForm } from './GoalsScreen';
import { goalReachedTexts as texts, goalTexts } from './texts';

/** Größe von Momo in der Feier; Designwert ohne Beleg, wie im Willkommen des Onboardings. */
const momoSize = 160;

/**
 * Feier `plan.goal_reached` (Spezifikation 1, Abschnitt 8; #152), geöffnet über den Hinweis der
 * Ernährungskarte auf „Heute“. Momo freut sich mit der Person, ein Erfolgszustand mit Häkchen nennt das
 * erreichte Zielgewicht, danach folgt die Wahl. „Neues Zielgewicht“ öffnet die Zielbearbeitung mit
 * Zielgewicht und Tempo, „Gewicht halten“ legt über das Plan-Modul den Haltemodus ab morgen an, „Später“
 * schließt, und der Hinweis bleibt. Die App wechselt nie von sich aus.
 */
export function GoalReachedScreen({ target }: RouteScreenProps<'plan.goal_reached'>) {
  const plan = useAppPlan();
  const [editing, setEditing] = useState(false);
  return (
    // Je Ansicht ein eigener Bildschirmrahmen: Die Bearbeitung beginnt oben (wie auf der Seite „Ziele“) und
    // heißt wie dort ihr Knopf, damit der Titel nicht mehr die Feier nennt.
    <ScreenFrame key={editing ? 'bearbeiten' : 'feier'} title={editing ? goalTexts.edit : titleOf(target)} presentation="modal">
      {plan === null ? (
        <View accessibilityLabel={texts.loading}>
          <Skeleton width="60%" />
        </View>
      ) : editing ? (
        <NewGoal onCancel={() => setEditing(false)} />
      ) : (
        <Celebration plan={plan} onNewGoal={() => setEditing(true)} />
      )}
    </ScreenFrame>
  );
}

function Celebration({ plan, onNewGoal }: { plan: Plan; onNewGoal: () => void }) {
  const { showMessage } = useMessageHost();
  const appearance = useOwnMomoAppearance();
  // Gelesen wird beim Öffnen und nach einer Wahl, die nicht mehr möglich war, etwa nach einem Pull.
  const [view, setView] = useState<GoalReachedView>(() => plan.goalReached());

  if (view.type !== 'offen') return <Notice tone="neutral" text={texts.closed} />;

  function hold() {
    const result = plan.holdWeight();
    if (result.type === 'nicht_offen') {
      setView(plan.goalReached());
      return;
    }
    showMessage({ messageKey: 'ziele.halten_ab_morgen', values: {} });
    closeRoute();
  }

  return (
    <>
      <View style={styles.momo}>
        <MomoAppearanceProvider appearance={appearance}>
          <MomoFigure mood="begeistert" size={momoSize} />
        </MomoAppearanceProvider>
      </View>
      <Notice tone="success" text={texts.reached(view.goalWeightG)} />
      <Text>{texts.trend}</Text>
      <Text>{texts.question}</Text>
      <View style={styles.choices}>
        <View style={styles.choice}>
          <Button label={texts.newGoal} block onPress={onNewGoal} />
          <Text variant="caption" tone="inkMuted">
            {texts.newGoalHint}
          </Text>
        </View>
        <View style={styles.choice}>
          <Button label={texts.hold} variant="secondary" block onPress={hold} />
          <Text variant="caption" tone="inkMuted">
            {texts.holdHint}
          </Text>
        </View>
        <Button label={texts.later} variant="text" block onPress={closeRoute} />
      </View>
    </>
  );
}

/**
 * Die Erscheinung der eigenen Momo, wie sie „Heute“ zeigt (Beitrag `momo.character` aus Spezifikation 4):
 * Form, Stufe und Accessoires gehören der Insel. Ohne Beitrag, etwa vor dem Schlüpfen, zeigt `MomoFigure`
 * die Laichkugel.
 */
function useOwnMomoAppearance(): MomoAppearance | null {
  const [appearance, setAppearance] = useState<MomoAppearance | null>(null);
  useEffect(() => {
    try {
      return appTodayRegistry.subscribe('momo.character', (state) =>
        setAppearance(state.type === 'ready' || state.type === 'stale' ? state.data.appearance : null),
      );
    } catch (error) {
      if (error instanceof MissingTodayContributionError) return undefined;
      throw error;
    }
  }, []);
  return appearance;
}

/** „Neues Zielgewicht“: die Bearbeitung der Seite „Ziele“; übernommen ab morgen schließt sie die Feier. */
function NewGoal({ onCancel }: { onCancel: () => void }) {
  const state = useGoalSettings();
  if (state.type === 'loading') {
    return (
      <View accessibilityLabel={goalTexts.loading}>
        <Skeleton width="60%" />
      </View>
    );
  }
  if (state.type === 'error') return <Notice tone="problem" cause="technik" text={goalTexts.error} />;
  if (state.settings.draft === null) return <Text>{goalTexts.empty}</Text>;
  return <GoalForm settings={state.settings} base={state.settings.draft} onDone={closeRoute} onCancel={onCancel} />;
}

const styles = StyleSheet.create({
  momo: { alignItems: 'center', paddingVertical: space[2] },
  choices: { gap: space[4] },
  choice: { gap: space[2] },
});
