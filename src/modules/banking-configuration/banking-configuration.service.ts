import {
  Injectable,
  Logger,
  BadRequestException,
  NotFoundException,
  ConflictException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, EntityManager } from 'typeorm';
import { BankingConfiguration } from './entities/banking-configuration.entity';
import { BankingConfigurationAudit, BankingConfigurationAuditAction } from './entities/banking-configuration-audit.entity';
import { PaymentBankingSnapshot } from './entities/payment-banking-snapshot.entity';
import { BankingNotificationOutbox } from './entities/banking-notification-outbox.entity';
import { BankingConfigService } from './banking-config.service';
import { generateBankingReference, ReferenceContext } from './banking-reference.generator';
import { maskIban, maskBic, maskBankingAuditValues, sanitizeBankingLogPayload } from './banking-masking.util';

/** Contexte d'un acteur admin (pour l'audit). */
export interface BankingActor {
  userId?: string | null;
  role?: string | null;
  ip?: string | null;
  userAgent?: string | null;
  correlationId?: string | null;
}

/** Entrée pour figer un snapshot bancaire lié à un payment. */
export interface BankingSnapshotInput {
  paymentId: string;
  settlementId?: string | null;
  lotId?: string | null;
  reference: ReferenceContext; // pour générer la référence de virement
  paymentDueAt?: Date | null;
}

@Injectable()
export class BankingConfigurationService {
  private readonly logger = new Logger(BankingConfigurationService.name);

  constructor(
    @InjectRepository(BankingConfiguration)
    private readonly configRepo: Repository<BankingConfiguration>,
    @InjectRepository(BankingConfigurationAudit)
    private readonly auditRepo: Repository<BankingConfigurationAudit>,
    @InjectRepository(PaymentBankingSnapshot)
    private readonly snapshotRepo: Repository<PaymentBankingSnapshot>,
    @InjectRepository(BankingNotificationOutbox)
    private readonly outboxRepo: Repository<BankingNotificationOutbox>,
    private readonly flags: BankingConfigService,
  ) {}

  // ─────────────────────────── Outbox de notification (fiabilité/reprise) ───────────────────────────

  /**
   * Enqueue ATOMIQUE (dans la tx du payment) d'une notification bancaire gagnant. Idempotent
   * (UNIQUE payment_id+event_type → ON CONFLICT DO NOTHING). N'enqueue QUE si centre ET e-mail ON
   * (Phase B) → pas d'e-mail rétroactif en Phase A. Ne throw jamais (best-effort).
   */
  async enqueueWinnerNotification(
    input: { paymentId: string; lotId?: string | null; winnerUserId?: string | null; correlationId?: string | null },
    manager?: EntityManager,
  ): Promise<void> {
    if (!this.flags.isCenterEnabled() || !this.flags.isWinnerEmailEnabled()) return;
    const repo = manager ? manager.getRepository(BankingNotificationOutbox) : this.outboxRepo;
    try {
      await repo
        .createQueryBuilder()
        .insert()
        .into(BankingNotificationOutbox)
        .values({
          paymentId: input.paymentId, lotId: input.lotId ?? null, winnerUserId: input.winnerUserId ?? null,
          eventType: 'winner_banking_email', status: 'PENDING', attemptCount: 0, nextAttemptAt: new Date(),
          correlationId: input.correlationId ?? null,
        })
        .orIgnore() // ON CONFLICT DO NOTHING (idempotent)
        .execute();
    } catch (e) {
      this.logger.warn(`[BANKING][outbox] enqueue payment ${input.paymentId} échoué (non bloquant): ${(e as Error).message}`);
    }
  }

  /** Réclame des notifications à traiter (concurrence-safe, SKIP LOCKED). Passe en PROCESSING. */
  async claimPendingNotifications(limit = 20, manager?: EntityManager): Promise<BankingNotificationOutbox[]> {
    const em = manager ?? this.outboxRepo.manager;
    // FOR UPDATE SKIP LOCKED puis passage PROCESSING dans la même transaction.
    return em.transaction(async (m) => {
      const rows: BankingNotificationOutbox[] = await m.query(
        `SELECT * FROM mazadtn.banking_notification_outbox
          WHERE status IN ('PENDING','RETRY') AND (next_attempt_at IS NULL OR next_attempt_at <= now())
          ORDER BY created_at ASC LIMIT $1 FOR UPDATE SKIP LOCKED`,
        [limit],
      );
      if (!rows.length) return [];
      const ids = rows.map((r: any) => r.id);
      await m.query(
        `UPDATE mazadtn.banking_notification_outbox
            SET status='PROCESSING', last_attempt_at=now(), attempt_count=attempt_count+1, version=version+1
          WHERE id = ANY($1::uuid[])`,
        [ids],
      );
      return m.getRepository(BankingNotificationOutbox).findByIds(ids);
    });
  }

