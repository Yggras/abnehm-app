import { StyleSheet, View } from 'react-native';

import { minutesOfDay, readingOf, type ClockReading } from '@abnehm/clock';
import { weekdayOf, type Instant, type TimeZone } from '@abnehm/contracts/base';
import { CommonStage } from '@abnehm/contracts/island';
import { wallClockTimeOf } from '@abnehm/contracts/notifications';
import { indexCatalog } from '@abnehm/game-rules/catalog';
import type { ChallengeShare } from '@abnehm/game-rules/challenges';
import { gameCatalog } from '@abnehm/game-rules/content';

import { useClock } from '../clock/clock-context';
import { Button, Card, color, ListGroup, ListRow, Notice, ProgressBar, radius, Skeleton, space, Text } from '../design';
import { openTarget, type RouteScreenProps } from '../navigation';
import { ScreenFrame } from '../shell/ScreenFrame';
import { titleOf, weekdayNames } from '../shell/texts';
import { useChallengeHistory, useChallengeShares, useChallengeStage, useGameService } from './app-game-service';
import { challengeTemplate, type ChallengeProposal, type ChallengeResult, type ChallengeStage } from './challenges';
import type { GameService } from './game-service';
import { ObjectPreview } from './ObjectPreview';
import { challengeTexts } from './texts';

// Seite `challenge.detail` (Spezifikation 4, Abschnitt 10): für einen offenen Vorschlag (#210) Vorlage mit
// Erklärung und eigenem Anteil als Vorschau, dazu für den Partner „Annehmen“ und „Ablehnen“, für die
// vorschlagende Person neutral „Vorschlag gesendet“ und „Zurückziehen“. Für die laufende Challenge (#211) der
// eigene Stand exakt („Du: 4 von 6“), die gemeinsame Stufe, die Restlaufzeit und „Challenge beenden“ ohne
// Bestätigungsdruck; den Stand des Partners oder einen Rückstand zeigt sie nie. Nach dem Ende die
// Ergebnisansicht mit positiver Zusammenfassung der erreichten Stufe, darunter der Verlauf mit Vorlage,
// Zeitraum, Ergebnis und Stufe. Auf diese Seite führen der Beitrag `challenge` und die Challenge-Ereignisse
// auf „Wir“.

const catalog = indexCatalog(gameCatalog);

export function ChallengeDetailScreen({ target }: RouteScreenProps<'challenge.detail'>) {
  const game = useGameService();
  const stage = useChallengeStage(game);
  const shares = useChallengeShares(game);
  const history = useChallengeHistory(game);
  return (
    <ScreenFrame title={titleOf(target)} presentation="page">
      {game === null || stage === null || shares === null || history === null ? (
        <Skeleton width="100%" height={160} />
      ) : (
        <Content game={game} stage={stage} shares={shares} history={history} challengeId={target.challengeId} />
      )}
    </ScreenFrame>
  );
}

function Content({
  game,
  stage,
  shares,
  history,
  challengeId,
}: {
  game: GameService;
  stage: ChallengeStage;
  shares: Readonly<Record<string, ChallengeShare>>;
  history: readonly ChallengeResult[];
  challengeId: string;
}) {
  const earlier = history.filter((result) => result.challengeId !== challengeId);
  const result = history.find((entry) => entry.challengeId === challengeId);
  return (
    <View style={styles.list}>
      {stage.type === 'vorschlag' && stage.proposal.challengeId === challengeId ? (
        <Proposal game={game} proposal={stage.proposal} partner={stage.partnerDisplayName} share={shares[stage.proposal.templateKey]} />
      ) : stage.type === 'aktiv' && stage.challengeId === challengeId ? (
        <Running game={game} running={stage} />
      ) : result !== undefined ? (
        <Result result={result} canProposeNew={stage.type === 'frei'} />
      ) : (
        <Notice tone="neutral" text={challengeTexts.gone} />
      )}
      <History results={earlier} />
    </View>
  );
}

