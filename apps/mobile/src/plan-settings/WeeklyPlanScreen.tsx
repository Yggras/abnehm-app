import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { BausteinKey, Weekday } from '@abnehm/contracts/base';

import { Button, ListGroup, ListRow, Notice, Sheet, Skeleton, size, space, Text } from '../design';
import type { RouteScreenProps } from '../navigation';
import { useAppPlan, useWeeklyPlanSettings, type WeeklyPlanInput, type WeeklyPlanSettings } from '../plan';
import { SectionTitle } from '../settings/SectionTitle';
import { useMessageHost } from '../shell/MessageHost';
import { ScreenFrame } from '../shell/ScreenFrame';
import { bausteinNames, titleOf, weekdayNames } from '../shell/texts';
import { LeaveGuard } from './LeaveGuard';
import { weeklyPlanSettingsTexts as texts } from './texts';

/**
 * Einstellungsseite „Wochenplan“ (Spezifikation 1, Abschnitte 4 und 10; #149), unter „Dein Plan“ in der
 * Übersicht der Einstellungen. Die Person belegt die drei Momo-Plätze je Wochentag frei mit den fünf
 * Bausteinen: Ein Platz öffnet ein Auswahl-Sheet, in dem die Bausteine der anderen Plätze des Tags gesperrt
 * sind und jede Wahl ihre Folge für die Schwelle der Sporteinheit nennt. Über den Tagen steht die Schwelle
 * live aus dem Zielrechner. „Ab morgen übernehmen“ legt über das Plan-Modul eine Wochenplanversion ab morgen
 * an; ein erneutes Übernehmen am selben Tag ersetzt sie.
 */
export function WeeklyPlanScreen({ target }: RouteScreenProps<'settings'>) {
  const state = useWeeklyPlanSettings();
  return (
    <ScreenFrame title={titleOf(target)} presentation="page">
      {state.type === 'loading' ? (
        <View style={styles.loading} accessibilityLabel={texts.loading}>
          <Skeleton width="60%" />
        </View>
      ) : state.type === 'ohne_plan' ? (
        <Text>{texts.empty}</Text>
      ) : (
        <Editor settings={state.settings} />
      )}
    </ScreenFrame>
  );
}

type Place = Readonly<{ weekday: Weekday; index: number }>;

function Editor({ settings }: { settings: WeeklyPlanSettings }) {
  const plan = useAppPlan();
  const { showMessage } = useMessageHost();
  // `null`, solange die Person nichts geändert hat: Dann folgt die Seite dem gespeicherten Plan, etwa nach dem
  // Übernehmen, einem Pull oder dem Tageswechsel.
  const [edited, setEdited] = useState<WeeklyPlanInput | null>(null);
  const [picking, setPicking] = useState<Place | null>(null);
  const days = edited ?? settings.draft;
  const changed = edited !== null && !samePlan(edited, settings.draft);
  const check = settings.check(days);

  /** Legt die Fassung ab morgen an; liefert, ob das gelang. */
  function save(): boolean {
    if (plan === null || !check.valid) return false;
    const saved = plan.changeWeeklyPlan(days);
    if (saved.type === 'ungueltig') return false;
    if (saved.type === 'gespeichert') showMessage({ messageKey: 'wochenplan.ab_morgen_gespeichert', values: {} });
    setEdited(null);
    return true;
  }

  function assign({ weekday, index }: Place, baustein: BausteinKey) {
    setEdited(withBaustein(days, { weekday, index }, baustein));
    setPicking(null);
  }

  return (
    <>
      <Text>{texts.intro}</Text>
      {settings.upcoming === null ? null : <Notice tone="hint" icon="calendar" text={texts.upcoming(settings.upcoming.changedWeekdays)} />}
      <Notice
        tone="neutral"
        icon="sport"
        text={
          check.minimumSessionMinutes === null
            ? texts.noSportDay(settings.weeklySportTargetMinutes)
            : texts.minimumSession(check.minimumSessionMinutes, settings.weeklySportTargetMinutes, check.sportDayCount)
        }
      />

      {Weekday.options.map((weekday) => {
        const before = settings.current?.[weekday];
        return (
          <View key={weekday} style={styles.section}>
            <SectionTitle>{weekdayNames[weekday]}</SectionTitle>
            <ListGroup>
              {days[weekday].map((baustein, index) => (
                <ListRow
                  key={index}
                  title={bausteinNames[baustein]}
                  accessibilityLabel={texts.slotLabel(weekday, index + 1, baustein)}
                  onPress={() => setPicking({ weekday, index })}
                />
              ))}
            </ListGroup>
            {before === undefined || sameBausteine(before, days[weekday]) ? null : (
              <Text variant="caption" tone="inkMuted" style={styles.previously}>
                {texts.previously(before)}
              </Text>
            )}
          </View>
        );
      })}

      <View style={styles.actions}>
        <Button label={texts.save} block disabled={!changed || !check.valid} onPress={save} />
        {changed ? <Button label={texts.discard} variant="text" block onPress={() => setEdited(null)} /> : null}
      </View>

      <Sheet visible={picking !== null} onClose={() => setPicking(null)}>
        {picking === null ? null : <Choices settings={settings} days={days} place={picking} onChoose={(baustein) => assign(picking, baustein)} />}
      </Sheet>

      <LeaveGuard changed={changed} valid={check.valid} onSave={save} text={texts.leave.text} />
    </>
  );
}

