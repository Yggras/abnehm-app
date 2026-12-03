import type { EntityId, LocalDate, MealKey } from '@abnehm/contracts/base';
import type { PhotoAnalysisErrorCode, PhotoAnalysisResult } from '@abnehm/contracts/nutrition';
import { useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { Button, Notice, Skeleton, size, space, Text } from '../design';
import { useOnlineFlow, type FlowState } from '../online';
import { useMessageHost } from '../shell/MessageHost';
import type { FoodSearch } from './food-search';
import type { Nutrition } from './nutrition';
import type { CapturedPhoto } from './photo-analysis';
import { confirmationComponents, photoDraftOf, type PhotoDraft } from './photo-draft';
import { PhotoCamera } from './PhotoCamera';
import { PhotoDraftEditor } from './PhotoDraftEditor';
import { nutritionTexts } from './texts';

// KI-Fotoerfassung als Schritt des Hinzufügen-Bildschirms (Spezifikation 2, Abschnitt 8; #163): Kamera, Analyse
// als flüchtiger Online-Ablauf über das Modul aus #103 mit Skelett-Ansicht (ohne Momo), danach der Fotoentwurf.
// Jeder Fehler zeigt einen deutschen Satz mit Lösungsweg: neues Foto, Suche oder eigenes Lebensmittel.
// „Mahlzeit hinzufügen“ bestätigt über `confirmPhotoDraft` (#162). „Verwerfen“ und das Schließen mit offenem
// Entwurf bitten den Server, ihn zu löschen; es bleibt kein Eintrag.

const texts = nutritionTexts.photoCapture;

/** Ein Ausgang der Analyse, der keinen Entwurf ergibt, und wie er aussieht: `problem` nur für Technik. */
type Failure = Readonly<{ text: string; tone: 'problem' | 'neutral' }>;

const errorTones: Readonly<Record<PhotoAnalysisErrorCode, Failure['tone']>> = {
  photo_invalid_image: 'problem',
  photo_no_food_detected: 'neutral',
  photo_analysis_failed: 'problem',
  photo_analysis_limit_reached: 'neutral',
  photo_analysis_unavailable: 'problem',
};

function failureOf(state: FlowState<PhotoAnalysisResult, PhotoAnalysisErrorCode>): Failure | null {
  switch (state.type) {
    case 'idle':
    case 'pending':
    case 'ok':
      return null;
    case 'rejected':
      return { text: texts.errors[state.code], tone: errorTones[state.code] };
    case 'offline':
      return { text: texts.errors.offline, tone: 'neutral' };
    case 'unauthorized':
    case 'failed':
      return { text: texts.errors.failed, tone: 'problem' };
  }
}

/** Schlüssel des Online-Ablaufs: jedes Foto ist eine eigene Analyse. */
const photoFlowKey = (photo: CapturedPhoto) => photo.uri;

export function PhotoCapture({
  nutrition,
  meal,
  localDate,
  target,
  search,
  testPhoto = null,
  onSearch,
  onCreateOwn,
  onConfirmed,
}: {
  nutrition: Nutrition;
  meal: MealKey;
  localDate: LocalDate;
  target: string;
  search: FoodSearch;
  /**
   * Nur in Test-Artefakten: ein per Link hinterlegtes Testfoto, das die Kamera ersetzt (`testCapabilities.takeTestPhoto`).
   * Der iOS-Simulator hat keine Kamera.
   */
  testPhoto?: (() => Promise<CapturedPhoto>) | null;
  /** Zurück zum Hinzufügen-Bildschirm mit der Suche, etwa nach „Abbrechen“ oder einem Fehler. */
  onSearch: () => void;
  onCreateOwn: () => void;
  /** Die Mahlzeit ist gespeichert; der Aufrufer kehrt zum Protokoll zurück. */
  onConfirmed: () => void;
}) {
  const { showMessage } = useMessageHost();
  const [step, setStep] = useState<'kamera' | 'analyse'>(testPhoto === null ? 'kamera' : 'analyse');
  const analysis = useOnlineFlow((photo: CapturedPhoto) => nutrition.analyzePhoto(photo), photoFlowKey);
  const { start } = analysis;
  const result = analysis.state.type === 'ok' ? analysis.state.value : null;
  // Änderungen der Person am Entwurf; bis zur ersten gilt der Entwurf der Analyse.
  const [edited, setEdited] = useState<PhotoDraft | null>(null);
  const draft = result === null ? null : edited?.draftId === result.draftId ? edited : photoDraftOf(result);
  // Der Entwurf, den der Server noch hält: Wer den Bildschirm damit verlässt, verwirft ihn (Best Effort).
  const pending = useRef<EntityId | null>(null);

  useEffect(() => {
    pending.current = result?.draftId ?? null;
  }, [result]);

  useEffect(() => {
    if (testPhoto === null) return;
    // Das Testfoto läuft denselben Weg wie eine Aufnahme: verkleinern, hochladen, lokal löschen.
    void testPhoto().then(start, () => setStep('kamera'));
  }, [testPhoto, start]);

  useEffect(
    () => () => {
      if (pending.current !== null) void nutrition.discardPhotoDraft(pending.current);
    },
    [nutrition],
  );

  const retake = () => {
    analysis.reset();
    setStep('kamera');
  };

  if (step === 'kamera') {
    return (
      <PhotoCamera
        onCaptured={(photo) => {
          setStep('analyse');
          analysis.start(photo);
        }}
        onCancel={onSearch}
      />
    );
  }

  if (draft !== null) {
    return (
      <PhotoDraftEditor
        draft={draft}
        onChange={setEdited}
        meal={meal}
        target={target}
        prefillAmount={nutrition.prefillAmount}
        search={search}
        onConfirm={() => {
          let values;
          try {
            values = nutrition.confirmPhotoDraft({ draftId: draft.draftId, localDate, meal, components: confirmationComponents(draft) });
          } catch (error) {
            console.error(error);
            showMessage({ messageKey: 'shell.nicht_geklappt', values: {} });
            return;
          }
          pending.current = null;
          // Wie beim Hinzufügen eines Eintrags, ohne „Rückgängig“: Die Mahlzeit ist ein Fachbefehl mit Foto.
          showMessage({ messageKey: 'ernaehrung.eintrag_hinzugefuegt', values });
          onConfirmed();
        }}
        onDiscard={() => {
          const draftId = pending.current;
          pending.current = null;
          if (draftId !== null) void nutrition.discardPhotoDraft(draftId);
          onSearch();
        }}
      />
    );
  }

  const failure = failureOf(analysis.state);
  if (failure === null) return <AnalysisSkeleton />;
  return (
    <View style={styles.failure} testID="foto-fehler">
      <Text variant="title" accessibilityRole="header">
        {nutritionTexts.slots.foto}
      </Text>
      <View testID={`hinweis-${failure.tone}`}>
        {failure.tone === 'problem' ? (
          <Notice tone="problem" cause="technik" text={failure.text} />
        ) : (
          <Notice tone="neutral" icon={analysis.state.type === 'offline' ? 'offline' : undefined} text={failure.text} />
        )}
      </View>
      {analysis.state.type === 'offline' ? null : <Button label={texts.newPhoto} icon="camera" block onPress={retake} />}
      <Button variant="secondary" icon="search" label={texts.search} block onPress={onSearch} />
      <Button variant="text" icon="pencil" label={texts.createOwn} block onPress={onCreateOwn} />
    </View>
  );
}

/** Skelett in der Form des Fotoentwurfs, ohne Momo (Design-System: Laden). */
function AnalysisSkeleton() {
  return (
    <View style={styles.skeleton} accessible accessibilityLabel={texts.analyzing} testID="foto-analyse">
      <Text variant="title">{texts.draft.title}</Text>
      <Text tone="inkMuted">{`${texts.analyzing} …`}</Text>
      <Skeleton height={size.rowMin} radius="md" />
      <Skeleton height={64} radius="md" />
      <Skeleton height={size.rowMin * 3} radius="lg" />
    </View>
  );
}

const styles = StyleSheet.create({
  failure: { gap: space[4] },
  skeleton: { gap: space[4] },
});