  async markNotificationSent(id: string): Promise<void> {
    await this.outboxRepo.update({ id }, { status: 'COMPLETED', processedAt: new Date(), lastErrorCode: null });
  }

  /** RETRY avec backoff exponentiel (cap 60 min) ; FAILED si max atteint. errorCode = code métier seul. */
  async markNotificationRetryOrFail(row: BankingNotificationOutbox, errorCode: string): Promise<void> {
    if (row.attemptCount >= row.maxAttempts) {
      await this.outboxRepo.update({ id: row.id }, { status: 'FAILED', lastErrorCode: errorCode, processedAt: new Date() });
      this.logger.error(`[BANKING][outbox] payment ${row.paymentId} → FAILED (${errorCode}, BANKING_OUTBOX_RETRY_EXHAUSTED)`);
      return;
    }
    const backoffMin = Math.min(60, Math.pow(2, row.attemptCount));
    await this.outboxRepo.update(
      { id: row.id },
      { status: 'RETRY', lastErrorCode: errorCode, nextAttemptAt: new Date(Date.now() + backoffMin * 60_000) },
    );
  }

  getOutboxRepo(): Repository<BankingNotificationOutbox> {
    return this.outboxRepo;
  }

  // ─────────────────────────── Résolution config active (fail-closed) ───────────────────────────

  /**
   * Résout LA configuration bancaire active applicable à `at`. Fail-closed :
   *  - 0 config valide → BANKING_CONFIGURATION_MISSING
   *  - >1 config active → BANKING_CONFIGURATION_CONFLICT
   *  - config incomplète (IBAN/bénéficiaire/banque/devise manquants) → MISSING
   * Manager-aware (lecture dans une transaction si fourni).
   */
  async resolveActive(at: Date = new Date(), manager?: EntityManager): Promise<BankingConfiguration> {
    const repo = manager ? manager.getRepository(BankingConfiguration) : this.configRepo;
    const actives = await repo.find({ where: { status: 'ACTIVE' as any, isActive: true } });
    const applicable = actives.filter((c) => {
      const from = c.validFrom ? new Date(c.validFrom).getTime() : -Infinity;
      const until = c.validUntil ? new Date(c.validUntil).getTime() : Infinity;
      const t = at.getTime();
      return from <= t && t < until;
    });
    if (applicable.length === 0) {
      throw new BadRequestException({ error: 'BANKING_CONFIGURATION_MISSING', message: 'Aucune configuration bancaire active applicable.' });
    }
    if (applicable.length > 1) {
      throw new ConflictException({ error: 'BANKING_CONFIGURATION_CONFLICT', message: `${applicable.length} configurations bancaires actives simultanément.` });
    }
    const cfg = applicable[0];
    if (!this.isComplete(cfg)) {
      throw new BadRequestException({ error: 'BANKING_CONFIGURATION_MISSING', message: 'Configuration bancaire active incomplète.' });
    }
    return cfg;
  }

  /** Résolution best-effort (ne throw pas) : retourne null si absent/incomplet/conflit. */
  async resolveActiveOrNull(at: Date = new Date(), manager?: EntityManager): Promise<BankingConfiguration | null> {
    try {
      return await this.resolveActive(at, manager);
    } catch {
      return null;
    }
  }

  private isComplete(c: BankingConfiguration | null): boolean {
    return !!(c && c.beneficiaryName && c.bankName && c.iban && c.currencyCode);
  }

  // ─────────────────────────── Snapshot immuable lié au payment ───────────────────────────

