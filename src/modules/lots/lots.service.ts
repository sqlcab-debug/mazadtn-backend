import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository, InjectDataSource } from '@nestjs/typeorm';
import { DataSource, In, Repository } from 'typeorm';
import { Lot } from './entities/lot.entity';
import { Category } from '../categories/entities/category.entity';
import { Sale } from '../sales/entities/sale.entity';
import { isLotMutationLocked, isSaleContentFrozen } from '../../common/sale-lock';
import { LotPhoto } from '../lot-photos/entities/lot-photo.entity';
import { SellerReviewsService } from '../seller-reviews/seller-reviews.service';

function slugify(value: string): string {
  return String(value || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .trim();
}

/** Génère un slug unique en ajoutant un suffixe court si nécessaire */
function uniqueSlug(base: string): string {
  const suffix = Math.random().toString(36).slice(2, 7); // ex: "k3x9p"
  return `${base}-${suffix}`;
}

@Injectable()
export class LotsService {
  constructor(
    @InjectRepository(Lot)
    private readonly lotsRepository: Repository<Lot>,
    @InjectRepository(Category)
    private readonly categoriesRepository: Repository<Category>,
    @InjectRepository(Sale)
    private readonly salesRepository: Repository<Sale>,
    @InjectRepository(LotPhoto)
    private readonly lotPhotosRepository: Repository<LotPhoto>,
    @InjectDataSource()
    private readonly dataSource: DataSource,
    private readonly sellerReviewsService: SellerReviewsService,
  ) {}

  /**
   * Get-or-create d'un profil vendeur pour un utilisateur (huissier Flow B).
   * 100 % ADDITIF : crée une ligne minimale dans mazadtn.sellers (user_id) si absente. Renvoie sellers.id.
   */
  private async ensureSellerForUser(userId: string): Promise<string> {
    const found = await this.dataSource.query(
      `SELECT id FROM mazadtn.sellers WHERE user_id = $1 LIMIT 1`,
      [userId],
    );
    if (found?.[0]?.id) return String(found[0].id);
    const ins = await this.dataSource.query(
      `INSERT INTO mazadtn.sellers (user_id, created_at, updated_at) VALUES ($1, NOW(), NOW()) RETURNING id`,
      [userId],
    );
    return String(ins[0].id);
  }

  private async resolveSeller(data: any, actor?: any): Promise<{ id: string; displayName: string }> {
    let sellerId = String(data?.sellerId || data?.seller_id || '').trim();

    // « Vendeur = l'huissier (auto) » : aucun vendeur fourni + acteur huissier → get-or-create son profil vendeur (Flow B).
    if (!sellerId && actor) {
      const role = String(actor.role || '').toLowerCase();
      const userId = actor.sub || actor.id || null;
      if (userId && ['bailiff', 'huissier', 'auctioneer'].includes(role)) {
        sellerId = await this.ensureSellerForUser(String(userId));
      }
    }

    if (!sellerId) {
      throw new BadRequestException('Le vendeur est obligatoire');
    }

    const rows = await this.dataSource.query(
      `
      SELECT *
      FROM mazadtn.sellers
      WHERE id = $1
      LIMIT 1
      `,
      [sellerId],
    );

    const seller = rows?.[0];

    if (!seller) {
      throw new BadRequestException('Le vendeur sélectionné est introuvable dans la table sellers');
    }

    const displayName =
      seller.display_name ||
      seller.displayname ||
      seller.name ||
      seller.company_name ||
      seller.companyname ||
      seller.legal_name ||
      seller.legalname ||
      seller.email ||
      'Vendeur';

    return {
      id: String(seller.id),
      displayName: String(displayName),
    };
  }

  async findAll(saleId?: string): Promise<any[]> {
    const lots = saleId
      ? await this.lotsRepository.find({
          where: { saleId } as any,
          order: { createdAt: 'DESC' },
        })
      : await this.lotsRepository.find({
          order: { createdAt: 'DESC' },
        });

    const saleIds = [...new Set(lots.map((x) => x.saleId).filter(Boolean))] as string[];
    const sales = saleIds.length
      ? await this.salesRepository.find({ where: { id: In(saleIds) } as any })
      : [];

    const saleMap = new Map(sales.map((s) => [s.id, s]));

    return lots.map((lot) => {
      const sale = lot.saleId ? saleMap.get(lot.saleId) : null;
      return {
        ...lot,
        saleTitle: sale?.title || null,
        saleStatus: sale?.status || null, // expose sale status for public filtering
        saleType: (sale as any)?.saleType || 'standard', // 'standard' | 'flash'
      };
    });
  }

  async findActive(): Promise<any[]> {
    const lots = await this.findAll();
    const VISIBLE = ['active', 'published', 'upcoming'];
    const FINISHED = ['sold', 'unsold', 'closed'];
    // Sales in these statuses hide ALL their lots from the public site
    const TERMINATED_SALE = ['closed', 'cancelled'];
    const now = Date.now();
    const H24 = 24 * 60 * 60 * 1000;

    const visibleLots = lots.filter((lot: any) => {
      // ── Rule 1: hide everything from terminated/cancelled sales ──
      const saleStatus = String(lot.saleStatus || '').toLowerCase();
      if (TERMINATED_SALE.includes(saleStatus)) return false;

      // ── Rule 2: show lots from active or upcoming sales ──
      const status = String(lot.status || '').toLowerCase();
      // Lots actifs / publiés / à venir → toujours visibles
      if (VISIBLE.includes(status)) return true;
      // Lots terminés → visibles pendant 24h après la fin d'enchère
      if (FINISHED.includes(status)) {
        const endsAt = lot.endsAt || lot.ends_at;
        const updatedAt = lot.updatedAt || lot.updated_at;
        const referenceDate = endsAt || updatedAt;
        if (!referenceDate) return false;
        return (now - new Date(referenceDate).getTime()) < H24;
      }
      return false;
    });

    // Batch-inject seller stats (1 query total) so catalogue cards can show badges
    const sellerIds = [
      ...new Set(visibleLots.map((l: any) => l.sellerId).filter(Boolean)),
    ] as string[];
    const statsMap = await this.sellerReviewsService.getStatsForSellers(sellerIds);

    return visibleLots.map((lot: any) => ({
      ...lot,
      sellerStats: statsMap.get(lot.sellerId) || null,
    }));
  }

  /** Lots dont les enchères sont terminées (sold / unsold / closed) — admin uniquement */
  async findFinished(): Promise<any[]> {
    const FINISHED = ['sold', 'unsold', 'closed'];
    const all = await this.findAll();
    const finished = all.filter((lot: any) =>
      FINISHED.includes(String(lot.status || '').toLowerCase()),
    );

    // Enrichissement vendeur — utilise COALESCE pour gérer les colonnes variables
    const sellerIds = [...new Set(finished.map((l: any) => l.sellerId).filter(Boolean))] as string[];
    let sellerMap = new Map<string, any>();
    if (sellerIds.length) {
      const rows = await this.dataSource.query(
        `SELECT id,
                COALESCE(display_name, company_name, email, 'Vendeur') AS name
         FROM mazadtn.sellers
         WHERE id = ANY($1::uuid[])`,
        [sellerIds],
      );
      rows.forEach((r: any) => sellerMap.set(String(r.id), r.name || r.id));
    }

    return finished.map((lot: any) => ({
      ...lot,
      sellerDisplayName:
        sellerMap.get(lot.sellerId) ||
        lot.sellerName || lot.seller_name ||
        'Vendeur inconnu',
    }));
  }

  /**
   * Résout un lot par UUID OU slug (pour les URLs SEO /lot/<slug>).
   * `id::text = $1` évite l'erreur de cast uuid quand $1 est un slug.
   */
  async findByIdOrSlug(key: string): Promise<any> {
    const k = String(key || '').trim();
    if (!k) throw new NotFoundException('Lot introuvable');
    const rows = await this.dataSource.query(
      `SELECT id FROM mazadtn.lots
        WHERE (id::text = $1 OR slug = $1) AND deleted_at IS NULL
        LIMIT 1`,
      [k],
    );
    const realId = rows[0]?.id;
    if (!realId) throw new NotFoundException('Lot introuvable');
    // Compteur de vues — incrémenté UNIQUEMENT via l'accès public au détail du lot
    // (/lots/by/:key). Atomique (SET +1), fire-and-forget, non bloquant : ne casse
    // jamais l'affichage du lot. L'admin (findAll / findOne) n'incrémente PAS.
    this.dataSource
      .query(
        `UPDATE mazadtn.lots SET view_count = COALESCE(view_count, 0) + 1 WHERE id = $1`,
        [realId],
      )
      .catch(() => undefined);
    return this.findOne(realId);
  }

  async findOne(id: string): Promise<any> {
    const lot = await this.lotsRepository.findOne({
      where: { id } as any,
    });

    if (!lot) {
      throw new NotFoundException('Lot introuvable');
    }

    let saleTitle: string | null = null;
    let saleType: string = 'standard';
    let saleStatus: string | null = null;

    if (lot.saleId) {
      const sale = await this.salesRepository.findOne({
        where: { id: lot.saleId } as any,
      });
      saleTitle  = sale?.title  || null;
      saleType   = (sale as any)?.saleType || 'standard';
      saleStatus = sale?.status || null;
    }

    const photos = await this.lotPhotosRepository.find({
      where: { lotId: id } as any,
      order: { position: 'ASC', createdAt: 'ASC' },
    });

    const FINISHED = ['sold', 'unsold', 'closed'];
    const status = String(lot.status || '').toLowerCase();
    const isFinished = FINISHED.includes(status);

    // Calcul: lot caché du public si terminé depuis plus de 24h
    const H24 = 24 * 60 * 60 * 1000;
    const now = Date.now();
    const endsAt = lot.endsAt;
    const updatedAt = lot.updatedAt;
    const referenceDate = endsAt || updatedAt;
    const finishedSince = isFinished && referenceDate
      ? now - new Date(referenceDate).getTime()
      : 0;
    const hiddenFromPublic = isFinished && finishedSince > H24;

    // Seller stats (reviews + badge) — injected for trust display on lot detail
    const sellerStats = lot.sellerId
      ? await this.sellerReviewsService.getSellerStats(lot.sellerId)
      : null;

    return {
      ...lot,
      saleTitle,
      saleType,
      saleStatus,
      photos,
      isFinished,
      hiddenFromPublic,
      finishedAt: isFinished ? (endsAt || updatedAt || null) : null,
      sellerStats,
    };
  }

  /**
   * VERROU VENTE→LOTS (règle métier 2026-07-17) — refuse toute mutation de lot dès que la vente
   * parente est en révision juridique (contenu gelé) ou publiée/clôturée (verrou total).
   * Les lots n'ont AUCUNE dérogation « dates » : le gel est total.
   * N'affecte pas le cron de clôture (SQL brut, ne traverse pas ce service).
   */
  private assertSaleMutableForLots(saleStatus: any, action: string): void {
    if (!isLotMutationLocked(saleStatus)) return;
    throw new BadRequestException(
      isSaleContentFrozen(saleStatus)
        ? `Impossible de ${action} ce lot : la vente est en révision juridique — son contenu et ses lots sont verrouillés (seules les dates de début/fin restent modifiables).`
        : `Impossible de ${action} ce lot : la vente (statut '${String(saleStatus)}') est publiée ou clôturée — son contenu est verrouillé.`,
    );
  }

  /** Charge la vente parente d'un lot et applique le verrou. */
  private async assertParentSaleMutable(saleId: any, action: string): Promise<void> {
    if (!saleId) return;
    const sale = await this.salesRepository.findOne({ where: { id: String(saleId) } as any });
    if (sale) this.assertSaleMutableForLots((sale as any).status, action);
  }

  async create(data: any, actor?: any): Promise<Lot> {
    const title = String(data?.title || '').trim();
    if (!title) {
      throw new BadRequestException('Le titre du lot est obligatoire');
    }

    const saleId = data?.saleId ? String(data.saleId).trim() : '';
    if (!saleId) {
      throw new BadRequestException('Une vente doit être sélectionnée pour ce lot');
    }

    const sale = await this.salesRepository.findOne({
      where: { id: saleId } as any,
    });

    if (!sale) {
      throw new BadRequestException('La vente sélectionnée est introuvable');
    }

    // Verrou : pas d'ajout de lot à une vente en révision juridique ou publiée.
    this.assertSaleMutableForLots((sale as any).status, 'ajouter');

    if (data?.categoryId) {
      const category = await this.categoriesRepository.findOne({
        where: { id: String(data.categoryId) } as any,
      });

      if (!category) {
        throw new BadRequestException('La catégorie sélectionnée est introuvable');
      }
    }

    const seller = await this.resolveSeller(data, actor);

    // Get sale number from sale_references for lot reference generation
    const saleRefRows = await this.dataSource.query(
      `SELECT sale_number FROM mazadtn.sale_references WHERE sale_id = $1`,
      [saleId],
    );
    const saleNumber = saleRefRows[0]?.sale_number ?? null;

    // Count existing lots in this sale to assign sequential lot number
    const lotCountRows = await this.dataSource.query(
      `SELECT COUNT(*) AS cnt FROM mazadtn.lots WHERE sale_id = $1`,
      [saleId],
    );
    const lotSeq = Number(lotCountRows[0]?.cnt ?? 0) + 1;

    // Auto-generate lot reference: Lot-{sale_number}-{lot_seq}
    const autoReference = saleNumber ? `Lot-${saleNumber}-${lotSeq}` : null;

    const lot = new Lot();
    lot.title = title;
    lot.slug = String(data?.slug || '').trim() || uniqueSlug(slugify(title));
    lot.lotNumber = data?.lotNumber ? String(data.lotNumber) : String(lotSeq);
    lot.reference = autoReference;
    lot.description = data?.description ? String(data.description) : null;
    lot.sellerId = seller.id;
    lot.sellerName = seller.displayName;
    lot.locationCity = data?.locationCity ? String(data.locationCity) : null;
    lot.locationGovernorate = data?.locationGovernorate ? String(data.locationGovernorate) : null;
    lot.startingPrice = data?.startingPrice != null ? String(data.startingPrice) : null;
    lot.currentPrice =
      data?.currentPrice != null
        ? String(data.currentPrice)
        : data?.startingPrice != null
        ? String(data.startingPrice)
        : null;
    lot.bidIncrementAmount = data?.bidIncrementAmount != null ? String(data.bidIncrementAmount) : null;
    lot.reservePrice = data?.reservePrice != null ? String(data.reservePrice) : null;
    // PHASE 7 — modèle courtier : l'acheteur ne paie AUCUNE commission MazadTN.
    // Tout nouveau lot est créé avec un buyer_fee neutralisé à 0 (l'entrée est ignorée).
    lot.buyerFeePercent = '0';
    lot.vatApplicable = !!data?.vatApplicable;
    lot.autoBiddingEnabled = !!data?.autoBiddingEnabled;
    lot.autoExtendMinutes =
      data?.autoExtendMinutes != null && data?.autoExtendMinutes !== ''
        ? Number(data.autoExtendMinutes)
        : null;
    lot.isFeatured = !!data?.isFeatured;
    // Inherit status from the parent sale — lots always mirror their sale's status
    lot.status = sale.status || 'preparation';
    lot.condition = data?.condition ? String(data.condition) : null;
    lot.startsAt = data?.startsAt ? new Date(data.startsAt) : null;
    lot.endsAt = data?.endsAt ? new Date(data.endsAt) : null;
    lot.bidCount = Number(data?.bidCount || 0);
    lot.viewCount = Number(data?.viewCount || 0);
    lot.imageUrl = data?.imageUrl ? String(data.imageUrl) : null;
    lot.categoryId = data?.categoryId ? String(data.categoryId) : null;
    lot.saleId = saleId;

    return this.lotsRepository.save(lot);
  }

  async update(id: string, data: any): Promise<Lot> {
    const lot = await this.lotsRepository.findOne({
      where: { id } as any,
    });

    if (!lot) {
      throw new NotFoundException('Lot introuvable');
    }

    // Verrou vente→lots : la vente parente prime (révision juridique / publiée).
    await this.assertParentSaleMutable((lot as any).saleId, 'modifier');

    // Règle métier : un lot n'est modifiable que TANT QU'IL N'EST PAS PUBLIÉ.
    // Une fois public/clôturé (enchères en cours ou terminées), ses détails sont
    // figés (immuabilité). Le changement de statut passe par /lots/:id/status.
    const LOT_LOCKED_STATUSES = [
      'active', 'upcoming', 'published', 'sold', 'unsold', 'closed', 'finished', 'ended',
    ];
    if (LOT_LOCKED_STATUSES.includes(String(lot.status || '').toLowerCase())) {
      throw new BadRequestException(
        `Ce lot est publié (ou clôturé) et ne peut plus être modifié. ` +
          `Les détails d'un lot ne sont modifiables que tant qu'il n'est pas publié.`,
      );
    }

    if (data?.saleId !== undefined) {
      const saleId = data?.saleId ? String(data.saleId).trim() : '';
      if (!saleId) {
        throw new BadRequestException('Une vente doit être sélectionnée pour ce lot');
      }

      const sale = await this.salesRepository.findOne({
        where: { id: saleId } as any,
      });

      if (!sale) {
        throw new BadRequestException('La vente sélectionnée est introuvable');
      }

      lot.saleId = saleId;
    }

    if (data?.categoryId !== undefined && data?.categoryId) {
      const category = await this.categoriesRepository.findOne({
        where: { id: String(data.categoryId) } as any,
      });

      if (!category) {
        throw new BadRequestException('La catégorie sélectionnée est introuvable');
      }

      lot.categoryId = String(data.categoryId);
    }

    if (data?.sellerId !== undefined || data?.seller_id !== undefined) {
      const seller = await this.resolveSeller(data);
      lot.sellerId = seller.id;
      lot.sellerName = seller.displayName;
    }

    if (data?.title !== undefined) lot.title = String(data.title || '').trim();
    if (data?.slug !== undefined) lot.slug = String(data.slug || '').trim() || slugify(lot.title);
    if (data?.lotNumber !== undefined) lot.lotNumber = data.lotNumber ? String(data.lotNumber) : null;
    if (data?.reference !== undefined) lot.reference = data.reference ? String(data.reference) : null;
    if (data?.description !== undefined) lot.description = data.description ? String(data.description) : null;
    if (data?.sellerName !== undefined && !data?.sellerId && !data?.seller_id) {
      lot.sellerName = data.sellerName ? String(data.sellerName) : null;
    }
    if (data?.locationCity !== undefined) lot.locationCity = data.locationCity ? String(data.locationCity) : null;
    if (data?.locationGovernorate !== undefined) lot.locationGovernorate = data.locationGovernorate ? String(data.locationGovernorate) : null;
    if (data?.startingPrice !== undefined) lot.startingPrice = data.startingPrice != null ? String(data.startingPrice) : null;
    if (data?.currentPrice !== undefined) lot.currentPrice = data.currentPrice != null ? String(data.currentPrice) : null;
    if (data?.bidIncrementAmount !== undefined) lot.bidIncrementAmount = data.bidIncrementAmount != null ? String(data.bidIncrementAmount) : null;
    if (data?.reservePrice !== undefined) lot.reservePrice = data.reservePrice != null ? String(data.reservePrice) : null;
    // PHASE 7 — buyer_fee neutralisé à 0 à chaque édition (jamais de frais acheteur).
    if (data?.buyerFeePercent !== undefined) lot.buyerFeePercent = '0';
    if (data?.vatApplicable !== undefined) lot.vatApplicable = !!data.vatApplicable;
    if (data?.autoBiddingEnabled !== undefined) lot.autoBiddingEnabled = !!data.autoBiddingEnabled;
    if (data?.autoExtendMinutes !== undefined) {
      lot.autoExtendMinutes =
        data.autoExtendMinutes != null && data.autoExtendMinutes !== ''
          ? Number(data.autoExtendMinutes)
          : null;
    }
    if (data?.isFeatured !== undefined) lot.isFeatured = !!data.isFeatured;
    if (data?.status !== undefined) lot.status = String(data.status || '').trim().toLowerCase();
    if (data?.condition !== undefined) lot.condition = data.condition ? String(data.condition) : null;
    if (data?.startsAt !== undefined) lot.startsAt = data.startsAt ? new Date(data.startsAt) : null;
    if (data?.endsAt !== undefined) lot.endsAt = data.endsAt ? new Date(data.endsAt) : null;
    if (data?.imageUrl !== undefined) lot.imageUrl = data.imageUrl ? String(data.imageUrl) : null;

    // Rule: sold lot cannot be re-activated
    if (data?.status !== undefined && String(data.status) === 'active') {
      const currentStatus = String(lot.status || '').toLowerCase();
      if (currentStatus === 'sold') {
        throw new BadRequestException('Ce lot a été vendu et ne peut plus être réactivé.');
      }
    }

    // Rule: lot can only be activated if the sale is active
    if (data?.status !== undefined && String(data.status).trim().toLowerCase() === 'active') {
      if (lot.saleId) {
        const saleRows = await this.dataSource.query(
          `SELECT status FROM mazadtn.sales WHERE id = $1 LIMIT 1`,
          [lot.saleId]
        );
        if (saleRows?.[0]?.status !== 'active') {
          throw new BadRequestException('Impossible d\'activer ce lot : la vente associée n\'est pas encore active.');
        }
      }
    }

    return this.lotsRepository.save(lot);
  }

  async duplicate(id: string): Promise<Lot> {
    const original = await this.lotsRepository.findOne({ where: { id } as any });
    if (!original) throw new NotFoundException('Lot introuvable');

    const saleId = original.saleId;

    // Verrou vente→lots : dupliquer = ajouter du contenu à la vente parente.
    await this.assertParentSaleMutable(saleId, 'dupliquer');

    // Numéro de vente pour la référence auto
    const saleRefRows = await this.dataSource.query(
      `SELECT sale_number FROM mazadtn.sale_references WHERE sale_id = $1`,
      [saleId],
    );
    const saleNumber = saleRefRows[0]?.sale_number ?? null;

    // Nombre de lots existants dans cette vente → séquence
    const lotCountRows = await this.dataSource.query(
      `SELECT COUNT(*) AS cnt FROM mazadtn.lots WHERE sale_id = $1`,
      [saleId],
    );
    const lotSeq = Number(lotCountRows[0]?.cnt ?? 0) + 1;
    const autoReference = saleNumber ? `Lot-${saleNumber}-${lotSeq}` : null;

    const copy = new Lot();
    copy.title = original.title;
    copy.slug = uniqueSlug(slugify(original.title));
    copy.lotNumber = String(lotSeq);
    copy.reference = autoReference;
    copy.description = original.description;
    copy.sellerId = original.sellerId;
    copy.sellerName = original.sellerName;
    copy.locationCity = original.locationCity;
    copy.locationGovernorate = original.locationGovernorate;
    copy.startingPrice = original.startingPrice;
    copy.currentPrice = original.startingPrice; // remise à zéro — même que le prix de départ
    copy.bidIncrementAmount = original.bidIncrementAmount;
    copy.reservePrice = original.reservePrice;
    // PHASE 7 — ne JAMAIS recopier un buyer_fee (même historique) dans un nouveau lot.
    copy.buyerFeePercent = '0';
    copy.vatApplicable = original.vatApplicable;
    copy.autoBiddingEnabled = original.autoBiddingEnabled;
    copy.autoExtendMinutes = original.autoExtendMinutes;
    copy.isFeatured = false;
    copy.status = 'preparation';
    copy.condition = original.condition;
    copy.startsAt = null;
    copy.endsAt = null;
    copy.bidCount = 0;
    copy.viewCount = 0;
    copy.imageUrl = original.imageUrl;
    copy.categoryId = original.categoryId;
    copy.saleId = saleId;

    return this.lotsRepository.save(copy);
  }

  async remove(id: string): Promise<{ success: boolean; id: string }> {
    const lot = await this.lotsRepository.findOne({
      where: { id } as any,
    });

    if (!lot) {
      throw new NotFoundException('Lot introuvable');
    }

    // Verrou vente→lots : supprimer un lot d'une vente en révision ou publiée est interdit.
    await this.assertParentSaleMutable((lot as any).saleId, 'supprimer');

    await this.lotsRepository.remove(lot);
    return { success: true, id };
  }
}