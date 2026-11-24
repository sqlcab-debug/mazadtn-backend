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
import { EventEmitter2 } from '@nestjs/event-emitter';
import { emitGrowth } from '../../common/growth-events';
import { GrowthEventType } from '../growth-foundations/growth.constants';
import { supervisorSaleIds } from '../../common/supervisor-scope.util';
import {
  ContentTranslationHistoryService,
  normalizeTranslationValue,
  TranslationSource,
  TranslationActor,
} from '../content-translation/content-translation-history.service';

/** Variantes multilingues max. (texte libre) — garde-fou longueur côté lot. */
const LOT_TITLE_MAX = 250;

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
    // Phase 0.5 — bus Growth neutre (fire-and-forget) pour le signal lot.viewed.
    private readonly eventEmitter: EventEmitter2,
    private readonly translationHistory: ContentTranslationHistoryService,
  ) {}

  /** Lit les 4 variantes multilingues d'un lot sous forme de TranslationSource. */
  private lotTranslations(lot: Partial<Lot>): TranslationSource {
    return {
      titleAr: (lot as any).titleAr ?? null,
      titleEn: (lot as any).titleEn ?? null,
      descriptionAr: (lot as any).descriptionAr ?? null,
      descriptionEn: (lot as any).descriptionEn ?? null,
    };
  }

  /**
   * PHASE 8B-2 — mappe les variantes multilingues depuis le payload (facultatives,
   * normalisées `''`→null) et valide la longueur du titre. N'écrase une variante
   * que si la clé est fournie (compat payloads anciens). Pour `create`, toutes les
   * clés sont considérées fournies.
   */
  private applyLotTranslations(lot: Lot, data: any, treatAllProvided = false): void {
    const set = (k: 'titleAr' | 'titleEn' | 'descriptionAr' | 'descriptionEn', max?: number) => {
      if (!treatAllProvided && data?.[k] === undefined) return;
      const v = normalizeTranslationValue(data?.[k]);
      if (max && v && v.length > max) {
        throw new BadRequestException(
          `Le champ '${k}' dépasse la longueur maximale (${max} caractères).`,
        );
      }
      (lot as any)[k] = v;
    };
    set('titleAr', LOT_TITLE_MAX);
    set('titleEn', LOT_TITLE_MAX);
    set('descriptionAr');
    set('descriptionEn');
  }

  /**
   * PHASE 8B-2 — sauvegarde ATOMIQUE d'un lot + historisation des traductions
   * RÉELLEMENT modifiées. Si une variante a changé, l'écriture de l'entité, de
   * l'historique et du miroir `activity_logs` se fait dans UNE transaction :
   * tout échec d'historisation annule la modification. Si aucune traduction n'a
   * changé, on conserve le `save` simple (zéro changement de comportement).
   */
  private async saveLotWithTranslationAudit(
    lot: Lot,
    before: TranslationSource,
    actor?: TranslationActor | null,
  ): Promise<Lot> {
    const after = this.lotTranslations(lot);
    const willHaveId = lot.id;
    // On diffère le calcul d'entityId (inconnu avant save en création).
    const baseEntries = this.translationHistory.diffEntries(
      'lot',
      willHaveId || '00000000-0000-0000-0000-000000000000',
      before,
      after,
      actor,
      lot.status,
    );
    if (!baseEntries.length) {
      return this.lotsRepository.save(lot);
    }
    return this.dataSource.transaction(async (m) => {
      const saved = await m.save(lot);
      await this.translationHistory.recordMany(
        m,
        baseEntries.map((e) => ({ ...e, entityId: saved.id })),
      );
      return saved;
    });
  }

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

  async findAll(saleId?: string, status?: string): Promise<any[]> {
    const rawLots = saleId
      ? await this.lotsRepository.find({
          where: { saleId } as any,
          order: { createdAt: 'DESC' },
        })
      : await this.lotsRepository.find({
          order: { createdAt: 'DESC' },
        });

    // Sécurité/cohérence : l'entité Lot ne mappe PAS `deleted_at`, donc le repo
    // renvoie AUSSI les lots SOFT-DELETED. Le resolver détail (findByIdOrSlug,
    // `deleted_at IS NULL`) et le catalogue (findActive) les excluent déjà ; cette
    // liste — publique via GET /lots(?saleId=) — doit faire de même, sinon un lot
    // supprimé reste exposé alors que sa page détail renvoie 404. Incident
    // 2026-11-18 (slug « chaise-de-bureau-5bqnq », statut `cancelled`). On récupère
    // les IDs supprimés en SQL pour les exclure à la source (tous les appelants).
    const deletedRows = await this.dataSource
      .query(`SELECT id::text AS id FROM mazadtn.lots WHERE deleted_at IS NOT NULL`)
      .catch(() => []);
    const deletedLotIds = new Set(
      (deletedRows || []).map((r: any) => String(r.id)),
    );

    // Filtre de statut OPTIONNEL (ex. `?status=active`) : liste séparée par des
    // virgules, comparaison insensible à la casse. Sans ce paramètre, tous les
    // statuts sont renvoyés (hors supprimés) → les vues internes (huissier /
    // superviseur / admin) conservent leur comportement. Avec `status=active`, un
    // lot `cancelled` est donc exclu (il ne correspond pas au filtre).
    const statusFilter = new Set(
      String(status || '')
        .split(',')
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean),
    );

    const lots = rawLots.filter((lot: any) => {
      if (deletedLotIds.has(String(lot.id))) return false;
      if (
        statusFilter.size &&
        !statusFilter.has(String(lot.status || '').toLowerCase())
      ) {
        return false;
      }
      return true;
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

  async findActive(soldWindowDays = 90): Promise<any[]> {
    const lots = await this.findAll();
    const VISIBLE = ['active', 'published', 'upcoming'];
    const FINISHED = ['sold', 'unsold', 'closed'];
    const now = Date.now();
    const H24 = 24 * 60 * 60 * 1000;

    // Exigence métier (2026-08-05) : un lot VENDU reste affiché au catalogue
    // pendant 3 mois après la fin de la vente, avec son prix adjugé — même si
    // la vente est passée en statut 'closed'.
    // 2026-11-04 : la fenêtre est désormais PARAMÉTRABLE (soldWindowDays). Défaut 90j
    // (catalogue / accueil inchangés) ; la page « Résultat des ventes » appelle avec
    // 365j (archive 1 an) via findResults()/GET /lots/results.
    const THREE_MONTHS = Math.max(1, soldWindowDays) * H24;

    // Lots de TEST / DÉMO / PILOTE → JAMAIS sur le site public. On exclut les
    // lots des vendeurs de test (mêmes motifs que /sellers/public) et les lots
    // au nommage de test (LOT-TEST-*, LOT-PILOTE-*).
    const testSellerRows = await this.dataSource
      .query(
        `SELECT id::text AS id FROM mazadtn.sellers
          WHERE COALESCE(company_name,'') ~* '(test|demo|pilot|sample|huissier|f0\\.)'`,
      )
      .catch(() => []);
    const testSellerIds = new Set(
      (testSellerRows || []).map((r: any) => String(r.id)),
    );

    // Lots SOFT-DELETED : l'entité Lot ne mappe PAS deleted_at → le repo (findAll)
    // les renvoie quand même et l'objet ne porte pas le champ. On récupère donc les
    // IDs supprimés en SQL pour les exclure du public (sinon lien mort → 404).
    const deletedRows = await this.dataSource
      .query(`SELECT id::text AS id FROM mazadtn.lots WHERE deleted_at IS NOT NULL`)
      .catch(() => []);
    const deletedLotIds = new Set(
      (deletedRows || []).map((r: any) => String(r.id)),
    );
    const TEST_LOT_RE = /(lot-test|lot-pilote|pilot-seller|test seller)/i;
    const isTestLot = (l: any) =>
      testSellerIds.has(String(l.sellerId)) ||
      TEST_LOT_RE.test(
        `${l.title || ''} ${l.lotNumber || ''} ${l.reference || ''} ${l.sellerName || ''}`,
      );

    // Catégories (id → nom FR + parent) — pour la règle « VÉHICULES INVENDUS visibles ».
    const VEHICLES_CAT_ID = 'eb1ccac9-c8b7-4196-b96b-1764121b552a'; // parent « Véhicules »
    const catRows = await this.dataSource
      .query(`SELECT id::text AS id, name_fr, parent_id::text AS parent_id FROM mazadtn.categories`)
      .catch(() => []);
    const catNameById = new Map<string, string>();
    const catParentById = new Map<string, string>();
    for (const r of catRows || []) {
      catNameById.set(String(r.id), String(r.name_fr || ''));
      catParentById.set(String(r.id), String(r.parent_id || ''));
    }
    // Un lot « véhicule » = catégorie « Véhicules » OU l'une de ses sous-catégories
    // (Motos & Scooters, Voitures particulières, Utilitaires, Remorques, Engins…).
    // Ciblage par PARENT → robuste au mauvais classement (ex. la moto « XADV 750 »
    // rangée par erreur en « Voitures particulières »).
    const isVehicleLot = (l: any) => {
      const cid = String(l.categoryId || '');
      return cid === VEHICLES_CAT_ID || catParentById.get(cid) === VEHICLES_CAT_ID;
    };

    const visibleLots = lots.filter((lot: any) => {
      // Un lot SOFT-DELETED (deleted_at) ne doit JAMAIS être exposé publiquement :
      // il resterait cliquable au catalogue/résultats mais /lots/by/:key le refuse
      // (404 → « Mise à jour en cours »). findAll (repo) ne le filtre pas → on l'exclut ici.
      if (deletedLotIds.has(String(lot.id))) return false;
      if (isTestLot(lot)) return false;
      const saleStatus = String(lot.saleStatus || '').toLowerCase();
      const status = String(lot.status || '').toLowerCase();
      const endsAt = lot.endsAt || lot.ends_at;
      const updatedAt = lot.updatedAt || lot.updated_at;
      const referenceDate = endsAt || updatedAt;

      // ── Vente ANNULÉE → cacher tous ses lots (toujours) ──
      if (saleStatus === 'cancelled') return false;

      // ── Lot VENDU → visible 3 mois après la fin, même si la vente est 'closed' ──
      if (status === 'sold') {
        if (!referenceDate) return false;
        return (now - new Date(referenceDate).getTime()) < THREE_MONTHS;
      }

      // ── Lot VÉHICULE INVENDU → visible 3 mois (exigence 2026-08-11 : les véhicules
      // invendus — motos, scooters, voitures… — restent visibles aux résultats/à
      // l'accueil/au catalogue, comme les vendus). Exception à la règle 'closed'.
      if (status === 'unsold' && isVehicleLot(lot)) {
        if (!referenceDate) return false;
        return (now - new Date(referenceDate).getTime()) < THREE_MONTHS;
      }

      // À partir d'ici : lot NON vendu. Une vente terminée ('closed') cache ses
      // lots non vendus (comportement d'origine, Règle 1).
      if (saleStatus === 'closed') return false;

      // ── Lots actifs / publiés / à venir → visibles ──
      if (VISIBLE.includes(status)) return true;

      // ── Autres lots terminés (unsold/closed) → visibles 24h après la fin ──
      if (FINISHED.includes(status)) {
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
      categoryName: catNameById.get(String(lot.categoryId)) || null,
      isVehicle: isVehicleLot(lot),
      sellerStats: statsMap.get(lot.sellerId) || null,
    }));
  }

  /**
   * Page « Résultat des ventes » — mêmes règles que findActive mais les lots VENDUS
   * (et véhicules invendus) restent visibles 1 AN (365 j) au lieu de 90 j : la page
   * sert d'archive/historique des ventes. Catalogue & accueil restent à 90 j.
   * (2026-11-04)
   */
  async findResults(): Promise<any[]> {
    return this.findActive(365);
  }

  /** Lots dont les enchères sont terminées (sold / unsold / closed) — admin uniquement */
  async findFinished(): Promise<any[]> {
    const FINISHED = ['sold', 'unsold', 'closed'];
    const all = await this.findAll();

    // Exclure les VENDEURS/LOTS de TEST (même règle que findActive/catalogue) et les
    // lots soft-deleted → n'apparaissent pas dans « Enchères terminées » ni dans la
    // compta (totaux calculés côté front à partir de cette liste). Élargi à display_name.
    const testSellerRows = await this.dataSource
      .query(
        `SELECT id::text AS id FROM mazadtn.sellers
          WHERE COALESCE(company_name,'') ~* '(test|demo|pilot|sample|huissier|f0\\.)'
             OR COALESCE(display_name,'') ~* '(test|demo|pilot|sample|huissier|f0\\.)'`,
      )
      .catch(() => []);
    const testSellerIds = new Set((testSellerRows || []).map((r: any) => String(r.id)));
    const deletedRows = await this.dataSource
      .query(`SELECT id::text AS id FROM mazadtn.lots WHERE deleted_at IS NOT NULL`)
      .catch(() => []);
    const deletedLotIds = new Set((deletedRows || []).map((r: any) => String(r.id)));
    const TEST_LOT_RE = /(lot-test|lot-pilote|pilot-seller|test seller)/i;

    const finished = all.filter((lot: any) => {
      if (deletedLotIds.has(String(lot.id))) return false;
      if (testSellerIds.has(String(lot.sellerId))) return false;
      if (
        TEST_LOT_RE.test(
          `${lot.title || ''} ${lot.lotNumber || ''} ${lot.reference || ''} ${lot.sellerName || ''}`,
        )
      )
        return false;
      return FINISHED.includes(String(lot.status || '').toLowerCase());
    });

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
   * ADMIN — Adjudications des lots VENDUS (pour « Enchères terminées » → onglets
   * « Lots vendus par vendeur » et « Adjudicataires par lot »).
   *
   * Source de vérité :
   *  - vendeur / statut vendu / prix final / date de clôture : table `lots`
   *    (seller_id→sellers, status='sold', current_price, ends_at) ;
   *  - adjudicataire (gagnant) + prix d'adjudication : table `payments`
   *    (winner_user_id, winner_name, adjudication_price) ;
   *  - prénom/nom du gagnant : `users` (via winner_user_id), repli = découpe de winner_name.
   *
   * Ensemble canonique = lots `status='sold'` dont le paiement LE PLUS RÉCENT n'est
   * PAS annulé. Règle métier (vérifiée dans le code) : 1 paiement/lot ; la
   * réattribution n'est pas modélisée (aucun 2e paiement, aucune mise à jour de
   * gagnant) ; un DÉFAUT annule le paiement ET repasse le lot en 'unsold'
   * (processDefaultedPayments) ⇒ il sort déjà par le filtre status='sold'.
   * Défense supplémentaire : on prend le dernier paiement (déterministe à date
   * égale via `id`) et on exclut s'il est 'cancelled' — on ne RESSUSCITE jamais un
   * ancien gagnant (ex. réattribution annulée alors qu'un paiement antérieur reste
   * non annulé). Un lot n'apparaît qu'UNE fois ⇒ totaux concordants entre onglets.
   * Vendeurs/lots de TEST et lots soft-deleted exclus (même règle que findFinished).
   * PII acheteur limitée au strict nécessaire (prénom/nom/ id gagnant) — route admin only.
   */
  async findSoldAdjudications(
    opts: {
      mode?: string;
      page?: number | string;
      pageSize?: number | string;
      search?: string;
      sellerId?: string;
      winner?: string;
    } = {},
  ): Promise<any> {
    const mode = opts.mode === 'by-seller' ? 'by-seller' : 'by-lot';
    const page = Math.max(1, parseInt(String(opts.page ?? '1'), 10) || 1);
    const pageSize = Math.min(
      200,
      Math.max(1, parseInt(String(opts.pageSize ?? '20'), 10) || 20),
    );
    const search = String(opts.search || '').trim().toLowerCase();
    const sellerId = String(opts.sellerId || '').trim();
    const winnerQ = String(opts.winner || '').trim().toLowerCase();

    const rows: any[] = await this.dataSource
      .query(`
        WITH latest_pay AS (
          -- Paiement LE PLUS RÉCENT du lot (règle métier : 1 paiement/lot ; la
          -- réattribution n'est pas modélisée en plateforme, et un défaut annule le
          -- paiement ET repasse le lot en 'unsold'). On prend le dernier paiement
          -- (déterministe à date égale via id), et on EXCLUT ensuite si ce dernier
          -- est 'cancelled' — on ne « ressuscite » JAMAIS un ancien gagnant.
          SELECT DISTINCT ON (p.lot_id)
                 p.lot_id, p.winner_user_id, p.winner_name, p.adjudication_price, p.status
          FROM mazadtn.payments p
          ORDER BY p.lot_id, p.created_at DESC NULLS LAST, p.id DESC
        )
        SELECT l.id::text                                   AS "lotId",
               l.reference                                  AS "reference",
               l.lot_number                                 AS "lotNumber",
               l.title                                      AS "title",
               l.sale_id::text                              AS "saleId",
               s.title                                      AS "saleTitle",
               l.seller_id::text                            AS "sellerId",
               COALESCE(se.display_name, se.company_name, se.email, l.seller_name, 'Vendeur inconnu') AS "sellerName",
               fp.winner_user_id::text                      AS "winnerUserId",
               u.first_name                                 AS "winnerFirstName",
               u.last_name                                  AS "winnerLastName",
               fp.winner_name                               AS "winnerName",
               COALESCE(fp.adjudication_price, l.current_price, 0)::float8 AS "adjudicationPrice",
               l.ends_at                                    AS "closedAt"
        FROM mazadtn.lots l
        JOIN latest_pay fp ON fp.lot_id = l.id::text
        LEFT JOIN mazadtn.sales   s  ON s.id  = l.sale_id
        LEFT JOIN mazadtn.sellers se ON se.id = l.seller_id
        LEFT JOIN mazadtn.users   u  ON u.id::text = fp.winner_user_id
        WHERE l.deleted_at IS NULL
          AND lower(COALESCE(l.status, '')) = 'sold'
          AND lower(COALESCE(fp.status, '')) <> 'cancelled'
          AND NOT (COALESCE(se.company_name, '') ~* '(test|demo|pilot|sample|huissier|f0\\.)'
                OR COALESCE(se.display_name, '') ~* '(test|demo|pilot|sample|huissier|f0\\.)')
          AND NOT (COALESCE(l.title, '') || ' ' || COALESCE(l.lot_number, '') || ' ' ||
                   COALESCE(l.reference, '') || ' ' || COALESCE(l.seller_name, '')
                   ~* '(lot-test|lot-pilote|pilot-seller|test seller)')
        ORDER BY l.ends_at DESC NULLS LAST
      `)
      .catch(() => []);

    // Repli prénom/nom depuis winner_name si l'utilisateur n'est plus lié.
    const splitName = (full: string) => {
      const t = String(full || '').trim();
      if (!t) return { first: '', last: '' };
      const parts = t.split(/\s+/);
      if (parts.length === 1) return { first: parts[0], last: '' };
      return { first: parts[0], last: parts.slice(1).join(' ') };
    };
    const items = rows.map((r) => {
      let first = r.winnerFirstName || '';
      let last = r.winnerLastName || '';
      if (!first && !last && r.winnerName) {
        const s = splitName(r.winnerName);
        first = s.first;
        last = s.last;
      }
      return {
        lotId: r.lotId,
        reference: r.reference || r.lotNumber || null,
        lotNumber: r.lotNumber || null,
        title: r.title || '',
        saleId: r.saleId || null,
        saleTitle: r.saleTitle || null,
        sellerId: r.sellerId || null,
        sellerName: r.sellerName || 'Vendeur inconnu',
        winnerUserId: r.winnerUserId || null,
        winnerFirstName: first || '',
        winnerLastName: last || '',
        winnerName:
          r.winnerName || `${first} ${last}`.trim() || '—',
        adjudicationPrice: Number(r.adjudicationPrice || 0),
        closedAt: r.closedAt || null,
      };
    });

    // Filtres (appliqués AVANT pagination → totaux sur résultats filtrés).
    let filtered = items;
    if (search) {
      filtered = filtered.filter((it) =>
        [it.reference, it.lotNumber, it.title, it.saleTitle]
          .some((v) => String(v || '').toLowerCase().includes(search)),
      );
    }
    if (sellerId) {
      filtered = filtered.filter((it) => String(it.sellerId) === sellerId);
    }
    if (winnerQ) {
      filtered = filtered.filter((it) =>
        [it.winnerFirstName, it.winnerLastName, it.winnerName]
          .some((v) => String(v || '').toLowerCase().includes(winnerQ)),
      );
    }

    if (mode === 'by-seller') {
      const map = new Map<string, any>();
      for (const it of filtered) {
        const key = it.sellerId || `name:${it.sellerName}`;
        if (!map.has(key))
          map.set(key, {
            sellerId: it.sellerId,
            sellerName: it.sellerName,
            soldCount: 0,
            totalAmount: 0,
          });
        const g = map.get(key);
        g.soldCount += 1;
        g.totalAmount += Number(it.adjudicationPrice || 0);
      }
      const sellers = [...map.values()].sort(
        (a, b) => b.soldCount - a.soldCount || b.totalAmount - a.totalAmount,
      );
      return {
        mode,
        items: sellers,
        totals: {
          sellers: sellers.length,
          lots: filtered.length,
          amount: filtered.reduce((s, it) => s + Number(it.adjudicationPrice || 0), 0),
        },
      };
    }

    // mode by-lot : pagination + totaux sur l'ensemble filtré.
    const total = filtered.length;
    const totalAmount = filtered.reduce(
      (s, it) => s + Number(it.adjudicationPrice || 0),
      0,
    );
    const start = (page - 1) * pageSize;
    const paged = filtered.slice(start, start + pageSize);
    return {
      mode,
      items: paged,
      total,
      filtered: total,
      page,
      pageSize,
      totals: { lots: total, amount: totalAmount },
    };
  }

  /**
   * Résout un lot par UUID OU slug (pour les URLs SEO /lot/<slug>).
   * `id::text = $1` évite l'erreur de cast uuid quand $1 est un slug.
   */
  async findByIdOrSlug(key: string, viewerKey?: string | null): Promise<any> {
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
    // Compteur de vues DISTINCTES — on ne compte qu'UNE fois par visiteur
    // (`viewer_key` = utilisateur connecté ou empreinte IP). Dédup atomique via
    // `lot_views` (ON CONFLICT DO NOTHING) : l'incrément n'a lieu QUE si le visiteur
    // n'avait pas encore vu ce lot → un simple rafraîchissement n'ajoute plus rien.
    // Fire-and-forget, non bloquant. L'admin (findAll/findOne) n'incrémente jamais.
    if (viewerKey) {
      const vk = String(viewerKey).slice(0, 80);
      this.dataSource
        .query(
          `WITH ins AS (
             INSERT INTO mazadtn.lot_views (lot_id, viewer_key)
             VALUES ($1, $2)
             ON CONFLICT (lot_id, viewer_key) DO NOTHING
             RETURNING 1
           ),
           upd AS (
             UPDATE mazadtn.lots
                SET view_count = COALESCE(view_count, 0) + (SELECT COUNT(*) FROM ins)
              WHERE id = $1 AND (SELECT COUNT(*) FROM ins) > 0
              RETURNING 1
           )
           SELECT (SELECT COUNT(*) FROM ins)::int AS inserted`,
          [realId, vk],
        )
        .then((r: any) => {
          // Signal Growth lot.viewed UNIQUEMENT pour une vue DISTINCTE d'un
          // utilisateur connecté (viewer_key = 'u:<uid>'). Dédup = lot_views.
          const inserted = Number(r?.[0]?.inserted || 0);
          if (inserted > 0 && vk.startsWith('u:')) {
            emitGrowth(
              this.eventEmitter,
              GrowthEventType.LOT_VIEWED,
              { lotId: realId },
              vk.slice(2),
            );
          }
        })
        .catch(() => undefined);
    }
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

    // NB : l'e-mail du vendeur n'est PLUS exposé publiquement sur le lot (risque
    // vie privée / spam sur l'adresse perso). Les questions des internautes passent
    // par le formulaire Q&R (`POST /lots/:id/question`) qui les route vers le
    // SUPERVISEUR de la vente. Les coordonnées vendeur restent envoyées à l'acheteur
    // gagnant dans l'e-mail du code de retrait (post-paiement, via getSellerContact).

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
   * E-mail(s) du/des SUPERVISEUR(s) rattaché(s) à la vente d'un lot — destinataire des
   * questions des internautes (`POST /lots/:id/question`). Chemin : lot.seller_id →
   * supervisor_sellers → users. On ajoute aussi le créateur de la vente s'il est superviseur.
   * Best-effort : retourne [] si aucun (l'appelant retombe alors sur contact@).
   */
  async getSupervisorEmailsForLot(lotId: string): Promise<string[]> {
    if (!lotId) return [];
    try {
      const rows = await this.dataSource.query(
        `SELECT DISTINCT su.email AS email
           FROM mazadtn.lots l
           JOIN mazadtn.supervisor_sellers ss ON ss.seller_id = l.seller_id
           JOIN mazadtn.users su ON su.id = ss.supervisor_user_id
          WHERE l.id = $1 AND su.email IS NOT NULL AND TRIM(su.email) <> ''
          UNION
         SELECT DISTINCT cu.email AS email
           FROM mazadtn.lots l
           JOIN mazadtn.sales s ON s.id = l.sale_id
           JOIN mazadtn.users cu ON cu.id = s.created_by
          WHERE l.id = $1 AND LOWER(cu.role) = 'supervisor'
            AND cu.email IS NOT NULL AND TRIM(cu.email) <> ''`,
        [lotId],
      );
      return (rows || []).map((r: any) => String(r.email)).filter(Boolean);
    } catch {
      return [];
    }
  }

  /* ─────────────── Q&R lot : journalisation (table lot_questions) ─────────────── */

  // ⚠️ Table `lot_questions` = schéma LEGACY (base44) : les colonnes sont
  // question_text / answer_text / buyer_name / buyer_email. On les ALIAS vers les
  // noms attendus par l'API/front (question / answer / asker_name / asker_email).
  private static readonly LOTQ_SELECT = `
        id, lot_id, lot_title, lot_reference,
        question_text AS question,
        buyer_name    AS asker_name,
        buyer_email   AS asker_email,
        recipients, email_sent, status,
        answer_text   AS answer,
        answered_by, answered_by_name, answered_at,
        answer_emailed, created_at, updated_at`;

  /** Persiste une question visiteur. Best-effort (ne casse jamais l'appelant). */
  async logQuestion(input: {
    lotId?: string | null;
    lotTitle?: string | null;
    lotReference?: string | null;
    question: string;
    askerName?: string | null;
    askerEmail?: string | null;
    recipients?: string[];
    emailSent?: boolean;
  }): Promise<string | null> {
    try {
      const rows = await this.dataSource.query(
        `INSERT INTO mazadtn.lot_questions
           (lot_id, lot_title, lot_reference, question_text, buyer_name, buyer_email, recipients, email_sent, status)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'open')
         RETURNING id`,
        [
          input.lotId || null,
          input.lotTitle || null,
          input.lotReference || null,
          input.question,
          input.askerName || null,
          input.askerEmail || null,
          (input.recipients || []).join(', ') || null,
          !!input.emailSent,
        ],
      );
      return rows?.[0]?.id || null;
    } catch {
      return null;
    }
  }

  /** Liste des questions (admin). Filtre optionnel par statut. */
  async listQuestions(status?: string): Promise<any[]> {
    const st = String(status || '').toLowerCase();
    const valid = ['open', 'answered', 'closed'].includes(st);
    const where = valid ? 'WHERE status = $1' : '';
    const params = valid ? [st] : [];
    return this.dataSource
      .query(
        `SELECT ${LotsService.LOTQ_SELECT}
           FROM mazadtn.lot_questions
           ${where}
          ORDER BY (status = 'open') DESC, created_at DESC
          LIMIT 500`,
        params,
      )
      .catch(() => []);
  }

  /**
   * Questions RÉPONDUES d'un lot, pour affichage PUBLIC sous le lot (zone Q&R).
   * Aucune donnée personnelle (ni nom ni e-mail du demandeur) : question + réponse.
   */
  async listAnsweredQuestionsForLot(lotId: string): Promise<any[]> {
    if (!lotId) return [];
    return this.dataSource
      .query(
        `SELECT id,
                question_text AS question,
                answer_text   AS answer,
                answered_at,
                created_at
           FROM mazadtn.lot_questions
          WHERE lot_id = $1
            AND status = 'answered'
            AND answer_text IS NOT NULL AND TRIM(answer_text) <> ''
          ORDER BY answered_at DESC NULLS LAST, created_at DESC
          LIMIT 50`,
        [lotId],
      )
      .catch(() => []);
  }

  /** Compte des questions ouvertes (badge admin). */
  async countOpenQuestions(): Promise<number> {
    try {
      const rows = await this.dataSource.query(
        `SELECT COUNT(*)::int AS n FROM mazadtn.lot_questions WHERE status = 'open'`,
      );
      return rows?.[0]?.n || 0;
    } catch {
      return 0;
    }
  }

  /** Liste scoping SUPERVISEUR : questions des lots appartenant à ses ventes. */
  async listQuestionsBySales(status: string | undefined, saleIds: string[]): Promise<any[]> {
    if (!saleIds || saleIds.length === 0) return [];
    const st = String(status || '').toLowerCase();
    const valid = ['open', 'answered', 'closed'].includes(st);
    const params: any[] = [saleIds];
    let where = `WHERE lot_id IN (SELECT id FROM mazadtn.lots WHERE sale_id = ANY($1::uuid[]))`;
    if (valid) { params.push(st); where += ` AND status = $2`; }
    return this.dataSource
      .query(
        `SELECT ${LotsService.LOTQ_SELECT}
           FROM mazadtn.lot_questions
           ${where}
          ORDER BY (status = 'open') DESC, created_at DESC
          LIMIT 500`,
        params,
      )
      .catch(() => []);
  }

  async countOpenQuestionsBySales(saleIds: string[]): Promise<number> {
    if (!saleIds || saleIds.length === 0) return 0;
    try {
      const rows = await this.dataSource.query(
        `SELECT COUNT(*)::int AS n FROM mazadtn.lot_questions
          WHERE status = 'open'
            AND lot_id IN (SELECT id FROM mazadtn.lots WHERE sale_id = ANY($1::uuid[]))`,
        [saleIds],
      );
      return rows?.[0]?.n || 0;
    } catch {
      return 0;
    }
  }

  /**
   * Liste + compteur selon le rôle : admin → tout ; superviseur → périmètre
   * (ses ventes uniquement, source unique `supervisorSaleIds`).
   */
  async listQuestionsForViewer(user: any, status?: string): Promise<{ items: any[]; openCount: number }> {
    const role = String(user?.role || '').toLowerCase();
    const isAdmin = ['admin', 'super_admin', 'superadmin', 'administrator'].includes(role);
    if (isAdmin) {
      const [items, openCount] = await Promise.all([
        this.listQuestions(status),
        this.countOpenQuestions(),
      ]);
      return { items, openCount };
    }
    const saleIds = await supervisorSaleIds(this.dataSource, user?.id || user?.sub);
    if (!saleIds.length) return { items: [], openCount: 0 };
    const [items, openCount] = await Promise.all([
      this.listQuestionsBySales(status, saleIds),
      this.countOpenQuestionsBySales(saleIds),
    ]);
    return { items, openCount };
  }

  async getQuestion(qid: string): Promise<any | null> {
    try {
      const rows = await this.dataSource.query(
        `SELECT ${LotsService.LOTQ_SELECT} FROM mazadtn.lot_questions WHERE id = $1 LIMIT 1`,
        [qid],
      );
      return rows?.[0] || null;
    } catch {
      return null;
    }
  }

  /** Enregistre la réponse d'un opérateur + passe la question en « answered ». */
  async answerQuestion(
    qid: string,
    input: { answer: string; answeredById?: string | null; answeredByName?: string | null; answerEmailed?: boolean },
  ): Promise<any | null> {
    const rows = await this.dataSource.query(
      `UPDATE mazadtn.lot_questions
          SET answer_text = $2,
              answered_by = $3,
              answered_by_name = $4,
              answered_at = NOW(),
              answer_emailed = $5,
              status = 'answered',
              updated_at = NOW()
        WHERE id = $1
      RETURNING ${LotsService.LOTQ_SELECT}`,
      [qid, input.answer, input.answeredById || null, input.answeredByName || null, !!input.answerEmailed],
    );
    return rows?.[0] || null;
  }

  /** Change le statut d'une question (open | answered | closed). */
  async setQuestionStatus(qid: string, status: string): Promise<any | null> {
    const rows = await this.dataSource.query(
      `UPDATE mazadtn.lot_questions
          SET status = $2, updated_at = NOW()
        WHERE id = $1
      RETURNING ${LotsService.LOTQ_SELECT}`,
      [qid, status],
    );
    return rows?.[0] || null;
  }

  /**
   * Coordonnées d'un vendeur (par sellers.id) : e-mail du compte + téléphone +
   * adresse postale. Jointure sellers → users (s.user_id). Best-effort : ne casse
   * jamais l'appelant. Utilisé pour l'affichage lot + l'e-mail de code de retrait.
   */
  async getSellerContact(sellerId?: string | null): Promise<{
    email: string | null;
    phone: string | null;
    address: string | null;
    name: string | null;
  } | null> {
    if (!sellerId) return null;
    try {
      const rows = await this.dataSource.query(
        `SELECT u.email AS email,
                COALESCE(NULLIF(TRIM(u.phone_mobile), ''), NULLIF(TRIM(u.phone), '')) AS phone,
                COALESCE(NULLIF(TRIM(s.address), ''), NULLIF(TRIM(u.postal_address), '')) AS address,
                COALESCE(NULLIF(TRIM(s.company_name), ''), NULLIF(TRIM(s.display_name), ''),
                         NULLIF(TRIM(CONCAT_WS(' ', u.first_name, u.last_name)), ''), u.email) AS name
           FROM mazadtn.sellers s
           LEFT JOIN mazadtn.users u ON u.id = s.user_id
          WHERE s.id = $1
          LIMIT 1`,
        [sellerId],
      );
      const r = rows?.[0];
      if (!r) return null;
      return {
        email: r.email || null,
        phone: r.phone || null,
        address: r.address || null,
        name: r.name || null,
      };
    } catch {
      return null;
    }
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

    // PHASE 8B-2 — variantes multilingues facultatives (toutes clés « fournies »
    // en création) + historisation atomique des valeurs initiales non vides.
    this.applyLotTranslations(lot, data, true);
    return this.saveLotWithTranslationAudit(
      lot,
      { titleAr: null, titleEn: null, descriptionAr: null, descriptionEn: null },
      actor,
    );
  }

  async update(id: string, data: any, actor?: any): Promise<Lot> {
    const lot = await this.lotsRepository.findOne({
      where: { id } as any,
    });

    if (!lot) {
      throw new NotFoundException('Lot introuvable');
    }

    // PHASE 8B-2 — état AVANT des variantes (pour l'historisation du diff réel).
    const translationsBefore = this.lotTranslations(lot);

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

    // PHASE 8B-2 — variantes multilingues (seulement si fournies) + save atomique
    // avec historisation du diff réel (rollback si l'historisation échoue).
    this.applyLotTranslations(lot, data, false);
    return this.saveLotWithTranslationAudit(lot, translationsBefore, actor);
  }

  async duplicate(id: string, actor?: TranslationActor | null): Promise<Lot> {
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

    // PHASE 8B-2 — recopier les variantes multilingues (présentationnelles) et
    // historiser les valeurs initiales non vides du nouveau lot (old=null→new).
    copy.titleAr = original.titleAr ?? null;
    copy.titleEn = original.titleEn ?? null;
    copy.descriptionAr = original.descriptionAr ?? null;
    copy.descriptionEn = original.descriptionEn ?? null;
    return this.saveLotWithTranslationAudit(
      copy,
      { titleAr: null, titleEn: null, descriptionAr: null, descriptionEn: null },
      actor ?? null, // A3 (8B-3.5) : auteur réel de la duplication (NULL si cron/système)
    );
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