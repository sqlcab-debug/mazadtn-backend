import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { LegalReview } from './entities/legal-review.entity';
import { LegalReviewHistory } from './entities/legal-review-history.entity';
import { VersioningService } from '../versioning/versioning.service';
import { LegalSignatureService } from './services/legal-signature.service';

interface ActorContext {
  id?: string;
  sub?: string;
  role?: string;
}

@Injectable()
export class LegalService {
  private readonly logger = new Logger(LegalService.name);

  constructor(
    @InjectRepository(LegalReview)
    private readonly reviewRepo: Repository<LegalReview>,
    @InjectRepository(LegalReviewHistory)
    private readonly historyRepo: Repository<LegalReviewHistory>,
    private readonly dataSource: DataSource,
    @Optional()
    private readonly versioningService?: VersioningService,
    @Optional()
    private readonly legalSignatureService?: LegalSignatureService,
  ) {}

  private actorIdOf(actor: ActorContext): string | null {
    return actor?.id || actor?.sub || null;
  }

  /**
   * PHASE 5B — Signe une décision juridique (best-effort).
   *
   * Wrappé try/catch : si la signature échoue (clé manquante, etc.) on log
   * et on continue — le workflow métier a déjà committé. Idempotence non
   * garantie (un retry crée une nouvelle signature), mais elles sont
   * ordonnées par signed_at donc traçables.
   */
  private async safeSignDecision(args: {
    resourceType:
      | 'sale_publication'
      | 'bailiff_assignment'
      | 'legal_resubmit'
      | 'legal_decision';
    resourceId: string;
    saleId: string;
    payload: Record<string, any>;
    actor: ActorContext;
    metadata?: Record<string, any>;
  }): Promise<void> {
    if (!this.legalSignatureService) return;
    try {
      await this.legalSignatureService.signResource({
        resourceType: args.resourceType,
        resourceId: args.resourceId,
        saleId: args.saleId,
        payload: args.payload,
        actor: args.actor,
        metadata: args.metadata,
      });
    } catch (err: any) {
      this.logger.error(
        `[5B] signResource failed for ${args.resourceType} ${args.resourceId}: ${err?.message}`,
      );
    }
  }

  private async writeHistory(args: {
    reviewId: string;
    saleId: string;
    action: string;
    fromStatus: string | null;
    toStatus: string | null;
    actor: ActorContext;
    notes?: string;
    metadata?: Record<string, any>;
  }): Promise<void> {
    await this.historyRepo.save(
      this.historyRepo.create({
        reviewId: args.reviewId,
        saleId: args.saleId,
        action: args.action,
        fromStatus: args.fromStatus,
        toStatus: args.toStatus,
        actorId: this.actorIdOf(args.actor),
        actorRole: args.actor?.role || null,
        notes: args.notes ?? null,
        metadata: args.metadata ?? null,
      }),
    );
  }

  /** GET /legal/sales/pending — ventes en attente de révision juridique */
  async listPendingSales(): Promise<any[]> {
    // On enrichit chaque review avec quelques infos vente (titre, statut, ref, vendeur).
    // La référence n'est PAS dans sales.reference (n'existe pas) mais générée depuis
    // mazadtn.sale_references — on la calcule comme 'V-' + LPAD(sale_number, 4, '0').
    const rows = await this.dataSource.query(`
      SELECT
        r.id            AS review_id,
        r.sale_id       AS sale_id,
        r.status        AS review_status,
        r.bailiff_id    AS bailiff_id,
        r.assigned_at   AS assigned_at,
        r.created_at    AS created_at,
        r.notes         AS notes,
        s.title         AS sale_title,
        s.status        AS sale_status,
        s.created_by    AS sale_created_by,
        s.created_by_role AS sale_created_by_role,
        CASE
          WHEN sr.sale_number IS NOT NULL
          THEN 'V-' || LPAD(sr.sale_number::text, 4, '0')
          ELSE NULL
        END             AS sale_reference,
        s.seller_id     AS seller_id,
        s.starts_at     AS start_at,
        s.ends_at       AS end_at,
        -- QW7 : flag conflit d'intérêt — l'huissier validateur est le créateur ?
        CASE
          WHEN r.bailiff_id IS NOT NULL
           AND r.bailiff_id = s.created_by
           AND LOWER(COALESCE(s.created_by_role, '')) IN ('bailiff','huissier','auctioneer')
          THEN true
          ELSE false
        END AS conflict_of_interest,
        -- workflow_type calculé : Flow B si créateur huissier, Flow A sinon
        CASE
          WHEN LOWER(COALESCE(s.created_by_role, '')) IN ('bailiff','huissier','auctioneer')
          THEN 'FLOW_B'
          ELSE 'FLOW_A'
        END AS workflow_type
      FROM mazadtn.legal_reviews r
      LEFT JOIN mazadtn.sales s ON s.id = r.sale_id
      LEFT JOIN mazadtn.sale_references sr ON sr.sale_id = r.sale_id
      WHERE r.status IN ('pending', 'assigned', 'in_review', 'resubmitted')
      ORDER BY r.created_at DESC
      LIMIT 500
    `);
    return rows;
  }

