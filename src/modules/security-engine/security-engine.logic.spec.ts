/**
 * SPRINT 3 — Tests unitaires du Risk Scoring Engine V1 (MONITOR ONLY), sans DB.
 */
import {
  ActiveRule,
  ActiveThreshold,
  computeScore,
  decideFromScore,
  evaluateContextPure,
} from './security-engine.logic';
import { SecurityContext, SecurityDecisionValue } from './dto/security-context';

// Règles seedées (Sprint 2) — sous-ensemble utilisé par les tests.
const RULES: ActiveRule[] = [
  { code: 'VPN_DETECTED', scoreValue: 20, enabled: true },
  { code: 'PROXY_DETECTED', scoreValue: 30, enabled: true },
  { code: 'TOR_DETECTED', scoreValue: 70, enabled: true },
  { code: 'ADMIN_WITHOUT_MFA', scoreValue: 80, enabled: true },
  { code: 'HUISSIER_WITHOUT_MFA', scoreValue: 80, enabled: true },
  { code: 'DISABLED_RULE_VPN', scoreValue: 999, enabled: false }, // doit être ignorée
];

const THRESHOLDS: ActiveThreshold[] = [
  { decision: 'ALLOW', minScore: 0, maxScore: 39, enabled: true, enforcementEnabled: false },
  { decision: 'TURNSTILE', minScore: 40, maxScore: 69, enabled: true, enforcementEnabled: false },
  { decision: 'MFA_STEP_UP', minScore: 70, maxScore: 89, enabled: true, enforcementEnabled: false },
  { decision: 'TEMP_BLOCK_REVIEW', minScore: 90, maxScore: null, enabled: true, enforcementEnabled: false },
];

const baseCtx = (over: Partial<SecurityContext> = {}): SecurityContext => ({
  route: '/auth/login',
  method: 'POST',
  ...over,
});

describe('computeScore', () => {
  it('score 0 quand aucun signal', () => {
    expect(computeScore(baseCtx(), RULES).score).toBe(0);
  });
  it('VPN = +20', () => {
    expect(computeScore(baseCtx({ isVpn: true }), RULES).score).toBe(20);
  });
  it('Proxy = +30', () => {
    expect(computeScore(baseCtx({ isProxy: true }), RULES).score).toBe(30);
  });
  it('TOR = +70', () => {
    expect(computeScore(baseCtx({ isTor: true }), RULES).score).toBe(70);
  });
  it('Admin sans MFA = +80', () => {
    expect(computeScore(baseCtx({ role: 'admin', mfaEnabled: false }), RULES).score).toBe(80);
  });
  it('Huissier sans MFA = +80 (alias auctioneer/huissier)', () => {
    expect(computeScore(baseCtx({ role: 'huissier', mfaEnabled: false }), RULES).score).toBe(80);
    expect(computeScore(baseCtx({ role: 'auctioneer', mfaEnabled: false }), RULES).score).toBe(80);
  });
  it('cumul VPN + Proxy + TOR = 120', () => {
    expect(computeScore(baseCtx({ isVpn: true, isProxy: true, isTor: true }), RULES).score).toBe(120);
  });
  it('règle désactivée ignorée', () => {
    // DISABLED_RULE_VPN (999) ne contribue jamais
    expect(computeScore(baseCtx({ isVpn: true }), RULES).score).toBe(20);
  });
});

describe('decideFromScore', () => {
  it('0-39 = ALLOW', () => {
    expect(decideFromScore(0, THRESHOLDS).decision).toBe('ALLOW');
    expect(decideFromScore(39, THRESHOLDS).decision).toBe('ALLOW');
  });
  it('40-69 = TURNSTILE', () => {
    expect(decideFromScore(40, THRESHOLDS).decision).toBe('TURNSTILE');
    expect(decideFromScore(69, THRESHOLDS).decision).toBe('TURNSTILE');
  });
  it('70-89 = MFA_STEP_UP', () => {
    expect(decideFromScore(70, THRESHOLDS).decision).toBe('MFA_STEP_UP');
    expect(decideFromScore(89, THRESHOLDS).decision).toBe('MFA_STEP_UP');
  });
  it('90+ = TEMP_BLOCK_REVIEW', () => {
    expect(decideFromScore(90, THRESHOLDS).decision).toBe('TEMP_BLOCK_REVIEW');
    expect(decideFromScore(500, THRESHOLDS).decision).toBe('TEMP_BLOCK_REVIEW');
  });
  it('seuil désactivé ignoré (TURNSTILE off → tombe sur ALLOW étendu)', () => {
    const th = THRESHOLDS.map((t) => (t.decision === 'TURNSTILE' ? { ...t, enabled: false } : t));
    // 50 ne matche plus TURNSTILE désactivé ni les autres plages → ALLOW par défaut
    expect(decideFromScore(50, th).decision).toBe('ALLOW');
  });
  it('monitor only : enforcement jamais activé sans master flag', () => {
    const d = decideFromScore(95, THRESHOLDS, { enforcementMaster: false });
    expect(d.enforcementEnabled).toBe(false);
    expect(d.monitorOnly).toBe(true);
  });
  it('enforcement reste OFF même avec master flag si le seuil est enforcement_enabled=false', () => {
    const d = decideFromScore(95, THRESHOLDS, { enforcementMaster: true });
    expect(d.enforcementEnabled).toBe(false); // seuils seedés tous false
    expect(d.monitorOnly).toBe(true);
  });
  it('whitelist : décision forcée ALLOW (compat future)', () => {
    const d = decideFromScore(120, THRESHOLDS, { whitelisted: true });
    expect(d.decision).toBe('ALLOW');
    expect(d.monitorOnly).toBe(true);
  });
});

describe('evaluateContextPure (orchestration)', () => {
  it('monitor only ne bloque jamais (TEMP_BLOCK_REVIEW reste monitorOnly)', async () => {
    const r = await evaluateContextPure(baseCtx({ isVpn: true, isProxy: true, isTor: true }), {
      rules: RULES,
      thresholds: THRESHOLDS,
      enforcementMaster: false,
    });
    expect(r.score).toBe(120);
    expect(r.decision).toBe('TEMP_BLOCK_REVIEW');
    expect(r.enforcementEnabled).toBe(false);
    expect(r.monitorOnly).toBe(true);
  });

  it('erreur de logging ne casse pas le flux', async () => {
    const r = await evaluateContextPure(baseCtx({ isTor: true }), {
      rules: RULES,
      thresholds: THRESHOLDS,
      record: () => {
        throw new Error('DB down');
      },
    });
    expect(r.decision).toBe('MFA_STEP_UP'); // 70
    expect(r.monitorOnly).toBe(true);
  });

  it('blocked subject : compat future, jamais bloquant en V1', async () => {
    const r = await evaluateContextPure(baseCtx({ isTor: true, blocked: true }), {
      rules: RULES,
      thresholds: THRESHOLDS,
      enforcementMaster: false,
    });
    // un sujet blocklisté n'active PAS l'enforcement en monitor V1
    expect(r.enforcementEnabled).toBe(false);
    expect(r.monitorOnly).toBe(true);
  });

  it('whitelist subject : compat future, décision ALLOW', async () => {
    const r = await evaluateContextPure(baseCtx({ isTor: true, whitelisted: true }), {
      rules: RULES,
      thresholds: THRESHOLDS,
    });
    expect(r.decision).toBe(SecurityDecisionValue.ALLOW);
  });
});
