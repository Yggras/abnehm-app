import type { BausteinKey, LocalDate, Weekday } from '@abnehm/contracts/base';
import { bodyInputLimits, type SafetyTrigger } from '@abnehm/contracts/goal-calculator';
import type { ActivityLevel } from '@abnehm/contracts/person';
import type { Pace } from '@abnehm/contracts/ports';
import type { BudgetSource, BudgetSuggestionDirection } from '@abnehm/contracts/plan';

import { kcalText } from '../nutrition/texts';
import { activityLevelParts, bodyDataTexts, onboardingTexts, safetyCheckTexts } from '../onboarding/texts';
import { bausteinNames, germanList, longDateText, monthNames, thousandthsWithOneDecimal, weekdayNames } from '../shell/texts';
import { kgText } from '../trackers/weight-texts';

export { kcalText, kgText };

// Sichtbare Texte und zugängliche Namen der Einstellungsseite „Ziele“ (Spezifikation 1, Abschnitte 3 und
// 10). Den Hinweis „keine medizinische Beratung“ und die Erklärung des erzwungenen Haltemodus teilt die
// Seite wörtlich mit dem Onboarding (Schritte 1 und 4), die Kurzbeschriftungen der Aktivitätsstufen mit
// Schritt 5 (`activityLevelParts`). Hinweise zu Gesundheitswerten sind neutral formuliert und nie in
// `problem`-Farbe (Abschnitt 6).

/** Liter ohne überflüssige Nullen, etwa „1,5 l“ oder „1,75 l“; das Raster ist 250 ml. */
export const litreText = (ml: number) => `${(ml / 1_000).toLocaleString('de-DE', { maximumFractionDigits: 2 })} l`;

const activityLevelName = (level: ActivityLevel) => `${activityLevelParts[level].level} – ${activityLevelParts[level].everyday}`;

export const activityLevelNames: Readonly<Record<ActivityLevel, string>> = {
  wenig_aktiv: activityLevelName('wenig_aktiv'),
  maessig_aktiv: activityLevelName('maessig_aktiv'),
  aktiv: activityLevelName('aktiv'),
};

export const paceNames: Readonly<Record<Pace, string>> = { entspannt: 'entspannt', zuegiger: 'zügiger' };

/** Abnahme je Woche des Tempos (Spezifikation 1, Abschnitt 3). */
export const paceRates: Readonly<Record<Pace, string>> = { entspannt: 'etwa 0,5 kg pro Woche', zuegiger: 'etwa 0,75 kg pro Woche' };

const holding = 'Gewicht halten';