  /** Crée ou retourne la review en cours pour une vente */
  async ensureReview(saleId: string, actor: ActorContext): Promise<LegalReview> {
    let review = await this.reviewRepo.findOne({
      where: { saleId, status: 'pending' as any },
      order: { createdAt: 'DESC' },
    });
    if (!review) {
      // Cherche n'importe quelle review non terminale
      review = await this.reviewRepo
        .createQueryBuilder('r')
        .where('r.saleId = :sid', { sid: saleId })
        .andWhere("r.status NOT IN ('published', 'rejected')")
        .orderBy('r.createdAt', 'DESC')
        .getOne();
    }
    if (!review) {
      review = await this.reviewRepo.save(
        this.reviewRepo.create({ saleId, status: 'pending' }),
      );
      await this.writeHistory({
        reviewId: review.id,
        saleId,
        action: 'created',
        fromStatus: null,
        toStatus: 'pending',
        actor,
      });
    }
    return review;
  }

  /**
   * POST /legal/sales/:id/assign — superviseur assigne un huissier.
   *
   * QW5 (sprint hardening 2026-05-22) : refus du conflit d'intérêt —
   * impossible d'assigner comme validateur juridique l'huissier qui a
   * lui-même créé la vente (cas Flow B). Le superviseur doit choisir
   * un autre huissier (séparation des pouvoirs).
   */
  async assignBailiff(args: {
    saleId: string;
    bailiffId: string;
    actor: ActorContext;
    notes?: string;
  }): Promise<LegalReview> {
    const review = await this.ensureReview(args.saleId, args.actor);

    if (review.status === 'published' || review.status === 'rejected') {
      throw new BadRequestException(
        'La révision est déjà clôturée. Impossible de réassigner.',
      );
    }

    // QW5 : check conflit d'intérêt — Flow B (vente créée par un huissier
    // qui voudrait s'auto-valider). On lit la vente pour son created_by.
    const saleRow = await this.dataSource.query(
      `SELECT created_by, created_by_role FROM mazadtn.sales WHERE id = $1 LIMIT 1`,
      [args.saleId],
    );
    const sale = saleRow?.[0];
    if (sale) {
      const createdByRole = String(sale.created_by_role || '').toLowerCase();
      const isCreatorBailiff =
        createdByRole === 'bailiff' ||
        createdByRole === 'huissier' ||
        createdByRole === 'auctioneer';
      if (isCreatorBailiff && sale.created_by === args.bailiffId) {
        throw new BadRequestException(
          'Conflit d\'intérêt : un huissier ne peut pas être assigné comme ' +
          'validateur juridique d\'une vente qu\'il a lui-même créée. ' +
          'Veuillez choisir un autre huissier pour la révision.',
        );
      }
    }

    const fromStatus = review.status;
    const now = new Date();
    review.bailiffId = args.bailiffId;
    review.assignedBy = this.actorIdOf(args.actor);
    review.assignedAt = now;
    review.status = 'assigned';
    if (args.notes) review.notes = args.notes;
    const saved = await this.reviewRepo.save(review);

    await this.writeHistory({
      reviewId: saved.id,
      saleId: args.saleId,
      action: 'assign_bailiff',
      fromStatus,
      toStatus: 'assigned',
      actor: args.actor,
      notes: args.notes,
      metadata: { bailiffId: args.bailiffId },
    });

    // Met à jour le statut de la vente vers legal_review
    await this.dataSource.query(
      `UPDATE mazadtn.sales SET status = 'legal_review', updated_at = NOW() WHERE id = $1`,
      [args.saleId],
    );

    // PHASE 5B : signature cryptographique de l'assignation
    await this.safeSignDecision({
      resourceType: 'bailiff_assignment',
      resourceId: saved.id,
      saleId: args.saleId,
      actor: args.actor,
      payload: {
        action: 'assign_bailiff',
        reviewId: saved.id,
        saleId: args.saleId,
        bailiffId: args.bailiffId,
        actorId: this.actorIdOf(args.actor),
        actorRole: args.actor?.role || null,
        fromStatus,
        toStatus: 'assigned',
        assignedAt: saved.assignedAt
          ? saved.assignedAt.toISOString()
          : new Date().toISOString(),
        notes: args.notes || null,
      },
      metadata: { workflow: 'legal_assign_bailiff' },
    });

    return saved;
  }

