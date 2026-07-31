/**
 * E2E — CRM Admin MVP (validation finale).
 *
 * Sécurité : accès ADMIN uniquement (seller/buyer/huissier/superviseur → 403 ; sans token → 401).
 * Fonctionnel : dashboard, liste, détail, modif profil, notes (créer/lister/supprimer),
 * relances (créer/modifier/supprimer), blacklist/unblacklist, validation DTO.
 * Non-régression : sales/lots/health répondent avec le module CRM chargé.
 *
 * NB : nécessite une DB de test joignable (migrations au boot). En CI sandbox
 * docker-in-docker la DB est injoignable → bootstrap échoue (limite d'infra connue).
 * La logique RBAC/scoring/flag est couverte par les tests unitaires.
 */
process.env.CRM_ENABLED = 'true';

import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { getRepositoryToken } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import * as crypto from 'crypto';
import request from 'supertest';
import { JwtService } from '@nestjs/jwt';
import { AppModule } from '../src/app.module';
import { CrmClientProfile } from '../src/modules/crm/entities/crm-client-profile.entity';

const JWT_SECRET = process.env.JWT_SECRET || 'test-secret-jwt';
const sign = (p: object) => new JwtService({ secret: JWT_SECRET }).sign(p, { expiresIn: '1h' });
const ADMIN = sign({ sub: 'admin-uuid', email: 'admin@test.com', role: 'admin' });
const SELLER = sign({ sub: 'seller-uuid', email: 's@test.com', role: 'seller' });
const BUYER = sign({ sub: 'buyer-uuid', email: 'b@test.com', role: 'buyer' });
const BAILIFF = sign({ sub: 'bailiff-uuid', email: 'h@test.com', role: 'bailiff' });
const SUPERVISOR = sign({ sub: 'sup-uuid', email: 'sup@test.com', role: 'supervisor' });

async function bootstrap(): Promise<INestApplication> {
  const moduleFixture: TestingModule = await Test.createTestingModule({ imports: [AppModule] }).compile();
  const app = moduleFixture.createNestApplication();
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
  app.setGlobalPrefix('api');
  await app.init();
  return app;
}