export const goalTexts = {
  loading: 'Ziele werden geladen',
  error: 'Deine Ziele lassen sich gerade nicht laden. Öffne die Seite gleich noch einmal.',
  empty: 'Deine Ziele entstehen bei der Einrichtung.',
  disclaimer: onboardingTexts.disclaimer,

  sections: { budget: 'Kalorienbudget', goals: 'Deine Ziele', upcoming: 'Ab morgen' },
  upcomingIntro: 'Diese Werte gelten ab morgen. Bis dahin bleibt alles, wie es ist.',
  previously: (text: string) => `bisher ${text}`,

  budget: 'Kalorienbudget pro Tag',
  budgetSources: { berechnet: 'berechnet', manuell: 'selbst festgelegt', budgetvorschlag: 'aus einem Budgetvorschlag' } satisfies Record<BudgetSource, string>,
  basal: 'Grundumsatz',
  activity: 'Aktivitätsstufe',
  activityFactor: (factor: number) => `× ${factor.toLocaleString('de-DE')}`,
  activityFactorSpoken: (factor: number) => `mal ${factor.toLocaleString('de-DE')}`,
  total: 'Gesamtumsatz',
  deficit: (pace: Pace) => `Defizit für das Tempo ${paceNames[pace]}`,
  deficitValue: (kcal: number) => `− ${kcalText(kcal)}`,
  deficitSpoken: (kcal: number) => `minus ${kcalText(kcal)}`,
  lowerBound: 'Untergrenze',
  lowerBoundHint: 'Darunter setzt die App dein Budget nie.',
  raised: 'Die Rechnung lag unter deiner Untergrenze, deshalb ist dein Budget angehoben. Wenn du schneller abnehmen möchtest, lass dich bitte ärztlich begleiten.',

  goalWeight: 'Zielgewicht',
  forecast: (year: number, month: number) => `etwa ${monthNames[month - 1]} ${year}`,
  estimate: 'Schätzung',
  slowsDown: 'Nach etwa drei Monaten verlangsamt sich die Abnahme meist.',
  pace: 'Tempo',
  holding,
  paceText: (pace: Pace | null) => (pace === null ? holding : paceNames[pace]),
  water: 'Wasserziel',
  waterPerDay: (ml: number) => `${litreText(ml)} pro Tag`,
  waterHint: 'Bei Hitze und Sport brauchst du mehr.',
  sport: 'Sportziel',
  sportPerWeek: (minutes: number) => `${minutes} Minuten pro Woche`,
  sportStep: (minutes: number) => `${minutes} min`,
  sportHint: 'Aktive Minuten pro Woche',
  maintenance: 'Haltemodus',
  maintenanceStates: { off: 'aus', on: 'an' },
  /** Grund des Haltemodus als Unterzeile. */
  maintenanceReasons: { gewaehlt: 'selbst gewählt', sicherheits_check: 'wegen deiner Angaben im Sicherheits-Check' },
  /** Kurzform für „ab morgen“, wo der Grund als Wert neben „bisher“ steht. */
  maintenanceShort: { off: 'aus', gewaehlt: 'an (selbst gewählt)', sicherheits_check: 'an (Sicherheits-Check)' },
  /** Erklärung des erzwungenen Haltemodus; ohne bekannten Anlass allgemein. */
  maintenanceForced: (triggers: readonly SafetyTrigger[]) =>
    triggers.length > 0
      ? safetyCheckTexts.maintenanceForced(triggers)
      : 'Wegen deiner Angaben im Sicherheits-Check rechnet die App für dich ohne Kaloriendefizit: Dein Kalorienbudget entspricht deinem Gesamtumsatz. Wenn du abnehmen möchtest, lass dich bitte ärztlich begleiten.',

  edit: 'Ziele ändern',
  editIntro: 'Was du hier änderst, gilt ab morgen. Heute bleibt alles, wie es ist.',
  save: 'Ab morgen übernehmen',
  cancel: 'Abbrechen',
  holdSwitch: holding,
  holdHint: 'Ohne Kaloriendefizit: Dein Budget ist dein Gesamtumsatz.',
  choosePace: 'Wähle ein Tempo, um wieder abzunehmen.',
  paceChoice: (pace: Pace) => `${paceNames[pace]}, ${paceRates[pace]}`,
  goalNotBelow: (weightG: number) => `Dein Zielgewicht liegt nicht unter deinem Gewicht von ${kgText(weightG)}. Wähle ein niedrigeres, um abzunehmen.`,
  goalWeightHint: (suggestion: Readonly<{ fromG: number; toG: number }> | null, minimumG: number) =>
    `${suggestion === null ? '' : `Vorschlag: ${thousandthsWithOneDecimal(suggestion.fromG)} bis ${kgText(suggestion.toG)}. `}Mindestens ${kgText(minimumG)}.`,
  goalWeightBelowLimit: (minimumG: number) => `Dein Zielgewicht muss mindestens ${kgText(minimumG)} betragen, das entspricht einem BMI von 18,5.`,
  goalWeightInvalid: 'Bitte gib dein Zielgewicht in kg mit höchstens einer Nachkommastelle ein.',
  manualBudget: 'Budget selbst festlegen',
  manualBudgetHint: 'Statt der Rechnung gilt dein eigener Wert.',
  suggestionKept: (kcal: number) => `Es gilt weiter das Budget aus deinem Budgetvorschlag: ${kcalText(kcal)}.`,
  derivationChanged: 'neu berechnet',
  derivationBefore: 'bisherige Rechnung',
  manualBudgetField: 'Eigenes Kalorienbudget',
  manualBudgetRange: (min: number, max: number) => `${min.toLocaleString('de-DE')} bis ${kcalText(max)}, in 10er-Schritten`,
  manualBudgetInvalid: (min: number, max: number) => `Bitte gib ein Budget von ${min.toLocaleString('de-DE')} bis ${max.toLocaleString('de-DE')} kcal in 10er-Schritten ein.`,
  newBudget: 'Kalorienbudget ab morgen',

  leave: {
    title: 'Änderungen übernehmen?',
    text: 'Du hast deine Ziele geändert, aber noch nicht übernommen.',
    discard: 'Verwerfen',
    stay: 'Weiter bearbeiten',
  },
} as const;

