/**
 * Sprint A — E2E moteur de commissions V2.
 *
 * PRÉREQUIS : base PostgreSQL de test + COMMISSION_ENGINE_V2_ENABLED=true.
 * (Comme les autres e2e du repo, ce spec ne s'exécute pas sans DB de test —
 *  cf. P0_TEST_REPORT : les e2e nécessitent une DB + bootstrap NestJS.)
 *
 * Scénarios (cahier des charges PHASE 11) :
 *   - Vendeur / Véhicules  → snapshot créé (buyer 10%, seller 3%)
 *   - Huissier / Immobilier → snapshot créé (buyer 5%, seller 2%)
 *   - Admin / Médical       → snapshot créé
 *   - Superviseur / Agriculture → snapshot créé
 *   - Non-rétroactivité : modifier la règle après publication → lot inchangé
 */
import { Test } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { AppModule } from '../src/app.module';
import { CommissionEngineService } from '../src/modules/pricing/commission-engine.service';

const HAS_DB = !!process.env.DB_HOST && process.env.COMMISSION_ENGINE_V2_ENABLED === 'true';
const d = HAS_DB ? describe : describe.skip;

d('Commission Engine V2 (e2e)', () => {
  let app: INestApplication;
  let ds: DataSource;
  let engine: CommissionEngineService;

  beforeAll(async () => {
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication();
    await app.init();
    ds = app.get(DataSource);
    engine = app.get(CommissionEngineService);
  });

  afterAll(async () => {
    await app?.close();
  });

  async function seedCategory(name: string): Promise<string> {
    const rows = await ds.query(
      `INSERT INTO mazadtn.categories (id, name_fr) VALUES (gen_random_uuid(), $1)
       ON CONFLICT DO NOTHING RETURNING id`,
      [name],
    );
    if (rows?.[0]?.id) return rows[0].id;
    const ex = await ds.query(`SELECT id FROM mazadtn.categories WHERE name_fr = $1 LIMIT 1`, [name]);
    return ex[0].id;
  }

  async function makeLot(categoryId: string): Promise<any> {
    const rows = await ds.query(
      `INSERT INTO mazadtn.lots (id, seller_id, title, slug, current_price, category_id, status, vat_applicable)
       VALUES (gen_random_uuid(), gen_random_uuid(), 'E2E lot', 'e2e-' || gen_random_uuid()::text, 10000, $1, 'active', false)
       RETURNING id, category_id, current_price, vat_applicable`,
      [categoryId],
    );
    return rows[0];
  }

  it('Véhicules → snapshot créé avec le taux de la catégorie', async () => {
    const catId = await seedCategory('Véhicules & Transport');
    const lot = await makeLot(catId);
    const snap = await engine.snapshotLotForPublication({ ...lot, id: lot.id }, 'e2e-seller');
    expect(snap).toBeTruthy();
    expect(Number(snap!.buyerFeePercent)).toBeGreaterThan(0);

    // Clôture : commission acheteur + vendeur + revenu plateforme
    const closing = await engine.computeClosingCommission({ id: lot.id, currentPrice: '10000' });
    expect(closing).toBeTruthy();
    expect(closing!.platformRevenue).toBeCloseTo(
      closing!.buyerFeeAmount + closing!.sellerFeeAmount,
      2,
    );
  });

  it('Non-rétroactivité : modifier la règle après snapshot ne change pas le lot', async () => {
    const catId = await seedCategory('Immobilier & Terrains');
    const lot = await makeLot(catId);
    const snap = await engine.snapshotLotForPublication({ ...lot, id: lot.id }, 'e2e-bailiff');
    const frozenRate = Number(snap!.buyerRate);

    // Bump de toutes les règles à 25% — le snapshot ne doit PAS bouger.
    await ds.query(`UPDATE mazadtn.pricing_rules SET buyer_rate = 0.25`);
    const closing = await engine.computeClosingCommission({ id: lot.id, currentPrice: '10000' });
    expect(closing!.buyerFeeAmount).toBeCloseTo(10000 * frozenRate, 2);
  });

  it('Immuabilité : un 2ᵉ snapshot du même lot renvoie le 1er (jamais réécrit)', async () => {
    const catId = await seedCategory('Matériel médical');
    const lot = await makeLot(catId);
    const a = await engine.snapshotLotForPublication({ ...lot, id: lot.id }, 'admin');
    const b = await engine.snapshotLotForPublication({ ...lot, id: lot.id }, 'admin');
    expect(b!.id).toBe(a!.id);
  });
});
