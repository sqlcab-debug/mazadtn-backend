import { ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { join } from 'path';
import * as express from 'express';
import { securityConfig, validateSecurityConfig } from './config/security.config';
import { RedisIoAdapter } from './websocket/redis-io.adapter';

// Optional packages — loaded gracefully if available
let helmet: any;
try {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  helmet = require('helmet');
} catch {
  helmet = null;
}

let compression: any;
try {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  compression = require('compression');
} catch {
  compression = null;
}

async function bootstrap() {
  // Validate security config before starting — throws in production if misconfigured
  validateSecurityConfig();

  const app = await NestFactory.create(AppModule, {
    logger:
      process.env.NODE_ENV === 'production'
        ? ['error', 'warn', 'log']
        : ['error', 'warn', 'log', 'debug', 'verbose'],
  });

  // ---------------------------------------------------------------------------
  // Security headers
  // ---------------------------------------------------------------------------
  if (helmet) {
    app.use(
      helmet({
        contentSecurityPolicy: {
          directives: {
            defaultSrc: ["'self'"],
            scriptSrc: ["'self'"],
            styleSrc: ["'self'", "'unsafe-inline'"],
            imgSrc: ["'self'", 'data:', 'https:'],
            connectSrc: ["'self'"],
            fontSrc: ["'self'"],
            objectSrc: ["'none'"],
            frameSrc: ["'none'"],
          },
        },
        hsts: {
          maxAge: 31536000,
          includeSubDomains: true,
          preload: true,
        },
        referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
      }),
    );
    console.log('[Security] Helmet headers enabled');
  } else {
    // Manual fallback security headers when helmet is not installed
    // Install with: npm i helmet @types/helmet
    app.use((_req: any, res: any, next: any) => {
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('X-Frame-Options', 'DENY');
      res.setHeader('X-XSS-Protection', '1; mode=block');
      res.setHeader(
        'Strict-Transport-Security',
        'max-age=31536000; includeSubDomains; preload',
      );
      res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
      res.setHeader(
        'Permissions-Policy',
        'geolocation=(), microphone=(), camera=()',
      );
      res.removeHeader('X-Powered-By');
      res.removeHeader('Server');
      next();
    });
    console.log('[Security] Manual security headers active (run `npm i helmet` for full coverage)');
  }

  // ---------------------------------------------------------------------------
  // Response compression
  // ---------------------------------------------------------------------------
  if (compression) {
    app.use(compression());
  }

  // ---------------------------------------------------------------------------
  // CORS — restrict to configured origins only
  // ---------------------------------------------------------------------------
  app.enableCors({
    origin: securityConfig.cors.allowedOrigins,
    methods: securityConfig.cors.allowedMethods,
    allowedHeaders: securityConfig.cors.allowedHeaders,
    credentials: securityConfig.cors.credentials,
    maxAge: 600,
  });

  // ---------------------------------------------------------------------------
  // Static files and body limits
  // ---------------------------------------------------------------------------
  app.use('/uploads', express.static(join(process.cwd(), 'uploads')));
  // Capture le corps BRUT (req.rawBody) — nécessaire pour vérifier la signature
  // HMAC des webhooks Facebook (X-Hub-Signature-256). N'affecte pas le parsing JSON.
  app.use(
    express.json({
      limit: '10mb',
      verify: (req: any, _res, buf: Buffer) => {
        req.rawBody = buf;
      },
    }),
  );
  app.use(express.urlencoded({ extended: true, limit: '10mb' }));

  // ---------------------------------------------------------------------------
  // Global prefix and validation
  // ---------------------------------------------------------------------------
  app.setGlobalPrefix('api', { exclude: ['health'] });

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      transform: true,
      forbidNonWhitelisted: true,
      transformOptions: { enableImplicitConversion: true },
    }),
  );

  // ---------------------------------------------------------------------------
  // WebSocket scaling — adaptateur Socket.IO Redis (GATÉ)
  // ---------------------------------------------------------------------------
  // Activé UNIQUEMENT si WS_REDIS_URL est défini → permet de faire tourner le
  // backend sur plusieurs tâches ECS sans casser les enchères temps réel.
  // Sans la variable : adaptateur in-memory par défaut (comportement historique,
  // mono-instance). Si Redis est injoignable : repli in-memory (la dispo prime).
  const wsRedisUrl = process.env.WS_REDIS_URL;
  if (wsRedisUrl) {
    const redisAdapter = new RedisIoAdapter(app);
    try {
      await redisAdapter.connectToRedis(wsRedisUrl);
      app.useWebSocketAdapter(redisAdapter);
      console.log('[WS] Adaptateur Redis ACTIF — scaling horizontal WebSocket activé');
    } catch (e: any) {
      console.error(
        `[WS] Connexion Redis échouée (${e?.message}) → repli adaptateur in-memory (mono-instance)`,
      );
    }
  } else {
    console.log(
      '[WS] Adaptateur in-memory (mono-instance). Définir WS_REDIS_URL pour le scaling horizontal.',
    );
  }

  // ---------------------------------------------------------------------------
  // Start server
  // ---------------------------------------------------------------------------
  const port = parseInt(process.env.PORT || '3000', 10);
  await app.listen(port, '0.0.0.0');

  console.log(`MazadTN backend running on http://0.0.0.0:${port}/api`);
  console.log(`Environment: ${process.env.NODE_ENV || 'development'}`);
}

bootstrap();