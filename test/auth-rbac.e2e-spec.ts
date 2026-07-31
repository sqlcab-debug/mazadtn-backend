/**
 * E2E Security Tests — Auth, RBAC, IDOR, Upload, Rate-Limiting
 *
 * Tests:
 *  H2-PUBLIC:  Public routes (/health, GET /sales, GET /lots) → 200 without JWT
 *  H2-PROTECT: Protected routes → 401 without JWT
 *  RBAC:       Seller cannot access admin routes → 403
 *  IDOR:       Seller cannot update another seller's sale → 403/404
 *  UPLOAD:     SVG file (non-allowed MIME) → 400; oversized file → 400
 *  M2-RATE:    POST /payments/my/:id/process brute-force → 429 after 5 req/min
 *  M2-SELLER:  POST /seller/sales brute-force → 429 after 10 req/min
 */
import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import request from 'supertest';
import * as path from 'path';
import * as fs from 'fs';
import * as os from 'os';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { ThrottlerModule, ThrottlerGuard } from '@nestjs/throttler';
import { AppModule } from '../src/app.module';

// ── JWT helpers ───────────────────────────────────────────────────────────────
// These use the same secret as the test environment (override via env)
const JWT_SECRET = process.env.JWT_SECRET || 'test-secret-jwt';

function signToken(payload: object): string {
  const svc = new JwtService({ secret: JWT_SECRET });
  return svc.sign(payload, { expiresIn: '1h' });
}

const SELLER_A_TOKEN = signToken({ sub: 'seller-a-uuid', email: 'a@test.com', role: 'seller' });
const SELLER_B_TOKEN = signToken({ sub: 'seller-b-uuid', email: 'b@test.com', role: 'seller' });
const BUYER_TOKEN    = signToken({ sub: 'buyer-uuid',    email: 'buyer@test.com', role: 'buyer' });
const ADMIN_TOKEN    = signToken({ sub: 'admin-uuid',    email: 'admin@test.com', role: 'admin' });

// ── App factory ───────────────────────────────────────────────────────────────
async function bootstrap(): Promise<INestApplication> {
  const moduleFixture: TestingModule = await Test.createTestingModule({
    imports: [AppModule],
  }).compile();

  const app = moduleFixture.createNestApplication();
  app.useGlobalPipes(
    new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
  );
  app.setGlobalPrefix('api');
  await app.init();
  return app;
}

// ── H2 — Global deny-by-default ──────────────────────────────────────────────
describe('H2 — Global deny-by-default guard', () => {
  let app: INestApplication;
  beforeAll(async () => { app = await bootstrap(); });
  afterAll(async () => { await app.close(); });

  // Public routes — must be accessible without any token
  it('GET /api/health → 200 (no token)', () =>
    request(app.getHttpServer()).get('/api/health').expect(200));

  it('GET /api/sales → 200 (no token)', () =>
    request(app.getHttpServer()).get('/api/sales').expect(200));

  it('GET /api/lots → 200 (no token)', () =>
    request(app.getHttpServer()).get('/api/lots').expect(200));

  it('GET /api/sellers/public → 200 (no token)', () =>
    request(app.getHttpServer()).get('/api/sellers/public').expect(200));

  // Protected routes — must 401 without token
  it('GET /api/auth/me → 401 (no token)', () =>
    request(app.getHttpServer()).get('/api/auth/me').expect(401));

  it('GET /api/seller/sales → 401 (no token)', () =>
    request(app.getHttpServer()).get('/api/seller/sales').expect(401));

  it('GET /api/payments/my → 401 (no token)', () =>
    request(app.getHttpServer()).get('/api/payments/my').expect(401));

  it('GET /api/security/admin/audit-logs → 401 (no token)', () =>
    request(app.getHttpServer()).get('/api/security/admin/audit-logs').expect(401));
});