/**
 * Bereich „Körperdaten & Neuberechnung“ der Seite „Ziele“ (Spezifikation 1, Abschnitt 10; #148). Fragen,
 * Erklärung zum Berechnungsgeschlecht, Eingabegrenzen und die Erklärung des erzwungenen Haltemodus übernimmt er
 * wörtlich aus den Onboarding-Schritten 3 und 4. Alle übrigen Sätze sind Designwerte (nicht belegt), ebenso
 * die Darstellung des Vergleichs: je Wert der neue und darunter der bisherige, gleiche als „unverändert“.
 */
export const recalculationTexts = {
  section: 'Körperdaten & Neuberechnung',
  overviewText: 'Haben sich dein Gewicht, deine Aktivität oder deine Lebenssituation geändert? Lass deine Ziele neu berechnen und vergleiche, bevor du sie übernimmst.',
  start: 'Neu berechnen',
  intro: 'Aktualisiere deine Angaben und vergleiche die neu berechneten Werte. Übernimmst du sie, gelten sie ab morgen.',
  body: 'Körperdaten',
  sex: bodyDataTexts.sex,
  sexExplanation: bodyDataTexts.sexExplanation,
  sexValues: bodyDataTexts.sexValues,
  birthDate: bodyDataTexts.birthDate,
  height: bodyDataTexts.height,
  heightHint: bodyDataTexts.heightHint,
  heightInvalid: bodyDataTexts.heightInvalid,
  weight: bodyDataTexts.weight,
  weightInvalid: bodyDataTexts.weightInvalid,
  weightMissing: bodyDataTexts.problems.weight_missing,
  lastWeighed: (localDate: LocalDate) => `Dein letztes Tagesgewicht vom ${longDateText(localDate)}.`,
  neverWeighed: 'Du hast noch kein Gewicht eingetragen. Gib dein aktuelles ein, damit die App neu rechnen kann.',
  weightRecorded: 'Beim Übernehmen speichert die App es als neuen Gewichtseintrag.',
  underage: `Mit diesem Geburtsdatum bist du jünger als ${bodyInputLimits.minimumAgeYears} Jahre. Für Minderjährige berechnet die App kein Kalorienbudget.`,
  activity: 'Aktivitätsstufe',
  safety: 'Sicherheits-Check',
  safetyIntro: 'Dein Partner sieht diese Angaben nicht.',
  holdsAtGoalWeight: (weightG: number) =>
    `Dein Zielgewicht liegt nicht unter deinem Gewicht von ${kgText(weightG)}. Ab morgen hältst du deshalb dein Gewicht. Für ein neues Ziel gib ein niedrigeres Zielgewicht ein.`,
  paceOffered: 'Nach deinen Angaben kannst du wieder abnehmen. Wähle dazu ein Tempo. Ohne Tempo hältst du weiter dein Gewicht.',
  comparison: 'Neu berechnet',
  comparisonIntro: 'Darunter steht jeweils dein bisheriger Wert.',
  unchanged: 'unverändert',
  forecast: 'Zielgewicht erreicht',
  noForecast: 'keine Prognose',
  ownBudgetDropped: 'Dein eigenes Budget liegt außerhalb der neuen Grenzen. Ab morgen gilt deshalb das berechnete.',
  nothingChanged: 'Ändere eine Angabe, um neu zu berechnen.',
  failed: 'Das hat nicht geklappt. Versuch es bitte noch einmal.',
  weightRejected: 'Dein Gewicht ließ sich nicht speichern. Prüfe es und versuch es noch einmal.',
} as const;

