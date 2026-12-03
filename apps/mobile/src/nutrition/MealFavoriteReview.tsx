import type { LocalDate, MealKey } from '@abnehm/contracts/base';
import { mealFavoriteNameMaxLength, roundKcal, type DisplayUnit, type NutritionEntryAddedOutcome } from '@abnehm/contracts/nutrition';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { Button, IconButton, ListGroup, ListRow, Sheet, space, Switch, Text, TextField } from '../design';
import { AmountFields, useAmountDraft } from './AmountFields';
import type { MealFavoriteComponent, MealFavoriteView } from './meal-favorites';
import { selectionTotals } from './meal-favorites';
import type { MealFavoriteDeletedOutcome, Nutrition } from './nutrition';
import { amountText, kcalText, macrosText, nutritionTexts } from './texts';

// Prüfliste beim Übernehmen eines Mahlzeitenfavoriten (Spezifikation 2, Abschnitt 7; #159): alle Bestandteile
// mit änderbarer Menge, Abwahl und Gesamtsumme. „Hinzufügen“ erzeugt unabhängige Einträge; Mengen und Abwahl
// gelten nur für diesmal, der Favorit bleibt. Eine geänderte Menge prüft das Sheet eines Bestandteils mit
// derselben Mengenansicht wie die Mengenprüfung. Umbenennen und Löschen erreicht die Person hier, wo sie den
// Favoriten vor sich hat. Ein Schritt des Hinzufügen-Bildschirms, kein Sheet: Sheets liegen nie in Sheets.

const texts = nutritionTexts.mealFavorites;

/** Was die Person diesmal von einem Bestandteil übernimmt. */
type Pick = Readonly<{ included: boolean; displayUnit: DisplayUnit; displayAmountMilli: number }>;

export function MealFavoriteReview({
  nutrition,
  favorite,
  meal,
  localDate,
  target,
  onApplyFavorite,
  onBack,
  onAdded,
  onDeleted,
  onFailed,
}: {
  nutrition: Nutrition;
  favorite: MealFavoriteView;
  meal: MealKey;
  localDate: LocalDate;
  /** Mahlzeit und Tag, wie sie der Hinzufügen-Bildschirm nennt; das Sheet eines Bestandteils wiederholt sie. */
  target: string;
  /** Übernehmen über den Katalog des Hinzufügen-Bildschirms (`useApplyMealFavorite`). */
  onApplyFavorite: (input: Parameters<Nutrition['applyMealFavorite']>[1]) => NutritionEntryAddedOutcome;
  onBack: () => void;
  onAdded: (outcome: NutritionEntryAddedOutcome) => void;
  onDeleted: (outcome: MealFavoriteDeletedOutcome) => void;
  onFailed: (error: unknown) => void;
}) {
  const [picks, setPicks] = useState<readonly Pick[]>(() =>
    favorite.components.map(({ displayUnit, displayAmountMilli }) => ({ included: true, displayUnit, displayAmountMilli })),
  );
  const [open, setOpen] = useState<number | null>(null);
  const [renaming, setRenaming] = useState(false);
  const rows = favorite.components.map((component, index) => ({ component, pick: picks[index] ?? { included: false, ...component } }));
  const chosen = rows.filter(({ pick }) => pick.included);
  const totals = selectionTotals(chosen.map(({ component, pick }) => ({ snapshot: component.snapshot, ...pick })));
  const kcal = roundKcal(totals.milliKcal);
  const opened = open === null ? null : (rows[open] ?? null);

  const change = (index: number, next: Partial<Pick>) => setPicks((current) => current.map((pick, i) => (i === index ? { ...pick, ...next } : pick)));

  const add = () => {
    try {
      onAdded(
        onApplyFavorite({
          mealFavoriteId: favorite.id,
          localDate,
          meal,
          components: chosen.map(({ component, pick }) => ({ position: component.position, displayUnit: pick.displayUnit, displayAmountMilli: pick.displayAmountMilli })),
        }),
      );
    } catch (error) {
      onFailed(error);
    }
  };

  const remove = () => {
    try {
      onDeleted(nutrition.deleteMealFavorite(favorite.id));
    } catch (error) {
      onFailed(error);
    }
  };

  return (
    <View style={styles.review} testID="mahlzeitenfavorit-pruefliste">
      <View style={styles.head}>
        <IconButton icon="back" accessibilityLabel={texts.back} onPress={onBack} />
        <View style={styles.grow}>
          <Text variant="title" accessibilityRole="header">
            {favorite.name}
          </Text>
        </View>
      </View>
      <View testID="mahlzeitenfavorit-summe" style={styles.total} accessible accessibilityLabel={texts.totalLabel(kcal, macrosText(totals))}>
        <Text variant="label" tone="inkMuted">
          {texts.total}
        </Text>
        <Text variant="numberXl">{kcalText(kcal)}</Text>
        <Text variant="label" tone="inkMuted">
          {macrosText(totals)}
        </Text>
      </View>
      <View style={styles.section}>
        <Text variant="headline" accessibilityRole="header">
          {texts.components}
        </Text>
        <Text variant="label" tone="inkMuted">
          {texts.hint}
        </Text>
        <ListGroup>
          {rows.map(({ component, pick }, index) => (
            <ComponentRow
              key={component.position}
              component={component}
              pick={pick}
              meal={meal}
              onToggle={(included) => change(index, { included })}
              onPress={() => setOpen(index)}
            />
          ))}
        </ListGroup>
      </View>
      {chosen.length === 0 ? (
        <Text variant="label" tone="inkMuted">
          {texts.noneSelected}
        </Text>
      ) : null}
      <Button label={texts.add(chosen.length)} block disabled={chosen.length === 0} onPress={add} />
      <View style={styles.manage}>
        <Button variant="text" icon="pencil" label={texts.rename} onPress={() => setRenaming(true)} />
        <Button variant="text" label={texts.delete} onPress={remove} />
      </View>
      <Sheet visible={opened !== null} onClose={() => setOpen(null)} height="full">
        {opened === null || open === null ? null : (
          <AmountSheet
            key={`${opened.component.position}:${opened.pick.displayUnit}:${opened.pick.displayAmountMilli}`}
            component={opened.component}
            pick={opened.pick}
            target={target}
            onClose={() => setOpen(null)}
            onApply={(displayUnit, displayAmountMilli) => {
              change(open, { included: true, displayUnit, displayAmountMilli });
              setOpen(null);
            }}
          />
        )}
      </Sheet>
      <Sheet visible={renaming} onClose={() => setRenaming(false)} height="full">
        {renaming ? (
          <RenameSheet
            name={favorite.name}
            onClose={() => setRenaming(false)}
            onSave={(name) => {
              try {
                nutrition.renameMealFavorite(favorite.id, name);
                setRenaming(false);
              } catch (error) {
                onFailed(error);
              }
            }}
          />
        ) : null}
      </Sheet>
    </View>
  );
}