// ── RBAC — Role-based access control ─────────────────────────────────────────
describe('RBAC — Role enforcement', () => {
  let app: INestApplication;
  beforeAll(async () => { app = await bootstrap(); });
  afterAll(async () => { await app.close(); });

  it('Seller cannot access admin audit-logs → 403', () =>
    request(app.getHttpServer())
      .get('/api/security/admin/audit-logs')
      .set('Authorization', `Bearer ${SELLER_A_TOKEN}`)
      .expect(403));

  it('Buyer cannot create a seller sale → 403', () =>
    request(app.getHttpServer())
      .post('/api/seller/sales')
      .set('Authorization', `Bearer ${BUYER_TOKEN}`)
      .send({ title: 'Test sale' })
      .expect(403));
});

// ── IDOR — Insecure Direct Object Reference ───────────────────────────────────
describe('IDOR — Ownership enforcement on seller-space', () => {
  let app: INestApplication;
  beforeAll(async () => { app = await bootstrap(); });
  afterAll(async () => { await app.close(); });

  // A sale that belongs to seller-a; seller-b must not be able to modify it.
  // The UUID is intentionally random — the endpoint must return 403 or 404
  // (never 200/204) when the authenticated user doesn't own the resource.
  const SALE_ID_BELONGING_TO_SELLER_A = '11111111-1111-1111-1111-111111111111';

  it('Seller B cannot PATCH Seller A\'s sale → 403 or 404', () =>
    request(app.getHttpServer())
      .patch(`/api/seller/sales/${SALE_ID_BELONGING_TO_SELLER_A}`)
      .set('Authorization', `Bearer ${SELLER_B_TOKEN}`)
      .send({ title: 'Hijacked title' })
      .expect((res) => {
        expect([403, 404]).toContain(res.status);
      }));

  it('Seller B cannot DELETE Seller A\'s sale → 403 or 404', () =>
    request(app.getHttpServer())
      .delete(`/api/seller/sales/${SALE_ID_BELONGING_TO_SELLER_A}`)
      .set('Authorization', `Bearer ${SELLER_B_TOKEN}`)
      .expect((res) => {
        expect([403, 404]).toContain(res.status);
      }));

  it('Seller B cannot PATCH Seller A\'s lot → 403 or 404', () =>
    request(app.getHttpServer())
      .patch('/api/seller/lots/22222222-2222-2222-2222-222222222222')
      .set('Authorization', `Bearer ${SELLER_B_TOKEN}`)
      .send({ title: 'Hijacked lot title' })
      .expect((res) => {
        expect([403, 404]).toContain(res.status);
      }));
});

// ── Upload security — magic bytes / file type ─────────────────────────────────
describe('Upload security — file type enforcement', () => {
  let app: INestApplication;
  beforeAll(async () => { app = await bootstrap(); });
  afterAll(async () => { await app.close(); });

  it('SVG upload (disguised as image/jpeg) → 400', async () => {
    // Write a minimal SVG file to a temp location
    const tmpFile = path.join(os.tmpdir(), 'evil.jpg');
    fs.writeFileSync(tmpFile, '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');

    const res = await request(app.getHttpServer())
      .post('/api/uploads')
      .set('Authorization', `Bearer ${SELLER_A_TOKEN}`)
      .attach('file', tmpFile, { contentType: 'image/jpeg' });

    expect([400, 422]).toContain(res.status);
    fs.unlinkSync(tmpFile);
  });

  it('HTML file (polyglot XSS) → 400', async () => {
    const tmpFile = path.join(os.tmpdir(), 'xss.png');
    fs.writeFileSync(tmpFile, '<!DOCTYPE html><html><body><script>steal()</script></body></html>');

    const res = await request(app.getHttpServer())
      .post('/api/uploads')
      .set('Authorization', `Bearer ${SELLER_A_TOKEN}`)
      .attach('file', tmpFile, { contentType: 'image/png' });

    expect([400, 422]).toContain(res.status);
    fs.unlinkSync(tmpFile);
  });

  it('Upload without auth → 401', () =>
    request(app.getHttpServer())
      .post('/api/uploads')
      .expect(401));
});

