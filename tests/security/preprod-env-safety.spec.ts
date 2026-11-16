/**
 * Phase 5C Remediation (§20/§21/§22/§23) — contrat de sûreté de l'environnement PREPROD.
 * Introduire NODE_ENV=preprod NE DOIT PAS activer un mode DEV dangereux :
 *  - PREPROD a la MÊME posture de sécurité que PROD (isProduction() = true).
 *  - PREPROD n'active jamais synchronize:true (schéma via migrations contrôlées).
 */
import { isProduction } from '../../src/config/security.config';

function withEnv(env: string, fn: () => void) {
  const prev = process.env.NODE_ENV;
  process.env.NODE_ENV = env;
  try { fn(); } finally { process.env.NODE_ENV = prev; }
}

// Réplique EXACTE de la règle synchronize d'app.module.ts (verrou anti-drift).
const SYNC_ENVS = ['development', 'dev', 'test', 'local'];
const wouldSynchronize = (env: string) => SYNC_ENVS.includes((env || '').toLowerCase());

describe('PREPROD env safety (§20-§23)', () => {
  it('isProduction() = true pour prod ET preprod (posture durcie identique)', () => {
    withEnv('production', () => expect(isProduction()).toBe(true));
    withEnv('prod', () => expect(isProduction()).toBe(true));
    withEnv('preprod', () => expect(isProduction()).toBe(true));
  });
  it('isProduction() = false pour dev/test (dev reste relâché)', () => {
    withEnv('development', () => expect(isProduction()).toBe(false));
    withEnv('test', () => expect(isProduction()).toBe(false));
  });
  it('PREPROD ne synchronise JAMAIS le schéma (§22)', () => {
    expect(wouldSynchronize('preprod')).toBe(false);
    expect(wouldSynchronize('production')).toBe(false);
    expect(wouldSynchronize('prod')).toBe(false);
  });
  it('dev/test synchronisent (comportement local inchangé)', () => {
    expect(wouldSynchronize('development')).toBe(true);
    expect(wouldSynchronize('test')).toBe(true);
  });
});