function Proposal({ game, proposal, partner, share }: { game: GameService; proposal: ChallengeProposal; partner: string; share: ChallengeShare | undefined }) {
  const template = challengeTemplate(proposal.templateKey);
  const fromPartner = proposal.by === 'partner';
  return (
    <View style={styles.list}>
      <Card variant={fromPartner && !proposal.accepted ? 'response' : 'standard'}>
        <View testID="challenge-vorschlag" style={styles.card}>
          <Text variant="headline" accessibilityRole="header">{template.name}</Text>
          <Text variant="label" tone="inkMuted">
            {fromPartner ? challengeTexts.proposedBy(partner) : challengeTexts.sent}
          </Text>
          <Text>{template.description}</Text>
          {share === undefined ? null : <Text variant="label">{challengeTexts.share(share, template.measure)}</Text>}
          {proposal.unfit && share?.type === 'passt' ? <Text variant="label">{challengeTexts.unfit}</Text> : null}
          <Status proposal={proposal} partner={partner} />
        </View>
      </Card>
      {fromPartner && !proposal.accepted ? (
        <View style={styles.actions}>
          {share?.type === 'passt' && !proposal.unfit ? (
            <Button block label={challengeTexts.accept} onPress={() => game.acceptChallenge(proposal.challengeId)} />
          ) : null}
          <Button block variant="secondary" label={challengeTexts.decline} onPress={() => game.declineChallenge(proposal.challengeId)} />
        </View>
      ) : null}
      {!fromPartner && proposal.proposedAt !== null ? (
        <Button block variant="secondary" label={challengeTexts.withdraw} onPress={() => game.withdrawChallenge(proposal.challengeId)} />
      ) : null}
    </View>
  );
}

function Status({ proposal, partner }: { proposal: ChallengeProposal; partner: string }) {
  const clock = useClock();
  if (proposal.accepted) return <Text tone="inkMuted">{challengeTexts.accepted}</Text>;
  if (proposal.expiresAt === null) return <Text tone="inkMuted">{challengeTexts.pending}</Text>;
  const until = validUntil(proposal.expiresAt, clock.read().timeZone);
  return <Text tone="inkMuted">{proposal.by === 'self' ? `${challengeTexts.waitingFor(partner)} ${until}.` : `${until}.`}</Text>;
}

type RunningStage = Extract<ChallengeStage, { type: 'aktiv' }>;

/** Laufende Challenge: eigener Stand exakt, gemeinsam nur die Stufe, dazu Restlaufzeit und Ende (#211). */
function Running({ game, running }: { game: GameService; running: RunningStage }) {
  const reading = useClock().read();
  const template = challengeTemplate(running.templateKey);
  const { ownCount, ownRequired } = running;
  return (
    <View style={styles.list}>
      <Card>
        <View testID="challenge-laufend" style={styles.card}>
          <Text variant="title" accessibilityRole="header">{template.name}</Text>
          <Text variant="label" tone="inkMuted">
            {running.over ? challengeTexts.runningSince : `${challengeTexts.runningSince} · ${challengeTexts.remaining(Date.parse(running.endsAt) - Date.parse(reading.instant))}`}
          </Text>
          <Text tone="inkMuted">{template.description}</Text>
          <View style={styles.section}>
            {ownRequired === null ? (
              <Text>{challengeTexts.ownSharePending}</Text>
            ) : (
              <>
                <Text variant="bodyStrong">{ownCount >= ownRequired ? challengeTexts.ownShareFull : challengeTexts.ownShare(ownCount, ownRequired)}</Text>
                <ProgressBar label={challengeTexts.ownShareLabel} value={ownCount} target={ownRequired} valueText={challengeTexts.ownShare(ownCount, ownRequired)} legend={false} />
              </>
            )}
          </View>
          <StageTrack stage={running.stage} />
          <Text variant="label" tone="inkMuted">{endsAtText(running.endsAt, reading)}</Text>
        </View>
      </Card>
      {running.over ? <Notice tone="neutral" text={challengeTexts.over} /> : null}
      {running.ending ? (
        <Notice tone="neutral" text={challengeTexts.ending} />
      ) : running.over ? null : (
        // Neutral und ohne Rückfrage, aber nicht das stärkste Element der Seite (Impeccable-Kritik zu #211).
        <Button variant="text" label={challengeTexts.end} onPress={() => game.endChallenge(running.challengeId)} />
      )}
    </View>
  );
}

/** Die vier gemeinsamen Stufen als Spur; erreicht ist alles bis zur aktuellen. Den Partneranteil zeigt sie nicht. */
function StageTrack({ stage }: { stage: CommonStage }) {
  const reached = CommonStage.options.indexOf(stage);
  return (
    <View accessible accessibilityRole="text" accessibilityLabel={challengeTexts.stageAccessible(stage)} style={styles.section}>
      <Text variant="bodyStrong">{`${challengeTexts.stageLabel}: ${challengeTexts.stageName(stage)}`}</Text>
      <View style={styles.track}>
        {CommonStage.options.map((step, index) => (
          <View key={step} style={[styles.step, index <= reached ? styles.stepReached : null]} />
        ))}
      </View>
    </View>
  );
}

