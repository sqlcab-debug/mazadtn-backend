import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, EntityManager } from 'typeorm';
import {
  FinancialSettlement,
  SaleType,
  BailiffCommissionType,
} from './entities/financial-settlement.entity';
import { SaleFinancialTerms } from './entities/sale-financial-terms.entity';
import { FinancialSettlementAudit } from './entities/financial-settlement-audit.entity';
import { LotFinancialSnapshot } from './entities/lot-financial-snapshot.entity';
import { FinancialSettlementConfigService } from './financial-settlement-config.service';
import type { CommissionEngineSource, CommissionRuleSource } from './commission-decision';

/**
 * PALIER 3.0.3 — Décision de commission RÉSOLUE à la publication, à FIGER par lot.
 * Produite par le résolveur V2 (par l'appelant qui y a accès), consommée par `freezeLotFinancials`.
 */
export interface LotFreezeInput {
  lotId: string;
  saleId?: string | null;
  sellerId?: string | null;
  categoryUuid?: string | null;
  pricingRuleId?: number | null;
  resolutionType?: string | null;
  sellerRatePercent: number; // ex. 5 pour 5 %
  engineVersion?: string;
  ruleVersion?: string | null;
  frozenBy?: string | null;
}

/**
 * PALIER 2.5 — Décision de taux OFFICIELLE consommée par le settlement.
 * Absente → mode F0 (taux figé sale_financial_terms, comportement inchangé).
 * Présente → mode V2 officiel (le taux vendeur résolu par catégorie fait autorité,
 * F0 ne recalcule ni n'écrase plus rien).
 */
export interface OfficialSettlementOpts {
  officialSellerRatePercent?: number | null;
  engine?: CommissionEngineSource;
  ruleId?: number | null;
  ruleSource?: CommissionRuleSource;
}

export interface SettlementInput {
  adjudicationPrice: number;
  platformCommissionPercent: number;
  bailiffCommissionType: BailiffCommissionType;
  bailiffCommissionPercent?: number | null;
  bailiffCommissionFixedTtc?: number | null;
  vatRate?: number;
}

export interface SettlementComputation {
  adjudicationPrice: number;
  buyerPaidAmount: number;
  platformCommissionPercent: number;
  platformCommissionTtc: number;
  platformCommissionHt: number;
  platformCommissionVat: number;
  bailiffCommissionType: BailiffCommissionType;
  bailiffCommissionTtc: number;
  bailiffCommissionHt: number;
  bailiffCommissionVat: number;
  sellerNetAmount: number;
  vatRate: number;
}

/** Arrondi à 3 décimales (TND). */
export function round3(x: number): number {
  return Math.round((Number(x) + Number.EPSILON) * 1000) / 1000;
}

/**
 * Décompose un montant TTC en HT + TVA.
 * Règle d'arrondi documentée : HT = round3(TTC / (1 + tva)), VAT = round3(TTC − HT)
 * (la TVA absorbe le résidu d'arrondi pour que HT + TVA == TTC exactement).
 */
export function splitTtc(ttc: number, vatRate = 19): { ttc: number; ht: number; vat: number } {
  const t = round3(ttc);
  const ht = round3(t / (1 + vatRate / 100));
  const vat = round3(t - ht);
  return { ttc: t, ht, vat };
}

/** Bornes métier des paramètres financiers (F0.1). */
export const FINANCIAL_BOUNDS = {
  PLATFORM_PERCENT_MIN: 0,
  PLATFORM_PERCENT_MAX: 20,
  PLATFORM_PERCENT_DEFAULT: 5,
  BAILIFF_PERCENT_MIN: 0,
  BAILIFF_PERCENT_MAX: 30,
  /** Au-delà de ce seuil, une justification est obligatoire. */
  BAILIFF_PERCENT_JUSTIFICATION_THRESHOLD: 20,
} as const;

/** Entrée de validation métier (termes RÉSOLUS — type déjà déterminé). */
export interface TermsValidationInput {
  platformCommissionPercent?: number | null;
  bailiffCommissionType?: BailiffCommissionType | string | null;
  bailiffCommissionPercent?: number | null;
  bailiffCommissionFixedTtc?: number | null;
  bailiffCommissionJustification?: string | null;
  vatRate?: number | null;
}

function isFiniteNum(x: unknown): x is number {
  return typeof x === 'number' && Number.isFinite(x);
}

