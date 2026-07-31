import {
  evaluateTransition, findTransition, TRANSITIONS, CASE_STATUS, RECHECK, isCaseManagementEnabled,
} from './workflow-case.constants';
import { WorkflowCaseService } from './workflow-case.service';

/** Sprint V4-A — Case management. State machine + RBAC + garde-fous + orchestration. */
describe('Workflow Case V4-A', () => {
  const F = (over: any = {}) => ({ owner: 'ADMIN', legal_impact: false, financial_impact: false, severity: 'HIGH', assigned_to: null, status: 'OPEN', ...over });
  const adm = { actorRole: 'admin', actorId: 'admin1' };

  // ── State machine (Phase 45) ──
  it('OPEN → ASSIGNED (ASSIGN) PASS', () => {
    expect(evaluateTransition({ action: 'ASSIGN', currentStatus: 'OPEN', ...adm, finding: F() }).allowed).toBe(true);
  });
  it('OPEN → RESOLVED interdit (aucune transition directe)', () => {
    expect(findTransition('APPROVE_RESOLUTION', 'OPEN')).toBeNull();
    expect(evaluateTransition({ action: 'APPROVE_RESOLUTION', currentStatus: 'OPEN', ...adm, finding: F(), recheck: RECHECK.PASS }).allowed).toBe(false);
  });
  it('ASSIGNED → IN_PROGRESS (START_WORK) PASS', () => {
    expect(evaluateTransition({ action: 'START_WORK', currentStatus: 'ASSIGNED', ...adm, finding: F({ status: 'ASSIGNED' }) }).allowed).toBe(true);
  });
  it('IN_PROGRESS → CORRECTION_REQUESTED PASS (avec motif)', () => {
    expect(evaluateTransition({ action: 'REQUEST_CORRECTION', currentStatus: 'IN_PROGRESS', ...adm, finding: F({ status: 'IN_PROGRESS' }), reason: 'à corriger' }).allowed).toBe(true);
  });
  it('REQUEST_CORRECTION sans motif FAIL', () => {
    expect(evaluateTransition({ action: 'REQUEST_CORRECTION', currentStatus: 'IN_PROGRESS', ...adm, finding: F({ status: 'IN_PROGRESS' }) }).allowed).toBe(false);
  });
  it('CORRECTION_REQUESTED → READY_FOR_REVIEW PASS (avec commentaire)', () => {
    expect(evaluateTransition({ action: 'SUBMIT_FOR_REVIEW', currentStatus: 'CORRECTION_REQUESTED', ...adm, finding: F({ status: 'CORRECTION_REQUESTED' }), comment: 'fait' }).allowed).toBe(true);
  });
  it('SUBMIT_FOR_REVIEW sans commentaire FAIL', () => {
    expect(evaluateTransition({ action: 'SUBMIT_FOR_REVIEW', currentStatus: 'IN_PROGRESS', ...adm, finding: F({ status: 'IN_PROGRESS' }) }).allowed).toBe(false);
  });
  it('READY_FOR_REVIEW → UNDER_REVIEW PASS', () => {
    expect(evaluateTransition({ action: 'START_REVIEW', currentStatus: 'READY_FOR_REVIEW', ...adm, finding: F({ status: 'READY_FOR_REVIEW' }) }).allowed).toBe(true);
  });
  it('UNDER_REVIEW → RESOLVED PASS si recheck PASS', () => {
    const r = evaluateTransition({ action: 'APPROVE_RESOLUTION', currentStatus: 'UNDER_REVIEW', ...adm, finding: F({ status: 'UNDER_REVIEW' }), reason: 'ok', recheck: RECHECK.PASS });
    expect(r.allowed).toBe(true); expect(r.to).toBe(CASE_STATUS.RESOLVED);
  });
  it('UNDER_REVIEW → RESOLVED FAIL si règle toujours détectée', () => {
    expect(evaluateTransition({ action: 'APPROVE_RESOLUTION', currentStatus: 'UNDER_REVIEW', ...adm, finding: F({ status: 'UNDER_REVIEW' }), reason: 'ok', recheck: RECHECK.STILL_DETECTED }).allowed).toBe(false);
  });
  it('UNDER_REVIEW → RESOLVED FAIL si recheck indisponible', () => {
    expect(evaluateTransition({ action: 'APPROVE_RESOLUTION', currentStatus: 'UNDER_REVIEW', ...adm, finding: F({ status: 'UNDER_REVIEW' }), reason: 'ok', recheck: RECHECK.UNAVAILABLE }).allowed).toBe(false);
  });
  it('UNDER_REVIEW → CORRECTION_REQUESTED (REJECT) PASS avec motif', () => {
    expect(evaluateTransition({ action: 'REJECT_RESOLUTION', currentStatus: 'UNDER_REVIEW', ...adm, finding: F({ status: 'UNDER_REVIEW' }), reason: 'insuffisant' }).allowed).toBe(true);
  });
  it('DISMISS sans reason/reasonCode FAIL', () => {
    expect(evaluateTransition({ action: 'DISMISS', currentStatus: 'OPEN', ...adm, finding: F() }).allowed).toBe(false);
  });
  it('DISMISS avec reasonCode valide PASS', () => {
    expect(evaluateTransition({ action: 'DISMISS', currentStatus: 'OPEN', ...adm, finding: F(), reasonCode: 'FALSE_POSITIVE', reason: 'faux positif' }).allowed).toBe(true);
  });
  it('DISMISS CRITICAL réservé au SUPER_ADMIN', () => {
    expect(evaluateTransition({ action: 'DISMISS', currentStatus: 'OPEN', ...adm, finding: F({ severity: 'CRITICAL' }), reasonCode: 'OTHER', reason: 'x' }).allowed).toBe(false);
    expect(evaluateTransition({ action: 'DISMISS', currentStatus: 'OPEN', actorRole: 'super_admin', actorId: 's1', finding: F({ severity: 'CRITICAL' }), reasonCode: 'OTHER', reason: 'x' }).allowed).toBe(true);
  });

  // ── RBAC & séparation (Phase 46) ──
  it('bailiff ne peut PAS résoudre (action admin-only)', () => {
    expect(evaluateTransition({ action: 'APPROVE_RESOLUTION', currentStatus: 'UNDER_REVIEW', actorRole: 'bailiff', actorId: 'b1', finding: F({ status: 'UNDER_REVIEW', owner: 'HUISSIER' }), reason: 'x', recheck: RECHECK.PASS }).allowed).toBe(false);
  });
  it('buyer ne peut RIEN faire', () => {
    for (const t of TRANSITIONS) {
      expect(evaluateTransition({ action: t.action, currentStatus: t.from[0], actorRole: 'buyer', actorId: 'u1', finding: F({ status: t.from[0], owner: 'HUISSIER' }), reason: 'x', reasonCode: 'OTHER', comment: 'c', recheck: RECHECK.PASS }).allowed).toBe(false);
    }
  });
  it('huissier assigné peut START_WORK sur SON finding en périmètre', () => {
    expect(evaluateTransition({ action: 'START_WORK', currentStatus: 'ASSIGNED', actorRole: 'bailiff', actorId: 'b1', finding: F({ status: 'ASSIGNED', owner: 'HUISSIER', assigned_to: 'b1' }), actorInScope: true }).allowed).toBe(true);
  });
  it('huissier hors périmètre bloqué', () => {
    expect(evaluateTransition({ action: 'START_WORK', currentStatus: 'ASSIGNED', actorRole: 'bailiff', actorId: 'b1', finding: F({ status: 'ASSIGNED', owner: 'HUISSIER', assigned_to: 'b1' }), actorInScope: false }).allowed).toBe(false);
  });
  it('séparation des responsabilités : le valideur ≠ responsable (impact juridique)', () => {
    // même acteur que assigned_to → refus
    expect(evaluateTransition({ action: 'APPROVE_RESOLUTION', currentStatus: 'UNDER_REVIEW', actorRole: 'admin', actorId: 'a1', finding: F({ status: 'UNDER_REVIEW', legal_impact: true, assigned_to: 'a1' }), reason: 'ok', recheck: RECHECK.PASS }).allowed).toBe(false);
    // acteur différent → OK + needsBusinessDecision
    const r = evaluateTransition({ action: 'APPROVE_RESOLUTION', currentStatus: 'UNDER_REVIEW', actorRole: 'super_admin', actorId: 's1', finding: F({ status: 'UNDER_REVIEW', legal_impact: true, assigned_to: 'a1' }), reason: 'ok', recheck: RECHECK.PASS });
    expect(r.allowed).toBe(true); expect(r.needsBusinessDecision).toBe(true);
  });
  it('REOPEN réservé au super_admin', () => {
    expect(evaluateTransition({ action: 'REOPEN', currentStatus: 'RESOLVED', actorRole: 'admin', actorId: 'a1', finding: F({ status: 'RESOLVED' }), reason: 'x' }).allowed).toBe(false);
    expect(evaluateTransition({ action: 'REOPEN', currentStatus: 'RESOLVED', actorRole: 'super_admin', actorId: 's1', finding: F({ status: 'RESOLVED' }), reason: 'x' }).allowed).toBe(true);
  });

  it('flag OFF par défaut', () => {
    delete process.env.WORKFLOW_AUDIT_CASE_MANAGEMENT_ENABLED;
    expect(isCaseManagementEnabled()).toBe(false);
    process.env.WORKFLOW_AUDIT_CASE_MANAGEMENT_ENABLED = 'true';
    expect(isCaseManagementEnabled()).toBe(true);
    delete process.env.WORKFLOW_AUDIT_CASE_MANAGEMENT_ENABLED;
  });

  // ── Orchestration service (runner mocké) ──
  function makeRunner(findingRow: any, checkRows: any[] = []) {
    const queries: { sql: string; params: any[] }[] = [];
    const runner: any = {
      connect: jest.fn(async () => undefined),
      startTransaction: jest.fn(async () => undefined),
      commitTransaction: jest.fn(async () => undefined),
      rollbackTransaction: jest.fn(async () => undefined),
      release: jest.fn(async () => undefined),
      query: jest.fn(async (sql: string, params: any[] = []) => {
        queries.push({ sql, params });
        if (/FOR UPDATE/.test(sql)) return [findingRow];
        if (/FROM mazadtn\.lots|FROM mazadtn\.sales|FROM mazadtn\.payments/.test(sql)) return checkRows; // recheck
        return [];
      }),
    };
    const ds: any = { createQueryRunner: () => runner, query: jest.fn(async () => []) };
    return { ds, runner, queries };
  }

  it('ASSIGN (mock) : UPDATE finding + INSERT action, transition tracée', async () => {
    process.env.WORKFLOW_AUDIT_CASE_MANAGEMENT_ENABLED = 'true';
    const finding = { id: 'f1', rule_code: 'R-A3', entity_id: 's1', sale_id: 's1', owner: 'ADMIN', severity: 'HIGH', legal_impact: false, financial_impact: false, status: 'OPEN', assigned_to: null, assigned_to_role: null, version: 0 };
    const { ds, queries } = makeRunner(finding);
    // valideAssignee interroge users via ds.query
    ds.query = jest.fn(async (sql: string) => (/FROM mazadtn\.users/.test(sql) ? [{ id: 'admin2', role: 'admin' }] : []));
    const svc = new WorkflowCaseService(ds);
    const r = await svc.transition('ASSIGN', 'f1', { assignedTo: 'admin2' }, { id: 'admin1', role: 'admin' });
    expect(r.idempotent).toBe(false);
    expect(queries.some((q) => /UPDATE mazadtn\.workflow_audit_findings/.test(q.sql))).toBe(true);
    expect(queries.some((q) => /INSERT INTO mazadtn\.workflow_audit_actions/.test(q.sql))).toBe(true);
    delete process.env.WORKFLOW_AUDIT_CASE_MANAGEMENT_ENABLED;
  });

  it('RESOLVE (mock) : recheck STILL_DETECTED ⇒ rejet, pas d\'UPDATE de statut', async () => {
    process.env.WORKFLOW_AUDIT_CASE_MANAGEMENT_ENABLED = 'true';
    const finding = { id: 'f1', rule_code: 'R-A1', entity_id: 'lot1', sale_id: 's1', owner: 'TECHNIQUE', severity: 'CRITICAL', legal_impact: false, financial_impact: false, status: 'UNDER_REVIEW', assigned_to: null, assigned_to_role: null, version: 3 };
    // le check R-A1 renvoie encore l'entité lot1 → STILL_DETECTED
    const { ds, runner } = makeRunner(finding, [{ entity_id: 'lot1', sale_id: 's1', lot_status: 'active', sale_status: 'closed' }]);
    const svc = new WorkflowCaseService(ds);
    await expect(svc.transition('APPROVE_RESOLUTION', 'f1', { reason: 'ok' }, { id: 'a1', role: 'admin' })).rejects.toThrow(/détectée/i);
    expect(runner.rollbackTransaction).toHaveBeenCalled();
    delete process.env.WORKFLOW_AUDIT_CASE_MANAGEMENT_ENABLED;
  });

  it('transition sur flag OFF ⇒ ForbiddenException', async () => {
    delete process.env.WORKFLOW_AUDIT_CASE_MANAGEMENT_ENABLED;
    const { ds } = makeRunner({});
    const svc = new WorkflowCaseService(ds);
    await expect(svc.transition('ASSIGN', 'f1', {}, { role: 'admin' })).rejects.toThrow(/désactivé/i);
  });
});
