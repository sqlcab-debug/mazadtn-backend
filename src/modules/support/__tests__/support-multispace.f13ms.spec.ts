import { ForbiddenException } from '@nestjs/common';
import { SupportVisibilityService } from '../support-visibility.service';
import { SupportNotificationsService } from '../support-notifications.service';
import { SupportService, SupportActor } from '../support.service';

/** Helpers de mock. */
function ticketsRepoMock(findOne: any) {
  const saved: any[] = [];
  return {
    saved,
    create: jest.fn((x: any) => ({ id: x.id || 't1', ticketNumber: x.ticketNumber || 'SUP-1', ...x })),
    save: jest.fn(async (x: any) => { saved.push(x); return x; }),
    findOne: jest.fn(async () => findOne),
    createQueryBuilder: jest.fn(),
  } as any;
}
function messagesRepoMock() {
  const saved: any[] = [];
  return {
    saved,
    create: jest.fn((x: any) => x),
    save: jest.fn(async (x: any) => { saved.push(x); return { id: 'm1', ...x }; }),
    find: jest.fn(async () => []),
  } as any;
}

describe('SupportVisibilityService (RG-020)', () => {
  const ds: any = { query: jest.fn(async () => [{ id: 'sale-1' }]) };
  const svc = new SupportVisibilityService(ds);
  const ticket: any = { requesterId: 'u-creator', assignedToId: 'u-assignee', relatedSaleId: 'sale-1' };

  it('admin voit tout', async () => {
    expect(await svc.canView({ sub: 'x', role: 'admin' }, ticket)).toBe(true);
  });
  it('le créateur voit son ticket', async () => {
    expect(await svc.canView({ sub: 'u-creator', role: 'seller' }, ticket)).toBe(true);
  });
  it('l’assigné voit le ticket', async () => {
    expect(await svc.canView({ sub: 'u-assignee', role: 'bailiff' }, ticket)).toBe(true);
  });
  it('un acteur lié à la vente voit le ticket', async () => {
    expect(await svc.canView({ sub: 'u-super', role: 'supervisor' }, ticket)).toBe(true);
  });
  it('un tiers hors périmètre ne voit pas (403)', async () => {
    const ds2: any = { query: jest.fn(async () => []) };
    const svc2 = new SupportVisibilityService(ds2);
    expect(await svc2.canView({ sub: 'u-other', role: 'seller' }, ticket)).toBe(false);
  });
});

describe('SupportNotificationsService (RG-050)', () => {
  function make(cfgRows: any[]) {
    const notifRepo: any = { create: jest.fn((x: any) => x), save: jest.fn(async (x: any) => x), find: jest.fn(), count: jest.fn() };
    const ds: any = { query: jest.fn(async (sql: string) => (sql.includes('app_settings') ? cfgRows : [{ email: 'u@x.tn', phone: '+216...' }])) };
    const email: any = { send: jest.fn(async () => ({ success: true })) };
    const sms: any = { send: jest.fn(async () => ({ success: true })) };
    return { svc: new SupportNotificationsService(notifRepo, ds, email, sms), notifRepo, email, sms };
  }

  it('crée toujours la notification interne', async () => {
    const { svc, notifRepo } = make([]);
    await svc.notify({ recipientId: 'u1', eventType: 'message_added', title: 'x' });
    expect(notifRepo.save).toHaveBeenCalledTimes(1);
  });
  it('envoie un email si email.enabled=true', async () => {
    const { svc, email } = make([{ key: 'email.enabled', value: 'true' }]);
    await svc.notify({ recipientId: 'u1', eventType: 'message_added', title: 'x', recipientEmail: 'u@x.tn' });
    expect(email.send).toHaveBeenCalledTimes(1);
  });
  it('n’envoie PAS d’email si email.enabled absent/false', async () => {
    const { svc, email } = make([{ key: 'email.enabled', value: 'false' }]);
    await svc.notify({ recipientId: 'u1', eventType: 'message_added', title: 'x', recipientEmail: 'u@x.tn' });
    expect(email.send).not.toHaveBeenCalled();
  });
});

describe('SupportService — actions multi-espaces', () => {
  const actor: SupportActor = { sub: 'u-creator', role: 'seller', email: 's@x.tn', fullName: 'Vendeur' };
  function build(findOne: any, visibility: any) {
    const tickets = ticketsRepoMock(findOne);
    const messages = messagesRepoMock();
    const assignments: any = { save: jest.fn(async (x: any) => x), create: jest.fn((x: any) => x), find: jest.fn(async () => []) };
    const ds: any = { query: jest.fn(async () => []) };
    const notifications: any = { notify: jest.fn(async () => undefined) };
    const activityLogs: any = { create: jest.fn(async () => ({})) };
    const sla: any = { computeDueAt: jest.fn(async () => new Date()), isBreached: jest.fn(() => false) };
    const svc = new SupportService(tickets, messages, assignments, ds, visibility, notifications, activityLogs, sla);
    return { svc, tickets, messages, notifications, activityLogs };
  }

  it('createAsRequester : message SYSTEM + audit ticket_created + notification', async () => {
    const vis: any = { isAdmin: () => false, canView: jest.fn(), accessibleSaleIds: jest.fn() };
    const { svc, messages, notifications, activityLogs } = build(null, vis);
    await svc.createAsRequester(actor, { subject: 'Sujet test', description: 'Description suffisante' } as any);
    expect(messages.create).toHaveBeenCalledWith(expect.objectContaining({ messageType: 'system' }));
    expect(activityLogs.create).toHaveBeenCalledWith(expect.objectContaining({ action: 'support_ticket_created' }));
    expect(notifications.notify).toHaveBeenCalledWith(expect.objectContaining({ eventType: 'ticket_created' }));
  });

  it('replyVisible : 403 si hors périmètre (RG-020)', async () => {
    const vis: any = { isAdmin: () => false, canView: jest.fn(async () => false) };
    const { svc } = build({ id: 't1', status: 'open' }, vis);
    await expect(svc.replyVisible(actor, 't1', { body: 'x' } as any)).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('replyVisible : un non-admin ne peut pas poster de note interne (RG-030)', async () => {
    const vis: any = { isAdmin: () => false, canView: jest.fn(async () => true) };
    const { svc, messages } = build({ id: 't1', status: 'in_progress', requesterId: 'u-creator', assignedToId: null }, vis);
    await svc.replyVisible(actor, 't1', { body: 'msg', isInternal: true } as any);
    expect(messages.create).toHaveBeenCalledWith(expect.objectContaining({ isInternal: false }));
  });

  it('adminSetStatus : audit + notification du créateur', async () => {
    const vis: any = { isAdmin: () => true, canView: jest.fn(async () => true) };
    const { svc, notifications, activityLogs } = build(
      { id: 't1', status: 'open', requesterId: 'u-creator', requesterEmail: 's@x.tn' },
      vis,
    );
    const adminActor: SupportActor = { sub: 'adm', role: 'admin', email: 'a@x.tn' };
    await svc.adminSetStatus('t1', adminActor, { status: 'resolved' } as any);
    expect(activityLogs.create).toHaveBeenCalled();
    expect(notifications.notify).toHaveBeenCalledWith(expect.objectContaining({ recipientId: 'u-creator' }));
  });
});