/**
 * PHASE 5 — Validation métier PURE des conditions financières (sans DB, NON gatée).
 * Lève une `BadRequestException` à message métier explicite en cas de :
 *  - commission plateforme hors [0,20] ou négative,
 *  - commission huissier % hors [0,30] ou négative,
 *  - type huissier incohérent (FIXED_TTC sans forfait / PERCENT_TTC sans %),
 *  - champ requis manquant pour le type,
 *  - commission huissier % > 20 sans justification.
 *
 * Conçue pour être appelée sur les termes DÉJÀ RÉSOLUS (type déterminé par le
 * workflow). Sur un payload legacy (aucun champ financier), les valeurs par
 * défaut (platform=5, type=NONE) passent toujours ⇒ zéro régression.
 */
export function validateSaleFinancialTerms(input: TermsValidationInput): void {
  // ── Commission plateforme ──
  const platform =
    input.platformCommissionPercent ?? FINANCIAL_BOUNDS.PLATFORM_PERCENT_DEFAULT;
  if (!isFiniteNum(platform)) {
    throw new BadRequestException({
      error: 'INVALID_FINANCIAL_TERMS',
      field: 'platformCommissionPercent',
      message: 'La commission plateforme doit être un nombre valide.',
    });
  }
  if (platform < FINANCIAL_BOUNDS.PLATFORM_PERCENT_MIN) {
    throw new BadRequestException({
      error: 'INVALID_FINANCIAL_TERMS',
      field: 'platformCommissionPercent',
      message: 'La commission plateforme ne peut pas être négative.',
    });
  }
  if (platform > FINANCIAL_BOUNDS.PLATFORM_PERCENT_MAX) {
    throw new BadRequestException({
      error: 'INVALID_FINANCIAL_TERMS',
      field: 'platformCommissionPercent',
      message: `La commission plateforme ne peut pas dépasser ${FINANCIAL_BOUNDS.PLATFORM_PERCENT_MAX} %.`,
    });
  }

  // ── Commission huissier (selon type) ──
  const type = (input.bailiffCommissionType ?? 'NONE') as BailiffCommissionType;
  const pct = input.bailiffCommissionPercent;
  const fixed = input.bailiffCommissionFixedTtc;

  if (type === 'NONE') {
    // Aucune commission huissier : aucune valeur positive ne doit subsister.
    if (isFiniteNum(pct) && pct > 0) {
      throw new BadRequestException({
        error: 'INVALID_FINANCIAL_TERMS',
        field: 'bailiffCommissionType',
        message:
          'Type de commission huissier incohérent : un pourcentage est fourni sans type PERCENT_TTC.',
      });
    }
    if (isFiniteNum(fixed) && fixed > 0) {
      throw new BadRequestException({
        error: 'INVALID_FINANCIAL_TERMS',
        field: 'bailiffCommissionType',
        message:
          'Type de commission huissier incohérent : un forfait est fourni sans type FIXED_TTC.',
      });
    }
    return;
  }

  if (type === 'FIXED_TTC') {
    if (!isFiniteNum(fixed)) {
      throw new BadRequestException({
        error: 'INVALID_FINANCIAL_TERMS',
        field: 'bailiffCommissionFixedTtc',
        message: 'Forfait huissier manquant : un montant TTC est requis pour le type FIXED_TTC.',
      });
    }
    if (fixed < 0) {
      throw new BadRequestException({
        error: 'INVALID_FINANCIAL_TERMS',
        field: 'bailiffCommissionFixedTtc',
        message: 'Le forfait huissier ne peut pas être négatif.',
      });
    }
    if (isFiniteNum(pct) && pct > 0) {
      throw new BadRequestException({
        error: 'INVALID_FINANCIAL_TERMS',
        field: 'bailiffCommissionType',
        message:
          'Type de commission huissier incohérent : forfait (FIXED_TTC) et pourcentage fournis simultanément.',
      });
    }
    return;
  }

  if (type === 'PERCENT_TTC') {
    if (!isFiniteNum(pct)) {
      throw new BadRequestException({
        error: 'INVALID_FINANCIAL_TERMS',
        field: 'bailiffCommissionPercent',
        message: 'Pourcentage huissier manquant : un taux est requis pour le type PERCENT_TTC.',
      });
    }
    if (pct < FINANCIAL_BOUNDS.BAILIFF_PERCENT_MIN) {
      throw new BadRequestException({
        error: 'INVALID_FINANCIAL_TERMS',
        field: 'bailiffCommissionPercent',
        message: 'La commission huissier ne peut pas être négative.',
      });
    }
    if (pct > FINANCIAL_BOUNDS.BAILIFF_PERCENT_MAX) {
      throw new BadRequestException({
        error: 'INVALID_FINANCIAL_TERMS',
        field: 'bailiffCommissionPercent',
        message: `La commission huissier ne peut pas dépasser ${FINANCIAL_BOUNDS.BAILIFF_PERCENT_MAX} %.`,
      });
    }
    if (
      pct > FINANCIAL_BOUNDS.BAILIFF_PERCENT_JUSTIFICATION_THRESHOLD &&
      !String(input.bailiffCommissionJustification ?? '').trim()
    ) {
      throw new BadRequestException({
        error: 'INVALID_FINANCIAL_TERMS',
        field: 'bailiffCommissionJustification',
        message: `Une justification est obligatoire pour une commission huissier supérieure à ${FINANCIAL_BOUNDS.BAILIFF_PERCENT_JUSTIFICATION_THRESHOLD} %.`,
      });
    }
    if (isFiniteNum(fixed) && fixed > 0) {
      throw new BadRequestException({
        error: 'INVALID_FINANCIAL_TERMS',
        field: 'bailiffCommissionType',
        message:
          'Type de commission huissier incohérent : pourcentage (PERCENT_TTC) et forfait fournis simultanément.',
      });
    }
    return;
  }

  // Type inconnu (ne devrait pas arriver, le DTO restreint déjà) → rejet explicite.
  throw new BadRequestException({
    error: 'INVALID_FINANCIAL_TERMS',
    field: 'bailiffCommissionType',
    message: `Type de commission huissier invalide : ${String(type)}.`,
  });
}

