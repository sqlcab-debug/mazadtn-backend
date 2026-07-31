import { Injectable, Logger } from '@nestjs/common';

/**
 * Sprint A — Feature flag du moteur de commissions V2.
 *
 *  COMMISSION_ENGINE_V2_ENABLED (env, défaut false)
 *    - false → ancien comportement (lot.buyer_fee_percent + TVA 19% en dur). Aucun snapshot.
 *    - true  → nouveau moteur : snapshot tarifaire figé à la publication +
 *              calcul commission acheteur/vendeur/revenu plateforme à la clôture
 *              depuis le snapshot (source = pricing_rules).
 *
 * Bascule = simple variable d'environnement → rollback instantané, aucune
 * migration de données. Additif et non destructif.
 */
@Injectable()
export class CommissionConfigService {
  private readonly logger = new Logger(CommissionConfigService.name);

  isV2Enabled(): boolean {
    return (
      (process.env.COMMISSION_ENGINE_V2_ENABLED || 'false')
        .toString()
        .trim()
        .toLowerCase() === 'true'
    );
  }

  /**
   * PHASE 10 — Mode SHADOW du moteur Commission V2.
   *  COMMISSION_ENGINE_V2_SHADOW_MODE (env, défaut false)
   *    - true  → le moteur V2 est exécuté EN PARALLÈLE du calcul actif (F0),
   *              compare taux/commission/net vendeur, journalise l'écart, mais
   *              NE MODIFIE AUCUN montant de production (non décisionnaire).
   *    - false → aucune exécution parallèle (comportement inchangé).
   *
   * Un moteur V2 décisionnaire requiert COMMISSION_ENGINE_V2_ENABLED=true ;
   * le shadow ne le remplace pas. Les deux flags sont indépendants et
   * n'altèrent jamais le flux legacy/F0 lorsqu'ils sont OFF.
   */
  isShadowMode(): boolean {
    return (
      (process.env.COMMISSION_ENGINE_V2_SHADOW_MODE || 'false')
        .toString()
        .trim()
        .toLowerCase() === 'true'
    );
  }

  /**
   * V2.1 — Cache mémoire du moteur (lecture seule, résultats IDENTIQUES à la résolution directe).
   *  COMMISSION_RULE_CACHE_ENABLED (env, défaut true) — accélération pure, désactivable.
   * Neutre pour le métier : si OFF, chaque résolution repasse par le loader (SQL).
   */
  isRuleCacheEnabled(): boolean {
    return (
      (process.env.COMMISSION_RULE_CACHE_ENABLED || 'true')
        .toString()
        .trim()
        .toLowerCase() !== 'false'
    );
  }

  /** V2.1 — Réchauffement du cache au démarrage (env, défaut false → boot prod inchangé). */
  isRuleCacheWarmupOnBoot(): boolean {
    return (
      (process.env.COMMISSION_RULE_CACHE_WARMUP_ON_BOOT || 'false')
        .toString()
        .trim()
        .toLowerCase() === 'true'
    );
  }

  /** Override manuel de taux autorisé uniquement pour ADMIN (et dans les bornes de la règle). */
  isManualRateAllowed(role?: string | null): boolean {
    const r = String(role || '').toLowerCase();
    return r === 'admin' || r === 'super_admin' || r === 'superadmin';
  }
}
