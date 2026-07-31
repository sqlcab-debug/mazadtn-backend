/**
 * E2E Security Tests — SSRF (C1) + Auth Guard (H2)
 *
 * Tests:
 *  1. Unauthenticated access to /apps/.../ExtractDataFromUploadedFile → 401
 *  2. Authenticated + internal URL (localhost) → 400
 *  3. Authenticated + private RFC-1918 IP → 400
 *  4. Authenticated + AWS metadata endpoint → 400
 *  5. Authenticated + non-HTTPS URL → 400
 *  6. Authenticated + non-S3 hostname → 400
 *  7. Authenticated + valid S3 URL → passes SSRF guard (not 400/401)
 *
 * Strategy: Bootstrap AppModule with a known JWT secret, sign tokens with the
 * same secret so authenticated tests can exercise the SSRF validation layer.
 */
import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import request from 'supertest';
import { JwtService } from '@nestjs/jwt';
import { AppModule } from '../src/app.module';

// ── Bootstrap ────────────────────────────────────────────────────────────────
// Set a known JWT secret before AppModule initialises so we can sign tokens.
const TEST_SECRET = 'test-ssrf-e2e-secret';
process.env.JWT_SECRET = TEST_SECRET;
process.env.JWT_REFRESH_SECRET = TEST_SECRET;

async function bootstrap(): Promise<{ app: INestApplication; token: string }> {
  const moduleFixture: TestingModule = await Test.createTestingModule({
    imports: [AppModule],
  }).compile();

  const app = moduleFixture.createNestApplication();
  app.useGlobalPipes(
    new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
  );
  app.setGlobalPrefix('api');
  await app.init();

  // Sign a seller token with the test secret
  const jwtSvc = new JwtService({ secret: TEST_SECRET });
  const token = jwtSvc.sign(
    { sub: 'seller-test-uuid', email: 'ssrf@test.com', role: 'seller' },
    { expiresIn: '1h' },
  );

  return { app, token };
}

// ── Tests ─────────────────────────────────────────────────────────────────────
const ENDPOINT =
  '/api/apps/test-app/integration-endpoints/Core/ExtractDataFromUploadedFile';

describe('SSRF Protection — C1', () => {
  let app: INestApplication;
  let token: string;

  beforeAll(async () => {
    ({ app, token } = await bootstrap());
  });

  afterAll(async () => {
    await app.close();
  });

  // ── H2: unauthenticated ──────────────────────────────────────────────────
  it('H2 — no token → 401', () =>
    request(app.getHttpServer())
      .post(ENDPOINT)
      .send({ file_url: 'https://bucket.s3.amazonaws.com/f.jpg', json_schema: {} })
      .expect(401));

  // ── C1: blocked URLs ─────────────────────────────────────────────────────
  it('C1 — localhost → 400', () =>
    request(app.getHttpServer())
      .post(ENDPOINT)
      .set('Authorization', `Bearer ${token}`)
      .send({ file_url: 'https://localhost/secret', json_schema: {} })
      .expect(400));

  it('C1 — 127.0.0.1 → 400', () =>
    request(app.getHttpServer())
      .post(ENDPOINT)
      .set('Authorization', `Bearer ${token}`)
      .send({ file_url: 'https://127.0.0.1/secret', json_schema: {} })
      .expect(400));

  it('C1 — 0.0.0.0 → 400', () =>
    request(app.getHttpServer())
      .post(ENDPOINT)
      .set('Authorization', `Bearer ${token}`)
      .send({ file_url: 'https://0.0.0.0/secret', json_schema: {} })
      .expect(400));

  it('C1 — 192.168.1.1 (RFC1918) → 400', () =>
    request(app.getHttpServer())
      .post(ENDPOINT)
      .set('Authorization', `Bearer ${token}`)
      .send({ file_url: 'https://192.168.1.1/admin', json_schema: {} })
      .expect(400));

  it('C1 — 10.0.0.1 (RFC1918 class A) → 400', () =>
    request(app.getHttpServer())
      .post(ENDPOINT)
      .set('Authorization', `Bearer ${token}`)
      .send({ file_url: 'https://10.0.0.1/internal', json_schema: {} })
      .expect(400));

  it('C1 — 172.16.0.1 (RFC1918 class B) → 400', () =>
    request(app.getHttpServer())
      .post(ENDPOINT)
      .set('Authorization', `Bearer ${token}`)
      .send({ file_url: 'https://172.16.0.1/priv', json_schema: {} })
      .expect(400));

  it('C1 — 169.254.169.254 (AWS metadata) → 400', () =>
    request(app.getHttpServer())
      .post(ENDPOINT)
      .set('Authorization', `Bearer ${token}`)
      .send({ file_url: 'https://169.254.169.254/latest/meta-data/', json_schema: {} })
      .expect(400));

  it('C1 — HTTP (non-HTTPS) URL → 400', () =>
    request(app.getHttpServer())
      .post(ENDPOINT)
      .set('Authorization', `Bearer ${token}`)
      .send({ file_url: 'http://bucket.s3.amazonaws.com/f.jpg', json_schema: {} })
      .expect(400));

  it('C1 — non-S3 hostname → 400', () =>
    request(app.getHttpServer())
      .post(ENDPOINT)
      .set('Authorization', `Bearer ${token}`)
      .send({ file_url: 'https://evil.example.com/payload.jpg', json_schema: {} })
      .expect(400));

  it('C1 — arbitrary Docker service name → 400', () =>
    request(app.getHttpServer())
      .post(ENDPOINT)
      .set('Authorization', `Bearer ${token}`)
      .send({ file_url: 'https://postgres/query', json_schema: {} })
      .expect(400));

  // ── C1: valid S3 URL passes guard ────────────────────────────────────────
  it('C1 — valid S3 URL passes SSRF guard (not 400/401)', async () => {
    const res = await request(app.getHttpServer())
      .post(ENDPOINT)
      .set('Authorization', `Bearer ${token}`)
      .send({
        file_url: 'https://mazadtn-uploads.s3.eu-west-3.amazonaws.com/lots/test.jpg',
        json_schema: {},
      });

    // SSRF guard passes; Tesseract may fail on a non-existent file → 200 with error or 5xx
    // What matters: NOT 400 (SSRF blocked) and NOT 401 (unauthenticated)
    expect(res.status).not.toBe(400);
    expect(res.status).not.toBe(401);
  });

  it('C1 — missing file_url → 400 (BadRequestException)', () =>
    request(app.getHttpServer())
      .post(ENDPOINT)
      .set('Authorization', `Bearer ${token}`)
      .send({ json_schema: {} })
      .expect(400));
});