/** Entrée brute (normalisée) issue d'un DTO de création/modification de vente. */
export interface RawTermsInput {
  platformCommissionPercent?: number | null;
  bailiffCommissionType?: string | null;
  bailiffCommissionPercent?: number | null;
  bailiffCommissionFixedTtc?: number | null;
  bailiffCommissionJustification?: string | null;
}

/** Termes financiers résolus, prêts pour validation + persistance. */
export interface ResolvedTerms {
  platformCommissionPercent: number;
  bailiffCommissionType: BailiffCommissionType;
  bailiffCommissionPercent: number | null;
  bailiffCommissionFixedTtc: number | null;
  bailiffCommissionJustification: string | null;
}

const BAILIFF_ROLE_HINTS = ['bailiff', 'huissier', 'auctioneer'];

function isBailiffRoleName(role?: string | null): boolean {
  const r = String(role ?? '').toLowerCase();
  return BAILIFF_ROLE_HINTS.some((h) => r.includes(h));
}

/**
 * Indique si un payload contient AU MOINS un paramètre financier explicite.
 * Sert à n'activer la validation/capture que lorsque l'utilisateur saisit
 * réellement des conditions financières (sinon : valeurs par défaut, zéro régression).
 */
export function hasAnyFinancialInput(input: RawTermsInput): boolean {
  return (
    input.platformCommissionPercent != null ||
    (input.bailiffCommissionType != null && input.bailiffCommissionType !== '') ||
    input.bailiffCommissionPercent != null ||
    input.bailiffCommissionFixedTtc != null ||
    (input.bailiffCommissionJustification != null &&
      input.bailiffCommissionJustification !== '')
  );
}

/**
 * Résout des champs DTO bruts en termes financiers cohérents selon le rôle :
 *  - Huissier (BAILIFF_CREATED) : type explicite (FIXED_TTC|PERCENT_TTC) ; à défaut,
 *    déduit du champ renseigné (forfait → FIXED_TTC, pourcentage → PERCENT_TTC).
 *  - Volontaire (vendeur/admin/superviseur) : jamais de pourcentage huissier ;
 *    un forfait > 0 ⇒ FIXED_TTC, sinon NONE (déontologie : pas de partage d'honoraires).
 */
