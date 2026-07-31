import { AlertMatchService } from './alert-match.service';
import { AlertRuleEngineService } from './alert-rule-engine.service';
import { AlertSchedulerService } from './alert-scheduler.service';
import { MatchStatus } from '../growth-alerts.constants';

/**
 * G1.1 — AlertMatchService (cœur shadow).
 * Vérifie : match ciblé écrit en shadow, gating consentement/fréquence, aucun envoi.
 */
describe('G1.1 AlertMatchService (shadow)', () => {
  function make(opts: { consent: boolean; freqAllowed: boolean }) {
    const queries: Array<{ sql: string; params: any[] }> = [];
    const ds = {
      query: jest.fn(async (sql: string, params: any[] = []) => {
        queries.push({ sql, params });
        if (/INSERT INTO mazadtn\.growth_alert_matches/i.test(sql)) return [{ id: 'match-1' }];
        return [];
      }),
    } as any;
    const consent = { check: jest.fn(async () => ({ allowed: opts.consent, reason: opts.consent ? null : 'no_consent_push' })) } as any;
    const frequency = {
      check: jest.fn(async () => ({ allowed: opts.freqAllowed, exceeded: opts.freqAllowed ? [] : ['hour'], counts: {} })),
      increment: jest.fn(async () => undefined),
    } as any;
    const svc = new AlertMatchService(ds, new AlertRuleEngineService(), consent, frequency, new AlertSchedulerService());
    return { svc, ds, consent, frequency, queries };
  }

  const outbid = { type: 'bid.outbid', payload: { lotId: 'L1', previousBidderUserId: 'U9', newAmount: 200 }, userId: 'U9' } as any;

  it('événement ciblé + consentement + fréquence OK → match MATCHED écrit en shadow', async () => {
    const { svc, frequency, queries } = make({ consent: true, freqAllowed: true });
    await svc.processEvent(outbid);

    const matchInsert = queries.find((q) => /INSERT INTO mazadtn\.growth_alert_matches/i.test(q.sql));
    expect(matchInsert).toBeDefined();
    expect(matchInsert!.params).toContain(MatchStatus.MATCHED);
    expect(matchInsert!.sql).toMatch(/true\)/); // shadow=true
    // history + audit écrits
    expect(queries.some((q) => /growth_alert_history/i.test(q.sql))).toBe(true);
    expect(queries.some((q) => /growth_alert_audit/i.test(q.sql))).toBe(true);
    // fréquence incrémentée (match effectif)
    expect(frequency.increment).toHaveBeenCalledTimes(1);
    expect(svc.getStats().matched).toBe(1);
  });

  it('consentement absent → BLOCKED_CONSENT, fréquence NON incrémentée', async () => {
    const { svc, frequency, queries } = make({ consent: false, freqAllowed: true });
    await svc.processEvent(outbid);
    const matchInsert = queries.find((q) => /INSERT INTO mazadtn\.growth_alert_matches/i.test(q.sql));
    expect(matchInsert!.params).toContain(MatchStatus.BLOCKED_CONSENT);
    expect(frequency.increment).not.toHaveBeenCalled();
    expect(svc.getStats().blockedConsent).toBe(1);
  });

  it('fréquence dépassée → BLOCKED_FREQUENCY', async () => {
    const { svc, queries } = make({ consent: true, freqAllowed: false });
    await svc.processEvent(outbid);
    const matchInsert = queries.find((q) => /INSERT INTO mazadtn\.growth_alert_matches/i.test(q.sql));
    expect(matchInsert!.params).toContain(MatchStatus.BLOCKED_FREQUENCY);
    expect(svc.getStats().blockedFrequency).toBe(1);
  });

  it('aucun utilisateur cible → aucun match', async () => {
    const { svc, queries } = make({ consent: true, freqAllowed: true });
    await svc.processEvent({ type: 'bid.outbid', payload: {}, userId: null } as any);
    expect(queries.some((q) => /INSERT INTO mazadtn\.growth_alert_matches/i.test(q.sql))).toBe(false);
  });

  it('ne lève jamais si une écriture échoue', async () => {
    const { svc, ds } = make({ consent: true, freqAllowed: true });
    (ds.query as jest.Mock).mockRejectedValueOnce(new Error('db down'));
    await expect(svc.processEvent(outbid)).resolves.toBeUndefined();
  });
});
