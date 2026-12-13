import { describe, expect, it } from 'vitest';

import { EntityId } from '../src/base.ts';
import { notificationTexts } from '../src/notification-texts.ts';
import { RequestUncoupling, requestUncouplingKey } from '../src/partner.ts';
import { CommandType, OutboxOperation } from '../src/sync.ts';

// Nachweis für #130: Nutzlast und fachlicher Schlüssel von `requestUncoupling` (Spezifikation 5, Abschnitte 5 und 10).

const actionId = EntityId.parse('3e5f7a9b-2c4d-4e6f-8a1b-3c5d7e9f1a01');

describe('Nutzlast von requestUncoupling', () => {
  it('trägt nur die clientseitige ID der Aktion: Kopplung und Partner kommen aus der Sitzung', () => {
    expect(RequestUncoupling.parse({ actionId })).toEqual({ actionId });
    expect(RequestUncoupling.safeParse({ actionId, couplingId: actionId }).success).toBe(false);
    expect(RequestUncoupling.safeParse({ actionId, partnerPersonId: actionId }).success).toBe(false);
    expect(RequestUncoupling.safeParse({ actionId: 'keine-uuid' }).success).toBe(false);
  });

  it('fachlicher Schlüssel: je Entkopplung genau einer, als Fachbefehl der Outbox gültig', () => {
    const key = requestUncouplingKey(actionId);
    expect(key).toBe(`entkoppeln:${actionId}`);
    expect(OutboxOperation.safeParse({
      type: 'requestUncoupling', operationId: actionId, businessKey: key, payload: { actionId },
      knownServerVersion: null, schemaVersion: 1, createdAt: '2026-10-14T12:00:00.000Z',
    }).success).toBe(true);
  });

  it('der Partner erhält eine neutrale Information, keine Anfrage', () => {
    expect(notificationTexts.render('entkopplung', { actionId, senderDisplayName: 'Anna' })).toEqual({
      title: 'Anna hat eure Kopplung beendet',
      body: 'Momo und eure Insel sind archiviert.',
    });
  });
});

describe('Testbefehl des Befehlsrahmens', () => {
  it('ist ein eigener Wert des Katalogs, kein echter Befehl', () => {
    expect(CommandType.options).toContain('testCommand');
    expect(CommandType.options).toContain('requestUncoupling');
  });
});
