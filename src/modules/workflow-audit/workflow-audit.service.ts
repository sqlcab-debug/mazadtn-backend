import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { createHash } from 'crypto';
import {
  RULE_CATALOG, RuleDef, MAX_FINDINGS_PER_RULE, isWorkflowAuditEnabled,
} from './workflow-audit.constants';
import { WORKFLOW_CHECKS } from './checks/workflow-checks';

interface RunInput {
  space?: 'HUISSIER' | 'SUPERVISEUR' | 'VENTE';
  saleId?: string | null;
  periodFrom?: string | null;
  periodTo?: string | null;
}

/**
 * WorkflowAuditService — orchestrateur du moteur d'audit (Sprint V2). READ-ONLY MÉTIER :
 * exécute des SELECT déterministes et n'écrit QUE dans workflow_audit_runs/findings/actions.
 * DETECT → EXPLAIN → ASSIGN. Jamais de correction / mutation / notification / MFA / workflow.
 * Fail-open : l'échec d'un check ne fait pas échouer les autres (run PARTIAL).
 */
@Injectable()
export class WorkflowAuditService {
  private readonly logger = new Logger('WorkflowAudit');

  constructor(@InjectDataSource() private readonly ds: DataSource) {}

  isEnabled(): boolean {
    return isWorkflowAuditEnabled();
  }

  private async q(sql: string, params: any[] = []): Promise<any[]> {
    return (await this.ds.query(sql, params)) ?? [];
  }

  /** Métadonnées de règles : DB (autoritaire pour enabled/toggles) avec repli sur le catalogue code. */
  private async loadRuleMeta(): Promise<Map<string, RuleDef>> {
    const map = new Map<string, RuleDef>();
    for (const r of RULE_CATALOG) map.set(r.code, { ...r });
    try {
      const rows = await this.q(
        `SELECT code, space, entity_type, severity, check_type, enabled, decision_status,
                owner, correction_mode, legal_impact, financial_impact
         FROM mazadtn.workflow_audit_rules`,
      );
      for (const row of rows) {
        map.set(String(row.code), {
          code: String(row.code),
          label: map.get(String(row.code))?.label ?? String(row.code),
          description: map.get(String(row.code))?.description ?? '',
          spaces: String(row.space || '').split(',').map((s) => s.trim()).filter(Boolean) as any,
          entityType: row.entity_type,
          severity: row.severity,
          checkType: row.check_type,
          owner: row.owner,
          correctionMode: row.correction_mode,
          legalImpact: !!row.legal_impact,
          financialImpact: !!row.financial_impact,
          enabled: !!row.enabled,
          decisionStatus: row.decision_status,
        });
      }
    } catch {
      /* table pas encore migrée → repli catalogue (défensif) */
    }
    return map;
  }

  private fingerprint(code: string, entityType: string, entityId: string, state: any): string {
    return createHash('sha256')
      .update(`${code}|${entityType}|${entityId}|${JSON.stringify(state ?? {})}`)
      .digest('hex')
      .slice(0, 64);
  }

