import type { MealKey } from '@abnehm/contracts/base';
import { foodNameMaxLength, foodRefKey, photoMealMaxEntries, roundKcal, type DisplayUnit } from '@abnehm/contracts/nutrition';
import { useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { useClock } from '../clock/clock-context';
import { Button, IconButton, ListGroup, ListRow, Notice, Sheet, space, Text, TextField } from '../design';
import { AmountFields, useAmountDraft } from './AmountFields';
import type { FoodSearch, FoodSearchHit } from './food-search';
import type { Nutrition } from './nutrition';
import {
  addComponent,
  changeAmount,
  componentTotals,
  isPhotoDraftExpired,
  draftTotals,
  removeComponent,
  renameComponent,
  replaceComponent,
  type DraftComponent,
  type PhotoDraft,
} from './photo-draft';
import { ScreenFooter } from '../shell/ScreenFrame';
import { SearchHits } from './SearchHits';
import { amountText, kcalText, macrosText, nutritionTexts, sourceNames } from './texts';

// Fotoentwurf-Bildschirm (Spezifikation 2, Abschnitt 8; #163): der Hinweis „KI-Schätzung – bitte Mengen und
// Zutaten prüfen“ ohne Konfidenzwerte, die Bestandteile mit Name, Menge und kcal und im festen Fußbereich die
// Gesamtsumme mit Makros samt „Mahlzeit hinzufügen“ (#350).
// Ein Tipp auf einen Bestandteil öffnet ihn im Sheet: umbenennen, Menge ändern, löschen oder durch ein
// Suchergebnis ersetzen. „Bestandteil hinzufügen“ öffnet die Suche. Die Summen folgen jeder Änderung sofort.
// Gespeichert wird erst mit „Mahlzeit hinzufügen“; das übernimmt der Aufrufer (`PhotoCapture`).

const texts = nutritionTexts.photoCapture;

/** Die Suche des Entwurfs: einen Bestandteil ersetzen oder einen ergänzen. */
type Picker = Readonly<{ type: 'ersetzen'; key: string; name: string }> | Readonly<{ type: 'ergaenzen' }>;

export function PhotoDraftEditor({
  draft,
  onChange,
  meal,
  target,
  prefillAmount,
  search,
  onConfirm,
  onDiscard,
}: {
  draft: PhotoDraft;
  onChange: (draft: PhotoDraft) => void;
  meal: MealKey;
  /** Mahlzeit und Tag, wie sie der Hinzufügen-Bildschirm nennt; das Sheet eines Bestandteils wiederholt sie. */
  target: string;
  /** Vorbelegung eines Suchergebnisses, wenn seine Einheit nicht zur Schätzung passt (`Nutrition.prefillAmount`). */
  prefillAmount: Nutrition['prefillAmount'];
  search: FoodSearch;
  onConfirm: () => void;
  onDiscard: () => void;
}) {
  const clock = useClock();
  const [open, setOpen] = useState<string | null>(null);
  const [picker, setPicker] = useState<Picker | null>(null);
  const totals = draftTotals(draft);
  const kcal = roundKcal(totals.milliKcal);
  // Abgelaufen nimmt der Server den Entwurf nicht mehr an; die Einträge entstehen dann ohne Foto (`photo_draft_expired`).
  const expired = isPhotoDraftExpired(draft, clock.read().instant);
  const opened = draft.components.find((component) => component.key === open) ?? null;
  const full = draft.components.length >= photoMealMaxEntries;

  /** Ein Suchergebnis ersetzt oder ergänzt; danach öffnet der Bestandteil zur Prüfung der Menge. */
  const choose = (hit: FoodSearchHit) => {
    if (picker === null) return;
    const choice = { ref: hit.ref, snapshot: hit.snapshot };
    const prefill = hit.prefill ?? prefillAmount(hit.ref, hit.snapshot);
    if (picker.type === 'ersetzen') {
      onChange(replaceComponent(draft, picker.key, choice, prefill));
      setOpen(picker.key);
    } else {
      onChange(addComponent(draft, choice, prefill));
      setOpen(String(draft.nextKey));
    }
    setPicker(null);
  };

  if (picker !== null) {
    return (
      <DraftSearch
        title={picker.type === 'ersetzen' ? texts.picker.replaceTitle(picker.name) : texts.picker.addTitle}
        search={search}
        onSelect={choose}
        onBack={() => {
          setPicker(null);
          if (picker.type === 'ersetzen') setOpen(picker.key);
        }}
      />
    );
  }

  return (
    <View style={styles.draft} testID="fotoentwurf">
      {/* Mahlzeit und Tag nennt schon der Rahmen des Hinzufügen-Bildschirms darüber. */}
      <Text variant="title" accessibilityRole="header">
        {texts.draft.title}
      </Text>
      <Notice tone="hint" icon="camera" text={texts.draft.estimate} />
      {expired ? (
        <View testID="hinweis-neutral">
          <Notice tone="neutral" text={texts.errors.photo_draft_expired} />
        </View>
      ) : null}
      <View style={styles.section}>
        <Text variant="headline" accessibilityRole="header">
          {texts.draft.components}
        </Text>
        {draft.components.length === 0 ? (
          <Text tone="inkMuted">{texts.draft.empty}</Text>
        ) : (
          <ListGroup>
            {draft.components.map((component) => (
              <ComponentRow key={component.key} component={component} meal={meal} onPress={() => setOpen(component.key)} />
            ))}
          </ListGroup>
        )}
        {full ? (
          <Text variant="label" tone="inkMuted">
            {texts.draft.full}
          </Text>
        ) : (
          <Button variant="secondary" icon="plus" label={texts.draft.add} block onPress={() => setPicker({ type: 'ergaenzen' })} />
        )}
      </View>
      <Button variant="text" label={texts.draft.discard} block onPress={onDiscard} />
      {/* Summe und Hauptaktion stehen fest unter der Liste, auch auf kleinen Bildschirmen ohne Scrollen (#350). */}
      {draft.components.length > 0 ? (
        <ScreenFooter>
          <View testID="fotoentwurf-summe" style={styles.total} accessible accessibilityLabel={texts.draft.totalLabel(kcal, macrosText(totals))}>
            <View style={styles.totalLine}>
              <Text variant="label" tone="inkMuted">
                {texts.draft.total}
              </Text>
              <Text variant="numberM">{kcalText(kcal)}</Text>
            </View>
            <Text variant="caption" tone="inkMuted">
              {macrosText(totals)}
            </Text>
          </View>
          <Button label={texts.draft.confirm} block onPress={onConfirm} />
        </ScreenFooter>
      ) : null}
      <Sheet visible={opened !== null} onClose={() => setOpen(null)} height="full">
        {opened === null ? null : (
          <ComponentReview
            // Ein ersetzter Bestandteil beginnt mit neuer Menge und neuem Namen.
            key={`${opened.key}:${opened.foodRef === null ? 'ki' : foodRefKey(opened.foodRef)}`}
            component={opened}
            target={target}
            onClose={() => setOpen(null)}
            onApply={(name, unit, amountMilli) => {
              onChange(changeAmount(renameComponent(draft, opened.key, name), opened.key, unit, amountMilli));
              setOpen(null);
            }}
            onReplace={() => {
              setOpen(null);
              setPicker({ type: 'ersetzen', key: opened.key, name: opened.snapshot.name });
            }}
            onDelete={() => {
              onChange(removeComponent(draft, opened.key));
              setOpen(null);
            }}
          />
        )}
      </Sheet>
    </View>
  );
}

function ComponentRow({ component, meal, onPress }: { component: DraftComponent; meal: MealKey; onPress: () => void }) {
  const amount = amountText(component.displayUnit, component.displayAmountMilli);
  const kcal = roundKcal(componentTotals(component).milliKcal);
  const estimate = component.foodRef === null;
  return (
    <ListRow
      title={component.snapshot.name}
      subtitle={estimate ? `${amount} · ${texts.draft.aiSource}` : amount}
      value={kcalText(kcal)}
      onPress={onPress}
      accessibilityLabel={nutritionTexts.entry(meal, component.snapshot.name, amount, kcal, estimate)}
    />
  );
}

/** Ein Bestandteil im Sheet: Name, Menge mit Einheiten und kcal, „Übernehmen“, Ersetzen und Löschen. */
function ComponentReview({
  component,
  target,
  onClose,
  onApply,
  onReplace,
  onDelete,
}: {
  component: DraftComponent;
  target: string;
  onClose: () => void;
  onApply: (name: string, unit: DisplayUnit, displayAmountMilli: number) => void;
  onReplace: () => void;
  onDelete: () => void;
}) {
  const { snapshot } = component;
  const [name, setName] = useState(snapshot.name);
  const [submitted, setSubmitted] = useState(false);
  const amount = useAmountDraft(snapshot, component);
  const trimmed = name.trim();
  const nameProblem = !submitted
    ? undefined
    : trimmed === ''
      ? texts.component.nameEmpty(snapshot.name)
      : trimmed.length > foodNameMaxLength
        ? texts.component.nameTooLong
        : undefined;
  const source = snapshot.source === 'ki' ? texts.draft.aiSource : (snapshot.attribution ?? sourceNames[snapshot.source]);

  return (
    <View style={styles.sheet}>
      <View style={styles.sheetHead}>
        <View style={styles.grow}>
          <Text variant="title" accessibilityRole="header">
            {texts.component.title}
          </Text>
          <Text variant="caption" tone="inkMuted">
            {target}
          </Text>
          <Text variant="caption" tone="inkMuted">
            {source}
          </Text>
        </View>
        <IconButton icon="close" accessibilityLabel={nutritionTexts.close} onPress={onClose} />
      </View>
      <TextField kind="text" label={texts.component.name} value={name} onChangeText={setName} problem={nameProblem} />
      <AmountFields snapshot={snapshot} draft={amount} />
      <Button
        label={texts.component.apply}
        block
        onPress={() => {
          setSubmitted(true);
          const checked = amount.submit();
          if (checked === undefined || trimmed === '' || trimmed.length > foodNameMaxLength) return;
          onApply(trimmed, amount.unit, checked.amount.displayAmountMilli);
        }}
      />
      <Button variant="secondary" icon="search" label={texts.component.replace} block onPress={onReplace} />
      <Button variant="text" label={texts.component.delete} block onPress={onDelete} />
    </View>
  );
}

/** Die Suche des Entwurfs als eigener Schritt; Sheets liegen nie in Sheets. */
function DraftSearch({
  title,
  search,
  onSelect,
  onBack,
}: {
  title: string;
  search: FoodSearch;
  onSelect: (hit: FoodSearchHit) => void;
  onBack: () => void;
}) {
  const [query, setQuery] = useState('');
  const result = useMemo(() => search.search(query), [search, query]);
  return (
    <View style={styles.draft} testID="fotoentwurf-suche">
      <View style={styles.sheetHead}>
        <IconButton icon="back" accessibilityLabel={texts.picker.back} onPress={onBack} />
        <View style={styles.grow}>
          <Text variant="title" accessibilityRole="header">
            {title}
          </Text>
        </View>
      </View>
      <TextField kind="search" label={nutritionTexts.search} hideLabel placeholder={nutritionTexts.search} value={query} onChangeText={setQuery} />
      {result.type === 'treffer' ? (
        <SearchHits hits={result.hits} query={query} onSelect={onSelect} />
      ) : (
        <Text variant="label" tone="inkMuted">
          {texts.picker.hint}
        </Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  draft: { gap: space[4] },
  total: { gap: space[1] },
  totalLine: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: space[3] },
  section: { gap: space[2] },
  sheet: { gap: space[4] },
  sheetHead: { flexDirection: 'row', alignItems: 'flex-start', gap: space[3] },
  grow: { flex: 1, gap: space[1] },
});
