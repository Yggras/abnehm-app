import { challengeOccasionKey } from '@abnehm/game-rules/challenges';

import { EntityId, ServerVersion } from '../src/base.ts';
import { islandEventId } from '../src/island-records.ts';
import { notificationIntentId } from '../src/notifications.ts';
import { revocationNoticeId } from '../src/partner.ts';
import { compareCodeUnits } from './canonical.ts';
import { gekoppeltExtensions, gekoppeltState } from './gekoppelt.ts';
import { seedAccounts, seedClock, seedDays, seedIds, seedInstallations } from './ids.ts';
import { SeedManifest, type SeedRow, type SeedRows, type SeedState } from './manifest.ts';

// Szenario `nach_entkopplung` (Spezifikation 0, Abschnitt 12; #117). Es startet im Zustand von
// `gekoppelt`: Beide Geräte zeigen Zusammenfassungen und Tageszielstand des Partners. Dann entkoppelt
// Anna mit dem Befehl `requestUncoupling` (Spezifikation 5, #130), und beide Geräte synchronisieren. Der
// Sollzustand ist also ein tatsächlich ausgeführter Widerruf, kein direkt geseedeter, bereinigter Zustand.
//
// Der Befehl ruft den Entkopplungs-Kern (#107) auf und ergänzt Intent `entkopplung` und Sicherheitslog-Eintrag.
// Entsprechend beschreibt `uncoupledState` den Kernübergang, und `requestedUncouplingState` ergänzt nur, was der
// Befehl dazutut. Den Sicherheitslog enthält kein Sollzustand; den Eintrag prüfen die Tests des Szenarios.
// Lokal `offen` ist die Entkopplung nur auf dem Gerät, bis sein Push ankommt. Der Seeder des Development-Backends
// hat kein Gerät, deshalb führt der Schritt den Befehl so aus, wie der Server ihn nach der Autorisierung ausführt.

/** Anfrage des Schritts `entkoppeln` an `requestUncoupling`: das Konto als Person samt Better-Auth-Konto aufgelöst. */
export type SeedUncouplingRequest = Readonly<{ couplingId: string; actionId: string; at: string; requesterPersonId: string; requesterAccountId: string }>;

/** Löst den Schritt `entkoppeln` über die Konten des Manifests auf; Seeder, Tests und Sollzustand teilen das. */
export function uncouplingRequestOf(
  step: Readonly<{ account: string; couplingId: string; actionId: string; at: string }>,
  accounts: readonly Readonly<{ key: string; personId: string; accountId: string }>[],
): SeedUncouplingRequest {
  const requester = accounts.find((account) => account.key === step.account);
  if (requester === undefined) throw new Error(`Seed: unbekanntes Konto ${step.account}`);
  return { couplingId: step.couplingId, actionId: step.actionId, at: step.at, requesterPersonId: requester.personId, requesterAccountId: requester.accountId };
}

/** Widerrufbare Partner-Projektionen; der Kern löscht sie in dieser Reihenfolge. */
const projectionTables = ['partner_summary', 'partner_daily_goal_status'] as const;

const rowsOf = (rows: SeedRows, table: string): SeedRow[] => rows[table] ?? [];
const byField = (field: string) => (a: SeedRow, b: SeedRow) => compareCodeUnits(String(a[field]), String(b[field]));
/** Die Mitglieder folgen dem Status ihrer Kopplung per `ON UPDATE CASCADE`, ohne neue Version. */
const archiveMembers = (rows: SeedRows, couplingId: string): SeedRow[] =>
  rowsOf(rows, 'coupling_member').map((row) => (row.coupling_id === couplingId ? { ...row, coupling_status: 'archiviert' } : row));

