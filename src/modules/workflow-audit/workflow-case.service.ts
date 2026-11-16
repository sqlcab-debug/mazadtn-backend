import { Injectable, Logger, BadRequestException, ForbiddenException, NotFoundException, ConflictException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, QueryRunner } from 'typeorm';
import {
  CaseAction, ACTION_LOG, evaluateTransition, OWNER_ROLE, RECHECK, COMMENT_TYPES,
  isCaseManagementEnabled, CASE_STATUS,
} from './workflow-case.constants';
import { WORKFLOW_CHECKS } from './checks/workflow-checks';

interface Actor { id?: string; sub?: string; role?: string }
const actorId = (a?: Actor) => a?.sub || a?.id || null;
const actorRole = (a?: Actor) => (a?.role ? String(a.role).toLowerCase() : null);

/** Masque partiellement un email (PII) pour l'affichage du picker. */
function maskEmail(email?: string): string {
  const e = String(email || '');
  const [u, d] = e.split('@');
  if (!d) return e;
  const head = u.length <= 2 ? u[0] || '' : u.slice(0, 2);
  return `${head}${'*'.repeat(Math.max(1, u.length - 2))}@${d}`;
}

/**
 * WorkflowCaseService (Sprint V4-A) — moteur de traitement HUMAIN des anomalies.
 * N'écrit QUE dans workflow_audit_findings / _actions / _comments. AUCUNE mutation métier.
 * Transitions atomiques (SELECT ... FOR UPDATE), RBAC + périmètre côté serveur, recheck READ-ONLY.
 */
@Injectable()
export class WorkflowCaseService {
  private readonly logger = new Logger('WorkflowCase');
  constructor(@InjectDataSource() private readonly ds: DataSource) {}

  isEnabled(): boolean { return isCaseManagementEnabled(); }
  private q(sql: string, p: any[] = []) { return this.ds.query(sql, p); }

  // ─────────── Lecture ───────────
  async listActions(findingId: string) {
    return this.q(
      `SELECT id, action, actor_id, actor_role, previous_status, new_status, previous_assignee, new_assignee, reason, metadata, created_at
       FROM mazadtn.workflow_audit_actions WHERE finding_id=$1 ORDER BY created_at ASC`, [findingId]);
  }
  async listComments(findingId: string) {
    return this.q(
      `SELECT id, author_id, author_role, comment, comment_type, reference, created_at
       FROM mazadtn.workflow_audit_comments WHERE finding_id=$1 ORDER BY created_at ASC`, [findingId]);
  }
  /** Répartition des findings par statut (dashboard V4-A). Agrégé, sans N+1. */
  async statusCounts() {
    const rows = await this.q(
      `SELECT status, COUNT(*)::int n, COUNT(*) FILTER (WHERE assigned_to IS NULL)::int unassigned,
              COUNT(*) FILTER (WHERE severity='CRITICAL')::int critical
       FROM mazadtn.workflow_audit_findings GROUP BY status`);
    const resolved7d = (await this.q(
      `SELECT COUNT(*)::int n FROM mazadtn.workflow_audit_findings WHERE status='RESOLVED' AND resolved_at > NOW() - INTERVAL '7 days'`))?.[0]?.n ?? 0;
    const avg = (await this.q(
      `SELECT COALESCE(EXTRACT(EPOCH FROM AVG(resolved_at - created_at))/3600,0)::numeric(10,1) hours
       FROM mazadtn.workflow_audit_findings WHERE status='RESOLVED' AND resolved_at IS NOT NULL`))?.[0]?.hours ?? 0;
    return { byStatus: rows, resolved7d, avgResolutionHours: Number(avg) };
  }