export function resolveCreateTerms(
  input: RawTermsInput,
  role?: string | null,
): ResolvedTerms {
  const platform =
    input.platformCommissionPercent != null
      ? Number(input.platformCommissionPercent)
      : FINANCIAL_BOUNDS.PLATFORM_PERCENT_DEFAULT;

  const pct =
    input.bailiffCommissionPercent != null ? Number(input.bailiffCommissionPercent) : null;
  const fixed =
    input.bailiffCommissionFixedTtc != null ? Number(input.bailiffCommissionFixedTtc) : null;
  const justification = input.bailiffCommissionJustification
    ? String(input.bailiffCommissionJustification).trim()
    : null;

  if (isBailiffRoleName(role)) {
    let type: BailiffCommissionType = 'NONE';
    const explicit = String(input.bailiffCommissionType ?? '').toUpperCase();
    if (explicit === 'FIXED_TTC' || explicit === 'PERCENT_TTC') {
      type = explicit;
    } else if (pct != null && pct > 0) {
      type = 'PERCENT_TTC';
    } else if (fixed != null && fixed > 0) {
      type = 'FIXED_TTC';
    }
    return {
      platformCommissionPercent: platform,
      bailiffCommissionType: type,
      bailiffCommissionPercent: type === 'PERCENT_TTC' ? pct : null,
      bailiffCommissionFixedTtc: type === 'FIXED_TTC' ? fixed : null,
      bailiffCommissionJustification: type === 'PERCENT_TTC' ? justification : null,
    };
  }

  // Vente volontaire : seul un forfait huissier est admis (jamais de pourcentage).
  const type: BailiffCommissionType = fixed != null && fixed > 0 ? 'FIXED_TTC' : 'NONE';
  return {
    platformCommissionPercent: platform,
    bailiffCommissionType: type,
    bailiffCommissionPercent: null,
    bailiffCommissionFixedTtc: type === 'FIXED_TTC' ? fixed : null,
    bailiffCommissionJustification: null,
  };
}

@Injectable()
export class FinancialSettlementService {
  private readonly logger = new Logger(FinancialSettlementService.name);

  constructor(
    @InjectRepository(FinancialSettlement)
    private readonly settlementRepo: Repository<FinancialSettlement>,
    @InjectRepository(SaleFinancialTerms)
    private readonly termsRepo: Repository<SaleFinancialTerms>,
    @InjectRepository(FinancialSettlementAudit)
    private readonly auditRepo: Repository<FinancialSettlementAudit>,
    @InjectRepository(LotFinancialSnapshot)
    private readonly snapshotRepo: Repository<LotFinancialSnapshot>,
    private readonly config: FinancialSettlementConfigService,
  ) {}

  /**
   * PALIER 3.0.3 — Le gel financier par lot est-il IMPOSÉ ?
   * Quand true : la clôture utilise EXCLUSIVEMENT le snapshot figé (fail-closed si absent),
   * le résolveur live n'est plus consulté au settlement. Défaut false → comportement inchangé.
   */
  isFreezeEnforced(): boolean {
    return String(process.env.COMMISSION_FREEZE_ENFORCED ?? '').trim() === 'true';
  }

  private snapshotComplete(s: LotFinancialSnapshot | null): boolean {
    return !!(
      s &&
      s.sellerRate != null &&
      Number.isFinite(Number(s.sellerRate)) &&
      s.buyerRate != null &&
      String(s.engineVersion ?? '').length > 0 &&
      s.frozenAt != null
    );
  }

  /** Lecture du snapshot figé d'un lot (manager-aware). */
  async getFrozenSnapshot(lotId: string, manager?: EntityManager): Promise<LotFinancialSnapshot | null> {
    const repo = manager ? manager.getRepository(LotFinancialSnapshot) : this.snapshotRepo;
    return (await repo.findOne({ where: { lotId: String(lotId) } })) ?? null;
  }