/**
 * Auswahl eines Platzes: die fünf Bausteine als Einzelauswahl. Belegt ein Baustein an diesem Tag schon einen
 * anderen Platz, ist er gesperrt und sagt, wo er liegt. Ändert eine Wahl die Schwelle der Sporteinheit, steht
 * die neue Schwelle darunter, bevor die Person wählt.
 */
function Choices({ settings, days, place, onChoose }: { settings: WeeklyPlanSettings; days: WeeklyPlanInput; place: Place; onChoose: (baustein: BausteinKey) => void }) {
  const bausteine = days[place.weekday];
  const current = bausteine[place.index];
  const threshold = settings.check(days).minimumSessionMinutes;
  return (
    <View style={styles.sheet}>
      <Text variant="title" accessibilityRole="header">
        {texts.place(place.weekday, place.index + 1)}
      </Text>
      <Text>{texts.sheetIntro}</Text>
      <ListGroup>
        {BausteinKey.options.map((baustein) => {
          const takenAt = bausteine.findIndex((other, index) => other === baustein && index !== place.index);
          const then = baustein === current || takenAt !== -1 ? threshold : settings.check(withBaustein(days, place, baustein)).minimumSessionMinutes;
          const detail = takenAt !== -1 ? texts.takenBy(takenAt + 1) : then !== threshold ? texts.thresholdThen(then) : null;
          return (
            <ListRow
              key={baustein}
              title={bausteinNames[baustein]}
              subtitle={detail ?? undefined}
              selected={baustein === current}
              disabled={takenAt !== -1}
              accessibilityLabel={texts.choiceLabel(baustein, detail)}
              onPress={() => onChoose(baustein)}
            />
          );
        })}
      </ListGroup>
    </View>
  );
}

function withBaustein(days: WeeklyPlanInput, { weekday, index }: Place, baustein: BausteinKey): WeeklyPlanInput {
  const next = [...days[weekday]] as [BausteinKey, BausteinKey, BausteinKey];
  next[index] = baustein;
  return { ...days, [weekday]: next };
}

function sameBausteine(a: readonly BausteinKey[], b: readonly BausteinKey[]): boolean {
  return a.length === b.length && a.every((baustein, index) => baustein === b[index]);
}

function samePlan(a: WeeklyPlanInput, b: WeeklyPlanInput): boolean {
  return Weekday.options.every((weekday) => sameBausteine(a[weekday], b[weekday]));
}

const styles = StyleSheet.create({
  section: { gap: space[2] },
  previously: { paddingHorizontal: space[1] },
  actions: { gap: space[2] },
  sheet: { gap: space[4] },
  loading: { minHeight: size.rowMin, justifyContent: 'center', paddingHorizontal: space[4] },
});