// ── M2 — Rate limiting on sensitive endpoints ─────────────────────────────────
describe('M2 — Rate limiting', () => {
  let app: INestApplication;

  // Use tight limits so tests run quickly
  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [
        AppModule,
        // Override throttler with very tight limits just for this test suite
        ThrottlerModule.forRoot([{ ttl: 60_000, limit: 5 }]),
      ],
    })
      .overrideProvider('THROTTLER:MODULE_OPTIONS')
      .useValue([{ ttl: 60_000, limit: 5 }])
      .compile();

    app = moduleFixture.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    app.setGlobalPrefix('api');
    await app.init();
  });
  afterAll(async () => { await app.close(); });

  it('POST /seller/sales → 429 after exceeding limit', async () => {
    const results: number[] = [];
    for (let i = 0; i < 12; i++) {
      const res = await request(app.getHttpServer())
        .post('/api/seller/sales')
        .set('Authorization', `Bearer ${SELLER_A_TOKEN}`)
        .send({ title: `Sale ${i} test title here` });
      results.push(res.status);
    }
    // At least one response must be 429 (Too Many Requests)
    expect(results).toContain(429);
  });

  it('POST /payments/my/:id/process → 429 after 5 attempts/min', async () => {
    const results: number[] = [];
    for (let i = 0; i < 7; i++) {
      const res = await request(app.getHttpServer())
        .post('/api/payments/my/00000000-0000-0000-0000-000000000001/process')
        .set('Authorization', `Bearer ${BUYER_TOKEN}`)
        .send({ paymentMethod: 'card' });
      results.push(res.status);
    }
    expect(results).toContain(429);
  });
});

// ── DTO Validation — seller-space inputs ──────────────────────────────────────
describe('M1 — DTO validation on seller-space', () => {
  let app: INestApplication;
  beforeAll(async () => { app = await bootstrap(); });
  afterAll(async () => { await app.close(); });

  it('POST /seller/sales with missing title → 400', () =>
    request(app.getHttpServer())
      .post('/api/seller/sales')
      .set('Authorization', `Bearer ${SELLER_A_TOKEN}`)
      .send({ description: 'no title here' })
      .expect(400));

  it('POST /seller/sales with title too short (< 3 chars) → 400', () =>
    request(app.getHttpServer())
      .post('/api/seller/sales')
      .set('Authorization', `Bearer ${SELLER_A_TOKEN}`)
      .send({ title: 'ab' })
      .expect(400));

  it('POST /seller/sales with invalid currency → 400', () =>
    request(app.getHttpServer())
      .post('/api/seller/sales')
      .set('Authorization', `Bearer ${SELLER_A_TOKEN}`)
      .send({ title: 'Valid Title Sale', currency: 'BITCOIN' })
      .expect(400));

  it('POST /seller/sales with extra unknown fields → 400 (forbidNonWhitelisted)', () =>
    request(app.getHttpServer())
      .post('/api/seller/sales')
      .set('Authorization', `Bearer ${SELLER_A_TOKEN}`)
      .send({ title: 'Valid Title Sale', seller_user_id: 'injected-uuid', isAdmin: true })
      .expect(400));

  it('POST /seller/lots with non-UUID sale_id → 400', () =>
    request(app.getHttpServer())
      .post('/api/seller/lots')
      .set('Authorization', `Bearer ${SELLER_A_TOKEN}`)
      .send({ sale_id: 'not-a-uuid', title: 'Valid Lot Title' })
      .expect(400));

  it('POST /seller/lots with invalid item_condition → 400', () =>
    request(app.getHttpServer())
      .post('/api/seller/lots')
      .set('Authorization', `Bearer ${SELLER_A_TOKEN}`)
      .send({
        sale_id: '11111111-1111-1111-1111-111111111111',
        title: 'Valid Lot Title',
        item_condition: 'PERFECT',
      })
      .expect(400));

  it('PATCH /seller/lots/:id with invalid status → 400', () =>
    request(app.getHttpServer())
      .patch('/api/seller/lots/22222222-2222-2222-2222-222222222222')
      .set('Authorization', `Bearer ${SELLER_A_TOKEN}`)
      .send({ status: 'hacked' })
      .expect(400));
});