  /**
   * PALIER 3.0.3 — Fige les conditions financières d'UN lot à la publication (V2).
   * Idempotent + immuable : un snapshot existant COMPLET est renvoyé tel quel (jamais recalculé) ;
   * un snapshot existant INCOMPLET → fail-closed (SNAPSHOT_INVALID). Transactionnel si `manager` fourni.
   * L'appelant fournit la décision RÉSOLUE (par le résolveur V2) — ce service ne résout pas lui-même.
   */
  async freezeLotFinancials(
    input: LotFreezeInput,
    manager?: EntityManager,
  ): Promise<LotFinancialSnapshot> {
    const repo = manager ? manager.getRepository(LotFinancialSnapshot) : this.snapshotRepo;
    const lotId = String(input.lotId);
    if (!lotId) {
      throw new BadRequestException({ error: 'FINANCIAL_TERMS_LOCK_FAILED', message: 'lotId manquant.' });
    }
    const existing = await repo.findOne({ where: { lotId } });
    if (existing) {
      if (!this.snapshotComplete(existing)) {
        throw new BadRequestException({
          error: 'SNAPSHOT_INVALID',
          message: `Snapshot financier du lot ${lotId} présent mais incomplet.`,
        });
      }
      return existing; // immuable — jamais recalculé/écrasé
    }
    const rate = Number(input.sellerRatePercent);
    if (!Number.isFinite(rate) || rate < 0) {
      throw new BadRequestException({
        error: 'FINANCIAL_TERMS_LOCK_FAILED',
        message: `Taux vendeur invalide pour le lot ${lotId}.`,
      });
    }
    const row = repo.create({
      lotId,
      saleId: input.saleId ?? null,
      sellerId: input.sellerId ?? null,
      categoryUuid: input.categoryUuid ?? null,
      pricingRuleId: input.pricingRuleId ?? null,
      resolutionType: input.resolutionType ?? null,
      sellerRate: round3(rate / 100), // fraction figée
      buyerRate: 0, // modèle courtier — acheteur 0
      engineVersion: input.engineVersion ?? 'V2',
      ruleVersion: input.ruleVersion ?? null,
      currency: 'TND',
      frozenBy: input.frozenBy ?? null,
    });
    try {
      return await repo.save(row);
    } catch (e) {
      // concurrence : un snapshot committé entre-temps → le renvoyer (idempotence)
      const again = await repo.findOne({ where: { lotId } });
      if (again && this.snapshotComplete(again)) return again;
      throw new BadRequestException({
        error: 'FINANCIAL_TERMS_LOCK_FAILED',
        message: `Échec du gel financier du lot ${lotId}: ${(e as Error).message}`,
      });
    }
  }

  /**
   * PHASE 4 — Calcul PUR (sans DB). L'acheteur paie uniquement le prix adjugé.
   *
   * Commission PLATEFORME (MazadTN) — modèle « HT + TVA ajoutée » (2026-08-06) :
   *   le taux (ex. 5 %) s'applique au prix adjugé et donne la commission **HT** ;
   *   la TVA (19 %) est ajoutée PAR-DESSUS → Commission TTC = HT × (1 + tva).
   *   Net vendeur = prix adjugé − Commission TTC − Commission huissier TTC.
   *   Ex. adj 4320, 5 % : HT = 216 ; TVA = 41,040 ; TTC = 257,040 ; net = 4062,960.
   *
   * Commission HUISSIER — reste TTC par définition (types PERCENT_TTC / FIXED_TTC :
   * le montant EST le TTC), TVA extraite depuis le TTC via splitTtc.
   */
  static compute(input: SettlementInput): SettlementComputation {
    const vatRate = input.vatRate ?? 19;
    const adj = round3(input.adjudicationPrice);

    // Commission plateforme : taux = base HT, TVA ajoutée par-dessus.
    const platformHt = round3((adj * Number(input.platformCommissionPercent || 0)) / 100);
    const platformVat = round3((platformHt * vatRate) / 100);
    const platform = { ttc: round3(platformHt + platformVat), ht: platformHt, vat: platformVat };

    let bailiffTtcRaw = 0;
    if (input.bailiffCommissionType === 'PERCENT_TTC') {
      bailiffTtcRaw = (adj * Number(input.bailiffCommissionPercent || 0)) / 100;
    } else if (input.bailiffCommissionType === 'FIXED_TTC') {
      bailiffTtcRaw = Number(input.bailiffCommissionFixedTtc || 0);
    }
    const bailiff = splitTtc(round3(bailiffTtcRaw), vatRate);

    const sellerNet = round3(adj - platform.ttc - bailiff.ttc);

    return {
      adjudicationPrice: adj,
      buyerPaidAmount: adj, // aucun supplément acheteur
      platformCommissionPercent: Number(input.platformCommissionPercent || 0),
      platformCommissionTtc: platform.ttc,
      platformCommissionHt: platform.ht,
      platformCommissionVat: platform.vat,
      bailiffCommissionType: input.bailiffCommissionType,
      bailiffCommissionTtc: bailiff.ttc,
      bailiffCommissionHt: bailiff.ht,
      bailiffCommissionVat: bailiff.vat,
      sellerNetAmount: sellerNet,
      vatRate,
    };
  }