  /** POST /legal/sales/:id/resubmit — huissier renvoie au superviseur */
  async resubmit(args: {
    saleId: string;
    actor: ActorContext;
    notes?: string;
  }): Promise<LegalReview> {
    const review = await this.reviewRepo
      .createQueryBuilder('r')
      .where('r.saleId = :sid', { sid: args.saleId })
      .andWhere("r.status NOT IN ('published', 'rejected')")
      .orderBy('r.createdAt', 'DESC')
      .getOne();

    if (!review) {
      throw new NotFoundException('Aucune révision juridique en cours pour cette vente.');
    }
    if (review.status === 'pending') {
      throw new BadRequestException(
        "La révision doit être assignée à un huissier avant d'être resoumise.",
      );
    }

    const fromStatus = review.status;
    review.status = 'resubmitted';
    review.resubmittedAt = new Date();
    if (args.notes) review.notes = args.notes;
    const saved = await this.reviewRepo.save(review);

    await this.writeHistory({
      reviewId: saved.id,
      saleId: args.saleId,
      action: 'resubmit',
      fromStatus,
      toStatus: 'resubmitted',
      actor: args.actor,
      notes: args.notes,
    });

    // PHASE 5B : signature cryptographique du resubmit huissier
    await this.safeSignDecision({
      resourceType: 'legal_resubmit',
      resourceId: saved.id,
      saleId: args.saleId,
      actor: args.actor,
      payload: {
        action: 'resubmit',
        reviewId: saved.id,
        saleId: args.saleId,
        bailiffId: saved.bailiffId,
        actorId: this.actorIdOf(args.actor),
        actorRole: args.actor?.role || null,
        fromStatus,
        toStatus: 'resubmitted',
        resubmittedAt: saved.resubmittedAt
          ? saved.resubmittedAt.toISOString()
          : new Date().toISOString(),
        notes: args.notes || null,
      },
      metadata: { workflow: 'legal_bailiff_resubmit' },
    });

    return saved;
  }

