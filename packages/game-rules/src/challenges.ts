import { EntityId, Instant, localDateAfter, type BausteinKey, type LocalDate } from '@abnehm/contracts/base';
import type { CommonStage, EndedChallengeStatus } from '@abnehm/contracts/island';
import type { EffectivePlan } from '@abnehm/contracts/ports';

import type { ChallengeTemplate } from './catalog.ts';
import { commonStage } from './projects.ts';

// Gemeinsame Challenges (Spezifikation 4, Abschnitt 10; #19, #210): Fristen und der Challenge-Anteil, den
// die Annahme je Person festschreibt. Grundlage sind die sieben lokalen Tage ab dem Starttag der Person und
// ihr dann gültiger Wochenplan, den App und Server über den `PlanReader` lesen. Die Werte sind Designwerte
// aus #19; die anteilige Regel für nicht tägliche Pläne ist neu festgelegt (nicht belegt).

const hourMs = 60 * 60 * 1000;

/** Ein offener Vorschlag verfällt nach 48 Stunden. */
export const challengeProposalLifetimeMs = 48 * hourMs;

/** Eine Challenge läuft ab der Annahme höchstens sieben mal 24 Stunden. */
export const challengeDurationMs = 7 * 24 * hourMs;

/** Zahl der lokalen Tage, deren Wochenplan den Anteil bestimmt. */
export const challengeDayCount = 7;

/** Tagesziele je geplantem Tag: drei Bausteine (Spezifikation 1). */
export const dailyGoalsPerDay = 3;

const after = (at: Instant, ms: number): Instant => Instant.parse(new Date(Date.parse(at) + ms).toISOString());

/** Verfall eines Vorschlags: 48 Stunden nach dem Vorschlagen. */
export function challengeProposalExpiresAt(proposedAt: Instant): Instant {
  return after(proposedAt, challengeProposalLifetimeMs);
}

/** Ob ein Vorschlag zum Zeitpunkt `now` noch offen sein kann: bis zu seiner Frist, ausschließlich. */
export function proposalOpen(expiresAt: Instant, now: Instant): boolean {
  return Date.parse(now) < Date.parse(expiresAt);
}

/** Ende einer Challenge: Start (Annahme beim Server) plus 7 × 24 Stunden, unabhängig von Zeitumstellungen. */
export function challengeEndsAt(startedAt: Instant): Instant {
  return after(startedAt, challengeDurationMs);
}

/** Die sieben lokalen Tage ab dem Starttag einer Person. */
export function challengeDays(startDate: LocalDate): LocalDate[] {
  return Array.from({ length: challengeDayCount }, (_, index) => localDateAfter(startDate, index));
}

/**
 * Festgeschriebener Anteil einer Person samt der geplanten Tage, auf denen er beruht, und der höchstens
 * erfüllbaren Tagesziele (`possible`), oder `passt_nicht`, wenn die Vorlage für sie nicht erreichbar ist.
 */
export type ChallengeShare =
  | Readonly<{ type: 'passt'; required: number; planned: number; possible: number }>
  | Readonly<{ type: 'passt_nicht' }>;

/** Geplante Tage der Vorlage in der Woche: Tage mit gültigem Plan bzw. mit dem gezählten Baustein. */
export function plannedCount(template: ChallengeTemplate, week: readonly EffectivePlan[]): number {
  assertWeek(week);
  const { measure } = template;
  return week.filter(
    (plan) => plan.type === 'gueltig' && (measure.type === 'tagesziele' || plan.weeklyPlanDay.bausteine.includes(measure.baustein)),
  ).length;
}

/**
 * Challenge-Anteil einer Person aus ihrer Woche (`challengeDays` ab ihrem Starttag):
 *
 * - „Gemeinsam dranbleiben“ (`tagesziele`): die feste Zahl erfüllter Tagesziele;
 * - Baustein-Vorlagen: `ceil(Zähler / Nenner × geplante Tage)`, für „Ernährung im Blick“ und „Gut
 *   getrunken“ also 6 bei sieben geplanten Tagen, für „Aktive Woche“ `ceil(0,8 × geplante Sporteinheiten)`.
 *
 * Ohne geplanten Tag passt die Vorlage nicht, ebenso wenn der Anteil mehr verlangt, als erfüllbar ist (bei
 * „Gemeinsam dranbleiben“ drei Tagesziele je geplantem Tag; Nutzerentscheidung vom 19.11.2026 im Review von
 * #210). Sie lässt sich dann weder vorschlagen noch annehmen.
 */
