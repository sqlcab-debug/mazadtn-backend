import { OpsMonitoringService } from '../ops-monitoring.service';

/**
 * Garde-fous du Gardien d'exploitation :
 *  - INERTE quand le flag est OFF (aucune écriture, aucun ticket) ;
 *  - 1 ticket système à la 1re occurrence (xmax=0 ⇒ inserted=true) ;
 *  - AUCUN nouveau ticket sur les occurrences suivantes (inserted=false) ;
 *  - best-effort : une erreur DB n'est jamais propagée.
 */
describe('OpsMonitoringService', () => {
  const baseEvt = {
    httpStatus: 500,
    method: 'GET',
    route: '/lots/:id',
    path: '/lots/abc',
    exceptionName: 'TypeError',
    message: "Cannot read properties of undefined (reading 'x')",
  };

  function makeService(queryImpl: jest.Mock) {
    const dataSource = { query: queryImpl } as any;
    const support = { createSystemTicket: jest.fn().mockResolvedValue({ id: 'tkt-1', ticketNumber: 'SUP-260101-AB12' }) } as any;
    const email = { send: jest.fn().mockResolvedValue({ success: true }) } as any;
    return { svc: new OpsMonitoringService(dataSource, support, email), support, email, dataSource };
  }

  afterEach(() => {
    delete process.env.OPS_ERROR_WATCHER_ENABLED;
    jest.clearAllMocks();
  });

  it('ne fait RIEN quand le flag est OFF', async () => {
    process.env.OPS_ERROR_WATCHER_ENABLED = 'false';
    const query = jest.fn();
    const { svc, support } = makeService(query);
    await svc.record(baseEvt);
    expect(query).not.toHaveBeenCalled();
    expect(support.createSystemTicket).not.toHaveBeenCalled();
  });

  it('crée 1 ticket système + envoie 1 e-mail à la 1re occurrence', async () => {
    process.env.OPS_ERROR_WATCHER_ENABLED = 'true';
    const query = jest
      .fn()
      // upsert → ligne insérée (inserted=true), pas encore de ticket
      .mockResolvedValueOnce([{ id: 'evt-1', occurrences: 1, support_ticket_id: null, inserted: true }])
      // UPDATE de corrélation du ticket
      .mockResolvedValueOnce(undefined);
    const { svc, support, email } = makeService(query);
    await svc.record(baseEvt);
    expect(support.createSystemTicket).toHaveBeenCalledTimes(1);
    // 2e appel = UPDATE qui corrèle le ticket à l'événement
    expect(query).toHaveBeenCalledTimes(2);
    expect(String(query.mock.calls[1][0])).toMatch(/UPDATE mazadtn\.ops_error_events/);
    // e-mail d'alerte envoyé 1 fois, au bon destinataire par défaut
    expect(email.send).toHaveBeenCalledTimes(1);
    expect(email.send.mock.calls[0][0].to).toBe('sqlcab@gmail.com');
  });

  it("ne crée PAS de ticket NI d'e-mail sur les occurrences suivantes", async () => {
    process.env.OPS_ERROR_WATCHER_ENABLED = 'true';
    const query = jest
      .fn()
      .mockResolvedValueOnce([{ id: 'evt-1', occurrences: 5, support_ticket_id: 'tkt-1', inserted: false }]);
    const { svc, support, email } = makeService(query);
    await svc.record(baseEvt);
    expect(support.createSystemTicket).not.toHaveBeenCalled();
    expect(email.send).not.toHaveBeenCalled();
    expect(query).toHaveBeenCalledTimes(1);
  });

  it('empreinte stable malgré ids/nombres volatils dans le message', async () => {
    process.env.OPS_ERROR_WATCHER_ENABLED = 'true';
    const captured: string[] = [];
    const query = jest.fn().mockImplementation((_sql: string, params?: any[]) => {
      if (params) captured.push(params[0]); // fingerprint
      return Promise.resolve([{ id: 'x', occurrences: 1, support_ticket_id: 'already', inserted: false }]);
    });
    const { svc } = makeService(query);
    await svc.record({ ...baseEvt, message: 'User 123 not found for order 999' });
    await svc.record({ ...baseEvt, message: 'User 456 not found for order 111' });
    expect(captured[0]).toBe(captured[1]); // même empreinte (nombres normalisés)
  });

  it('best-effort : une erreur DB ne remonte jamais', async () => {
    process.env.OPS_ERROR_WATCHER_ENABLED = 'true';
    const query = jest.fn().mockRejectedValue(new Error('db down'));
    const { svc } = makeService(query);
    await expect(svc.record(baseEvt)).resolves.toBeUndefined();
  });
});