/**
 * Sollzustand nach `entkoppeln` und dem anschließenden Sync aller Installationen, abgeleitet aus einem
 * Ausgangszustand mit aktiver Kopplung. Er beschreibt, was der Entkopplungs-Kern (#107) samt Widerruf
 * (#106) schreibt, in dessen Reihenfolge der Serverversionen:
 *
 * 1. Kopplung archiviert; die Mitglieder folgen per `ON UPDATE CASCADE` ohne neue Version.
 * 2. Insel archiviert.
 * 3. Offene gemeinsame Aktionen nach ID: `zurueckgezogen`.
 * 4. Die Entkopplung als gemeinsame Aktion `entkoppeln`, sofort `angenommen`.
 * 4a. Beobachter der Challenges (#211): Die laufende Challenge `beendet`, ihre Teilzeilen nach Person als
 *     Löschmarkierungen und das Ereignis „Challenge beendet“. Die eigene Löschmarkierung kommt auch nach dem
 *     Entkoppeln auf das Gerät und leert dort den Anteil.
 * 5. Lebendige Projektionen der Kopplung nach ID, erst Zusammenfassungen, dann Tageszielstand: Löschmarkierung.
 * 6. Je Mitglied nach Personen-ID eine Revocation-Notice `kopplung`/`entkopplung`.
 *
 * Danach hat jedes Gerät gezogen: Es kennt die archivierte Kopplung, seine Mitglieder sind archiviert und
 * der Partnercache der Kopplung ist leer. Insel und gemeinsame Aktionen bleiben dort, wie sie waren; die
 * beim Entkoppeln beendeten Aktionen kommen erst mit einer Reaktivierung an (#107).
 */
