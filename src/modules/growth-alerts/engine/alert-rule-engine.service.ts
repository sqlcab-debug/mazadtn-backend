import { Injectable } from '@nestjs/common';
import { AlertRuleType } from '../growth-alerts.constants';

/** Contexte d'un lot (dérivé du métier, lecture seule) pour l'évaluation des règles. */
export interface LotContext {
  lotId?: string | null;
  saleId?: string | null;
  categoryId?: string | null;
  brand?: string | null;
  model?: string | null;
  city?: string | null; // gouvernorat / ville
  price?: number | null; // prix courant / de départ
  sellerId?: string | null;
  bailiffId?: string | null;
  saleType?: string | null;
  status?: string | null; // état du lot
  title?: string | null;
  description?: string | null;
  startsAt?: string | null;
  endsAt?: string | null;
}

/** Règle telle que stockée (growth_alert_rules). */
export interface AlertRule {
  id: string;
  user_id: string;
  rule_type: string;
  config: Record<string, any>;
  channel: string;
  priority: string;
  is_active: boolean;
}

export interface RuleEvaluation {
  matched: boolean;
  reasons: string[];
}

/**
 * AlertRuleEngineService — évaluateur PUR (aucune I/O). Décide si une règle
 * « à base d'attributs de lot » correspond à un contexte de lot. Les règles
 * « à base de relation utilisateur » (outbid, favorites, user_history, segment)
 * sont résolues en amont par le MatchService (sélection des candidats).
 */
@Injectable()
export class AlertRuleEngineService {
  /** Types de règles évaluables directement contre un contexte de lot. */
  static readonly LOT_ATTRIBUTE_TYPES: AlertRuleType[] = [
    AlertRuleType.CATEGORY,
    AlertRuleType.BRAND,
    AlertRuleType.MODEL,
    AlertRuleType.CITY,
    AlertRuleType.PRICE_MIN,
    AlertRuleType.PRICE_MAX,
    AlertRuleType.SELLER,
    AlertRuleType.BAILIFF,
    AlertRuleType.SALE_TYPE,
    AlertRuleType.DATE,
    AlertRuleType.KEYWORD,
    AlertRuleType.LOT_STATE,
  ];

  private static ieq(a?: string | null, b?: string | null): boolean {
    return !!a && !!b && String(a).trim().toLowerCase() === String(b).trim().toLowerCase();
  }

  private static ilike(hay?: string | null, needle?: string | null): boolean {
    if (!hay || !needle) return false;
    return String(hay).toLowerCase().includes(String(needle).trim().toLowerCase());
  }

  /**
   * Évalue une règle contre un contexte de lot. Retourne matched + raisons.
   * Une règle sans donnée exploitable dans le contexte → non-match (jamais d'erreur).
   */
  evaluate(rule: AlertRule, ctx: LotContext): RuleEvaluation {
    const cfg = rule.config ?? {};
    const reasons: string[] = [];
    let matched = false;

    switch (rule.rule_type as AlertRuleType) {
      case AlertRuleType.CATEGORY: {
        const ids: string[] = cfg.categoryIds ?? (cfg.categoryId ? [cfg.categoryId] : []);
        matched = !!ctx.categoryId && ids.map(String).includes(String(ctx.categoryId));
        if (matched) reasons.push(`catégorie ${ctx.categoryId}`);
        break;
      }
      case AlertRuleType.BRAND:
        matched = AlertRuleEngineService.ieq(ctx.brand, cfg.brand) || AlertRuleEngineService.ilike(ctx.brand, cfg.brand);
        if (matched) reasons.push(`marque ${cfg.brand}`);
        break;
      case AlertRuleType.MODEL:
        matched = AlertRuleEngineService.ieq(ctx.model, cfg.model) || AlertRuleEngineService.ilike(ctx.model, cfg.model);
        if (matched) reasons.push(`modèle ${cfg.model}`);
        break;
      case AlertRuleType.CITY:
        matched = AlertRuleEngineService.ieq(ctx.city, cfg.city);
        if (matched) reasons.push(`ville ${cfg.city}`);
        break;
      case AlertRuleType.PRICE_MIN:
        matched = ctx.price != null && cfg.value != null && Number(ctx.price) >= Number(cfg.value);
        if (matched) reasons.push(`prix ≥ ${cfg.value}`);
        break;
      case AlertRuleType.PRICE_MAX:
        matched = ctx.price != null && cfg.value != null && Number(ctx.price) <= Number(cfg.value);
        if (matched) reasons.push(`prix ≤ ${cfg.value}`);
        break;
      case AlertRuleType.SELLER:
        matched = AlertRuleEngineService.ieq(ctx.sellerId, cfg.sellerId);
        if (matched) reasons.push(`vendeur ${cfg.sellerId}`);
        break;
      case AlertRuleType.BAILIFF:
        matched = AlertRuleEngineService.ieq(ctx.bailiffId, cfg.bailiffId);
        if (matched) reasons.push(`huissier ${cfg.bailiffId}`);
        break;
      case AlertRuleType.SALE_TYPE:
        matched = AlertRuleEngineService.ieq(ctx.saleType, cfg.saleType);
        if (matched) reasons.push(`type de vente ${cfg.saleType}`);
        break;
      case AlertRuleType.DATE: {
        const t = ctx.startsAt ? Date.parse(ctx.startsAt) : NaN;
        const from = cfg.from ? Date.parse(cfg.from) : null;
        const to = cfg.to ? Date.parse(cfg.to) : null;
        matched = !Number.isNaN(t) && (from == null || t >= from) && (to == null || t <= to);
        if (matched) reasons.push(`date dans [${cfg.from ?? '—'} ; ${cfg.to ?? '—'}]`);
        break;
      }
      case AlertRuleType.KEYWORD:
        matched =
          AlertRuleEngineService.ilike(ctx.title, cfg.keyword) ||
          AlertRuleEngineService.ilike(ctx.description, cfg.keyword);
        if (matched) reasons.push(`mot-clé « ${cfg.keyword} »`);
        break;
      case AlertRuleType.LOT_STATE:
        matched = AlertRuleEngineService.ieq(ctx.status, cfg.state);
        if (matched) reasons.push(`état ${cfg.state}`);
        break;
      default:
        // Types relationnels (outbid/favorites/user_history/segment) : gérés par le MatchService.
        matched = false;
    }

    return { matched, reasons };
  }
}
