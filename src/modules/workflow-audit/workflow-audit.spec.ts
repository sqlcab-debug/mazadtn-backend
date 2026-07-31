import { WorkflowAuditService } from './workflow-audit.service';
import { WORKFLOW_CHECKS } from './checks/workflow-checks';
import { RULE_CATALOG, autoFixAllowed } from './workflow-audit.constants';

/** Sprint V2 — moteur d'audit Workflow. READ-ONLY métier : aucun UPDATE/DELETE hors workflow_audit_*. */
describe('Workflow Audit V2', () => {
  const codeOf = (c: string) => WORKFLOW_CHECKS.find((k) => k.code === c)!;

  // ─────────── Catalogue / garde-fous ───────────
  it('garde-fou : legal/financial ⟹ auto_fix_allowed=false (partout)', () => {
    for (const r of RULE_CATALOG) {
      expect(autoFixAllowed(r)).toBe(false);
      if (r.legalImpact || r.financialImpact) expect(autoFixAllowed(r)).toBe(false);
    }
  });

  it('règles ambiguës désactivées (RULE_DISABLED_PENDING_DECISION), aucun check implémenté', () => {
    const disabled = RULE_CATALOG.filter((r) => !r.enabled).map((r) => r.code).sort();
    expect(disabled).toEqual(['R-B1', 'R-B2', 'R-C4']);
    for (const c of disabled) expect(WORKFLOW_CHECKS.find((k) => k.code === c)).toBeUndefined();
  });

  // ─────────── Checks : read-only + mapping ───────────
  it('tous les checks sont des SELECT read-only (aucun INSERT/UPDATE/DELETE)', () => {
    for (const chk of WORKFLOW_CHECKS) {
      const { sql } = chk.build({ saleId: null, limit: 10 });
      expect(sql.trim().toUpperCase().startsWith('SELECT')).toBe(true);
      expect(/\b(UPDATE|DELETE|INSERT|DROP|ALTER|TRUNCATE)\b/i.test(sql)).toBe(false);
      expect(/LIMIT\s+\d+/i.test(sql)).toBe(true); // borné
    }
  });

  it('R-A1 : mappe closed+active en finding CRITICAL explicite', () => {
    const f = codeOf('R-A1').map({ entity_id: 'lot1', sale_id: 'sale1', lot_status: 'active', sale_status: 'closed' });
    expect(f.entityId).toBe('lot1');
    expect(f.currentState).toEqual({ lot_status: 'active', sale_status: 'closed' });
    expect(f.explanation).toContain('active');
  });

  it('R-A1 : le SQL exige lot active/upcoming ET vente closed/cancelled (closed+sold ⇒ 0 ligne)', () => {
    const { sql } = codeOf('R-A1').build({ saleId: null, limit: 10 });
    expect(sql).toContain(`IN ('active','upcoming')`);
    expect(sql).toContain(`IN ('closed','cancelled')`);
  });

  it('R-A2 : le SQL applique isReserveMet (réserve>0 ET prix<réserve) — réserve atteinte ⇒ 0 ligne', () => {
    const { sql } = codeOf('R-A2').build({ saleId: null, limit: 10 });
    expect(sql).toContain('reserve_price::numeric > 0');
    expect(sql).toContain('current_price::numeric < l.reserve_price::numeric');
  });

  it('R-B5 : conflit = bailiff_id = created_by (relation stockée uniquement)', () => {
    const { sql } = codeOf('R-B5').build({ saleId: null, limit: 10 });
    expect(sql).toContain('r.bailiff_id = s.created_by');
    const f = codeOf('R-B5').map({ entity_id: 'rev1', sale_id: 's1', bailiff_id: 'u1', created_by: 'u1' });
    expect(f.explanation).toMatch(/conflit/i);
  });

  it('R-C1 : sold+payment PENDING est NORMAL — le SQL exige AUCUNE ligne payments + délai de grâce', () => {
    const { sql } = codeOf('R-C1').build({ saleId: null, limit: 10 });
    expect(sql).toContain('NOT EXISTS (SELECT 1 FROM mazadtn.payments p WHERE p.lot_id = l.id::text)');
    expect(sql).toContain(`INTERVAL '15 minutes'`);
  });

  it('R-C3 : delivered + status != paid (delivered+paid ⇒ 0 ligne)', () => {
    const { sql } = codeOf('R-C3').build({ saleId: null, limit: 10 });
    expect(sql).toContain(`p.delivery_status = 'delivered'`);
    expect(sql).toContain(`COALESCE(p.status,'') <> 'paid'`);
  });

  it('filtre saleId : ajoute une clause paramétrée quand fourni', () => {
    const withSale = codeOf('R-A1').build({ saleId: 'sale-xyz', limit: 10 });
    expect(withSale.params).toContain('sale-xyz');
    const without = codeOf('R-A1').build({ saleId: null, limit: 10 });
    expect(without.params.length).toBe(0);
  });

  // ─────────── Moteur : orchestration ───────────
  function makeDs(rowsByRule: Record<string, any[]>, throwOn: string[] = []) {
    const findings: any[] = [];
    const actions: any[] = [];
    let runUpdate: any = null;
    const query = jest.fn(async (sql: string, params?: any[]) => {
      if (/INSERT INTO mazadtn\.workflow_audit_runs/i.test(sql)) return [{ id: 'run-1' }];
      if (/FROM mazadtn\.workflow_audit_rules/i.test(sql)) return []; // repli catalogue
      if (/INSERT INTO mazadtn\.workflow_audit_findings/i.test(sql)) { findings.push(params); return []; }
      if (/INSERT INTO mazadtn\.workflow_audit_actions/i.test(sql)) { actions.push(params); return []; }
      if (/UPDATE mazadtn\.workflow_audit_runs/i.test(sql)) { runUpdate = params; return []; }
      // checks (SELECT métier) — router par signature SQL
      if (/IN \('active','upcoming'\)/.test(sql) && /IN \('closed','cancelled'\)/.test(sql)) return maybe('R-A1');
      if (/reserve_price::numeric > 0/.test(sql)) return maybe('R-A2');
      if (/r\.bailiff_id = s\.created_by/.test(sql)) return maybe('R-B5');
      if (/NOT EXISTS \(SELECT 1 FROM mazadtn\.payments/.test(sql)) return maybe('R-C1');
      if (/delivery_status = 'delivered'/.test(sql)) return maybe('R-C3');
      if (/NOT EXISTS \(SELECT 1 FROM mazadtn\.lots/.test(sql)) return maybe('R-A3');
      if (/deleted_at IS NOT NULL/.test(sql)) return maybe('R-A6');
      if (/legal_reviews r\s+WHERE r\.sale_id = s\.id AND r\.status NOT IN/.test(sql)) return maybe('R-B3');
      if (/p\.status IN \('pending','overdue'\)/.test(sql)) return maybe('R-C2');
      return [];
      function maybe(code: string) {
        if (throwOn.includes(code)) throw new Error(`boom ${code}`);
        return rowsByRule[code] ?? [];
      }
    });
    return { ds: { query } as any, findings, actions, getRunUpdate: () => runUpdate };
  }

  it('run vide : status completed, 0 finding', async () => {
    const { ds, getRunUpdate } = makeDs({});
    const svc = new WorkflowAuditService(ds);
    const r = await svc.run({});
    expect(r.status).toBe('completed');
    expect(r.summary.total).toBe(0);
    expect(getRunUpdate()[1]).toBe('completed');
  });

  it('run avec findings : compte les sévérités (R-A1 CRITICAL, R-A3 HIGH)', async () => {
    const { ds, findings } = makeDs({
      'R-A1': [{ entity_id: 'lot1', sale_id: 's1', lot_status: 'active', sale_status: 'closed' }],
      'R-A3': [{ entity_id: 's2', status: 'active' }],
    });
    const svc = new WorkflowAuditService(ds);
    const r = await svc.run({});
    expect(r.summary.total).toBe(2);
    expect(r.summary.critical).toBe(1);
    expect(r.summary.high).toBe(1);
    expect(findings.length).toBe(2);
  });

  it('fail-open : un check qui throw ⇒ run PARTIAL, les autres findings persistent', async () => {
    const { ds } = makeDs(
      { 'R-A1': [{ entity_id: 'lot1', sale_id: 's1', lot_status: 'active', sale_status: 'closed' }] },
      ['R-A2'],
    );
    const svc = new WorkflowAuditService(ds);
    const r = await svc.run({});
    expect(r.status).toBe('partial');
    expect(r.degradedRules.map((d: any) => d.code)).toContain('R-A2');
    expect(r.summary.total).toBe(1); // R-A1 a quand même produit son finding
  });

  it('scope HUISSIER : n\'exécute que les règles taggées HUISSIER (R-A3 SUPERVISEUR ignorée)', async () => {
    const { ds } = makeDs({
      'R-B5': [{ entity_id: 'rev1', sale_id: 's1', bailiff_id: 'u1', created_by: 'u1' }],
      'R-A3': [{ entity_id: 's2', status: 'active' }],
    });
    const svc = new WorkflowAuditService(ds);
    const r = await svc.run({ space: 'HUISSIER' });
    // R-B5 (HUISSIER) compte ; R-A3 (SUPERVISEUR only) ne doit PAS être exécutée
    expect(r.summary.total).toBe(1);
    expect(r.summary.critical).toBe(1);
  });

  it('règles disabled (R-B1/B2/C4) jamais exécutées : aucune requête métier correspondante', async () => {
    const { ds } = makeDs({});
    const svc = new WorkflowAuditService(ds);
    await svc.run({});
    const calls = (ds.query as jest.Mock).mock.calls.map((c) => String(c[0]));
    // aucune requête ne cible la sémantique des règles désactivées (pas de check implémenté)
    expect(calls.some((s) => /published.*bailiff_id IS NULL/i.test(s))).toBe(false);
  });

  it('fingerprint déterministe pour un même finding', async () => {
    const { ds, findings } = makeDs({
      'R-A1': [{ entity_id: 'lotX', sale_id: 's1', lot_status: 'active', sale_status: 'closed' }],
    });
    const svc = new WorkflowAuditService(ds);
    await svc.run({});
    await svc.run({});
    const fps = findings.map((p) => p[14]); // fingerprint = 15e param
    expect(fps[0]).toBe(fps[1]); // même occurrence ⇒ même fingerprint
    expect(String(fps[0]).length).toBeGreaterThan(10);
  });
});