function ComponentRow({
  component,
  pick,
  meal,
  onToggle,
  onPress,
}: {
  component: MealFavoriteComponent;
  pick: Pick;
  meal: MealKey;
  onToggle: (included: boolean) => void;
  onPress: () => void;
}) {
  const { snapshot } = component;
  const amount = amountText(pick.displayUnit, pick.displayAmountMilli);
  const kcal = roundKcal(selectionTotals([{ snapshot, ...pick }]).milliKcal);
  const subtitle = !pick.included ? `${amount} · ${texts.excluded}` : component.available ? amount : `${amount} · ${texts.lastVersion}`;
  return (
    <ListRow
      title={snapshot.name}
      subtitle={subtitle}
      value={pick.included ? kcalText(kcal) : undefined}
      onPress={onPress}
      accessibilityLabel={pick.included ? nutritionTexts.entry(meal, snapshot.name, amount, kcal, false) : `${snapshot.name}, ${texts.excluded}`}
      accessory={<Switch value={pick.included} onValueChange={onToggle} label={texts.include(snapshot.name)} testID={`bestandteil-${component.position}`} />}
    />
  );
}

/** Menge eines Bestandteils für diesmal: dieselbe Mengenansicht wie die Mengenprüfung. */
function AmountSheet({
  component,
  pick,
  target,
  onClose,
  onApply,
}: {
  component: MealFavoriteComponent;
  pick: Pick;
  target: string;
  onClose: () => void;
  onApply: (displayUnit: DisplayUnit, displayAmountMilli: number) => void;
}) {
  const amount = useAmountDraft(component.snapshot, pick);
  return (
    <View style={styles.sheet}>
      <View style={styles.head}>
        <View style={styles.grow}>
          <Text variant="title" accessibilityRole="header">
            {component.snapshot.name}
          </Text>
          <Text variant="caption" tone="inkMuted">
            {target}
          </Text>
          <Text variant="caption" tone="inkMuted">
            {texts.amountTitle}
          </Text>
        </View>
        <IconButton icon="close" accessibilityLabel={nutritionTexts.close} onPress={onClose} />
      </View>
      <AmountFields snapshot={component.snapshot} draft={amount} />
      <Button
        label={texts.apply}
        block
        onPress={() => {
          const checked = amount.submit();
          if (checked !== undefined) onApply(amount.unit, checked.amount.displayAmountMilli);
        }}
      />
    </View>
  );
}

/** Umbenennen: Name mit derselben Grenze wie der Vertrag. */
export function RenameSheet({ name, onClose, onSave }: { name: string; onClose: () => void; onSave: (name: string) => void }) {
  const [value, setValue] = useState(name);
  const [submitted, setSubmitted] = useState(false);
  const problem = submitted ? nameProblem(value) : undefined;
  return (
    <View style={styles.sheet}>
      <View style={styles.head}>
        <View style={styles.grow}>
          <Text variant="title" accessibilityRole="header">
            {texts.renameTitle}
          </Text>
        </View>
        <IconButton icon="close" accessibilityLabel={nutritionTexts.close} onPress={onClose} />
      </View>
      <TextField kind="text" label={texts.name} value={value} onChangeText={setValue} problem={problem} />
      <Button
        label={texts.save}
        block
        onPress={() => {
          setSubmitted(true);
          if (nameProblem(value) === undefined) onSave(value.trim());
        }}
      />
    </View>
  );
}

/** Satz mit Lösungsweg für einen ungültigen Namen; `undefined`, wenn er passt (Grenze aus dem Vertrag). */
export function nameProblem(name: string): string | undefined {
  const length = [...name.trim()].length;
  if (length === 0) return texts.nameEmpty;
  return length > mealFavoriteNameMaxLength ? texts.nameTooLong(mealFavoriteNameMaxLength) : undefined;
}

const styles = StyleSheet.create({
  review: { gap: space[4] },
  head: { flexDirection: 'row', alignItems: 'flex-start', gap: space[3] },
  grow: { flex: 1, gap: space[1] },
  total: { gap: space[1] },
  section: { gap: space[2] },
  manage: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', gap: space[2] },
  sheet: { gap: space[4] },
});
