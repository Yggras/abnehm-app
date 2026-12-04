import type { EntityId, LocalDate } from '@abnehm/contracts/base';
import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { Button, IconButton, ListGroup, ListRow, space, Switch, Text, TextField } from '../design';
import type { DayLogMeal } from './day-log';
import type { MealFavoriteChoice, MealFavoriteTarget } from './meal-favorites';
import { mealFavoriteNameProblem } from './meal-favorite-input';
import type { Nutrition } from './nutrition';
import { amountText, captureTargetText, kcalText, mealNames, nutritionTexts } from './texts';

// „Als Mahlzeitenfavorit speichern“ im Protokoll (Spezifikation 2, Abschnitt 7; #159): Die Person wählt Einträge
// einer erfassten Mahlzeit aus und gibt einen Namen; KI-Schätzungen werden dabei eigene Lebensmittel. Statt eines
// neuen Favoriten kann sie einen bestehenden aktualisieren: Er übernimmt Bestandteile und Mengen der Auswahl und
// behält seinen Namen. Der Inhalt eines Sheets; die Meldung zeigt der Aufrufer.

const texts = nutritionTexts.mealFavorites;

export function SaveMealFavorite({
  nutrition,
  meal,
  localDate,
  today,
  onClose,
  onSaved,
  onFailed,
}: {
  nutrition: Nutrition;
  meal: DayLogMeal;
  localDate: LocalDate;
  today: LocalDate;
  onClose: () => void;
  onSaved: (target: MealFavoriteTarget['type']) => void;
  onFailed: (error: unknown) => void;
}) {
  const [excluded, setExcluded] = useState<ReadonlySet<EntityId>>(new Set());
  const [name, setName] = useState(mealNames[meal.meal]);
  const [submitted, setSubmitted] = useState(false);
  const [choices, setChoices] = useState<readonly MealFavoriteChoice[] | null>(null);
  useEffect(() => nutrition.observeMealFavoriteChoices(setChoices), [nutrition]);
  const entryIds = meal.entries.filter((entry) => !excluded.has(entry.id)).map((entry) => entry.id);
  const problem = submitted ? mealFavoriteNameProblem(name) : undefined;

  const save = (target: MealFavoriteTarget) => {
    if (entryIds.length === 0) return;
    try {
      nutrition.saveMealFavorite({ entryIds, target });
      onSaved(target.type);
    } catch (error) {
      onFailed(error);
    }
  };

  return (
    <View style={styles.sheet} testID="mahlzeitenfavorit-speichern">
      <View style={styles.head}>
        <View style={styles.grow}>
          <Text variant="title" accessibilityRole="header">
            {texts.saveTitle}
          </Text>
          <Text variant="caption" tone="inkMuted">
            {captureTargetText(meal.meal, localDate, today)}
          </Text>
        </View>
        <IconButton icon="close" accessibilityLabel={nutritionTexts.close} onPress={onClose} />
      </View>
      <View style={styles.section}>
        <Text variant="headline" accessibilityRole="header">
          {texts.saveEntries}
        </Text>
        <Text variant="label" tone="inkMuted">
          {texts.saveHint}
        </Text>
        <ListGroup>
          {meal.entries.map((entry) => {
            const amount = amountText(entry.displayUnit, entry.displayAmountMilli);
            const included = !excluded.has(entry.id);
            return (
              <ListRow
                key={entry.id}
                icon={entry.fromPhoto ? 'camera' : undefined}
                title={entry.name}
                subtitle={amount}
                value={kcalText(entry.kcal)}
                accessibilityLabel={nutritionTexts.entry(meal.meal, entry.name, amount, entry.kcal, entry.aiEstimate)}
                accessory={
                  <Switch
                    value={included}
                    label={texts.include(entry.name)}
                    onValueChange={(value) =>
                      setExcluded((current) => {
                        const next = new Set(current);
                        if (value) next.delete(entry.id);
                        else next.add(entry.id);
                        return next;
                      })
                    }
                  />
                }
              />
            );
          })}
        </ListGroup>
        {entryIds.length === 0 ? (
          <Text variant="label" tone="inkMuted">
            {texts.noneSelected}
          </Text>
        ) : null}
      </View>
      <TextField kind="text" label={texts.name} value={name} onChangeText={setName} problem={problem} />
      <Button
        label={texts.saveNew}
        block
        disabled={entryIds.length === 0}
        onPress={() => {
          setSubmitted(true);
          if (mealFavoriteNameProblem(name) === undefined) save({ type: 'neu', name: name.trim() });
        }}
      />
      {choices !== null && choices.length > 0 ? (
        <View style={styles.section} testID="mahlzeitenfavorit-aktualisieren">
          <Text variant="headline" accessibilityRole="header">
            {texts.updateTitle}
          </Text>
          <Text variant="label" tone="inkMuted">
            {texts.updateHint}
          </Text>
          <ListGroup>
            {choices.map((choice) => (
              <ListRow
                key={choice.id}
                icon="plate"
                title={texts.update(choice.name)}
                disabled={entryIds.length === 0}
                onPress={() => save({ type: 'aktualisieren', mealFavoriteId: choice.id })}
              />
            ))}
          </ListGroup>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  sheet: { gap: space[4] },
  head: { flexDirection: 'row', alignItems: 'flex-start', gap: space[3] },
  grow: { flex: 1, gap: space[1] },
  section: { gap: space[2] },
});