  /** Lance un audit. Écrit un run + ses findings. Ne mute AUCUN objet métier. */
  async run(input: RunInput, actor?: any): Promise<any> {
    const t0 = Date.now();
    const scope = input.saleId ? 'VENTE' : input.space ? 'SPACE' : 'GLOBAL';
    const space = input.space ?? null;
    const actorId = actor?.sub || actor?.id || null;
    const actorRole = actor?.role ? String(actor.role).toLowerCase() : null;

    const runRows = await this.q(
      `INSERT INTO mazadtn.workflow_audit_runs
         (scope, space, sale_id, period_from, period_to, status, started_by, started_by_role)
       VALUES ($1,$2,$3,$4,$5,'running',$6,$7) RETURNING id`,
      [scope, space, input.saleId ?? null, input.periodFrom ?? null, input.periodTo ?? null, actorId, actorRole],
    );
    const runId = runRows?.[0]?.id;
    await this.audit('WORKFLOW_AUDIT_RUN_STARTED', { runId }, null, actor).catch(() => undefined);

    const meta = await this.loadRuleMeta();
    const degraded: { code: string; error: string }[] = [];
    const counts = { total: 0, critical: 0, high: 0, medium: 0, low: 0 };
    let rulesRun = 0;

    for (const check of WORKFLOW_CHECKS) {
      const rule = meta.get(check.code);
      // Règles absentes/désactivées (RULE_DISABLED_PENDING_DECISION) → AUCUN finding actif.
      if (!rule || !rule.enabled) continue;
      // Filtrage par scope d'espace (VENTE = toutes les règles enabled).
      if (space && !rule.spaces.includes(space as any)) continue;
      rulesRun++;
      try {
        const { sql, params } = check.build({ saleId: input.saleId ?? null, limit: MAX_FINDINGS_PER_RULE });
        const rows = await this.q(sql, params);
        for (const row of rows) {
          const rf = check.map(row);
          const fp = this.fingerprint(check.code, rule.entityType, rf.entityId, rf.currentState);
          await this.q(
            `INSERT INTO mazadtn.workflow_audit_findings
               (run_id, rule_code, severity, space, entity_type, entity_id, sale_id,
                current_state, expected_state, explanation, owner, correction_mode,
                legal_impact, financial_impact, status, fingerprint)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,'OPEN',$15)`,
            [
              runId, check.code, rule.severity, rule.spaces.join(','), rule.entityType, rf.entityId,
              rf.saleId, JSON.stringify(rf.currentState), JSON.stringify(rf.expectedState),
              rf.explanation, rule.owner, rule.correctionMode, rule.legalImpact, rule.financialImpact, fp,
            ],
          );
          counts.total++;
          const sev = String(rule.severity).toLowerCase();
          if (sev === 'critical') counts.critical++;
          else if (sev === 'high') counts.high++;
          else if (sev === 'medium') counts.medium++;
          else counts.low++;
        }
      } catch (e: any) {
        // Fail-open : on trace, on continue, JAMAIS de finding inventé sur erreur technique.
        degraded.push({ code: check.code, error: String(e?.message || e).slice(0, 300) });
        this.logger.warn(`[audit] check ${check.code} en échec (non bloquant): ${e?.message}`);
      }
    }

    const status = degraded.length ? 'partial' : 'completed';
    const computeMs = Date.now() - t0;
    await this.q(
      `UPDATE mazadtn.workflow_audit_runs
         SET status=$2, rules_count=$3, findings_count=$4, critical_count=$5, high_count=$6,
             medium_count=$7, low_count=$8, degraded_rules=$9, completed_at=NOW(), compute_ms=$10
       WHERE id=$1`,
      [runId, status, rulesRun, counts.total, counts.critical, counts.high, counts.medium, counts.low,
       JSON.stringify(degraded), computeMs],
    );
    await this.audit(
      status === 'partial' ? 'WORKFLOW_AUDIT_RUN_PARTIAL' : 'WORKFLOW_AUDIT_RUN_COMPLETED',
      { runId, counts, degraded: degraded.map((d) => d.code) }, null, actor,
    ).catch(() => undefined);

    return {
      runId, scope, space: space ?? undefined, saleId: input.saleId ?? undefined,
      status, rulesRun, summary: counts, degradedRules: degraded, computeMs,
    };
  }

  // ─────────── Consultation (paginée) ───────────
  async listRuns(opts: { limit?: number; offset?: number } = {}): Promise<any> {
    const limit = Math.min(Math.max(Number(opts.limit) || 25, 1), 200);
    const offset = Math.max(Number(opts.offset) || 0, 0);
    const rows = await this.q(
      `SELECT id, scope, space, sale_id, status, rules_count, findings_count,
              critical_count, high_count, medium_count, low_count, started_at, completed_at, compute_ms
       FROM mazadtn.workflow_audit_runs ORDER BY created_at DESC LIMIT $1 OFFSET $2`,
      [limit, offset],
    );
    return { limit, offset, items: rows };
  }

  async getRun(id: string): Promise<any> {
    const r = (await this.q(`SELECT * FROM mazadtn.workflow_audit_runs WHERE id=$1`, [id]))?.[0] ?? null;
    return r;
  }

  async listFindings(f: {
    runId?: string; severity?: string; space?: string; ruleCode?: string;
    owner?: string; status?: string; saleId?: string; limit?: number; offset?: number;
  }): Promise<any> {
    const limit = Math.min(Math.max(Number(f.limit) || 50, 1), 200);
    const offset = Math.max(Number(f.offset) || 0, 0);
    const where: string[] = [];
    const params: any[] = [];
    const add = (col: string, val?: string) => { if (val) { params.push(val); where.push(`${col}=$${params.length}`); } };
    add('fnd.run_id', f.runId);
    add('fnd.severity', f.severity);
    add('fnd.rule_code', f.ruleCode);
    add('fnd.owner', f.owner);
    add('fnd.status', f.status);
    add('fnd.sale_id', f.saleId);
    if (f.space) { params.push(`%${f.space}%`); where.push(`fnd.space LIKE $${params.length}`); }
    const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
    params.push(limit); const lp = params.length;
    params.push(offset); const op = params.length;
    // Enrichissement LISIBLE : titre + n° de la vente (parente), + titre/n° du lot
    // quand l'entité EST un lot → l'anomalie devient exploitable (plus d'UUID nu).
    const rows = await this.q(
      `SELECT fnd.id, fnd.run_id, fnd.rule_code, fnd.severity, fnd.space, fnd.entity_type,
              fnd.entity_id, fnd.sale_id, fnd.current_state, fnd.expected_state, fnd.explanation,
              fnd.owner, fnd.correction_mode, fnd.legal_impact, fnd.financial_impact,
              fnd.status, fnd.fingerprint, fnd.created_at,
              s.title AS sale_title, sr.sale_number AS sale_number,
              el.title AS entity_lot_title, el.lot_number AS entity_lot_number
       FROM mazadtn.workflow_audit_findings fnd
       LEFT JOIN mazadtn.sales s            ON s.id = fnd.sale_id
       LEFT JOIN mazadtn.sale_references sr  ON sr.sale_id = fnd.sale_id
       LEFT JOIN mazadtn.lots el            ON fnd.entity_type = 'LOT' AND el.id::text = fnd.entity_id
       ${clause}
       ORDER BY fnd.created_at DESC LIMIT $${lp} OFFSET $${op}`,
      params,
    );
    return { limit, offset, items: rows };
  }