  /**
   * Fige un snapshot bancaire pour un payment (IDEMPOTENT + IMMUABLE). BEST-EFFORT :
   * n'annule JAMAIS la transaction de payment. Si le centre est désactivé ou aucune config
   * active complète → retourne null (aucun snapshot ; l'e-mail bancaire sera skippé, fail-closed côté envoi).
   * Manager-aware → créé dans la même transaction que le payment (atomicité).
   */
  async createSnapshotForPayment(input: BankingSnapshotInput, manager?: EntityManager): Promise<PaymentBankingSnapshot | null> {
    if (!this.flags.isCenterEnabled()) return null;
    const snapRepo = manager ? manager.getRepository(PaymentBankingSnapshot) : this.snapshotRepo;

    // Idempotence : un snapshot existant est renvoyé tel quel (jamais recalculé).
    const existing = await snapRepo.findOne({ where: { paymentId: input.paymentId } });
    if (existing) return existing;

    const cfg = await this.resolveActiveOrNull(new Date(), manager);
    if (!cfg) return null; // pas de config active complète → pas de snapshot (fail-closed e-mail)

    const reference = generateBankingReference(
      cfg.accountReferencePattern,
      input.reference,
      cfg.accountReferencePrefix || 'MAZ',
    );
    const dueAt =
      input.paymentDueAt ??
      (cfg.paymentDeadlineHours ? new Date(Date.now() + cfg.paymentDeadlineHours * 3600_000) : null);

    const row = snapRepo.create({
      paymentId: input.paymentId,
      settlementId: input.settlementId ?? null,
      lotId: input.lotId ?? null,
      bankingConfigurationId: cfg.id,
      bankingConfigurationVersion: cfg.version,
      beneficiaryName: cfg.beneficiaryName as string,
      bankName: cfg.bankName as string,
      bankBranch: cfg.bankBranch ?? null,
      iban: cfg.iban as string,
      bicSwift: cfg.bicSwift ?? null,
      bankAddress: cfg.bankAddress ?? null,
      countryCode: cfg.countryCode ?? null,
      currencyCode: cfg.currencyCode ?? null,
      accountReference: reference,
      accountingEmail: cfg.accountingEmail ?? null,
      accountingPhone: cfg.accountingPhone ?? null,
      paymentDeadlineHours: cfg.paymentDeadlineHours ?? null,
      paymentDueAt: dueAt,
      paymentInstructions: cfg.paymentInstructions ?? null,
      proofUploadInstructions: cfg.proofUploadInstructions ?? null,
    });
    try {
      const saved = await snapRepo.save(row);
      this.logger.log(`[BANKING][snapshot] payment ${input.paymentId} figé (config ${cfg.id} v${cfg.version}, iban ${maskIban(cfg.iban)})`);
      return saved;
    } catch (e) {
      // Concurrence : un snapshot committé entre-temps → le renvoyer (idempotence).
      const again = await snapRepo.findOne({ where: { paymentId: input.paymentId } });
      if (again) return again;
      this.logger.warn(`[BANKING][snapshot] échec pour payment ${input.paymentId}: ${(e as Error).message}`);
      return null; // best-effort : ne bloque jamais le payment
    }
  }

  async getSnapshotByPayment(paymentId: string): Promise<PaymentBankingSnapshot | null> {
    return (await this.snapshotRepo.findOne({ where: { paymentId } })) ?? null;
  }

  // ─────────────────────────── CRUD admin ───────────────────────────

  async list(): Promise<any[]> {
    const rows = await this.configRepo.find({ order: { createdAt: 'DESC' } });
    return rows.map((r) => this.toListView(r)); // IBAN masqué en liste
  }

  async getActive(): Promise<BankingConfiguration | null> {
    return (await this.resolveActiveOrNull()) ?? null;
  }

  async getById(id: string, mask = false): Promise<BankingConfiguration | any> {
    const c = await this.configRepo.findOne({ where: { id } });
    if (!c) throw new NotFoundException({ error: 'BANKING_CONFIGURATION_NOT_FOUND' });
    return mask ? this.toListView(c) : c;
  }

  async create(data: Partial<BankingConfiguration>, actor: BankingActor): Promise<BankingConfiguration> {
    const row = this.configRepo.create({
      ...data,
      status: 'DRAFT',
      isActive: false,
      version: 1,
      createdByUserId: actor.userId ?? null,
      updatedByUserId: actor.userId ?? null,
    });
    const saved = await this.configRepo.save(row);
    await this.writeAudit('CREATED', saved.id, null, saved, actor);
    return saved;
  }

