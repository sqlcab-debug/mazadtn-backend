import {
  DOC_STATUS,
  isRequirementEffective,
  isRequirementApplicable,
  resolveApplicableRequirements,
  effectiveStatus,
  mergeChecklist,
  calculateDocumentCompliance,
  RequirementRow,
} from './document-checklist.logic';

const NOW = Date.UTC(2026, 6, 16); // 2026-07-16
const DAY = 86400000;

const req = (over: Partial<RequirementRow> = {}): RequirementRow => ({
  id: over.id || 'r-' + (over.code || 'x'),
  code: over.code || 'x',
  label: over.label || 'Doc',
  required: over.required ?? true,
  blocking: over.blocking ?? true,
  active: over.active ?? true,
  status: over.status ?? 'approved',
  ...over,
});

describe('document-checklist.logic — effectivité', () => {
  it('effective seulement si approved + active', () => {
    expect(isRequirementEffective(req(), NOW)).toBe(true);
    expect(isRequirementEffective(req({ status: 'draft' }), NOW)).toBe(false);
    expect(isRequirementEffective(req({ active: false }), NOW)).toBe(false);
    expect(isRequirementEffective(req({ status: 'archived' }), NOW)).toBe(false);
  });

  it('respecte la fenêtre effective_from / effective_to', () => {
    expect(isRequirementEffective(req({ effective_from: new Date(NOW + DAY) }), NOW)).toBe(false); // futur
    expect(isRequirementEffective(req({ effective_to: new Date(NOW - DAY) }), NOW)).toBe(false); // passé
    expect(isRequirementEffective(req({ effective_from: new Date(NOW - DAY), effective_to: new Date(NOW + DAY) }), NOW)).toBe(true);
  });
});

describe('document-checklist.logic — applicabilité', () => {
  it('général (aucune restriction) = toujours applicable', () => {
    expect(isRequirementApplicable(req(), { lotCategoryIds: [] })).toBe(true);
  });
  it('lot_category_id → applicable seulement si un lot a cette catégorie', () => {
    const r = req({ lot_category_id: 'immobilier' });
    expect(isRequirementApplicable(r, { lotCategoryIds: ['immobilier', 'vehicules'] })).toBe(true);
    expect(isRequirementApplicable(r, { lotCategoryIds: ['vehicules'] })).toBe(false);
    expect(isRequirementApplicable(r, { lotCategoryIds: [] })).toBe(false);
  });
  it('sale_type / procedure_type / jurisdiction : critère renseigné mais absent du contexte → non applicable', () => {
    expect(isRequirementApplicable(req({ sale_type: 'judiciaire' }), {})).toBe(false);
    expect(isRequirementApplicable(req({ procedure_type: 'saisie' }), { procedureType: 'saisie' })).toBe(true);
    expect(isRequirementApplicable(req({ jurisdiction: 'tunis' }), { jurisdiction: 'sfax' })).toBe(false);
  });
  it('resolveApplicableRequirements ignore draft/inactive et trie par display_order', () => {
    const list = [
      req({ id: 'a', code: 'b', display_order: 20 }),
      req({ id: 'b', code: 'a', display_order: 10 }),
      req({ id: 'c', code: 'draft', status: 'draft' }),
      req({ id: 'd', code: 'inactive', active: false }),
    ];
    const out = resolveApplicableRequirements(list, {}, NOW);
    expect(out.map((r) => r.code)).toEqual(['a', 'b']); // draft + inactive exclus, triés
  });
});

