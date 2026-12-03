import { useState } from 'react';

import type { LocalDate } from '@abnehm/contracts/base';

import { Notice, Skeleton, size, Text } from '../design';
import type { RouteScreenProps } from '../navigation';
import { ScreenFrame } from '../shell/ScreenFrame';
import { titleOf } from '../shell/texts';
import { useAppTrackers, useWaterDay } from './app-trackers';
import type { Trackers } from './trackers';
import { WaterDayContent } from './WaterDayContent';
import { waterTexts } from './water-texts';

/**
 * Bildschirm der Route `capture.water` (Spezifikation 3, Abschnitte 4 und 5): erreichbar über die Fläche des
 * Mini-Trackers auf „Heute“ und „Wasser“ im ＋-Sheet. Er zeigt anfangs heute und folgt dem Tageswechsel,
 * bis die Person blättert (#172).
 */
export function WaterCaptureScreen({ target }: RouteScreenProps<'capture.water'>) {
  const trackers = useAppTrackers();
  return (
    <ScreenFrame title={titleOf(target)} presentation="modal">
      {trackers === null ? <Loading /> : <WaterOverview trackers={trackers} />}
    </ScreenFrame>
  );
}

function WaterOverview({ trackers }: { trackers: Trackers }) {
  /** Der gezeigte Tag; `null` folgt heute, auch über Mitternacht. */
  const [localDate, setLocalDate] = useState<LocalDate | null>(null);
  const state = useWaterDay(localDate);
  if (state.type === 'loading') return <Loading />;
  if (state.type === 'error') return <Notice tone="problem" cause="technik" text={waterTexts.failed} />;
  return <WaterDayContent day={state.day} trackers={trackers} onDay={setLocalDate} />;
}

function Loading() {
  return (
    <>
      <Text tone="inkMuted">{waterTexts.loading}</Text>
      <Skeleton width="100%" height={size.fieldHeight} />
    </>
  );
}