describe('CRM Admin MVP (e2e)', () => {
  let app: INestApplication;
  let repo: Repository<CrmClientProfile>;
  let profileId: string;
  let noteId: string;
  let relanceId: string;
  const testUserId = crypto.randomUUID();
  const H = (t: string) => ({ Authorization: `Bearer ${t}` });

  beforeAll(async () => {
    app = await bootstrap();
    repo = app.get<Repository<CrmClientProfile>>(getRepositoryToken(CrmClientProfile));
    const saved = await repo.save(
      repo.create({ userId: testUserId, crmReference: `CRM-E2E${crypto.randomBytes(2).toString('hex').toUpperCase()}` }),
    );
    profileId = saved.id;
  });

  afterAll(async () => {
    if (repo && profileId) await repo.delete(profileId).catch(() => undefined);
    if (app) await app.close();
  });

  // ── Sécurité / RBAC ──
  it('admin → dashboard 200 (KPIs)', async () => {
    const res = await request(app.getHttpServer()).get('/api/admin/crm/dashboard').set(H(ADMIN));
    expect(res.status).toBe(200);
    expect(res.body).toHaveProperty('prospects');
    expect(res.body).toHaveProperty('activeSellers');
    expect(res.body).toHaveProperty('pendingRelances');
    expect(res.body).toHaveProperty('revenueGenerated');
  });
  it('seller → 403', async () =>
    expect((await request(app.getHttpServer()).get('/api/admin/crm/dashboard').set(H(SELLER))).status).toBe(403));
  it('buyer → 403', async () =>
    expect((await request(app.getHttpServer()).get('/api/admin/crm/dashboard').set(H(BUYER))).status).toBe(403));
  it('huissier → 403', async () =>
    expect((await request(app.getHttpServer()).get('/api/admin/crm/dashboard').set(H(BAILIFF))).status).toBe(403));
  it('superviseur → 403', async () =>
    expect((await request(app.getHttpServer()).get('/api/admin/crm/dashboard').set(H(SUPERVISOR))).status).toBe(403));
  it('sans token → 401', async () =>
    expect((await request(app.getHttpServer()).get('/api/admin/crm/dashboard')).status).toBe(401));

  // ── Liste + pagination ──
  it('liste paginée → 200', async () => {
    const res = await request(app.getHttpServer()).get('/api/admin/crm/clients?page=1&limit=10').set(H(ADMIN));
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body.items)).toBe(true);
    expect(res.body.page).toBe(1);
  });
  it('liste vendeurs (type=SELLER) → 200', async () =>
    expect((await request(app.getHttpServer()).get('/api/admin/crm/clients?type=SELLER').set(H(ADMIN))).status).toBe(200));

  // ── Détail ──
  it('détail → 200 (identité + notes + relances)', async () => {
    const res = await request(app.getHttpServer()).get(`/api/admin/crm/clients/${profileId}`).set(H(ADMIN));
    expect(res.status).toBe(200);
    expect(res.body.id).toBe(profileId);
    expect(res.body).toHaveProperty('identity');
    expect(Array.isArray(res.body.notes)).toBe(true);
    expect(Array.isArray(res.body.relances)).toBe(true);
  });
  it('détail UUID inexistant → 404', async () =>
    expect((await request(app.getHttpServer()).get(`/api/admin/crm/clients/${crypto.randomUUID()}`).set(H(ADMIN))).status).toBe(404));

  // ── Modifier profil (statut manuel) ──
  it('modif profil → 200, statut manuel verrouillé', async () => {
    const res = await request(app.getHttpServer())
      .patch(`/api/admin/crm/clients/${profileId}`)
      .set(H(ADMIN))
      .send({ customerStatus: 'QUALIFICATION', tags: ['vip-potentiel'] });
    expect(res.status).toBe(200);
    expect(res.body.customerStatus).toBe('QUALIFICATION');
    expect(res.body.statusManual).toBe(true);
  });

  // ── Notes (créer / lister / supprimer) ──
  it('ajout note typée → 201', async () => {
    const res = await request(app.getHttpServer())
      .post(`/api/admin/crm/clients/${profileId}/note`)
      .set(H(ADMIN))
      .send({ type: 'appel', comment: 'Appel effectué (test e2e).' });
    expect(res.status).toBe(201);
    expect(res.body.type).toBe('appel');
    expect(res.body.comment).toContain('Appel effectué');
    noteId = res.body.id;
  });
  it('note vide → 400', async () => {
    const res = await request(app.getHttpServer()).post(`/api/admin/crm/clients/${profileId}/note`).set(H(ADMIN)).send({ comment: '' });
    expect(res.status).toBe(400);
  });
  it('liste notes → 200', async () => {
    const res = await request(app.getHttpServer()).get(`/api/admin/crm/clients/${profileId}/notes`).set(H(ADMIN));
    expect(res.status).toBe(200);
    expect(res.body.some((n: any) => n.id === noteId)).toBe(true);
  });
  it('modif note → 200', async () => {
    const res = await request(app.getHttpServer()).patch(`/api/admin/crm/notes/${noteId}`).set(H(ADMIN)).send({ comment: 'Commentaire modifié (test).' });
    expect(res.status).toBe(200);
    expect(res.body.comment).toContain('modifié');
  });
  it('suppression note → 200', async () => {
    const res = await request(app.getHttpServer()).delete(`/api/admin/crm/notes/${noteId}`).set(H(ADMIN));
    expect(res.status).toBe(200);
    expect(res.body.deleted).toBe(true);
  });

  // ── Relances (créer / modifier / supprimer) ──
  it('création relance → 201 (statut todo)', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/admin/crm/relances')
      .set(H(ADMIN))
      .send({ profileId, subject: 'Rappeler le vendeur', priority: 'high' });
    expect(res.status).toBe(201);
    expect(res.body.status).toBe('todo');
    relanceId = res.body.id;
  });
  it('liste relances → 200', async () => {
    const res = await request(app.getHttpServer()).get('/api/admin/crm/relances?status=todo').set(H(ADMIN));
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body.items)).toBe(true);
  });
  it('modif relance → 200 (statut done)', async () => {
    const res = await request(app.getHttpServer()).patch(`/api/admin/crm/relances/${relanceId}`).set(H(ADMIN)).send({ status: 'done' });
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('done');
  });
  it('suppression relance → 200', async () => {
    const res = await request(app.getHttpServer()).delete(`/api/admin/crm/relances/${relanceId}`).set(H(ADMIN));
    expect(res.status).toBe(200);
    expect(res.body.deleted).toBe(true);
  });

  // ── Blacklist / Unblacklist ──
  it('blacklist → 200 (statut BLACKLIST)', async () => {
    const res = await request(app.getHttpServer())
      .post(`/api/admin/crm/clients/${profileId}/blacklist`)
      .set(H(ADMIN))
      .send({ reason: 'Fraude avérée (test).' });
    expect(res.status).toBe(201);
    expect(res.body.isBlacklisted).toBe(true);
    expect(res.body.customerStatus).toBe('BLACKLIST');
  });
  it('unblacklist → 200', async () => {
    const res = await request(app.getHttpServer()).post(`/api/admin/crm/clients/${profileId}/unblacklist`).set(H(ADMIN));
    expect(res.status).toBe(201);
    expect(res.body.isBlacklisted).toBe(false);
  });

  // ── Validation ──
  it('create userId invalide → 400', async () => {
    const res = await request(app.getHttpServer()).post('/api/admin/crm/clients').set(H(ADMIN)).send({ userId: 'not-a-uuid' });
    expect(res.status).toBe(400);
  });

  // ── Non-régression ──
  it('NON-RÉG GET /api/health → 200', async () =>
    expect((await request(app.getHttpServer()).get('/api/health')).status).toBe(200));
  it('NON-RÉG GET /api/sales → 200', async () =>
    expect((await request(app.getHttpServer()).get('/api/sales')).status).toBe(200));
  it('NON-RÉG GET /api/lots → 200', async () =>
    expect((await request(app.getHttpServer()).get('/api/lots')).status).toBe(200));
});
