import { getAccountCompletionState } from './account-completion.helper';

/** Auth-Pro Sprint 1 — getAccountCompletionState (fonction PURE, source de vérité serveur). */
describe('getAccountCompletionState', () => {
  const complete = {
    firstName: 'Ali', lastName: 'Ben', phone: '+21620000000',
    isPhoneVerified: true, status: 'active', role: 'buyer',
  };

  it('compte complet → is_complete=true, aucun champ manquant', () => {
    const s = getAccountCompletionState({ user: complete, termsRequired: false });
    expect(s.is_complete).toBe(true);
    expect(s.missing_fields).toEqual([]);
    expect(s.needs_profile_completion).toBe(false);
    expect(s.needs_terms_acceptance).toBe(false);
    expect(s.account_blocked).toBe(false);
  });

  it('pas de téléphone → phone_missing=true mais NON bloquant (profil complet, téléphone = gate enchère seulement)', () => {
    const s = getAccountCompletionState({ user: { ...complete, phone: null } });
    expect(s.phone_missing).toBe(true);
    expect(s.needs_profile_completion).toBe(false);
    expect(s.missing_fields).not.toContain('phone');
    expect(s.is_complete).toBe(true);
    expect(s.account_state).toBe('ACTIVE');
  });

  it('prénom/nom manquants → missing[first_name,last_name]', () => {
    const s = getAccountCompletionState({ user: { ...complete, firstName: '', lastName: '  ' } });
    expect(s.missing_fields).toContain('first_name');
    expect(s.missing_fields).toContain('last_name');
  });

  it('phoneMobile utilisé en repli de phone → phone_missing=false', () => {
    const s = getAccountCompletionState({ user: { ...complete, phone: null, phoneMobile: '+21621111111' } });
    expect(s.phone_missing).toBe(false);
    expect(s.needs_profile_completion).toBe(false);
  });

  it('téléphone non vérifié + flag OTP ON → needs_phone_verification=true', () => {
    const s = getAccountCompletionState({ user: { ...complete, isPhoneVerified: false }, phoneVerificationEnabled: true });
    expect(s.needs_phone_verification).toBe(true);
    expect(s.missing_fields).toContain('phone_verification');
    expect(s.is_complete).toBe(false);
  });

  it('téléphone non vérifié + flag OTP OFF (défaut) → needs_phone_verification=false (non bloquant)', () => {
    const s = getAccountCompletionState({ user: { ...complete, isPhoneVerified: false }, phoneVerificationEnabled: false });
    expect(s.needs_phone_verification).toBe(false);
    expect(s.is_complete).toBe(true);
  });

  it('CGU non acceptées (termsRequired) → needs_terms_acceptance + missing[terms_acceptance]', () => {
    const s = getAccountCompletionState({ user: complete, termsRequired: true });
    expect(s.needs_terms_acceptance).toBe(true);
    expect(s.missing_fields).toContain('terms_acceptance');
    expect(s.is_complete).toBe(false);
  });

  it('compte bloqué (suspended) → account_blocked + is_complete=false', () => {
    const s = getAccountCompletionState({ user: { ...complete, status: 'suspended' } });
    expect(s.account_blocked).toBe(true);
    expect(s.is_complete).toBe(false);
  });

  it('combinaison (bloqué + nom manquant + CGU) → indicateurs cumulés (téléphone hors complétion)', () => {
    const s = getAccountCompletionState({
      user: { ...complete, firstName: '', phone: null, status: 'blocked' },
      termsRequired: true,
    });
    expect(s.account_blocked).toBe(true);
    expect(s.needs_profile_completion).toBe(true); // à cause du prénom manquant
    expect(s.needs_terms_acceptance).toBe(true);
    expect(s.phone_missing).toBe(true);
    expect(s.missing_fields).toEqual(expect.arrayContaining(['first_name', 'terms_acceptance']));
    expect(s.missing_fields).not.toContain('phone');
    expect(s.is_complete).toBe(false);
  });

  it('entrée vide → ne lève pas ; nom manquant (téléphone hors missing_fields, phone_missing=true)', () => {
    const s = getAccountCompletionState({ user: {} });
    expect(s.missing_fields).toEqual(expect.arrayContaining(['first_name', 'last_name']));
    expect(s.missing_fields).not.toContain('phone');
    expect(s.phone_missing).toBe(true);
    expect(s.account_blocked).toBe(false);
  });

  // ── ACCOUNT STATE (séparé du rôle) — Auth 3.5 ──
  it('account_state ACTIVE pour un compte complet', () => {
    expect(getAccountCompletionState({ user: complete }).account_state).toBe('ACTIVE');
  });
  it('account_state INCOMPLETE si profil incomplet (nom manquant ; le téléphone ne compte plus)', () => {
    expect(getAccountCompletionState({ user: { ...complete, firstName: '' } }).account_state).toBe('INCOMPLETE');
    // sans téléphone mais nom présent → ACTIVE (téléphone = gate enchère, pas complétion)
    expect(getAccountCompletionState({ user: { ...complete, phone: null } }).account_state).toBe('ACTIVE');
  });
  it('account_state PENDING_EMAIL pour status pending_email', () => {
    expect(getAccountCompletionState({ user: { ...complete, status: 'pending_email' } }).account_state).toBe('PENDING_EMAIL');
  });
  it('account_state SUSPENDED / BLOCKED selon le statut', () => {
    expect(getAccountCompletionState({ user: { ...complete, status: 'suspended' } }).account_state).toBe('SUSPENDED');
    expect(getAccountCompletionState({ user: { ...complete, status: 'blocked' } }).account_state).toBe('BLOCKED');
  });
  it('account_state ne dépend PAS du rôle (buyer/seller/admin → même état pour données identiques)', () => {
    const a = getAccountCompletionState({ user: { ...complete, role: 'buyer' } }).account_state;
    const b = getAccountCompletionState({ user: { ...complete, role: 'seller' } }).account_state;
    const c = getAccountCompletionState({ user: { ...complete, role: 'admin' } }).account_state;
    expect(new Set([a, b, c]).size).toBe(1);
    expect(a).toBe('ACTIVE');
  });
});