  /** Mise à jour avec verrou optimiste (champ version). */
  async update(id: string, data: Partial<BankingConfiguration>, expectedVersion: number | undefined, actor: BankingActor): Promise<BankingConfiguration> {
    const c = await this.configRepo.findOne({ where: { id } });
    if (!c) throw new NotFoundException({ error: 'BANKING_CONFIGURATION_NOT_FOUND' });
    if (c.status === 'ARCHIVED') throw new BadRequestException({ error: 'BANKING_CONFIGURATION_ARCHIVED', message: 'Configuration archivée, non modifiable.' });
    if (expectedVersion != null && Number(expectedVersion) !== Number(c.version)) {
      throw new ConflictException({ error: 'BANKING_CONFIGURATION_VERSION_CONFLICT', message: `Version obsolète (attendu ${c.version}).` });
    }
    const previous = { ...c };
    const editable: (keyof BankingConfiguration)[] = [
      'beneficiaryName', 'bankName', 'bankBranch', 'iban', 'bicSwift', 'bankAddress',
      'countryCode', 'currencyCode', 'accountReferenceLabel', 'accountReferencePrefix',
      'accountReferencePattern', 'accountReferenceExample', 'accountingEmail', 'accountingPhone',
      'paymentDeadlineHours', 'paymentInstructions', 'proofUploadInstructions', 'buyerPortalInstructions',
      'validFrom', 'validUntil',
    ];
    for (const k of editable) {
      if (k in data && (data as any)[k] !== undefined) (c as any)[k] = (data as any)[k];
    }
    c.version = Number(c.version) + 1;
    c.updatedByUserId = actor.userId ?? null;
    const saved = await this.configRepo.save(c);
    await this.writeAudit('UPDATED', saved.id, previous, saved, actor);
    return saved;
  }

  /**
   * Active une configuration : exige une config complète, désactive proprement toute autre
   * active (transaction), garantit « une seule active ». Fail-closed sur config incomplète.
   */
  async activate(id: string, reason: string | undefined, actor: BankingActor): Promise<BankingConfiguration> {
    return this.configRepo.manager.transaction(async (m) => {
      const repo = m.getRepository(BankingConfiguration);
      const c = await repo.findOne({ where: { id } });
      if (!c) throw new NotFoundException({ error: 'BANKING_CONFIGURATION_NOT_FOUND' });
      if (!this.isComplete(c)) {
        throw new BadRequestException({ error: 'BANKING_CONFIGURATION_INCOMPLETE', message: 'Bénéficiaire, banque, IBAN et devise sont requis pour activer.' });
      }
      if (!c.paymentDeadlineHours || c.paymentDeadlineHours <= 0) {
        throw new BadRequestException({ error: 'BANKING_CONFIGURATION_INVALID', message: 'Délai de paiement strictement positif requis.' });
      }
      // Désactiver toutes les autres actives.
      await repo.createQueryBuilder()
        .update(BankingConfiguration)
        .set({ status: 'INACTIVE' as any, isActive: false })
        .where('status = :s AND id <> :id', { s: 'ACTIVE', id })
        .execute();
      const previous = { ...c };
      c.status = 'ACTIVE';
      c.isActive = true;
      c.activatedAt = new Date();
      c.activatedByUserId = actor.userId ?? null;
      c.version = Number(c.version) + 1;
      const saved = await repo.save(c);
      await this.writeAudit('ACTIVATED', saved.id, previous, saved, { ...actor, correlationId: actor.correlationId }, reason, m);
      this.logger.log(`[BANKING][activate] config ${saved.id} activée (iban ${maskIban(saved.iban)}) par ${actor.userId ?? '?'}`);
      return saved;
    });
  }

  async deactivate(id: string, reason: string | undefined, actor: BankingActor): Promise<BankingConfiguration> {
    const c = await this.configRepo.findOne({ where: { id } });
    if (!c) throw new NotFoundException({ error: 'BANKING_CONFIGURATION_NOT_FOUND' });
    const previous = { ...c };
    c.status = 'INACTIVE';
    c.isActive = false;
    c.version = Number(c.version) + 1;
    const saved = await this.configRepo.save(c);
    await this.writeAudit('DEACTIVATED', saved.id, previous, saved, actor, reason);
    return saved;
  }

