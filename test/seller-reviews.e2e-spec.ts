/**
 * E2E Tests — Seller Reviews (Notation vendeur)
 *
 * Couvre :
 *  REV-01  POST /seller-reviews sans JWT → 401
 *  REV-02  POST /seller-reviews avec notes invalides → 400
 *  REV-03  POST /seller-reviews lot inexistant → 403 ou 404
 *  REV-04  GET /seller-reviews/seller/:id (public) → 200
 *  REV-05  GET /seller-reviews/my-seller-reviews sans JWT → 401
 *  REV-06  GET /seller-reviews/my-seller-reviews avec JWT → 200 + array
 *  REV-07  GET /seller-reviews/can-review/:paymentId sans JWT → 401
 *  REV-08  GET /seller-reviews/can-review/:paymentId avec JWT → 200 + { canReview }
 *  REV-09  PATCH /admin/seller-reviews/:id/hide sans JWT → 401
 *  REV-10  PATCH /admin/seller-reviews/:id/hide avec buyer token → 403
 *  REV-11  PATCH /admin/seller-reviews/:id/hide avec admin token → 404 (id inexistant)
 *  REV-12  PATCH /admin/seller-reviews/:id/show avec admin token → 404 (id inexistant)
 *  REV-13  GET /admin/seller-reviews sans JWT → 401
 *  REV-14  GET /admin/seller-reviews avec admin token → 200 + { data, total }
 *  REV-15  GET /seller-reviews/seller/:id/stats (public) → 200
 */
import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import request from 'supertest';
import { JwtService } from '@nestjs/jwt';
import { AppModule } from '../src/app.module';

const JWT_SECRET = process.env.JWT_SECRET || 'test-secret-jwt';

function signToken(payload: object): string {
  return new JwtService({ secret: JWT_SECRET }).sign(payload, { expiresIn: '1h' });
}

const BUYER_TOKEN = signToken({
  sub: 'aaaaaaaa-0000-0000-0000-000000000001',
  email: 'buyer@test.com',
  role: 'buyer',
});
const ADMIN_TOKEN = signToken({
  sub: 'aaaaaaaa-0000-0000-0000-000000000004',
  email: 'admin@test.com',
  role: 'admin',
});

const FAKE_UUID = '00000000-0000-0000-0000-000000000000';
const FAKE_SELLER_UUID = '00000000-0000-0000-0000-000000000001';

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

