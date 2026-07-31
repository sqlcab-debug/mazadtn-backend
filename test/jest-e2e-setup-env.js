// Runs in the same Jest worker process, before any test file is loaded.
// Forces NODE_ENV=production so TypeORM skips DDL synchronize() calls,
// which require table-owner privileges not available on the shared DB user.
process.env.NODE_ENV = 'production';

// GO-LIVE QA fix (outillage de test, additif) : @nestjs/typeorm appelle le global
// `crypto` (generateString) au chargement du module. Sous ts-jest/testEnvironment=node,
// `globalThis.crypto` peut etre absent -> ReferenceError avant tout test. Polyfill via
// le crypto natif Node. N'affecte que l'environnement de test (jamais le produit).
try {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const nodeCrypto = require('crypto');
  if (!globalThis.crypto) {
    globalThis.crypto = nodeCrypto.webcrypto || nodeCrypto;
  }
} catch (_) {
  /* noop */
}