/**
 * Texte des Sheets `plan.budget_suggestion` (Spezifikation 1, Abschnitt 7; #151). Die Begründung vergleicht den
 * Gewichtstrend der letzten drei Wochen neutral mit dem gewählten Tempo, ohne Bewertung oder Schuld. Die
 * Differenz steht als Unterzeile beim Vorschlag. Der Hinweis auf den nächsten Vorschlag folgt der Sperre von
 * 14 Tagen nach jeder Entscheidung (Abschnitt 7, Voraussetzungen).
 */
export const budgetSuggestionTexts = {
  loading: 'Budgetvorschlag wird geladen',
  previous: 'Bisheriges Budget',
  suggested: 'Vorschlag ab morgen',
  perDay: (kcal: number) => `${kcalText(kcal)} pro Tag`,
  difference: (direction: BudgetSuggestionDirection, differenceKcal: number) =>
    `${kcalText(differenceKcal)} ${direction === 'senken' ? 'weniger' : 'mehr'}`,
  reason: (direction: BudgetSuggestionDirection, pace: Pace | null) =>
    `In den letzten drei Wochen hast du laut Gewichtstrend ${direction === 'senken' ? 'weniger' : 'mehr'} abgenommen, als dein ${
      pace === null ? 'gewähltes Tempo' : `Tempo „${paceNames[pace]}“ (${paceRates[pace]})`
    } vorsieht. Mit dem neuen Budget kommst du näher an dieses Tempo.`,
  onlyWithConfirmation: 'Dein Budget ändert sich nur, wenn du den Vorschlag übernimmst. Einen neuen Vorschlag gibt es frühestens in zwei Wochen.',
  accept: 'Übernehmen ab morgen',
  decline: 'Nicht jetzt',
  closed: {
    angenommen: 'Diesen Vorschlag hast du übernommen.',
    abgelehnt: 'Diesen Vorschlag hast du abgelehnt.',
    ueberholt: 'Dieser Vorschlag gilt nicht mehr, weil sich deine Ziele inzwischen geändert haben.',
    unbekannt: 'Diesen Vorschlag gibt es nicht mehr.',
  },
} as const;

/**
 * Sichtbare Texte und zugängliche Namen der Feier `plan.goal_reached` (Spezifikation 1, Abschnitt 8; #152).
 * Erreichen ist ein Gesundheitsergebnis: Die Feier lobt das Ergebnis, ohne Energie oder Spiel zu nennen, und
 * die Ziele ändern sich nur durch eine Wahl. Alle Sätze sind Designwerte (nicht belegt).
 */
export const goalReachedTexts = {
  loading: 'Feier wird geladen',
  reached: (goalWeightG: number) => `Zielgewicht von ${kgText(goalWeightG)} erreicht`,
  trend: 'Dein Gewichtstrend liegt auf oder unter deinem Ziel. Das hast du dir erarbeitet.',
  question: 'Wie geht es weiter? Deine Ziele ändern sich erst, wenn du wählst.',
  newGoal: 'Neues Zielgewicht',
  newGoalHint: 'Du wählst ein neues Zielgewicht und dein Tempo. Gilt ab morgen.',
  hold: 'Gewicht halten',
  holdHint: 'Ab morgen hältst du dein Gewicht: Dein Kalorienbudget entspricht dann deinem Gesamtumsatz.',
  later: 'Später',
  closed: 'Hier gibt es gerade nichts zu wählen. Deine Ziele findest du in den Einstellungen unter „Ziele“.',
} as const;

const bausteinList = (bausteine: readonly BausteinKey[]) => germanList(bausteine.map((key) => bausteinNames[key]));