describe('document-checklist.logic — statut effectif & expiration dérivée', () => {
  it('statut inconnu → missing', () => {
    expect(effectiveStatus({ id: 'x', requirement_id: 'r', status: 'weird' } as any, NOW)).toBe(DOC_STATUS.MISSING);
  });
  it('document verifié mais expiré → expired (dérivé, sans cron)', () => {
    const row = { id: 'x', requirement_id: 'r', status: 'verified', expires_at: new Date(NOW - DAY) } as any;
    expect(effectiveStatus(row, NOW)).toBe(DOC_STATUS.EXPIRED);
  });
  it("expiration ne s'applique pas à rejected / not_applicable", () => {
    const rej = { id: 'x', requirement_id: 'r', status: 'rejected', expires_at: new Date(NOW - DAY) } as any;
    expect(effectiveStatus(rej, NOW)).toBe(DOC_STATUS.REJECTED);
  });
});

describe('document-checklist.logic — conformité', () => {
  it('0 exigence obligatoire → complianceRate = null (jamais faux 100 %)', () => {
    const items = mergeChecklist([req({ id: 'o', code: 'opt', required: false })], [], NOW);
    const c = calculateDocumentCompliance(items);
    expect(c.requiredCount).toBe(0);
    expect(c.complianceRate).toBeNull();
    expect(c.isComplete).toBe(true);
    expect(c.hasBlockingIssues).toBe(false);
    expect(c.optionalCount).toBe(1);
  });

  it('taux = vérifiées / obligatoires ; NA autorisé exclu du dénominateur', () => {
    const reqs = [
      req({ id: '1', code: 'a' }),
      req({ id: '2', code: 'b' }),
      req({ id: '3', code: 'c', allow_not_applicable: true }),
      req({ id: '4', code: 'd', required: false }),
    ];
    const rows = [
      { id: 'x1', requirement_id: '1', status: 'verified' },
      { id: 'x2', requirement_id: '2', status: 'missing' },
      { id: 'x3', requirement_id: '3', status: 'not_applicable' },
    ] as any;
    const items = mergeChecklist(reqs, rows, NOW);
    const c = calculateDocumentCompliance(items);
    // obligatoires = a,b,c ; c exclu (NA autorisé) → dénominateur 2 ; vérifiées 1 → 50 %
    expect(c.requiredCount).toBe(2);
    expect(c.verifiedRequiredCount).toBe(1);
    expect(c.complianceRate).toBe(50);
    expect(c.notApplicableRequiredCount).toBe(1);
    expect(c.isComplete).toBe(false);
  });

  it('missing/provided/pending/rejected/expired ne comptent pas comme conformes', () => {
    const reqs = ['missing', 'provided', 'pending_review', 'rejected', 'expired'].map((s, i) =>
      req({ id: String(i), code: 's' + i }),
    );
    const rows = reqs.map((r, i) => ({
      id: 'row' + i,
      requirement_id: r.id,
      status: ['missing', 'provided', 'pending_review', 'rejected', 'expired'][i],
    })) as any;
    const c = calculateDocumentCompliance(mergeChecklist(reqs, rows, NOW));
    expect(c.verifiedRequiredCount).toBe(0);
    expect(c.complianceRate).toBe(0);
  });

  it('hasBlockingIssues = exigence obligatoire+bloquante non satisfaite', () => {
    const reqs = [req({ id: '1', code: 'a', blocking: true })];
    const cMissing = calculateDocumentCompliance(mergeChecklist(reqs, [], NOW));
    expect(cMissing.hasBlockingIssues).toBe(true);
    expect(cMissing.blockingItems[0].code).toBe('a');

    const cOk = calculateDocumentCompliance(
      mergeChecklist(reqs, [{ id: 'r', requirement_id: '1', status: 'verified' } as any], NOW),
    );
    expect(cOk.hasBlockingIssues).toBe(false);
    expect(cOk.isComplete).toBe(true);
    expect(cOk.complianceRate).toBe(100);
  });

  it('exigence non-bloquante manquante ne bloque pas', () => {
    const reqs = [req({ id: '1', code: 'a', blocking: false })];
    const c = calculateDocumentCompliance(mergeChecklist(reqs, [], NOW));
    expect(c.hasBlockingIssues).toBe(false);
    expect(c.complianceRate).toBe(0); // toujours non conforme, mais non bloquant
  });
});