  /**
   * Utilisateurs assignables pour un owner_type (picker paginé/recherchable). READ-ONLY.
   * Filtre par rôle attendu + statut actif + recherche email. Jamais un SELECT * non borné.
   */
  async assignableUsers(ownerType: string, search?: string, limit = 20): Promise<any> {
    const type = String(ownerType || '').toUpperCase();
    const expected = OWNER_ROLE[type];
    if (expected === null) return { ownerType: type, assignable: false, note: 'Équipe technique — file logique non assignable.', items: [] };
    const roles = type === 'ADMIN' ? ['admin', 'super_admin'] : [expected];
    const lim = Math.min(Math.max(Number(limit) || 20, 1), 50);
    const params: any[] = [roles];
    let where = `LOWER(role) = ANY($1) AND LOWER(COALESCE(status,'active')) IN ('active','')`;
    if (search && String(search).trim()) {
      params.push(`%${String(search).trim().toLowerCase()}%`);
      // Recherche par NOM ou e-mail.
      where += ` AND (LOWER(email) LIKE $${params.length} OR LOWER(COALESCE(first_name,'') || ' ' || COALESCE(last_name,'')) LIKE $${params.length})`;
    }
    params.push(lim);
    const rows = await this.q(
      `SELECT id, email, first_name, last_name, LOWER(role) role FROM mazadtn.users WHERE ${where}
       ORDER BY COALESCE(NULLIF(TRIM(COALESCE(first_name,'') || ' ' || COALESCE(last_name,'')), ''), email) ASC
       LIMIT $${params.length}`, params);
    return {
      ownerType: type, assignable: true,
      items: rows.map((r: any) => ({
        id: r.id,
        // Nom affiché (repli e-mail masqué si le nom est vide).
        name: [r.first_name, r.last_name].filter(Boolean).join(' ').trim() || maskEmail(r.email),
        email: maskEmail(r.email),
        role: r.role,
      })),
    };
  }

  /**
   * Findings du responsable connecté (huissier/superviseur) — filtre 100% SERVEUR (JWT + rôle + périmètre).
   * Jamais de ?userId comme autorité. Admin : findings qui lui sont assignés.
   */
  async myFindings(actor: Actor | undefined, opts: { status?: string; limit?: number } = {}): Promise<any> {
    const role = actorRole(actor); const uid = actorId(actor);
    if (!uid) throw new ForbiddenException('Non authentifié.');
    const lim = Math.min(Math.max(Number(opts.limit) || 50, 1), 200);
    const params: any[] = [];
    let scope = '';
    if (role === 'bailiff') {
      params.push(uid);
      scope = `owner='HUISSIER' AND sale_id IN (SELECT sale_id FROM mazadtn.legal_reviews WHERE bailiff_id=$1)`;
    } else if (role === 'supervisor') {
      params.push(uid);
      scope = `owner='SUPERVISEUR' AND sale_id IN (SELECT id FROM mazadtn.sales WHERE created_by=$1
                 OR created_by IN (SELECT seller_id FROM mazadtn.supervisor_sellers WHERE supervisor_id=$1))`;
    } else if (role === 'admin' || role === 'super_admin') {
      params.push(uid); scope = `assigned_to=$1`;
    } else {
      throw new ForbiddenException('Accès refusé.');
    }
    if (opts.status) { params.push(opts.status); scope += ` AND status=$${params.length}`; }
    params.push(lim);
    try {
      const rows = await this.q(
        `SELECT id, rule_code, severity, owner, correction_mode, legal_impact, financial_impact, sale_id, entity_type, entity_id,
                explanation, status, assigned_to, assigned_at, created_at
         FROM mazadtn.workflow_audit_findings WHERE ${scope} ORDER BY created_at DESC LIMIT $${params.length}`, params);
      return { role, items: rows };
    } catch {
      // périmètre superviseur : repli si supervisor_sellers absent
      if (role === 'supervisor') {
        const r = await this.q(
          `SELECT id, rule_code, severity, owner, correction_mode, legal_impact, financial_impact, sale_id, entity_type, entity_id,
                  explanation, status, assigned_to, assigned_at, created_at
           FROM mazadtn.workflow_audit_findings WHERE owner='SUPERVISEUR' AND sale_id IN (SELECT id FROM mazadtn.sales WHERE created_by=$1)
           ORDER BY created_at DESC LIMIT $2`, [uid, lim]);
        return { role, items: r };
      }
      throw new ForbiddenException('Périmètre indisponible.');
    }
  }