  /** POST /legal/sales/:id/supervisor-publish — superviseur publie après avis huissier */
  async supervisorPublish(args: {
    saleId: string;
    actor: ActorContext;
    notes?: string;
  }): Promise<LegalReview> {
    const review = await this.reviewRepo
      .createQueryBuilder('r')
      .where('r.saleId = :sid', { sid: args.saleId })
      .andWhere("r.status NOT IN ('published', 'rejected')")
      .orderBy('r.createdAt', 'DESC')
      .getOne();

    if (!review) {
      throw new NotFoundException('Aucune révision juridique en cours pour cette vente.');
    }
    if (review.status !== 'resubmitted') {
      throw new BadRequestException(
        "La vente doit être resoumise par l'huissier avant d'être publiée par le superviseur.",
      );
    }

    const fromStatus = review.status;
    review.status = 'published';
    review.publishedAt = new Date();
    if (args.notes) review.notes = args.notes;
    const saved = await this.reviewRepo.save(review);

    await this.writeHistory({
      reviewId: saved.id,
      saleId: args.saleId,
      action: 'supervisor_publish',
      fromStatus,
      toStatus: 'published',
      actor: args.actor,
      notes: args.notes,
    });

    // Bascule le statut de la vente vers active (ou upcoming si starts_at futur)
    await this.dataSource.query(
      `UPDATE mazadtn.sales
         SET status = CASE
           WHEN starts_at IS NOT NULL AND starts_at > NOW() THEN 'upcoming'
           ELSE 'active'
         END,
         updated_at = NOW()
       WHERE id = $1`,
      [args.saleId],
    );

    // PHASE 3D : SNAPSHOT IMMUTABLE publication via workflow huissier.
    // Lit la vente fraîchement mise à jour pour capturer son état final
    // (status = 'active' ou 'upcoming', dates), puis create version.
    // PHASE 5B : capture la version produite pour inclure dans la signature.
    let publishedSaleVersionNo: number | null = null;
    let publishedSaleVersionHash: string | null = null;
    let publishedSalePayloadHash: string | null = null;
    if (this.versioningService) {
      try {
        const saleRows = await this.dataSource.query(
          `SELECT id, title, slug, description, status, sale_type, seller_name,
                  starts_at, ends_at, deposit_amount, is_featured,
                  created_by, created_by_role, assigned_bailiff_id, bailiff_office_id
           FROM mazadtn.sales WHERE id = $1 LIMIT 1`,
          [args.saleId],
        );
        const sRow = saleRows?.[0];
        if (sRow) {
          // Compte de lots pour métadonnée
          const lotsRow = await this.dataSource
            .query(`SELECT COUNT(*)::int AS cnt FROM mazadtn.lots WHERE sale_id = $1`, [args.saleId])
            .catch(() => [{ cnt: 0 }]);
          const lotsCount = Number(lotsRow?.[0]?.cnt || 0);

          const version = await this.versioningService.createSaleVersion({
            entityId: args.saleId,
            payload: {
              id: sRow.id,
              title: sRow.title,
              slug: sRow.slug,
              description: sRow.description,
              status: sRow.status,
              saleType: sRow.sale_type,
              sellerName: sRow.seller_name,
              startsAt: sRow.starts_at ? new Date(sRow.starts_at).toISOString() : null,
              endsAt: sRow.ends_at ? new Date(sRow.ends_at).toISOString() : null,
              depositAmount: sRow.deposit_amount,
              isFeatured: !!sRow.is_featured,
              createdBy: sRow.created_by,
              createdByRole: sRow.created_by_role,
              assignedBailiffId: sRow.assigned_bailiff_id,
              bailiffOfficeId: sRow.bailiff_office_id,
              // Snapshot legal pour traçabilité huissier
              legalReviewId: saved.id,
              legalBailiffId: saved.bailiffId,
              legalAssignedBy: saved.assignedBy,
              legalAssignedAt: saved.assignedAt ? saved.assignedAt.toISOString() : null,
              legalResubmittedAt: saved.resubmittedAt ? saved.resubmittedAt.toISOString() : null,
              legalPublishedAt: saved.publishedAt ? saved.publishedAt.toISOString() : null,
            },
            eventType: 'published',
            actor: args.actor,
            reason: 'Publication officielle après validation juridique huissier (snapshot immutable preuve juridique)',
            metadata: {
              publishedVia: 'legal_workflow_supervisor_publish',
              lotsCount,
              legalReviewId: saved.id,
            },
          });
          publishedSaleVersionNo = version.versionNo;
          publishedSaleVersionHash = version.currentHash;
          publishedSalePayloadHash = version.payloadHash;
        }
      } catch (err: any) {
        this.logger.error(
          `Snapshot publication failed for sale=${args.saleId}: ${err?.message}`,
        );
        // Ne propage pas — le workflow legal a déjà commit la publication
      }
    }

    // PHASE 5B : signature cryptographique de la publication superviseur.
    // Signe APRÈS le snapshot pour pouvoir inclure le version_no et le
    // current_hash de la version publiée — la signature lie le tribunal au
    // snapshot exact qui constitue la preuve juridique.
    await this.safeSignDecision({
      resourceType: 'sale_publication',
      resourceId: saved.id,
      saleId: args.saleId,
      actor: args.actor,
      payload: {
        action: 'supervisor_publish',
        reviewId: saved.id,
        saleId: args.saleId,
        bailiffId: saved.bailiffId,
        actorId: this.actorIdOf(args.actor),
        actorRole: args.actor?.role || null,
        fromStatus,
        toStatus: 'published',
        publishedAt: saved.publishedAt
          ? saved.publishedAt.toISOString()
          : new Date().toISOString(),
        // Lien fort avec le snapshot immutable (preuve juridique)
        publishedSaleVersionNo,
        publishedSaleVersionHash,
        publishedSalePayloadHash,
        notes: args.notes || null,
      },
      metadata: { workflow: 'legal_supervisor_publish' },
    });

    return saved;
  }

  /** GET /legal/sales/:id/history — historique d'une révision */
  async getHistory(saleId: string): Promise<LegalReviewHistory[]> {
    return this.historyRepo.find({
      where: { saleId },
      order: { createdAt: 'DESC' },
    });
  }

  /** GET /legal/admin/bailiffs — liste des huissiers disponibles */
  async listBailiffs(): Promise<any[]> {
    // Récupère les utilisateurs avec rôle bailiff/huissier/auctioneer.
    // Note : users a first_name + last_name, pas full_name. On concat à la volée.
    return this.dataSource.query(`
      SELECT
        id,
        email,
        first_name AS "firstName",
        last_name  AS "lastName",
        TRIM(CONCAT(COALESCE(first_name, ''), ' ', COALESCE(last_name, ''))) AS "fullName",
        role,
        bailiff_office_id AS "bailiffOfficeId",
        created_at       AS "createdAt"
      FROM mazadtn.users
      WHERE LOWER(role) IN ('bailiff', 'huissier', 'auctioneer')
      ORDER BY last_name ASC, first_name ASC
      LIMIT 200
    `);
  }
}