/**
 * Sichtbare Texte und zugängliche Namen der Einstellungsseite „Wochenplan“ (Spezifikation 1, Abschnitte 4 und
 * 10; #149). Den Satz zur Schwelle der Sporteinheit übernimmt Onboarding-Schritt 8 wörtlich. Alle Sätze sind
 * Designwerte (nicht belegt).
 */
export const weeklyPlanSettingsTexts = {
  loading: 'Wochenplan wird geladen',
  empty: 'Dein Wochenplan entsteht bei der Einrichtung.',
  intro: 'Momo hat an jedem Wochentag drei Tagesziele. Belege sie so, wie es zu deiner Woche passt. Änderungen gelten ab morgen.',
  /** Eine Fassung ab morgen ist gespeichert; die heutigen Tagesziele bleiben (Abschnitt 4). */
  upcoming: (weekdays: readonly Weekday[]) =>
    `Ab morgen ${weekdays.length === 1 ? 'ändert' : 'ändern'} sich ${germanList(weekdays.map((weekday) => weekdayNames[weekday]))}. Deine Tagesziele für heute bleiben.`,
  /** Schwelle der Sporteinheit = Sportwochenziel ÷ Sporttage, aufgerundet (Abschnitt 3). */
  minimumSession: (minutes: number, weeklyMinutes: number, sportDays: number) =>
    `Eine Sporteinheit zählt ab ${minutes} Minuten: dein Sportziel von ${weeklyMinutes} Minuten pro Woche, verteilt auf ${sportDays} ${sportDays === 1 ? 'Sporttag' : 'Sporttage'}.`,
  noSportDay: (weeklyMinutes: number) =>
    `Ohne Sporttag gibt es keine Mindestdauer für eine Sporteinheit. Dein Sportziel von ${weeklyMinutes} Minuten pro Woche bleibt.`,
  /** Titel des Auswahl-Sheets eines Platzes, etwa „Montag, Platz 3“. */
  place: (weekday: Weekday, place: number) => `${weekdayNames[weekday]}, Platz ${place}`,
  /** Zugänglicher Name eines Platzes, etwa „Montag, Platz 3: Gewogen“. */
  slotLabel: (weekday: Weekday, place: number, baustein: BausteinKey) => `${weekdayNames[weekday]}, Platz ${place}: ${bausteinNames[baustein]}`,
  /** Unter einem Tag, der sich gegenüber dem heute gültigen Plan ändert. */
  previously: (bausteine: readonly BausteinKey[]) => `bisher: ${bausteinList(bausteine)}`,
  sheetIntro: 'Wähle das Tagesziel für diesen Platz. Jedes Tagesziel steht an einem Tag nur einmal.',
  /** Ein Baustein, der an diesem Tag schon einen anderen Platz belegt. */
  takenBy: (place: number) => `schon auf Platz ${place}`,
  /** Die Folge einer Wahl für die Schwelle der Sporteinheit, bevor die Person wählt. */
  thresholdThen: (minutes: number | null) => (minutes === null ? 'dann gibt es keine Mindestdauer' : `eine Sporteinheit zählt dann ab ${minutes} Minuten`),
  choiceLabel: (baustein: BausteinKey, detail: string | null) => (detail === null ? bausteinNames[baustein] : `${bausteinNames[baustein]}, ${detail}`),
  save: goalTexts.save,
  discard: 'Änderungen verwerfen',
  /** Satz der Rückfrage beim Verlassen; Titel und Aktionen teilt sie mit der Seite „Ziele“. */
  leaveText: 'Du hast deinen Wochenplan geändert, aber noch nicht übernommen.',
} as const;

/** Zugänglicher Name einer Wertzeile: „Titel: Wert, Unterzeile“. */
export const rowLabel = (title: string, value: string, ...details: readonly (string | null | undefined)[]) =>
  [`${title}: ${value}`, ...details.filter((detail): detail is string => typeof detail === 'string' && detail.length > 0)].join(', ');