  /** Alias statique de la validation métier pure (cf. validateSaleFinancialTerms). */
  static validateTerms(input: TermsValidationInput): void {
    return validateSaleFinancialTerms(input);
  }

  private async audit(entry: Partial<FinancialSettlementAudit>, manager?: EntityManager): Promise<void> {
    // Manager-aware : l'audit s'inscrit dans la MÊME transaction que le settlement
    // (rollback cohérent) ; sa propre erreur reste non bloquante.
    const aRepo = manager ? manager.getRepository(FinancialSettlementAudit) : this.auditRepo;
    try {
      await aRepo.save(aRepo.create(entry));
    } catch (e) {
      this.logger.warn(`[FSE] audit write failed: ${(e as Error).message}`);
    }
  }

  /** PHASE 2/3 — Capture/MAJ des conditions financières d'une vente (gaté). */
  async captureSaleTerms(
    saleId: string,
    terms: Partial<SaleFinancialTerms>,
    actorId?: string | null,
  ): Promise<SaleFinancialTerms | null> {
    if (!this.config.isEnabled()) return null;
    const existing = await this.termsRepo.findOne({ where: { saleId } });
    if (existing?.lockedAt) return existing; // figé à la publication
    const row = this.termsRepo.create({
      ...(existing || {}),
      saleId,
      platformCommissionPercent: terms.platformCommissionPercent ?? existing?.platformCommissionPercent ?? 5,
      bailiffCommissionType: terms.bailiffCommissionType ?? existing?.bailiffCommissionType ?? 'NONE',
      bailiffCommissionPercent: terms.bailiffCommissionPercent ?? existing?.bailiffCommissionPercent ?? null,
      bailiffCommissionFixedTtc: terms.bailiffCommissionFixedTtc ?? existing?.bailiffCommissionFixedTtc ?? null,
      vatRate: terms.vatRate ?? existing?.vatRate ?? this.config.defaultVatRate(),
      createdBy: existing?.createdBy ?? actorId ?? null,
    });
    // PHASE 5 — défense en profondeur : ne jamais persister des termes invalides.
    validateSaleFinancialTerms({
      platformCommissionPercent: Number(row.platformCommissionPercent),
      bailiffCommissionType: row.bailiffCommissionType,
      bailiffCommissionPercent:
        row.bailiffCommissionPercent != null ? Number(row.bailiffCommissionPercent) : null,
      bailiffCommissionFixedTtc:
        row.bailiffCommissionFixedTtc != null ? Number(row.bailiffCommissionFixedTtc) : null,
      bailiffCommissionJustification: (terms as any)?.bailiffCommissionJustification ?? null,
      vatRate: Number(row.vatRate),
    });
    return this.termsRepo.save(row);
  }

  /** Fige les conditions financières d'une vente (à la publication). */
  async lockSaleTerms(saleId: string): Promise<void> {
    if (!this.config.isEnabled()) return;
    await this.termsRepo
      .createQueryBuilder()
      .update(SaleFinancialTerms)
      .set({ lockedAt: () => 'now()' })
      .where('sale_id = :saleId AND locked_at IS NULL', { saleId })
      .execute()
      .catch(() => undefined);
  }

  /**
   * PALIER 3.0.3 Inc.1b — Gel ATOMIQUE de TOUS les lots d'une vente à la publication.
   * Les décisions (taux) sont DÉJÀ résolues par le résolveur V2 côté appelant (une par lot).
   * Atomique : appelée dans la transaction de publication → toute erreur ROLLBACK tout (0 snapshot partiel,
   * 0 lot publié). Idempotent (freezeLotFinancials l'est). Rejette une vente sans lot / un lot sans category_uuid.
   */
  async freezeSaleLotsFinancials(
    inputs: LotFreezeInput[],
    manager?: EntityManager,
  ): Promise<LotFinancialSnapshot[]> {
    if (!inputs || inputs.length === 0) {
      throw new BadRequestException({ error: 'FINANCIAL_TERMS_LOCK_FAILED', message: 'Vente sans lot publiable à figer.' });
    }
    const out: LotFinancialSnapshot[] = [];
    for (const input of inputs) {
      if (!input.categoryUuid) {
        throw new BadRequestException({
          error: 'FINANCIAL_TERMS_LOCK_FAILED',
          message: `Lot ${input.lotId} sans category_uuid — publication refusée.`,
        });
      }
      out.push(await this.freezeLotFinancials(input, manager));
    }
    if (out.length !== inputs.length) {
      throw new BadRequestException({ error: 'FINANCIAL_TERMS_LOCK_FAILED', message: 'snapshot count != lot count.' });
    }
    return out;
  }

