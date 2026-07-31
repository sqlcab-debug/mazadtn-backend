/**
 * P0-7 — Logique des modes append-only (sans base réelle).
 *
 * Vérifie le comportement attendu de chaque palier via le miroir TS de
 * `fn_audit_append_only()` :
 *   OFF      → autorise tout, aucune action
 *   SHADOW   → autorise + journalise
 *   WARNING  → autorise + journalise + RAISE WARNING
 *   ENFORCE  → bloque (RAISE EXCEPTION)
 */
import {
  appendOnlyDecision,
  AuditMode,
} from '../../src/database/migrations/audit-append-only.ddl';

describe('P0-7 — append-only mode logic', () => {
  it('OFF: autorise tout, aucune action', () => {
    expect(appendOnlyDecision('off')).toEqual({
      allow: true,
      log: false,
      warn: false,
      raise: false,
    });
  });

  it('SHADOW: autorise UPDATE/DELETE + journalise', () => {
    expect(appendOnlyDecision('shadow')).toEqual({
      allow: true,
      log: true,
      warn: false,
      raise: false,
    });
  });

  it('WARNING: autorise + journalise + RAISE WARNING', () => {
    expect(appendOnlyDecision('warning')).toEqual({
      allow: true,
      log: true,
      warn: true,
      raise: false,
    });
  });

  it('ENFORCE: bloque (RAISE EXCEPTION)', () => {
    expect(appendOnlyDecision('enforce')).toEqual({
      allow: false,
      log: false,
      warn: false,
      raise: true,
    });
  });

  it('seul ENFORCE bloque ; off/shadow/warning autorisent', () => {
    const allowing: AuditMode[] = ['off', 'shadow', 'warning'];
    for (const m of allowing) {
      expect(appendOnlyDecision(m).allow).toBe(true);
      expect(appendOnlyDecision(m).raise).toBe(false);
    }
    expect(appendOnlyDecision('enforce').allow).toBe(false);
  });

  it('mode inconnu/corrompu → fail-open (autorise, comme OFF)', () => {
    // sécurité : ne jamais auto-bloquer l'audit sur une valeur inattendue
    expect(appendOnlyDecision('garbage')).toEqual({
      allow: true,
      log: false,
      warn: false,
      raise: false,
    });
  });

  it('journalisation uniquement en shadow/warning, jamais en off/enforce', () => {
    expect(appendOnlyDecision('off').log).toBe(false);
    expect(appendOnlyDecision('shadow').log).toBe(true);
    expect(appendOnlyDecision('warning').log).toBe(true);
    expect(appendOnlyDecision('enforce').log).toBe(false); // enforce lève avant de logguer
  });
});
