import { NotFoundException } from '@nestjs/common';
import { FraudControlService, FraudActor } from '../fraud-control.service';
import { FraudAlertStatus, FraudEventType } from '../enums/fraud.enums';

/**
 * F1.2D — Tests actions opérateur (statut / assignation / commentaire) + audit.
 * Aucune action n'écrit sur le métier ni ne supprime de donnée.
 */
describe('FraudControlService (F1.2D)', () => {
  const actor: FraudActor = { sub: 'admin-1', role: 'admin', email: 'a@x.tn', fullName: 'Admin Un' };

  function setup(alert: any) {
    const alertsRepo = {
      findOne: jest.fn(async () => alert),
      save: jest.fn(async (x: any) => x),
      createQueryBuilder: jest.fn(),
    } as any;
    const eventsRepo = {
      create: jest.fn((x: any) => x),
      save: jest.fn(async (x: any) => ({ id: 'ev-1', ...x })),
      find: jest.fn(async () => []),
    } as any;
    const dataSource = { query: jest.fn(async () => []) } as any;
    const activityLogs = { create: jest.fn(async () => ({})) } as any;
    const svc = new FraudControlService(alertsRepo, eventsRepo, dataSource, activityLogs);
    return { svc, alertsRepo, eventsRepo, activityLogs };
  }

  it('setStatus(resolved) horodate la résolution, journalise un événement RESOLVE et audite', async () => {
    const alert: any = { id: 'a1', alertType: 'payment_risk', status: 'open', resolvedAt: null };
    const { svc, eventsRepo, activityLogs } = setup(alert);

    const out = await svc.setStatus('a1', actor, { status: FraudAlertStatus.RESOLVED, note: 'vérifié' } as any);

    expect(out.status).toBe('resolved');
    expect(alert.resolvedBy).toBe('admin-1');
    expect(alert.resolvedAt).toBeInstanceOf(Date);
    expect(eventsRepo.save).toHaveBeenCalledTimes(1);
    expect(eventsRepo.create).toHaveBeenCalledWith(expect.objectContaining({ eventType: FraudEventType.RESOLVE }));
    expect(activityLogs.create).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'fraud_alert_status', entity: 'fraud_alert', entityId: 'a1' }),
    );
  });

  it('assign() sans id auto-assigne et passe OPEN → INVESTIGATING', async () => {
    const alert: any = { id: 'a2', status: 'open', assignedTo: null };
    const { svc, activityLogs } = setup(alert);

    const out = await svc.assign('a2', actor, {} as any);

    expect(out.assignedTo).toBe('admin-1');
    expect(out.status).toBe('investigating');
    expect(activityLogs.create).toHaveBeenCalledWith(expect.objectContaining({ action: 'fraud_alert_assign' }));
  });

  it('comment() ajoute un événement COMMENT et audite', async () => {
    const alert: any = { id: 'a3', status: 'investigating' };
    const { svc, eventsRepo, activityLogs } = setup(alert);

    const out = await svc.comment('a3', actor, { body: '  RAS  ' } as any);

    expect(eventsRepo.create).toHaveBeenCalledWith(expect.objectContaining({ eventType: FraudEventType.COMMENT, body: 'RAS' }));
    expect(out.body).toBe('RAS');
    expect(activityLogs.create).toHaveBeenCalledWith(expect.objectContaining({ action: 'fraud_alert_comment' }));
  });

  it('lève NotFound si l’alerte n’existe pas', async () => {
    const { svc } = setup(undefined);
    await expect(svc.setStatus('zzz', actor, { status: FraudAlertStatus.RESOLVED } as any)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });
});