  /**
   * PHASE 5 — Crée (et verrouille) le settlement d'un lot vendu à la clôture.
   * Idempotent + immuable : si un settlement existe, il est renvoyé tel quel.
   * No-op (null) si flag OFF.
   */
  async createSettlementForLot(
    lot: any,
    saleType: SaleType,
    actorId?: string | null,
    opts?: OfficialSettlementOpts,
    manager?: EntityManager,
  ): Promise<FinancialSettlement | null> {
    if (!this.config.isEnabled()) return null;
    const lotId = lot?.id;
    if (!lotId) return null;

    // PALIER 2.8 — repos résolus depuis l'EntityManager transactionnel si fourni
    // (chemin de clôture atomique) ; sinon repos globaux injectés (compat).
    const sRepo = manager ? manager.getRepository(FinancialSettlement) : this.settlementRepo;
    const tRepo = manager ? manager.getRepository(SaleFinancialTerms) : this.termsRepo;

    const existing = await sRepo.findOne({ where: { lotId } });
    if (existing) return existing; // immuable — pas de recalcul (historique + idempotence)

    const saleId = lot.sale_id || lot.saleId || null;
    const terms = saleId ? await tRepo.findOne({ where: { saleId } }) : null;

    // PALIER 2.5 — le settlement CONSOMME une décision de taux vendeur :
    //  - opts.officialSellerRatePercent fourni (V2 officiel) → ce taux fait autorité ;
    //  - sinon (F0) → taux figé sale_financial_terms (comportement STRICTEMENT inchangé).
    let engine: CommissionEngineSource = opts?.engine ?? 'F0';
    let ruleSource: CommissionRuleSource = opts?.ruleSource ?? 'F0_FIXED';
    let platformPct: number;
    let frozenSnapshotId: string | null = null;

    if (this.isFreezeEnforced()) {
      // PALIER 3.0.3 — GEL IMPOSÉ : le taux provient EXCLUSIVEMENT du snapshot figé à la
      // publication. Le résolveur live n'est PAS consulté ici. Fail-closed si absent/incomplet.
      const snap = await this.getFrozenSnapshot(lotId, manager);
      if (!snap) {
        this.logger.error(
          `[FSE][FREEZE][CRITICAL] lot ${lotId} — snapshot financier ABSENT → settlement NON créé (FINANCIAL_TERMS_MISSING)`,
        );
        throw new BadRequestException({
          error: 'FINANCIAL_TERMS_MISSING',
          message: `Aucun snapshot financier figé pour le lot ${lotId}.`,
        });
      }
      if (!this.snapshotComplete(snap)) {
        this.logger.error(
          `[FSE][FREEZE][CRITICAL] lot ${lotId} — snapshot financier INCOMPLET → settlement NON créé (FINANCIAL_TERMS_INVALID)`,
        );
        throw new BadRequestException({
          error: 'FINANCIAL_TERMS_INVALID',
          message: `Snapshot financier incomplet pour le lot ${lotId}.`,
        });
      }
      platformPct = round3(Number(snap.sellerRate) * 100); // taux VENDEUR FIGÉ (jamais live)
      engine = 'V2';
      ruleSource =
        snap.resolutionType === 'PARENT' ? 'PARENT'
          : snap.resolutionType === 'EXACT' ? 'DIRECT'
            : snap.resolutionType === 'GLOBAL' ? 'GLOBAL' : 'UNKNOWN';
      frozenSnapshotId = snap.id;
    } else {
      // Comportement historique (flag OFF) : décision officielle (V2 live) ou F0 figé, sinon 5 %.
      platformPct =
        opts?.officialSellerRatePercent != null
          ? Number(opts.officialSellerRatePercent)
          : terms
            ? Number(terms.platformCommissionPercent)
            : 5;
    }
    const bailiffType: BailiffCommissionType = terms ? terms.bailiffCommissionType : 'NONE';
    const vatRate = terms ? Number(terms.vatRate) : this.config.defaultVatRate();

    const adj = Number(
      lot.current_price || lot.currentPrice || lot.starting_price || lot.startingPrice || 0,
    );

    const c = FinancialSettlementService.compute({
      adjudicationPrice: adj,
      platformCommissionPercent: platformPct,
      bailiffCommissionType: bailiffType,
      bailiffCommissionPercent: terms?.bailiffCommissionPercent ?? null,
      bailiffCommissionFixedTtc: terms?.bailiffCommissionFixedTtc ?? null,
      vatRate,
    });

    const settlement = sRepo.create({
      saleId,
      lotId,
      saleType,
      adjudicationPrice: c.adjudicationPrice,
      buyerPaidAmount: c.buyerPaidAmount,
      platformCommissionPercent: c.platformCommissionPercent,
      platformCommissionTtc: c.platformCommissionTtc,
      platformCommissionHt: c.platformCommissionHt,
      platformCommissionVat: c.platformCommissionVat,
      bailiffCommissionType: c.bailiffCommissionType,
      bailiffCommissionPercent: terms?.bailiffCommissionPercent ?? null,
      bailiffCommissionFixedTtc: terms?.bailiffCommissionFixedTtc ?? null,
      bailiffCommissionTtc: c.bailiffCommissionTtc,
      bailiffCommissionHt: c.bailiffCommissionHt,
      bailiffCommissionVat: c.bailiffCommissionVat,
      sellerNetAmount: c.sellerNetAmount,
      vatRate: c.vatRate,
      currency: 'TND',
      status: 'LOCKED', // verrouillé immédiatement à la clôture
      lockedAt: new Date(),
      createdBy: actorId ?? null,
    });

    let saved: FinancialSettlement;
    try {
      saved = await sRepo.save(settlement);
    } catch (e) {
      const again = await sRepo.findOne({ where: { lotId } });
      if (again) return again; // idempotence : concurrent déjà committé
      // En transaction (manager) : propager pour ROLLBACK complet ; sinon best-effort legacy.
      if (manager) throw e;
      this.logger.warn(`[FSE] settlement save failed lot ${lotId}: ${(e as Error).message}`);
      return null;
    }

    await this.audit({
      event: 'settlement_created',
      saleId,
      lotId,
      adjudicationPrice: c.adjudicationPrice,
      platformCommissionTtc: c.platformCommissionTtc,
      platformCommissionHt: c.platformCommissionHt,
      platformCommissionVat: c.platformCommissionVat,
      bailiffCommissionTtc: c.bailiffCommissionTtc,
      bailiffCommissionHt: c.bailiffCommissionHt,
      bailiffCommissionVat: c.bailiffCommissionVat,
      sellerNetAmount: c.sellerNetAmount,
      performedBy: actorId ?? null,
      source: 'lot_closing',
      flagStatus: 'ENABLED',
      note: `engine=${engine} ruleSource=${ruleSource} rule=${opts?.ruleId ?? ''} snapshot=${frozenSnapshotId ?? ''} type=${saleType} platform=${platformPct}% bailiff=${bailiffType}`,
    }, manager);
    this.logger.log(
      `[FSE] settlement lot ${lotId}: adj=${c.adjudicationPrice} platformTTC=${c.platformCommissionTtc} bailiffTTC=${c.bailiffCommissionTtc} sellerNet=${c.sellerNetAmount} (LOCKED)`,
    );
    return saved;
  }

  /**
   * Tentative de recalcul : INTERDITE si le settlement est LOCKED (immuabilité).
   * @throws ForbiddenException si le settlement existe et est verrouillé.
   */
  async recomputeSettlement(lotId: string): Promise<FinancialSettlement | null> {
    const existing = await this.settlementRepo.findOne({ where: { lotId } });
    if (existing && existing.status === 'LOCKED') {
      throw new ForbiddenException({
        error: 'SETTLEMENT_LOCKED',
        message: `Le règlement du lot ${lotId} est verrouillé (LOCKED) — recalcul interdit.`,
      });
    }
    return existing;
  }
}