export function challengeShare(template: ChallengeTemplate, week: readonly EffectivePlan[]): ChallengeShare {
  const planned = plannedCount(template, week);
  const required = requiredFor(template, planned);
  const possible = template.measure.type === 'tagesziele' ? dailyGoalsPerDay * planned : planned;
  if (planned === 0 || required > possible) return { type: 'passt_nicht' };
  return { type: 'passt', required, planned, possible };
}

/**
 * Anteil bei vollem Plan, also an allen sieben Tagen geplant: 17 Tagesziele bzw. 6 für „Ernährung im Blick“,
 * „Gut getrunken“ und „Aktive Woche“. Ein Richtwert, wo der eigene Plan die Vorlage gerade nicht trägt.
 */
export function fullPlanRequired(template: ChallengeTemplate): number {
  return requiredFor(template, challengeDayCount);
}

/** Ob eine gestartete Challenge zum Zeitpunkt `now` noch läuft: bis zu ihrem Ende, ausschließlich. */
export function challengeRunning(endsAt: Instant, now: Instant): boolean {
  return Date.parse(now) < Date.parse(endsAt);
}

/** Zeitraum einer gestarteten Challenge, das Intervall [Start, Ende). */
export type ChallengeWindow = Readonly<{ startedAt: Instant; endsAt: Instant }>;

/** Eine Tageszielerfüllung, soweit eine Challenge sie zählt: Baustein und erstmaliger Erfüllungszeitpunkt. */
export type ChallengeCompletion = Readonly<{ baustein: BausteinKey; firstCompletedAt: Instant }>;

/**
 * Stand einer Person (#211): ihre Tageszielerfüllungen der passenden Bausteine, deren `firstCompletedAt`
 * im Intervall [Start, Ende) liegt. „Gemeinsam dranbleiben“ zählt jedes Tagesziel. Rohwerte zählen nie; ob
 * der Server eine Erfüllung vor dem Abschluss kannte, entscheidet der Aufrufer mit der Auswahl.
 */
export function challengeCount({ measure }: ChallengeTemplate, { startedAt, endsAt }: ChallengeWindow, completions: readonly ChallengeCompletion[]): number {
  const from = Date.parse(startedAt);
  const until = Date.parse(endsAt);
  return completions.filter(({ baustein, firstCompletedAt }) => {
    const at = Date.parse(firstCompletedAt);
    return at >= from && at < until && (measure.type === 'tagesziele' || baustein === measure.baustein);
  }).length;
}

/** Übergang einer gestarteten Challenge, zu dem ein gemeinsames Ereignis entsteht. */
export type ChallengeStep = 'gestartet' | EndedChallengeStatus;

/** Anlassschlüssel des gemeinsamen Ereignisses eines Übergangs (#211): `challenge:<challenge>:<übergang>`. */
export function challengeOccasionKey(challengeId: string, step: ChallengeStep): string {
  return `challenge:${challengeId}:${step}`;
}

/** Die Challenge eines Anlassschlüssels aus `challengeOccasionKey`; sonst `null`. */
export function challengeOfOccasion(occasionKey: string): EntityId | null {
  const parsed = EntityId.safeParse(/^challenge:([^:]+):/.exec(occasionKey)?.[1]);
  return parsed.success ? parsed.data : null;
}

/** Stand und festgeschriebener Anteil einer Person. */
export type ChallengeShareProgress = Readonly<{ count: number; required: number }>;

/**
 * Gemeinsame Stufe aus beiden Ständen, wie beim Gemeinschaftsprojekt (Spezifikation 4, Abschnitt 8);
 * `achieved` genau, wenn beide Anteile erfüllt sind. Dann ist die Challenge sofort geschafft.
 */
export function challengeProgress([a, b]: readonly [ChallengeShareProgress, ChallengeShareProgress]): Readonly<{ stage: CommonStage; achieved: boolean }> {
  const stage = commonStage([
    { paid: a.count, need: a.required },
    { paid: b.count, need: b.required },
  ]);
  return { stage, achieved: stage === 'geschafft' };
}

function requiredFor({ measure }: ChallengeTemplate, planned: number): number {
  if (measure.type === 'tagesziele') return measure.required;
  // Ganzzahlig gerechnet, damit kein Rundungsfehler das Aufrunden verschiebt.
  return Math.ceil((measure.numerator * planned) / measure.denominator);
}

function assertWeek(week: readonly EffectivePlan[]) {
  const first = week[0];
  const consecutive = first !== undefined && week.every((plan, index) => plan.localDate === localDateAfter(first.localDate, index));
  if (week.length !== challengeDayCount || !consecutive) {
    throw new RangeError(`Eine Challenge-Woche sind ${challengeDayCount} aufeinanderfolgende lokale Tage`);
  }
}
