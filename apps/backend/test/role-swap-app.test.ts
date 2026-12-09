import { describe, expect, it } from 'vitest';

import type { WirContribution } from '@abnehm/contracts/wir';

import { worldStart } from './support/coupled-world.ts';
import { hatchedPhones, islandOf, type GamePhone } from './support/game-phones.ts';

// Nachweis für #196 auf zwei Geräten: der Rollentausch im Spieldienst der App mit Engine, Outbox und Adaptern auf
// echtem SQLite (better-sqlite3) gegen die echte Hono-App mit Postgres. Anna hat Natur, Philipp Bauen. Gemeinsame
// Aktionen sind offline nur vorgemerkt; die getauschten Rollen kommen per Pull. Kommen sie auf zwei Pull-Seiten,
// prüft das `apps/mobile/src/sync/coupling-entities.test.ts`.

const swapOn = (phone: GamePhone) => islandOf(phone).roleSwap;
const rolesOn = (phone: GamePhone) => [islandOf(phone).ownRole, islandOf(phone).project.ownRole];

/** Antwortbedürftige Karten auf „Wir“; die übrigen Beiträge der Insel prüfen andere Tests. */
function pendingOn(phone: GamePhone): WirContribution[] {
  const state = phone.wir();
  return state.type === 'ready' ? state.data.filter((contribution) => contribution.type === 'pending_shared_action') : [];
}

const pendingCard = (actionId: string) => ({
  type: 'pending_shared_action',
  id: actionId,
  dataAsOf: worldStart.instant,
  action: { actionId: 'wir.answer_role_swap', target: { type: 'momo', view: 'rollenwahl' } },
  actionId,
  kind: 'rollentausch',
  requesterDisplayName: 'Philipp',
});

describe('Rollentausch App ↔ Backend', { timeout: 60_000 }, () => {
  it('Tracer Bullet: Philipp beantragt offline, Anna sieht die Karte auf „Wir“ und nimmt an; danach haben beide Geräte die getauschten Rollen', async () => {
    const { philippsPhone, annasPhone } = await hatchedPhones();
    expect(swapOn(philippsPhone)).toBeNull();

    // Offline nur vorgemerkt: Philipp sieht „Vorschlag gesendet“, ein zweiter Antrag geht nicht.
    philippsPhone.offline();
    expect(philippsPhone.game.proposeRoleSwap()).toBe('vorgemerkt');
    expect(swapOn(philippsPhone)).toMatchObject({ by: 'self', createdAt: null, accepted: false });
    expect(philippsPhone.game.proposeRoleSwap()).toBe('nicht_moeglich');
    expect(philippsPhone.outbox()).toHaveLength(1);

    philippsPhone.online();
    await philippsPhone.sync();
    await annasPhone.sync();
    const swap = swapOn(annasPhone)!;
    expect(swap).toMatchObject({ by: 'partner', createdAt: worldStart.instant, accepted: false });
    expect(swapOn(philippsPhone)).toMatchObject({ actionId: swap.actionId, by: 'self', createdAt: worldStart.instant });
    // Nur die Person, die antworten muss, bekommt die Karte auf „Wir“.
    expect(pendingOn(annasPhone)).toEqual([pendingCard(swap.actionId)]);
    expect(pendingOn(philippsPhone)).toEqual([]);

    expect(annasPhone.game.withdrawRoleSwap(swap.actionId)).toBe('nicht_moeglich');
    expect(philippsPhone.game.acceptRoleSwap(swap.actionId)).toBe('nicht_moeglich');
    expect(annasPhone.game.acceptRoleSwap(swap.actionId)).toBe('vorgemerkt');
    expect(swapOn(annasPhone)).toMatchObject({ accepted: true });
    expect(pendingOn(annasPhone)).toEqual([]);
    expect(annasPhone.game.declineRoleSwap(swap.actionId)).toBe('nicht_moeglich');
    await annasPhone.sync();
    await philippsPhone.sync();

    expect(rolesOn(philippsPhone)).toEqual(['natur', 'natur']);
    expect(rolesOn(annasPhone)).toEqual(['bauen', 'bauen']);
    expect(swapOn(philippsPhone)).toBeNull();
    expect(swapOn(annasPhone)).toBeNull();
  });

  it('ablehnen und zurückziehen: die Rollen bleiben, danach kann jede Person neu beantragen', async () => {
    const { philippsPhone, annasPhone } = await hatchedPhones();
    philippsPhone.game.proposeRoleSwap();
    await philippsPhone.sync();
    await annasPhone.sync();

    expect(annasPhone.game.declineRoleSwap(swapOn(annasPhone)!.actionId)).toBe('vorgemerkt');
    expect(swapOn(annasPhone)).toBeNull();
    await annasPhone.sync();
    await philippsPhone.sync();
    expect(swapOn(philippsPhone)).toBeNull();

    expect(annasPhone.game.proposeRoleSwap()).toBe('vorgemerkt');
    await annasPhone.sync();
    await philippsPhone.sync();
    const annas = swapOn(philippsPhone)!;
    expect(annas).toMatchObject({ by: 'partner' });
    expect(annasPhone.game.withdrawRoleSwap(annas.actionId)).toBe('vorgemerkt');
    expect(swapOn(annasPhone)).toBeNull();
    await annasPhone.sync();
    await philippsPhone.sync();

    expect(swapOn(philippsPhone)).toBeNull();
    expect(pendingOn(philippsPhone)).toEqual([]);
    expect(rolesOn(philippsPhone)).toEqual(['bauen', 'bauen']);
    expect(rolesOn(annasPhone)).toEqual(['natur', 'natur']);
  });
});
