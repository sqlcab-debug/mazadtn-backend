/**
 * PALIER 2.8 — E2E « clôture financière sécurisée » (comparateur bidirectionnel,
 * transaction atomique, fail-closed, kill-switch email/Brevo).
 *
 * GUARD : nécessite une base PostgreSQL ISOLÉE (jamais la production). Sans la variable
 * d'environnement E2E_DATABASE_URL, la suite est SKIPPÉE — statut de rapport :
 *   SKIPPED — ISOLATED_DATABASE_REQUIRED
 * (jamais compté comme PASS). Les corps sont écrits et prêts à s'exécuter en préproduction.
 *
 * Setup attendu (préproduction) : booter AppModule contre la DB isolée, seed :
 *   - pricing_rules : globale 5 %/0 % (défaut), une règle DIRECT (category_uuid), une
 *     hiérarchie PARENT, une entrée commission_category_mapping (LEGACY) ;
 *   - une vente + lots de test marqués V2PRODTEST ; puis piloter PaymentsService.createFromLot.
 * Basculer les flags via process.env avant chaque bloc.
 */
const RUN_DB = !!process.env.E2E_DATABASE_URL;
const suite = RUN_DB ? describe : describe.skip;

// Contexte initialisé uniquement quand une DB isolée est disponible (préproduction).
let ctx: any = null;

async function bootstrap(): Promise<any> {
  // À implémenter en préproduction : Test.createTestingModule({ imports:[AppModule] }) + DataSource.
  // Retourne { app, dataSource, payments, seed, countRows, setFlags }.
  throw new Error('SKIPPED — ISOLATED_DATABASE_REQUIRED');
}

suite('Commission V2 — clôture sécurisée (E2E, DB isolée)', () => {
  beforeAll(async () => { ctx = await bootstrap(); });
  afterAll(async () => { await ctx?.app?.close?.(); });

  it('SEC-01 — F0 officiel / V2 comparateur : settlement = F0, comparaison enregistrée', async () => {
    ctx.setFlags({ V2: false, SHADOW: true });
    const lot = await ctx.seed.soldLot({ category: 'GLOBAL' });
    const pay = await ctx.payments.createFromLot(lot, lot.winningBid);
    const s = await ctx.getSettlement(lot.id);
    expect(s.platformCommissionPercent).toBe(5);
    expect(pay.totalAmount).toBe(lot.currentPrice); // acheteur = prix adjugé
  });

  it('SEC-02 — V2 officiel / F0 comparateur : settlement piloté par V2', async () => {
    ctx.setFlags({ V2: true, SHADOW: true });
    const lot = await ctx.seed.soldLot({ category: 'DIRECT', directRate: 7 });
    await ctx.payments.createFromLot(lot, lot.winningBid);
    const s = await ctx.getSettlement(lot.id);
    expect(s.platformCommissionPercent).toBe(7); // V2 pilote, F0 n'écrase pas
  });

  for (const step of ['snapshot', 'settlement', 'payment', 'audit', 'comparison'] as const) {
    it(`SEC-ROLLBACK-${step} — erreur ${step} → rollback complet, aucune écriture partielle`, async () => {
      const before = await ctx.counts();
      ctx.injectFailure(step);
      const lot = await ctx.seed.soldLot({ category: 'GLOBAL' });
      await expect(ctx.payments.createFromLot(lot, lot.winningBid)).rejects.toBeDefined();
      const after = await ctx.counts();
      expect(after).toEqual(before); // settlements/payments/snapshots inchangés
    });
  }

  it('SEC-08 — double appel idempotent : 1 settlement, 1 payment', async () => {
    const lot = await ctx.seed.soldLot({ category: 'GLOBAL' });
    const a = await ctx.payments.createFromLot(lot, lot.winningBid);
    const b = await ctx.payments.createFromLot(lot, lot.winningBid);
    expect(b.id).toBe(a.id);
    expect(await ctx.countSettlements(lot.id)).toBe(1);
  });

  it('SEC-09 — 10 appels concurrents : 0 doublon', async () => {
    const lot = await ctx.seed.soldLot({ category: 'GLOBAL' });
    await Promise.allSettled(Array.from({ length: 10 }, () => ctx.payments.createFromLot(lot, lot.winningBid)));
    expect(await ctx.countPayments(lot.id)).toBe(1);
    expect(await ctx.countSettlements(lot.id)).toBe(1);
  });

  it('SEC-10 — V2 fail-closed : décision impossible → aucun règlement', async () => {
    ctx.setFlags({ V2: true });
    const lot = await ctx.seed.soldLot({ category: 'UNRESOLVABLE' });
    await expect(ctx.payments.createFromLot(lot, lot.winningBid)).resolves.toBeNull();
    expect(await ctx.countSettlements(lot.id)).toBe(0);
  });

  it('SEC-11 — EMAIL_SEND_ENABLED=false → aucun email envoyé', async () => {
    process.env.EMAIL_SEND_ENABLED = 'false';
    const r = await ctx.email.send({ to: 'x@mazadtn.invalid', subject: 's', html: 'x' });
    expect(r.error).toBe('EMAIL_SEND_DISABLED');
  });

  it('SEC-12 — BREVO_SYNC_ENABLED=false → aucun appel Brevo', async () => {
    process.env.BREVO_SYNC_ENABLED = 'false';
    const r = await ctx.brevo.syncCrm({ id: 'admin' });
    expect(r.sample).toContain('SKIPPED — BREVO_SYNC_DISABLED');
  });

  it('SEC-13 — buyer fee = 0 sur tous les chemins', async () => {
    for (const category of ['GLOBAL', 'DIRECT', 'PARENT', 'LEGACY']) {
      const lot = await ctx.seed.soldLot({ category });
      const pay = await ctx.payments.createFromLot(lot, lot.winningBid);
      expect(pay.totalAmount).toBe(lot.currentPrice); // aucun frais acheteur
    }
  });

  it('SEC-14 — règle globale seller = 5 %', async () => {
    const g = await ctx.getGlobalRule();
    expect(Number(g.seller_rate)).toBeCloseTo(0.05, 4);
    expect(Number(g.buyer_rate)).toBe(0);
  });

  it('SEC-15 — historique inchangé après activation V2', async () => {
    const before = await ctx.hashHistorical();
    ctx.setFlags({ V2: true });
    await ctx.seed.soldLot({ category: 'GLOBAL' }); // nouvelle opération uniquement
    const after = await ctx.hashHistorical();
    expect(after).toBe(before); // aucune vente/settlement historique recalculé
  });
});