  async archive(id: string, reason: string | undefined, actor: BankingActor): Promise<BankingConfiguration> {
    const c = await this.configRepo.findOne({ where: { id } });
    if (!c) throw new NotFoundException({ error: 'BANKING_CONFIGURATION_NOT_FOUND' });
    const previous = { ...c };
    c.status = 'ARCHIVED';
    c.isActive = false;
    c.version = Number(c.version) + 1;
    const saved = await this.configRepo.save(c);
    await this.writeAudit('ARCHIVED', saved.id, previous, saved, actor, reason);
    return saved;
  }

  // ─────────────────────────── Suppression LOGIQUE (corbeille) ───────────────────────────

  /**
   * SUPPRESSION LOGIQUE (jamais physique). Autorisée uniquement pour DRAFT/ARCHIVED, jamais ACTIVE,
   * jamais si un snapshot de paiement référence la configuration. Motif obligatoire, confirmation forte.
   */
  async softDelete(
    id: string,
    reason: string | undefined,
    confirmation: string | undefined,
    expectedVersion: number | undefined,
    actor: BankingActor,
  ): Promise<any> {
    if (confirmation !== 'SUPPRIMER') {
      throw new BadRequestException({ error: 'BANKING_CONFIG_DELETE_CONFIRMATION_INVALID', message: 'Confirmation requise : saisir SUPPRIMER.' });
    }
    const r = (reason ?? '').trim();
    if (r.length < 10) {
      throw new BadRequestException({ error: 'BANKING_CONFIG_DELETE_REASON_REQUIRED', message: 'Motif de suppression requis (au moins 10 caractères).' });
    }
    if (/[A-Za-z]{2}\d{13,}/.test(r.replace(/\s+/g, '')) || /<[a-z]/i.test(r)) {
      throw new BadRequestException({ error: 'BANKING_CONFIG_DELETE_REASON_REQUIRED', message: 'Le motif ne doit contenir ni IBAN ni HTML.' });
    }
    const c = await this.configRepo.findOne({ where: { id } }); // exclut déjà les supprimés (@DeleteDateColumn)
    if (!c) {
      const already = await this.configRepo.findOne({ where: { id }, withDeleted: true });
      if (already && already.deletedAt) throw new BadRequestException({ error: 'BANKING_CONFIG_ALREADY_DELETED', message: 'Configuration déjà supprimée.' });
      throw new NotFoundException({ error: 'BANKING_CONFIGURATION_NOT_FOUND' });
    }
    if (c.status === 'ACTIVE') {
      throw new BadRequestException({ error: 'BANKING_CONFIG_DELETE_ACTIVE_FORBIDDEN', message: 'Une configuration active ne peut pas être supprimée. Archivez-la (après avoir activé une remplaçante).' });
    }
    if (!['DRAFT', 'ARCHIVED'].includes(c.status)) {
      throw new BadRequestException({ error: 'BANKING_CONFIG_DELETE_ACTIVE_FORBIDDEN', message: 'Seuls les brouillons ou configurations archivées sont supprimables.' });
    }
    if (expectedVersion != null && Number(expectedVersion) !== Number(c.version)) {
      throw new ConflictException({ error: 'BANKING_CONFIGURATION_VERSION_CONFLICT', message: `Version obsolète (attendu ${c.version}).` });
    }
    const snapRefs = await this.snapshotRepo.count({ where: { bankingConfigurationId: id } });
    if (snapRefs > 0) {
      throw new BadRequestException({ error: 'BANKING_CONFIG_DELETE_REFERENCED', message: 'Configuration référencée par un snapshot de paiement (immuable) : archivage uniquement.' });
    }
    // Suppression LOGIQUE : pose deleted_at/by/reason (jamais DELETE physique).
    await this.configRepo.update({ id }, {
      deletedAt: new Date(), deletedByUserId: actor.userId ?? null, deletionReason: r.slice(0, 500), version: Number(c.version) + 1,
    });
    await this.writeAudit('DELETED', id, { status: c.status }, { status: c.status, deleted: true } as any, actor, r);
    this.logger.log(`[BANKING][delete] config ${id} → corbeille (iban ${maskIban(c.iban)}) par ${actor.userId ?? '?'}`);
    return { id, status: c.status, deleted: true, version: Number(c.version) + 1 };
  }