  // ─────────── Commentaire (append-only) ───────────
  async addComment(findingId: string, body: { comment: string; commentType?: string; reference?: string }, actor?: Actor) {
    if (!isCaseManagementEnabled()) throw new ForbiddenException('Case management désactivé.');
    const text = String(body?.comment || '').trim();
    if (!text) throw new BadRequestException('Commentaire vide.');
    const type = COMMENT_TYPES.includes(String(body?.commentType) as any) ? body.commentType : 'INTERNAL_NOTE';
    const f = (await this.q(`SELECT id, sale_id, assigned_to, owner, status FROM mazadtn.workflow_audit_findings WHERE id=$1`, [findingId]))?.[0];
    if (!f) throw new NotFoundException('Finding introuvable.');
    await this.assertScope(actor, f);
    const row = (await this.q(
      `INSERT INTO mazadtn.workflow_audit_comments (finding_id, author_id, author_role, comment, comment_type, reference)
       VALUES ($1,$2,$3,$4,$5,$6) RETURNING id, created_at`,
      [findingId, actorId(actor), actorRole(actor), text, type, body?.reference ? String(body.reference).slice(0, 500) : null]))?.[0];
    return { id: row.id, createdAt: row.created_at };
  }

  // ─────────── Transitions ───────────
  async transition(action: CaseAction, findingId: string, input: any, actor?: Actor) {
    if (!isCaseManagementEnabled()) throw new ForbiddenException('Case management désactivé.');
    const runner = this.ds.createQueryRunner();
    await runner.connect();
    await runner.startTransaction();
    try {
      const f = (await runner.query(
        `SELECT id, rule_code, entity_id, sale_id, owner, severity, legal_impact, financial_impact,
                status, assigned_to, assigned_to_role, version
         FROM mazadtn.workflow_audit_findings WHERE id=$1 FOR UPDATE`, [findingId]))?.[0];
      if (!f) throw new NotFoundException('Finding introuvable.');

      // Optimistic guard : si le client fournit une version, elle doit correspondre.
      if (input?.expectedVersion != null && Number(input.expectedVersion) !== Number(f.version)) {
        throw new ConflictException('Le finding a été modifié entre-temps (version obsolète). Rechargez.');
      }

      const inScope = await this.inScope(actor, f);
      if (inScope === false) throw new ForbiddenException('Finding hors de votre périmètre.');

      // Idempotence : ré-assignation au même utilisateur, même statut → no-op (pas d'action dupliquée).
      if (action === 'ASSIGN' && f.status === CASE_STATUS.ASSIGNED && input?.assignedTo && f.assigned_to === input.assignedTo) {
        await runner.commitTransaction();
        return { idempotent: true, finding: await this.getFinding(findingId) };
      }

      // Recheck READ-ONLY avant résolution.
      let recheck: string | undefined;
      if (action === 'APPROVE_RESOLUTION') recheck = await this.recheck(runner, f);

      const decision = evaluateTransition({
        action, currentStatus: f.status, actorRole: actorRole(actor) || undefined, actorId: actorId(actor) || undefined,
        finding: { owner: f.owner, legal_impact: f.legal_impact, financial_impact: f.financial_impact, severity: f.severity, assigned_to: f.assigned_to, status: f.status },
        reason: input?.reason, reasonCode: input?.reasonCode, comment: input?.comment, recheck, actorInScope: inScope,
      });
      if (!decision.allowed) throw new BadRequestException(decision.error);

      // Validation d'assignation (rôle cible cohérent avec owner_type).
      let newAssignee = f.assigned_to; let newAssigneeRole = f.assigned_to_role;
      if (action === 'ASSIGN') {
        const v = await this.validateAssignee(f.owner, input?.assignedTo);
        newAssignee = v.id; newAssigneeRole = v.role;
      } else if (action === 'TAKE_OWNERSHIP') {
        newAssignee = actorId(actor); newAssigneeRole = actorRole(actor);
      }

      // Construit le SET selon l'action.
      const sets: string[] = ['status=$2', 'version=version+1', 'updated_at=NOW()'];
      const params: any[] = [findingId, decision.to];
      const add = (col: string, val: any) => { params.push(val); sets.push(`${col}=$${params.length}`); };
      if (action === 'ASSIGN' || action === 'TAKE_OWNERSHIP') { add('assigned_to', newAssignee); add('assigned_to_role', newAssigneeRole); add('assigned_at', new Date()); }
      if (action === 'START_WORK') add('work_started_at', new Date());
      if (action === 'START_REVIEW') { add('reviewed_by', actorId(actor)); add('reviewed_at', new Date()); }
      if (action === 'APPROVE_RESOLUTION') { add('resolved_by', actorId(actor)); add('resolved_at', new Date()); add('resolution_reason', String(input?.reason || '').slice(0, 2000)); add('recheck_result', recheck); }
      if (action === 'DISMISS') { add('dismiss_code', input?.reasonCode); add('resolution_reason', String(input?.reason || '').slice(0, 2000)); add('resolved_at', new Date()); add('resolved_by', actorId(actor)); }
      if (action === 'REOPEN') { add('assigned_to', null); add('assigned_to_role', null); add('resolved_at', null); add('resolved_by', null); add('recheck_result', null); }

      await runner.query(`UPDATE mazadtn.workflow_audit_findings SET ${sets.join(', ')} WHERE id=$1`, params);

      // Journalise l'action (append-only) avec traçabilité de transition.
      await runner.query(
        `INSERT INTO mazadtn.workflow_audit_actions
           (finding_id, actor_id, actor_role, action, previous_status, new_status, previous_assignee, new_assignee, reason, metadata)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
        [findingId, actorId(actor), actorRole(actor), ACTION_LOG[action], f.status, decision.to,
         f.assigned_to, newAssignee, input?.reason || input?.reasonCode || null,
         JSON.stringify({ recheck: recheck ?? undefined, reasonCode: input?.reasonCode, instructions: input?.instructions, needsBusinessDecision: decision.needsBusinessDecision || undefined })]);

      // Commentaire optionnel joint (submit review / request correction).
      if (input?.comment && String(input.comment).trim()) {
        await runner.query(
          `INSERT INTO mazadtn.workflow_audit_comments (finding_id, author_id, author_role, comment, comment_type)
           VALUES ($1,$2,$3,$4,$5)`,
          [findingId, actorId(actor), actorRole(actor), String(input.comment).slice(0, 4000),
           action === 'SUBMIT_FOR_REVIEW' ? 'REVIEW_NOTE' : 'CORRECTION_NOTE']);
      }

      await runner.commitTransaction();
      return { idempotent: false, recheck, finding: await this.getFinding(findingId) };
    } catch (e) {
      await runner.rollbackTransaction().catch(() => undefined);
      throw e;
    } finally {
      await runner.release();
    }
  }

  /** Détail case d'un finding avec vérification de PÉRIMÈTRE serveur (admin = accès total). */
  async getFindingScoped(id: string, actor?: Actor) {
    if (!isCaseManagementEnabled()) throw new ForbiddenException('Case management désactivé.');
    const f = await this.getFinding(id);
    if (!f) throw new NotFoundException('Finding introuvable.');
    await this.assertScope(actor, { sale_id: f.sale_id });
    return f;
  }

  async getFinding(id: string) {
    return (await this.q(
      `SELECT id, rule_code, severity, owner, correction_mode, legal_impact, financial_impact, sale_id, entity_type, entity_id,
              status, assigned_to, assigned_to_role, assigned_at, work_started_at, reviewed_by, reviewed_at,
              resolved_by, resolved_at, resolution_reason, dismiss_code, recheck_result, version, created_at, updated_at
       FROM mazadtn.workflow_audit_findings WHERE id=$1`, [id]))?.[0] ?? null;
  }

  // ─────────── Recheck READ-ONLY (réutilise le check V2) ───────────
  private async recheck(runner: QueryRunner, f: any): Promise<string> {
    const check = WORKFLOW_CHECKS.find((c) => c.code === f.rule_code);
    if (!check) return RECHECK.UNAVAILABLE;
    try {
      const { sql, params } = check.build({ saleId: f.sale_id ?? null, limit: 500 });
      const rows = await runner.query(sql, params);
      const stillThere = rows.some((r: any) => String(check.map(r).entityId) === String(f.entity_id));
      return stillThere ? RECHECK.STILL_DETECTED : RECHECK.PASS;
    } catch (e: any) {
      this.logger.warn(`[recheck] ${f.rule_code} indisponible: ${e?.message}`);
      return RECHECK.UNAVAILABLE;
    }
  }

  // ─────────── Assignation : rôle cible cohérent avec owner_type ───────────
  private async validateAssignee(owner: string, assignedTo?: string): Promise<{ id: string; role: string }> {
    const ownerType = String(owner || '').toUpperCase();
    const expectedRole = OWNER_ROLE[ownerType];
    if (expectedRole === null) {
      throw new BadRequestException(`owner_type=${ownerType} : file logique non assignable (aucun rôle utilisateur correspondant).`);
    }
    if (!assignedTo) throw new BadRequestException('assignedTo requis.');
    const u = (await this.q(`SELECT id, LOWER(role) role FROM mazadtn.users WHERE id=$1`, [assignedTo]))?.[0];
    if (!u) throw new BadRequestException('Utilisateur cible introuvable.');
    const role = String(u.role || '');
    const ok = ownerType === 'ADMIN' ? ['admin', 'super_admin'].includes(role) : role === expectedRole;
    if (!ok) throw new BadRequestException(`Rôle de la cible (${role}) incompatible avec owner_type=${ownerType} (attendu: ${ownerType === 'ADMIN' ? 'admin/super_admin' : expectedRole}).`);
    return { id: u.id, role };
  }

  // ─────────── Périmètre (huissier/superviseur) — READ-ONLY ───────────
  /** true = dans le périmètre / admin ; false = hors périmètre ; renvoie true pour admin. */
  private async inScope(actor: Actor | undefined, f: any): Promise<boolean> {
    const role = actorRole(actor);
    if (role === 'admin' || role === 'super_admin') return true;
    const uid = actorId(actor);
    if (!uid || !f.sale_id) return false;
    if (role === 'bailiff') {
      const r = await this.q(`SELECT 1 FROM mazadtn.legal_reviews WHERE sale_id=$1 AND bailiff_id=$2 LIMIT 1`, [f.sale_id, uid]).catch(() => []);
      return r.length > 0;
    }
    if (role === 'supervisor') {
      // Sa vente (créée par lui) OU créée par un vendeur assigné (supervisor_sellers). Défensif.
      const r = await this.q(
        `SELECT 1 FROM mazadtn.sales s WHERE s.id=$1 AND (s.created_by=$2
           OR s.created_by IN (SELECT seller_id FROM mazadtn.supervisor_sellers WHERE supervisor_id=$2)) LIMIT 1`,
        [f.sale_id, uid]).catch(async () =>
          this.q(`SELECT 1 FROM mazadtn.sales s WHERE s.id=$1 AND s.created_by=$2 LIMIT 1`, [f.sale_id, uid]).catch(() => []));
      return r.length > 0;
    }
    return false; // buyer/seller/guest : aucun accès
  }
  private async assertScope(actor: Actor | undefined, f: any) {
    if ((await this.inScope(actor, f)) === false) throw new ForbiddenException('Finding hors de votre périmètre.');
  }
}