describe('Seller Reviews E2E', () => {
  let app: INestApplication;

  beforeAll(async () => {
    app = await bootstrap();
  }, 30_000);

  afterAll(async () => {
    await app.close();
  });

  // ── REV-01 : Créer avis sans JWT ──────────────────────────────────────────

  describe('REV-01 — POST /seller-reviews sans JWT → 401', () => {
    it('should return 401', async () => {
      const res = await request(app.getHttpServer())
        .post('/api/seller-reviews')
        .send({
          lotId: FAKE_UUID,
          ratingDescription: 4,
          ratingCommunication: 4,
          ratingDelivery: 4,
          ratingReliability: 4,
        });
      expect(res.status).toBe(401);
    });
  });

  // ── REV-02 : Notes invalides ──────────────────────────────────────────────

  describe('REV-02 — POST /seller-reviews avec notes hors plage → 400', () => {
    it('note = 0 → 400 ou 403', async () => {
      const res = await request(app.getHttpServer())
        .post('/api/seller-reviews')
        .set('Authorization', `Bearer ${BUYER_TOKEN}`)
        .send({
          lotId: FAKE_UUID,
          ratingDescription: 0,   // invalide
          ratingCommunication: 4,
          ratingDelivery: 4,
          ratingReliability: 4,
        });
      expect([400, 403]).toContain(res.status);
    });

    it('note = 6 → 400 ou 403', async () => {
      const res = await request(app.getHttpServer())
        .post('/api/seller-reviews')
        .set('Authorization', `Bearer ${BUYER_TOKEN}`)
        .send({
          lotId: FAKE_UUID,
          ratingDescription: 6,   // invalide
          ratingCommunication: 4,
          ratingDelivery: 4,
          ratingReliability: 4,
        });
      expect([400, 403]).toContain(res.status);
    });
  });

  // ── REV-03 : Lot inexistant ───────────────────────────────────────────────

  describe('REV-03 — POST /seller-reviews lot inexistant → 403 ou 404', () => {
    it('should return 403 or 404 (no payment for this lot)', async () => {
      const res = await request(app.getHttpServer())
        .post('/api/seller-reviews')
        .set('Authorization', `Bearer ${BUYER_TOKEN}`)
        .send({
          lotId: FAKE_UUID,
          ratingDescription: 4,
          ratingCommunication: 4,
          ratingDelivery: 4,
          ratingReliability: 4,
        });
      expect([403, 404]).toContain(res.status);
    });
  });

  // ── REV-04 : Fiche publique vendeur ───────────────────────────────────────

  describe('REV-04 — GET /seller-reviews/seller/:id (public) → 200', () => {
    it('should return 200 with stats shape', async () => {
      const res = await request(app.getHttpServer())
        .get(`/api/seller-reviews/seller/${FAKE_SELLER_UUID}`);
      expect(res.status).toBe(200);
      expect(res.body).toHaveProperty('averageRating');
      expect(res.body).toHaveProperty('totalReviews');
      expect(res.body).toHaveProperty('breakdown');
      expect(res.body).toHaveProperty('badge');
      expect(res.body).toHaveProperty('reviews');
      expect(Array.isArray(res.body.reviews)).toBe(true);
    });
  });

  // ── REV-05/06 : Mes avis ─────────────────────────────────────────────────

  describe('REV-05 — GET /seller-reviews/my-seller-reviews sans JWT → 401', () => {
    it('should return 401', async () => {
      const res = await request(app.getHttpServer())
        .get('/api/seller-reviews/my-seller-reviews');
      expect(res.status).toBe(401);
    });
  });

  describe('REV-06 — GET /seller-reviews/my-seller-reviews avec JWT → 200', () => {
    it('should return 200 with array', async () => {
      const res = await request(app.getHttpServer())
        .get('/api/seller-reviews/my-seller-reviews')
        .set('Authorization', `Bearer ${BUYER_TOKEN}`);
      expect(res.status).toBe(200);
      expect(Array.isArray(res.body)).toBe(true);
    });
  });

  // ── REV-07/08 : can-review ────────────────────────────────────────────────

  describe('REV-07 — GET /seller-reviews/can-review/:id sans JWT → 401', () => {
    it('should return 401', async () => {
      const res = await request(app.getHttpServer())
        .get(`/api/seller-reviews/can-review/${FAKE_UUID}`);
      expect(res.status).toBe(401);
    });
  });

  describe('REV-08 — GET /seller-reviews/can-review/:id avec JWT → 200', () => {
    it('should return 200 with canReview boolean', async () => {
      const res = await request(app.getHttpServer())
        .get(`/api/seller-reviews/can-review/${FAKE_UUID}`)
        .set('Authorization', `Bearer ${BUYER_TOKEN}`);
      expect(res.status).toBe(200);
      expect(res.body).toHaveProperty('canReview');
      expect(typeof res.body.canReview).toBe('boolean');
    });
  });

  // ── REV-09/10/11/12 : Admin endpoints ────────────────────────────────────

  describe('REV-09 — PATCH /admin/seller-reviews/:id/hide sans JWT → 401', () => {
    it('should return 401', async () => {
      const res = await request(app.getHttpServer())
        .patch(`/api/admin/seller-reviews/${FAKE_UUID}/hide`);
      expect(res.status).toBe(401);
    });
  });

  describe('REV-10 — PATCH /admin/seller-reviews/:id/hide avec buyer token → 403', () => {
    it('should return 403 (insufficient role)', async () => {
      const res = await request(app.getHttpServer())
        .patch(`/api/admin/seller-reviews/${FAKE_UUID}/hide`)
        .set('Authorization', `Bearer ${BUYER_TOKEN}`);
      expect(res.status).toBe(403);
    });
  });

  describe('REV-11 — PATCH /admin/seller-reviews/:id/hide avec admin → 404', () => {
    it('should return 404 (review not found)', async () => {
      const res = await request(app.getHttpServer())
        .patch(`/api/admin/seller-reviews/${FAKE_UUID}/hide`)
        .set('Authorization', `Bearer ${ADMIN_TOKEN}`);
      expect(res.status).toBe(404);
    });
  });

  describe('REV-12 — PATCH /admin/seller-reviews/:id/show avec admin → 404', () => {
    it('should return 404 (review not found)', async () => {
      const res = await request(app.getHttpServer())
        .patch(`/api/admin/seller-reviews/${FAKE_UUID}/show`)
        .set('Authorization', `Bearer ${ADMIN_TOKEN}`);
      expect(res.status).toBe(404);
    });
  });

  // ── REV-13/14 : Admin list ────────────────────────────────────────────────

  describe('REV-13 — GET /admin/seller-reviews sans JWT → 401', () => {
    it('should return 401', async () => {
      const res = await request(app.getHttpServer())
        .get('/api/admin/seller-reviews');
      expect(res.status).toBe(401);
    });
  });

  describe('REV-14 — GET /admin/seller-reviews avec admin token → 200', () => {
    it('should return 200 with paginated structure', async () => {
      const res = await request(app.getHttpServer())
        .get('/api/admin/seller-reviews')
        .set('Authorization', `Bearer ${ADMIN_TOKEN}`);
      expect(res.status).toBe(200);
      expect(res.body).toHaveProperty('total');
      expect(res.body).toHaveProperty('data');
      expect(Array.isArray(res.body.data)).toBe(true);
    });
  });

  // ── REV-15 : Stats vendeur ────────────────────────────────────────────────

  describe('REV-15 — GET /seller-reviews/seller/:id/stats (public) → 200', () => {
    it('should return stats shape', async () => {
      const res = await request(app.getHttpServer())
        .get(`/api/seller-reviews/seller/${FAKE_SELLER_UUID}/stats`);
      expect(res.status).toBe(200);
      expect(res.body).toHaveProperty('averageRating');
      expect(res.body).toHaveProperty('totalReviews');
      expect(res.body).toHaveProperty('badge');
    });
  });
});