  /** Restaure une configuration supprimée logiquement → repasse en DRAFT (jamais ACTIVE). */
  async restore(id: string, reason: string | undefined, actor: BankingActor): Promise<any> {
    const c = await this.configRepo.findOne({ where: { id }, withDeleted: true });
    if (!c) throw new NotFoundException({ error: 'BANKING_CONFIGURATION_NOT_FOUND' });
    if (!c.deletedAt) throw new BadRequestException({ error: 'BANKING_CONFIG_NOT_DELETED', message: 'Configuration non supprimée.' });
    await this.configRepo.update({ id }, {
      deletedAt: null, deletedByUserId: null, deletionReason: null, status: 'DRAFT' as any, isActive: false, version: Number(c.version) + 1,
    });
    await this.writeAudit('RESTORED', id, null, null, actor, reason);
    this.logger.log(`[BANKING][restore] config ${id} restauré → DRAFT par ${actor.userId ?? '?'}`);
    return { id, status: 'DRAFT', version: Number(c.version) + 1 };
  }

  /** Corbeille : configurations supprimées logiquement (IBAN/BIC masqués). */
  async listDeleted(): Promise<any[]> {
    const rows = await this.configRepo
      .createQueryBuilder('c')
      .withDeleted()
      .where('c.deletedAt IS NOT NULL')
      .orderBy('c.deletedAt', 'DESC')
      .getMany();
    return rows.map((r) => this.toListView(r));
  }

  async getAudit(id: string): Promise<BankingConfigurationAudit[]> {
    return this.auditRepo.find({ where: { bankingConfigurationId: id }, order: { createdAt: 'DESC' } });
  }

  async recordPreview(id: string, actor: BankingActor): Promise<void> {
    await this.writeAudit('PREVIEWED', id, null, null, actor);
  }

  // ─────────────────────────── Audit interne (masqué) ───────────────────────────

  private async writeAudit(
    action: BankingConfigurationAuditAction,
    configId: string | null,
    previous: Partial<BankingConfiguration> | null,
    next: Partial<BankingConfiguration> | null,
    actor: BankingActor,
    reason?: string,
    manager?: EntityManager,
  ): Promise<void> {
    try {
      const repo = manager ? manager.getRepository(BankingConfigurationAudit) : this.auditRepo;
      const changed = this.changedFieldNames(previous, next);
      const row = repo.create({
        bankingConfigurationId: configId,
        action,
        changedFields: changed.length ? changed.join(',') : null,
        previousValues: previous ? JSON.stringify(maskBankingAuditValues(this.pick(previous, changed))) : null,
        newValues: next ? JSON.stringify(maskBankingAuditValues(this.pick(next, changed))) : null,
        actorUserId: actor.userId ?? null,
        actorRole: actor.role ?? null,
        actorIp: actor.ip ?? null,
        actorUserAgent: (actor.userAgent ?? null)?.slice(0, 300) ?? null,
        correlationId: actor.correlationId ?? null,
        reason: reason ?? null,
      });
      await repo.save(row);
    } catch (e) {
      this.logger.warn(`[BANKING][audit] échec (non bloquant) : ${(e as Error).message}`);
    }
  }

  private changedFieldNames(prev: any, next: any): string[] {
    if (!prev || !next) return [];
    const keys = new Set([...Object.keys(prev), ...Object.keys(next)]);
    const skip = new Set(['createdAt', 'updatedAt', 'version', 'updatedByUserId']);
    const out: string[] = [];
    for (const k of keys) {
      if (skip.has(k)) continue;
      if (JSON.stringify(prev[k]) !== JSON.stringify(next[k])) out.push(k);
    }
    return out;
  }

  private pick(obj: any, keys: string[]): Record<string, any> {
    const out: Record<string, any> = {};
    for (const k of keys) out[k] = obj[k];
    return out;
  }

  /** Vue liste : IBAN/BIC masqués (les écrans de liste ne montrent pas l'IBAN complet). */
  private toListView(c: BankingConfiguration): any {
    return { ...c, iban: maskIban(c.iban), bicSwift: maskBic(c.bicSwift) };
  }

  /** Masque un payload pour les logs (exposé pour réutilisation). */
  sanitizeForLog(payload: Record<string, any>): Record<string, any> {
    return sanitizeBankingLogPayload(payload);
  }
}