export function uncoupledState(state: SeedState, { couplingId, actionId, at, requesterPersonId }: SeedUncouplingRequest): SeedState {
  const server: Record<string, SeedRow[]> = { ...state.server };
  const changeLog: SeedRow[] = [];
  let position = Number(rowsOf(server, 'sync_clock')[0]?.position ?? 0);
  /** Vergibt die nächste Serverversion und trägt die Änderung im Änderungsprotokoll ein. */
  const change = (entityType: string, entityId: string, operation: 'upsert' | 'delete', scope: { couplingId?: string; recipientPersonId?: string; ownerPersonId?: string }) => {
    position += 1;
    const version = String(position);
    changeLog.push({
      position: version,
      entity_type: entityType,
      entity_id: entityId,
      operation,
      owner_person_id: scope.ownerPersonId ?? null,
      coupling_id: scope.couplingId ?? null,
      recipient_person_id: scope.recipientPersonId ?? null,
      created_at: at,
    });
    return version;
  };
  const patch = (table: string, id: unknown, values: SeedRow) => {
    server[table] = rowsOf(server, table).map((row) => (row.id === id ? { ...row, ...values } : row));
  };
  const ofCoupling = (table: string) => rowsOf(server, table).filter((row) => row.coupling_id === couplingId);

  patch('coupling', couplingId, { status: 'archiviert', ended_at: at, updated_at: at, server_version: change('coupling', couplingId, 'upsert', { couplingId }) });
  server.coupling_member = archiveMembers(server, couplingId);

  const island = ofCoupling('island')[0];
  if (island === undefined) throw new Error('Seed: Insel der Kopplung fehlt');
  patch('island', island.id, { state: 'archiviert', updated_at: at, server_version: change('island', String(island.id), 'upsert', { couplingId }) });

  for (const action of ofCoupling('shared_action').filter((row) => row.status === 'offen').sort(byField('id'))) {
    const version = change('shared_action', String(action.id), 'upsert', { couplingId });
    patch('shared_action', action.id, { status: 'zurueckgezogen', decided_at: at, updated_at: at, server_version: version });
  }
  const uncouplingVersion = change('shared_action', actionId, 'upsert', { couplingId });
  server.shared_action = [
    ...rowsOf(server, 'shared_action'),
    {
      id: actionId,
      coupling_id: couplingId,
      kind: 'entkoppeln',
      requester_person_id: requesterPersonId,
      payload: {},
      status: 'angenommen',
      decided_at: at,
      created_at: at,
      updated_at: at,
      deleted_at: null,
      server_version: uncouplingVersion,
    },
  ];

  // Beobachter der Challenges (#211): Die laufende Challenge endet neutral als `beendet` mit der zuletzt
  // ausgewerteten Stufe (jeder Push hat sie nachgeführt), danach die Teilzeilen nach Person als Löschmarkierungen
  // und das gemeinsame Ereignis. Offene Vorschläge enthält kein Ausgangszustand.
  const endedRequirements: SeedRow[] = [];
  for (const running of ofCoupling('challenge').filter((row) => row.status === 'aktiv').sort(byField('id'))) {
    if (String(running.ends_at) <= at) throw new Error('Seed: eine abgelaufene Challenge beim Entkoppeln ist nicht vorgesehen');
    patch('challenge', running.id, { status: 'beendet', ended_at: at, updated_at: at, server_version: change('challenge', String(running.id), 'upsert', { couplingId }) });
    for (const requirement of rowsOf(server, 'challenge_requirement').filter((row) => row.challenge_id === running.id).sort(byField('person_id'))) {
      const version = change('challenge_requirement', String(requirement.id), 'delete', { ownerPersonId: String(requirement.person_id) });
      const values = { required_count: null, deleted_at: at, updated_at: at, server_version: version };
      patch('challenge_requirement', requirement.id, values);
      // Auf dem Gerät setzt die Löschmarkierung nur Löschzeitpunkt und Serverversion und leert den Anteil.
      endedRequirements.push({ id: String(requirement.id), required_count: null, deleted_at: at, server_version: version });
    }
    const occasionKey = challengeOccasionKey(String(running.id), 'beendet');
    const eventId = islandEventId(EntityId.parse(String(island.id)), occasionKey);
    server.island_event = [
      ...rowsOf(server, 'island_event'),
      {
        id: eventId,
        island_id: island.id ?? null,
        coupling_id: couplingId,
        type: 'challenge_beendet',
        template_key: running.template_key ?? null,
        responsible_person_id: null,
        occasion_key: occasionKey,
        status: 'abgeschlossen',
        reward: null,
        occurred_at: at,
        created_at: at,
        updated_at: at,
        deleted_at: null,
        server_version: change('island_event', eventId, 'upsert', { couplingId }),
      },
    ];
  }

  for (const table of projectionTables) {
    for (const projection of ofCoupling(table).filter((row) => row.deleted_at === null).sort(byField('id'))) {
      const version = change(table, String(projection.id), 'delete', { recipientPersonId: String(projection.recipient_person_id) });
      patch(table, projection.id, { deleted_at: at, updated_at: at, server_version: version });
    }
  }

  for (const member of ofCoupling('coupling_member').sort(byField('person_id'))) {
    const recipientPersonId = String(member.person_id);
    // Die ID folgt aus der Serverversion, die die Notice gleich erhält.
    const id = revocationNoticeId(ServerVersion.parse(String(position + 1)));
    const version = change('revocation_notice', id, 'upsert', { recipientPersonId });
    server.revocation_notice = [
      ...rowsOf(server, 'revocation_notice'),
      {
        id,
        recipient_person_id: recipientPersonId,
        coupling_id: couplingId,
        target_type: 'kopplung',
        projection_id: null,
        reason: 'entkopplung',
        created_at: at,
        server_version: version,
      },
    ];
  }
  server.change_log = [...rowsOf(server, 'change_log'), ...changeLog];
  server.sync_clock = [{ id: 1, position: String(position) }];

  const archived = rowsOf(server, 'coupling').find((row) => row.id === couplingId)!;
  const devices = Object.fromEntries(
    Object.entries(state.devices).map(([key, device]) => {
      const rows: Record<string, SeedRow[]> = { ...device.rows };
      rows.coupling = rowsOf(rows, 'coupling').map((row) => (row.id === couplingId ? archived : row));
      rows.coupling_member = archiveMembers(rows, couplingId);
      for (const table of projectionTables) rows[table] = rowsOf(rows, table).filter((row) => row.coupling_id !== couplingId);
      // Die eigene Teilzeile ist auch nach dem Entkoppeln lesbar: Ihre Löschmarkierung leert sie lokal (#211).
      if (rows.challenge_requirement !== undefined) {
        rows.challenge_requirement = rows.challenge_requirement.map((row) => ({ ...row, ...endedRequirements.find((ended) => ended.id === row.id) }));
      }
      return [key, { ...device, rows, cursor: String(position) as SeedState['devices'][string]['cursor'] }];
    }),
  );
  return { server, devices };
}

