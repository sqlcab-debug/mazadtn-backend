import { FraudDetectionService } from '../fraud-detection.service';
import { FraudAlertType } from '../enums/fraud.enums';

/**
 * F1.2D — Tests moteur de détection (READ-ONLY) + déduplication.
 * Tout est mocké (aucune base) : on vérifie le mapping ligne→alerte et l'idempotence.
 */
describe('FraudDetectionService (F1.2D)', () => {
  // Ne renvoie des lignes que pour le détecteur payment_risk (SQL contenant
  // 'adjudication_price, relance_count'), [] pour tous les autres détecteurs.
  function makeDataSource() {
    return {
      query: jest.fn(async (sql: string) => {
        if (sql.includes('adjudication_price, relance_count')) {
          return [
            { id: 'pay-1', lot_id: 'lot-1', winner_user_id: 'user-1', adjudication_price: '1000', relance_count: 3 },
          ];
        }
        return [];
      }),
    } as any;
  }

  function makeRepo(findOneResult: any) {
    const saved: any[] = [];
    return {
      saved,
      findOne: jest.fn(async () => findOneResult),
      create: jest.fn((x: any) => x),
      save: jest.fn(async (x: any) => {
        saved.push(x);
        return x;
      }),
    } as any;
  }

  it('crée une alerte payment_risk quand aucune n’existe (HIGH si ≥2 relances)', async () => {
    const repo = makeRepo(undefined);
    const svc = new FraudDetectionService(repo, makeDataSource());
    const res = await svc.runScan();

    expect(res.createdCount).toBe(1);
    expect(res.refreshedCount).toBe(0);
    expect(res.byType[FraudAlertType.PAYMENT_RISK]).toBe(1);
    const created = repo.saved[0];
    expect(created.alertType).toBe(FraudAlertType.PAYMENT_RISK);
    expect(created.severity).toBe('high'); // relance_count = 3
    expect(created.paymentId).toBe('pay-1');
    expect(created.dedupeKey).toBe('payment_risk:pay-1');
    expect(res.errors).toHaveLength(0);
  });

  it('rafraîchit (sans doublon) si une alerte ACTIVE existe déjà', async () => {
    const repo = makeRepo({ id: 'a1', status: 'open', evidenceJson: null, severity: 'low' });
    const svc = new FraudDetectionService(repo, makeDataSource());
    const res = await svc.runScan();

    expect(res.createdCount).toBe(0);
    expect(res.refreshedCount).toBe(1);
  });

  it('n’est PAS recréée si l’alerte existante est résolue (skip)', async () => {
    const repo = makeRepo({ id: 'a1', status: 'resolved' });
    const svc = new FraudDetectionService(repo, makeDataSource());
    const res = await svc.runScan();

    expect(res.createdCount).toBe(0);
    expect(res.refreshedCount).toBe(0);
  });

  it('isole les erreurs d’un détecteur sans casser le scan', async () => {
    const ds = {
      query: jest.fn(async (sql: string) => {
        if (sql.includes('adjudication_price, relance_count')) throw new Error('boom');
        return [];
      }),
    } as any;
    const svc = new FraudDetectionService(makeRepo(undefined), ds);
    const res = await svc.runScan();
    expect(res.errors.some((e) => e.includes('payment_risk'))).toBe(true);
    // le scan se termine malgré l'erreur
    expect(res.ranAt).toBeTruthy();
  });
});
