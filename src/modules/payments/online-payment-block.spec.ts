/**
 * SÉCURITÉ (2026-08-05) : le paiement EN LIGNE (carte/PSP) doit être BLOQUÉ tant que
 * l'intégration bancaire n'est pas en place. Un acheteur ne doit JAMAIS pouvoir
 * s'auto-marquer « payé » (ni recevoir de code de retrait) via processPayment.
 * Seul le paiement MANUEL (virement + confirmation admin markAsPaid) est autorisé.
 */
import { BadRequestException } from '@nestjs/common';
import { PaymentsService } from './payments.service';

function makeSvc() {
  const payment: any = {
    id: 'p1',
    winnerUserId: 'u1',
    status: 'pending',
    pickupCode: null,
    winnerEmail: 'buyer@example.com',
  };
  const paymentsRepo: any = {
    findOne: jest.fn().mockResolvedValue(payment),
    save: jest.fn(async (p: any) => p),
  };
  const emailService: any = { sendPickupCodeEmail: jest.fn().mockResolvedValue(undefined) };
  const eventEmitter: any = { emit: jest.fn() };
  const svc = new PaymentsService(
    paymentsRepo,
    {} as any, // lotsRepo
    {} as any, // bidsRepo
    emailService,
    {} as any, // dataSource
    undefined, // commissionEngine
    undefined, // financialSettlement
    eventEmitter,
  );
  return { svc, paymentsRepo, payment };
}

describe('PaymentsService.processPayment — paiement en ligne bloqué', () => {
  const OLD = process.env.ONLINE_PAYMENT_ENABLED;
  afterEach(() => {
    if (OLD === undefined) delete process.env.ONLINE_PAYMENT_ENABLED;
    else process.env.ONLINE_PAYMENT_ENABLED = OLD;
  });

  it('REFUSE et ne marque PAS payé quand le flag est absent (défaut OFF)', async () => {
    delete process.env.ONLINE_PAYMENT_ENABLED;
    const { svc, paymentsRepo } = makeSvc();
    await expect(
      svc.processPayment('p1', 'u1', { paymentMethod: 'card' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(paymentsRepo.save).not.toHaveBeenCalled();
  });

  it('REFUSE aussi pour toute valeur != "true" (ex. "false")', async () => {
    process.env.ONLINE_PAYMENT_ENABLED = 'false';
    const { svc, paymentsRepo } = makeSvc();
    await expect(
      svc.processPayment('p1', 'u1', { paymentMethod: 'card' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(paymentsRepo.save).not.toHaveBeenCalled();
  });

  it('AUTORISE le paiement seulement quand ONLINE_PAYMENT_ENABLED=true', async () => {
    process.env.ONLINE_PAYMENT_ENABLED = 'true';
    const { svc, paymentsRepo } = makeSvc();
    const res = await svc.processPayment('p1', 'u1', {
      paymentMethod: 'card',
      transactionRef: 'TX-1',
    });
    expect(paymentsRepo.save).toHaveBeenCalled();
    expect((res as any).status).toBe('paid');
  });
});