/**
 * Sollzustand nach `requestUncoupling` (#130): der Kernübergang aus `uncoupledState`, dazu der informierende Intent
 * `entkopplung` an den Partner mit dem Anzeigenamen der entkoppelnden Person. Der Sicherheitslog-Eintrag gehört zu
 * keinem Sollzustand.
 */
export function requestedUncouplingState(state: SeedState, request: SeedUncouplingRequest): SeedState {
  const { couplingId, actionId, at, requesterPersonId } = request;
  const members = rowsOf(state.server, 'coupling_member').filter((row) => row.coupling_id === couplingId);
  const requester = members.find((row) => row.person_id === requesterPersonId);
  const partner = members.find((row) => row.person_id !== requesterPersonId);
  if (requester === undefined || partner === undefined || typeof requester.display_name !== 'string') {
    throw new Error('Seed: Entkoppeln kann nur ein Mitglied der Kopplung');
  }
  const recipientPersonId = String(partner.person_id);
  const uncoupled = uncoupledState(state, request);
  const intent: SeedRow = {
    intent_id: notificationIntentId({ sourceEventId: EntityId.parse(actionId), recipientPersonId: EntityId.parse(recipientPersonId), type: 'entkopplung' }),
    source_event_id: actionId,
    recipient_person_id: recipientPersonId,
    type: 'entkopplung',
    message_key: 'entkopplung',
    payload: { actionId, senderDisplayName: requester.display_name },
    status: 'offen',
    created_at: at,
    status_changed_at: at,
  };
  return { ...uncoupled, server: { ...uncoupled.server, notification_intent: [...rowsOf(uncoupled.server, 'notification_intent'), intent] } };
}

const accounts = [seedAccounts.philipp, seedAccounts.anna];
const uncoupling = {
  type: 'entkoppeln',
  account: seedAccounts.anna.key,
  couplingId: seedIds.coupling.philippAnna,
  actionId: seedIds.sharedAction.annasEntkopplung,
  at: seedClock.instant,
} as const;

export const nachEntkopplungManifest = SeedManifest.parse({
  formatVersion: 1,
  scenario: 'nach_entkopplung',
  // Revision 8: Anna entkoppelt mit `requestUncoupling` (#130); der Sollzustand enthält den Intent `entkopplung`.
  // Revision 7: Die aktive Challenge aus `gekoppelt` endet beim Entkoppeln als `beendet` (#211).
  // Revision 6: Mahlzeitenfotos seit #162 im Änderungsprotokoll, mit Bilddaten und abgelaufenem Fotoentwurf.
  // Revision 5: Sporteinträge seit #173 im Änderungsprotokoll, dazu Philipps Sportwoche aus `solo`.
  // Revision 4: Gewichtseinträge seit #175 im Änderungsprotokoll, heute ist Philipps Wiegetag.
  // Revision 3: Ernährungseinträge seit #155 im Änderungsprotokoll, dazu Philipps Frühstück aus `solo`;
  // Revision 2: Wassereinträge seit #171.
  revision: 8,
  clock: seedClock,
  localDates: seedDays,
  catalogVersion: null,
  accounts,
  installations: [seedInstallations.philippIphone, seedInstallations.annaAndroid],
  initial: gekoppeltState,
  steps: [
    uncoupling,
    { type: 'sync', installation: seedInstallations.philippIphone.key },
    { type: 'sync', installation: seedInstallations.annaAndroid.key },
  ],
  target: requestedUncouplingState(gekoppeltState, uncouplingRequestOf(uncoupling, accounts)),
  extensions: gekoppeltExtensions,
});