/** Ergebnis einer beendeten Challenge mit positiver Zusammenfassung der erreichten Stufe (#211). */
function Result({ result, canProposeNew }: { result: ChallengeResult; canProposeNew: boolean }) {
  const reading = useClock().read();
  const template = challengeTemplate(result.templateKey);
  const deko = result.decoKey === null ? null : catalog.find('deko', result.decoKey);
  const decoEntry = deko?.type === 'found' ? deko.entry : null;
  return (
    <View style={styles.list}>
      <Card>
        <View testID={`challenge-ergebnis-${result.outcome}`} style={styles.card}>
          <Text variant="title" accessibilityRole="header">{template.name}</Text>
          <Text variant="label" tone={result.outcome === 'geschafft' ? 'success' : 'inkMuted'}>
            {challengeTexts.result[result.outcome]}
          </Text>
          {decoEntry === null ? (
            <Text>{challengeTexts.summary(result.stage)}</Text>
          ) : (
            <View style={styles.deko}>
              <ObjectPreview art={decoEntry.art} />
              <Text style={styles.dekoText}>{challengeTexts.decoInStorage(template.name, decoEntry.name)}</Text>
            </View>
          )}
          <Text variant="label" tone="inkMuted">{periodText(result, reading.timeZone)}</Text>
          {/* Bei „gestartet“ sagt die Zusammenfassung schon alles (Impeccable-Kritik zu #211). */}
          {result.outcome === 'geschafft' || result.stage === 'gestartet' ? null : (
            <Text variant="label" tone="inkMuted">{challengeTexts.reached(result.stage)}</Text>
          )}
        </View>
      </Card>
      {/* Nach dem Ende ein Weg weiter, solange keine Challenge offen ist (Impeccable-Kritik zu #211). */}
      {canProposeNew ? <Button block variant="secondary" label={challengeTexts.proposeNew} onPress={() => openTarget({ type: 'challenge.propose' })} /> : null}
    </View>
  );
}

/** Verlauf: frühere Challenges mit Vorlage, Zeitraum, Ergebnis und Stufe, die jüngste zuerst (#211). */
function History({ results }: { results: readonly ChallengeResult[] }) {
  const reading = useClock().read();
  if (results.length === 0) return null;
  return (
    <View style={styles.card}>
      <Text variant="headline" accessibilityRole="header">{challengeTexts.history}</Text>
      <ListGroup>
        {results.map((result) => (
          <ListRow
            key={result.challengeId}
            title={challengeTemplate(result.templateKey).name}
            subtitle={challengeTexts.historyRow(periodText(result, reading.timeZone), challengeTexts.outcome[result.outcome])}
            value={result.outcome === 'geschafft' ? undefined : challengeTexts.stageName(result.stage)}
            icon={result.outcome === 'geschafft' ? 'check' : undefined}
          />
        ))}
      </ListGroup>
    </View>
  );
}

/** Wochentag und Uhrzeit eines Zeitpunkts in der Zone des Geräts, etwa „Freitag“ und „14:00“. */
function weekdayAndTime(at: Instant, timeZone: TimeZone): [string, string] {
  const reading = readingOf(at, timeZone);
  return [weekdayNames[weekdayOf(reading.localDate)], wallClockTimeOf(minutesOfDay(reading))];
}

/** „Gilt bis Freitag, 14:00 Uhr“. */
const validUntil = (expiresAt: Instant, timeZone: TimeZone) => challengeTexts.validUntil(...weekdayAndTime(expiresAt, timeZone));

/** „Endet Mittwoch, 14:00 Uhr“. */
const endsAtText = (endsAt: Instant, now: ClockReading) => challengeTexts.endsAt(...weekdayAndTime(endsAt, now.timeZone));

/** „14.10. – 20.10.“: vom Start bis zum tatsächlichen Ende, in der Zone des Geräts. */
function periodText(result: ChallengeResult, timeZone: TimeZone): string {
  const day = (at: Instant) => {
    const [, month, date] = readingOf(at, timeZone).localDate.split('-');
    return `${Number(date)}.${Number(month)}.`;
  };
  return challengeTexts.period(day(result.startedAt), day(result.endedAt));
}

const styles = StyleSheet.create({
  list: { gap: space[4] },
  card: { gap: space[2] },
  section: { gap: space[2], paddingTop: space[2] },
  actions: { gap: space[3] },
  track: { flexDirection: 'row', gap: space[1] },
  step: { flex: 1, height: space[2], borderRadius: radius.pill, backgroundColor: color.fillDisabled },
  stepReached: { backgroundColor: color.primary },
  deko: { flexDirection: 'row', alignItems: 'center', gap: space[3] },
  dekoText: { flex: 1 },
});