  async getFinding(id: string, actor?: any): Promise<any> {
    const r = (await this.q(`SELECT * FROM mazadtn.workflow_audit_findings WHERE id=$1`, [id]))?.[0] ?? null;
    if (r) await this.audit('WORKFLOW_FINDING_VIEWED', { findingId: id }, id, actor).catch(() => undefined);
    return r;
  }

  async listRules(): Promise<any[]> {
    return this.q(`SELECT code, label, space, entity_type, severity, check_type, enabled,
                          decision_status, owner, correction_mode, legal_impact, financial_impact, auto_fix_allowed
                   FROM mazadtn.workflow_audit_rules ORDER BY code`);
  }

  /**
   * Vue d'ensemble agrégée (read-only, sans N+1). Activité 24 h + snapshot du DERNIER run
   * (évite le double comptage inter-runs : chaque run réinsère les mêmes anomalies).
   * Retour : { runs24h, partialRuns, lastRun, openFindings, critical, high, medium, low,
   *            topRules[], topSpaces[], topOwners[] }.
   */
  async overview(): Promise<any> {
    // 1) Activité 24 h (une seule requête agrégée)
    const act = (await this.q(
      `SELECT COUNT(*)::int AS runs24h,
              COUNT(*) FILTER (WHERE status='partial')::int AS partial_runs,
              COUNT(*) FILTER (WHERE status='completed')::int AS completed_runs
       FROM mazadtn.workflow_audit_runs
       WHERE started_at > NOW() - INTERVAL '24 hours'`,
    ))?.[0] ?? {};

    // 2) Dernier run (snapshot courant des anomalies)
    const lastRun = (await this.q(
      `SELECT id, scope, space, sale_id, status, rules_count, findings_count,
              critical_count, high_count, medium_count, low_count,
              started_at, completed_at, compute_ms, degraded_rules
       FROM mazadtn.workflow_audit_runs ORDER BY created_at DESC LIMIT 1`,
    ))?.[0] ?? null;

    const empty = { runs24h: Number(act.runs24h) || 0, partialRuns: Number(act.partial_runs) || 0,
      completedRuns: Number(act.completed_runs) || 0, lastRun: null,
      openFindings: 0, critical: 0, high: 0, medium: 0, low: 0,
      topRules: [], topSpaces: [], topOwners: [] };
    if (!lastRun) return empty;

    // 3) Top règles / espaces / responsables — sur les findings du DERNIER run uniquement (GROUP BY, borné)
    const [topRules, topSpaces, topOwners] = await Promise.all([
      this.q(`SELECT rule_code AS code, COUNT(*)::int AS n FROM mazadtn.workflow_audit_findings
              WHERE run_id=$1 GROUP BY rule_code ORDER BY n DESC LIMIT 5`, [lastRun.id]),
      this.q(`SELECT space, COUNT(*)::int AS n FROM mazadtn.workflow_audit_findings
              WHERE run_id=$1 GROUP BY space ORDER BY n DESC LIMIT 5`, [lastRun.id]),
      this.q(`SELECT owner, COUNT(*)::int AS n FROM mazadtn.workflow_audit_findings
              WHERE run_id=$1 GROUP BY owner ORDER BY n DESC LIMIT 5`, [lastRun.id]),
    ]);

    return {
      runs24h: Number(act.runs24h) || 0,
      partialRuns: Number(act.partial_runs) || 0,
      completedRuns: Number(act.completed_runs) || 0,
      lastRun,
      openFindings: Number(lastRun.findings_count) || 0,
      critical: Number(lastRun.critical_count) || 0,
      high: Number(lastRun.high_count) || 0,
      medium: Number(lastRun.medium_count) || 0,
      low: Number(lastRun.low_count) || 0,
      topRules, topSpaces, topOwners,
    };
  }

  private async audit(action: string, metadata: any, findingId: string | null, actor?: any): Promise<void> {
    await this.q(
      `INSERT INTO mazadtn.workflow_audit_actions (finding_id, actor_id, actor_role, action, metadata)
       VALUES ($1,$2,$3,$4,$5)`,
      [findingId, actor?.sub || actor?.id || null, actor?.role ? String(actor.role).toLowerCase() : null,
       action, JSON.stringify(metadata ?? {})],
    );
  }
}
