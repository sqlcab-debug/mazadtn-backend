import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SettingsService } from '../../settings/settings.service';
import { GROWTH_ENV, GROWTH_FLAGS, QueueName, queueFlagKey } from '../growth.constants';

/**
 * GrowthConfigService — source unique de vérité des bascules du Growth.
 *
 * Deux niveaux :
 *  1) GATES DE BOOT (ENV) : décident, AU DÉMARRAGE, si Redis/BullMQ/relais se chargent.
 *     → Défaut absent = OFF ⇒ aucune connexion externe, boot identique à aujourd'hui.
 *  2) FLAGS RUNTIME (app_settings) : bascule à chaud (sans redémarrage), cache court.
 *
 * INVARIANT : si `isEnabled()` est faux, AUCUN traitement Growth ne doit s'exécuter.
 */
@Injectable()
export class GrowthConfigService {
  private readonly logger = new Logger('GrowthConfig');
  private readonly cache = new Map<string, { value: boolean; exp: number }>();
  private readonly TTL_MS = 5000; // relecture des flags toutes les ~5s max

  constructor(
    private readonly config: ConfigService,
    private readonly settings: SettingsService,
  ) {}

  // ───────────────────────── Gates de BOOT (ENV, non caché) ─────────────────────────
  private envTrue(key: string): boolean {
    return String(this.config.get<string>(key) ?? '').toLowerCase() === 'true';
  }

  /** BullMQ + Redis se chargent au boot uniquement si ceci est vrai ET Redis configuré. */
  get workersEnabledAtBoot(): boolean {
    return this.envTrue(GROWTH_ENV.WORKERS_ENABLED) && this.redisConfiguredAtBoot;
  }

  /** Le relais Outbox (polling DB, sans Redis) tourne-t-il ? */
  get outboxRelayEnabledAtBoot(): boolean {
    return this.envTrue(GROWTH_ENV.OUTBOX_RELAY_ENABLED);
  }

  /** Une connexion Redis est-elle fournie par l'environnement ? */
  get redisConfiguredAtBoot(): boolean {
    return !!(
      this.config.get<string>(GROWTH_ENV.REDIS_URL) ||
      this.config.get<string>(GROWTH_ENV.REDIS_HOST)
    );
  }

  /** Options de connexion Redis (ioredis / BullMQ). */
  getRedisOptions(): {
    url?: string;
    host?: string;
    port?: number;
    password?: string;
    tls?: boolean;
  } {
    const url = this.config.get<string>(GROWTH_ENV.REDIS_URL);
    if (url) return { url };
    return {
      host: this.config.get<string>(GROWTH_ENV.REDIS_HOST),
      port: parseInt(this.config.get<string>(GROWTH_ENV.REDIS_PORT) ?? '6379', 10),
      password: this.config.get<string>(GROWTH_ENV.REDIS_PASSWORD) || undefined,
      tls: this.envTrue(GROWTH_ENV.REDIS_TLS),
    };
  }

  // ───────────────────────── Flags RUNTIME (app_settings, cache court) ─────────────────────────
  private async flag(key: string, def = false): Promise<boolean> {
    const now = Date.now();
    const hit = this.cache.get(key);
    if (hit && hit.exp > now) return hit.value;
    let value = def;
    try {
      const s = await this.settings.get(key);
      if (s?.value != null) value = String(s.value).toLowerCase() === 'true';
    } catch (e: any) {
      // Jamais bloquant : en cas d'erreur DB, on retombe sur le défaut (OFF).
      this.logger.warn(`flag(${key}) lecture échouée: ${e?.message} → défaut ${def}`);
      value = def;
    }
    this.cache.set(key, { value, exp: now + this.TTL_MS });
    return value;
  }

  /** Master switch runtime. Si faux → rien ne s'exécute. */
  isEnabled(): Promise<boolean> {
    return this.flag(GROWTH_FLAGS.ENABLED, false);
  }

  /** Shadow Mode : produit/enregistre mais AUCUNE action externe. */
  isMonitorOnly(): Promise<boolean> {
    return this.flag(GROWTH_FLAGS.MONITOR_ONLY, true); // défaut = shadow (prudence)
  }

  isWorkersFlagEnabled(): Promise<boolean> {
    return this.flag(GROWTH_FLAGS.WORKERS, false);
  }

  isOutboxRelayFlagEnabled(): Promise<boolean> {
    return this.flag(GROWTH_FLAGS.OUTBOX_RELAY, false);
  }

  isQueueEnabled(name: QueueName): Promise<boolean> {
    return this.flag(queueFlagKey(name), false);
  }

  /** Capacité (frontière de sortie) activée ? Faux si Growth OFF ou monitorOnly. */
  async isCapabilityEnabled(
    capability: 'email' | 'notifications' | 'crm' | 'analytics' | 'seo' | 'ai',
  ): Promise<boolean> {
    if (!(await this.isEnabled())) return false;
    if (await this.isMonitorOnly()) return false; // shadow → aucune action externe
    const map = {
      email: GROWTH_FLAGS.EMAIL,
      notifications: GROWTH_FLAGS.NOTIFICATIONS,
      crm: GROWTH_FLAGS.CRM,
      analytics: GROWTH_FLAGS.ANALYTICS,
      seo: GROWTH_FLAGS.SEO,
      ai: GROWTH_FLAGS.AI,
    } as const;
    return this.flag(map[capability], false);
  }

  // ───────────────────────── Growth Engine Core (G0.3) ─────────────────────────
  /** Master du moteur Growth. Si faux → tout le growth-engine est inerte. */
  isEngineEnabled(): Promise<boolean> {
    return this.flag(GROWTH_FLAGS.ENGINE, false);
  }
  isConsentEnabled(): Promise<boolean> {
    return this.flag(GROWTH_FLAGS.CONSENT, false);
  }
  isSegmentationEnabled(): Promise<boolean> {
    return this.flag(GROWTH_FLAGS.SEGMENTATION, false);
  }
  isCampaignsEnabled(): Promise<boolean> {
    return this.flag(GROWTH_FLAGS.CAMPAIGNS, false);
  }
  isTrackingEnabled(): Promise<boolean> {
    return this.flag(GROWTH_FLAGS.TRACKING, false);
  }
  isProductFeedEnabled(): Promise<boolean> {
    return this.flag(GROWTH_FLAGS.PRODUCT_FEED, false);
  }
  isDashboardEnabled(): Promise<boolean> {
    return this.flag(GROWTH_FLAGS.DASHBOARD, false);
  }
  /** Smart Alerts Engine (G1.1). OFF ⇒ aucun calcul d'alerte, aucun envoi. */
  isAlertsEnabled(): Promise<boolean> {
    return this.flag(GROWTH_FLAGS.ALERTS, false);
  }
  /** Interest Graph Engine (G1.2A). OFF ⇒ aucun calcul de profil d'intérêt. */
  isInterestsEnabled(): Promise<boolean> {
    return this.flag(GROWTH_FLAGS.INTERESTS, false);
  }
  /** Recommendation Core (G1.2B). OFF ⇒ aucune recommandation calculée. */
  isRecommendationsEnabled(): Promise<boolean> {
    return this.flag(GROWTH_FLAGS.RECOMMENDATIONS, false);
  }
  /** SEO Intelligence Engine (G1.4). OFF ⇒ aucune préparation SEO, aucune publication. */
  isSeoEngineEnabled(): Promise<boolean> {
    return this.flag(GROWTH_FLAGS.SEO_ENGINE, false);
  }
  /** Feature Management Platform (G1.4A). OFF ⇒ isFeatureEnabled renvoie toujours le défaut. */
  isExperimentsEnabled(): Promise<boolean> {
    return this.flag(GROWTH_FLAGS.EXPERIMENTS, false);
  }
  /** Placement Engine (G2.1). OFF ⇒ tout placement renvoie disabled (aucun affichage). */
  isPlacementsEnabled(): Promise<boolean> {
    return this.flag(GROWTH_FLAGS.PLACEMENTS, false);
  }

  // ── Phase 0.5 — Data Foundation (first-party only, aucune destination externe) ──
  /** Attribution : capture touchpoints UTM/referrer + sessions. OFF ⇒ aucune capture. */
  isAttributionEnabled(): Promise<boolean> {
    return this.flag(GROWTH_FLAGS.ATTRIBUTION, false);
  }
  /** Identity stitching visiteur↔user. OFF ⇒ aucun lien créé. */
  isIdentityStitchingEnabled(): Promise<boolean> {
    return this.flag(GROWTH_FLAGS.IDENTITY_STITCHING, false);
  }
  /** Favoris serveur. OFF ⇒ endpoints favoris inertes (renvoient vide / no-op). */
  isFavoritesEnabled(): Promise<boolean> {
    return this.flag(GROWTH_FLAGS.FAVORITES, false);
  }

  // ── Phase 1 — AI Marketing Assistant (OFF par défaut) ──
  /** Feature IA maître (réutilise growth.ai.enabled). OFF ⇒ endpoints IA désactivés. */
  isAiEnabled(): Promise<boolean> {
    return this.flag(GROWTH_FLAGS.AI, false);
  }
  /** Appels IA externes réels. OFF ⇒ MockAIProvider seulement (aucun réseau). */
  isAiExternalCallsEnabled(): Promise<boolean> {
    return this.flag(GROWTH_FLAGS.AI_EXTERNAL_CALLS, false);
  }
  /** Génération de contenu marketing IA. */
  isAiMarketingContentEnabled(): Promise<boolean> {
    return this.flag(GROWTH_FLAGS.AI_MARKETING_CONTENT, false);
  }
  /** Marketing Readiness Score. */
  isAiReadinessEnabled(): Promise<boolean> {
    return this.flag(GROWTH_FLAGS.AI_READINESS, false);
  }

  // ── Phase 2 — Campaign Manager (OFF par défaut ; dry-run only) ──
  // (isCampaignsEnabled est déjà défini plus haut — G0.3)
  isCampaignDryRunEnabled(): Promise<boolean> {
    return this.flag(GROWTH_FLAGS.CAMPAIGNS_DRY_RUN, false);
  }
  /** Exécution externe réelle des campagnes. OFF ⇒ aucune publication possible. */
  isCampaignExternalExecutionEnabled(): Promise<boolean> {
    return this.flag(GROWTH_FLAGS.CAMPAIGNS_EXTERNAL_EXECUTION, false);
  }
  isCampaignSchedulingEnabled(): Promise<boolean> {
    return this.flag(GROWTH_FLAGS.CAMPAIGNS_SCHEDULING, false);
  }
  isCampaignBudgetGuardEnabled(): Promise<boolean> {
    return this.flag(GROWTH_FLAGS.CAMPAIGNS_BUDGET_GUARD, true); // budget guard ON par prudence
  }

  // ── Phase 3 — Decision Engine (OFF/SHADOW par défaut) ──
  isDecisionEngineEnabled(): Promise<boolean> {
    return this.flag(GROWTH_FLAGS.DECISION_ENGINE, false);
  }
  /** SHADOW par défaut : calcule/persiste mais aucune action admin auto. */
  isDecisionShadowMode(): Promise<boolean> {
    return this.flag(GROWTH_FLAGS.DECISION_SHADOW, true);
  }
  isDecisionAlertsEnabled(): Promise<boolean> {
    return this.flag(GROWTH_FLAGS.DECISION_ALERTS, false);
  }
  isDecisionProposalsEnabled(): Promise<boolean> {
    return this.flag(GROWTH_FLAGS.DECISION_PROPOSALS, false);
  }
  /** Exécution automatique — TOUJOURS OFF (aucune décision n'exécute d'action). */
  isDecisionAutoExecutionEnabled(): Promise<boolean> {
    return this.flag(GROWTH_FLAGS.DECISION_AUTO_EXECUTION, false);
  }

  // ── Phase 4 — Optimization / ML Readiness (TOUS OFF par défaut) ──
  /** Master ML. OFF ⇒ module ML inerte (readiness admin uniquement, aucune inférence). */
  isMlEnabled(): Promise<boolean> {
    return this.flag(GROWTH_FLAGS.ML_ENABLED, false);
  }
  /** Prédiction ML shadow (jamais décisionnelle). OFF par défaut. */
  isMlShadowEnabled(): Promise<boolean> {
    return this.flag(GROWTH_FLAGS.ML_SHADOW, false);
  }
  /** Entraînement offline autorisé (jamais en requête HTTP). OFF par défaut. */
  isMlTrainingEnabled(): Promise<boolean> {
    return this.flag(GROWTH_FLAGS.ML_TRAINING, false);
  }
  /** Inférence ML. OFF par défaut. Ne peut JAMAIS déclencher d'action métier. */
  isMlInferenceEnabled(): Promise<boolean> {
    return this.flag(GROWTH_FLAGS.ML_INFERENCE, false);
  }

  // ── Phase 5 — Temporal Data Instrumentation (TOUS OFF par défaut) ──
  /** Master historisation temporelle. OFF ⇒ aucune capture/snapshot. */
  isTemporalCollectionEnabled(): Promise<boolean> {
    return this.flag(GROWTH_FLAGS.TEMPORAL_ENABLED, false);
  }
  /** Capture périodique (scheduler). OFF par défaut. */
  isTemporalSchedulerEnabled(): Promise<boolean> {
    return this.flag(GROWTH_FLAGS.TEMPORAL_SCHEDULER, false);
  }
  /** Capture event-driven (debounce). OFF par défaut. */
  isTemporalEventDrivenEnabled(): Promise<boolean> {
    return this.flag(GROWTH_FLAGS.TEMPORAL_EVENT_DRIVEN, false);
  }
  /** Backfill (seulement si événements horodatés). OFF par défaut. */
  isTemporalBackfillEnabled(): Promise<boolean> {
    return this.flag(GROWTH_FLAGS.TEMPORAL_BACKFILL, false);
  }

  // ── Comptes internes de test (G2.3) — whitelist configurable (app_settings) ──
  private testersCache: { at: number; list: string[] } | null = null;
  /** Liste blanche des testeurs internes (userIds/emails), depuis `growth.internalTesters`. */
  async internalTesters(): Promise<string[]> {
    const now = Date.now();
    if (this.testersCache && now - this.testersCache.at < this.TTL_MS) return this.testersCache.list;
    let list: string[] = [];
    try {
      const s = await this.settings.get('growth.internalTesters');
      if (s?.value) list = String(s.value).split(',').map((x) => x.trim().toLowerCase()).filter(Boolean);
    } catch {
      list = [];
    }
    this.testersCache = { at: now, list };
    return list;
  }
  /**
   * Le sujet est-il un compte INTERNE autorisé à voir les recommandations en mode
   * INTERNAL_ONLY (G3.0) ? Vrai si :
   *  - son rôle est `admin`, `super_admin` ou `internal_tester`, OU
   *  - son userId/email figure dans la whitelist `growth.internalTesters`.
   * AUCUN autre utilisateur (buyer/seller/anonyme) n'est concerné.
   */
  private static readonly INTERNAL_ROLES = new Set(['admin', 'super_admin', 'internal_tester']);
  async isInternalTester(ctx: { userId?: string | null; email?: string | null; role?: string | null }): Promise<boolean> {
    if (GrowthConfigService.INTERNAL_ROLES.has(String(ctx?.role || '').toLowerCase())) return true;
    const list = await this.internalTesters();
    if (!list.length) return false;
    const uid = String(ctx?.userId || '').toLowerCase();
    const email = String(ctx?.email || '').toLowerCase();
    return (!!uid && list.includes(uid)) || (!!email && list.includes(email));
  }
  // ── Recommendation Activation Shadow (G1.2B → consommateurs, G1.3) ──
  /** Master activation des consommateurs. OFF ⇒ aucun consommateur ne calcule. */
  isRecoActivationEnabled(): Promise<boolean> {
    return this.flag(GROWTH_FLAGS.RECO_ACTIVATION, false);
  }
  /** Consommation par Smart Alerts (shadow). */
  isRecoAlertsEnabled(): Promise<boolean> {
    return this.flag(GROWTH_FLAGS.RECO_ALERTS, false);
  }
  /** Consommation Homepage shadow. */
  isRecoHomepageEnabled(): Promise<boolean> {
    return this.flag(GROWTH_FLAGS.RECO_HOMEPAGE, false);
  }
  /** Verrou shadow — défaut TRUE (aucune exposition réelle possible tant que ON). */
  isRecoShadowOnly(): Promise<boolean> {
    return this.flag(GROWTH_FLAGS.RECO_SHADOW_ONLY, true);
  }
  /** Journalisation des expositions shadow. */
  isRecoExposureEnabled(): Promise<boolean> {
    return this.flag(GROWTH_FLAGS.RECO_EXPOSURE, false);
  }
  /** Interrupteur maître des appels externes réels. OFF ⇒ aucune action externe. */
  isExternalCallsEnabled(): Promise<boolean> {
    return this.flag(GROWTH_FLAGS.EXTERNAL_CALLS, false);
  }

  /** Purge le cache (utilisé par l'endpoint admin après bascule d'un flag). */
  invalidate(): void {
    this.cache.clear();
  }

  /** Snapshot des flags (observabilité admin). */
  async snapshot(): Promise<Record<string, boolean>> {
    return {
      'boot.workersEnabled': this.workersEnabledAtBoot,
      'boot.redisConfigured': this.redisConfiguredAtBoot,
      'boot.outboxRelayEnabled': this.outboxRelayEnabledAtBoot,
      [GROWTH_FLAGS.ENABLED]: await this.isEnabled(),
      [GROWTH_FLAGS.MONITOR_ONLY]: await this.isMonitorOnly(),
      [GROWTH_FLAGS.WORKERS]: await this.isWorkersFlagEnabled(),
      [GROWTH_FLAGS.OUTBOX_RELAY]: await this.isOutboxRelayFlagEnabled(),
      [GROWTH_FLAGS.EMAIL]: await this.flag(GROWTH_FLAGS.EMAIL),
      [GROWTH_FLAGS.NOTIFICATIONS]: await this.flag(GROWTH_FLAGS.NOTIFICATIONS),
      [GROWTH_FLAGS.CRM]: await this.flag(GROWTH_FLAGS.CRM),
      [GROWTH_FLAGS.ANALYTICS]: await this.flag(GROWTH_FLAGS.ANALYTICS),
      [GROWTH_FLAGS.SEO]: await this.flag(GROWTH_FLAGS.SEO),
      [GROWTH_FLAGS.AI]: await this.flag(GROWTH_FLAGS.AI),
      // Phase 4/5/5C — exposés pour la vérification read-after-write de l'opérateur.
      [GROWTH_FLAGS.ML_ENABLED]: await this.isMlEnabled(),
      [GROWTH_FLAGS.ML_SHADOW]: await this.isMlShadowEnabled(),
      [GROWTH_FLAGS.ML_TRAINING]: await this.isMlTrainingEnabled(),
      [GROWTH_FLAGS.ML_INFERENCE]: await this.isMlInferenceEnabled(),
      [GROWTH_FLAGS.TEMPORAL_ENABLED]: await this.isTemporalCollectionEnabled(),
      [GROWTH_FLAGS.TEMPORAL_SCHEDULER]: await this.isTemporalSchedulerEnabled(),
      [GROWTH_FLAGS.TEMPORAL_EVENT_DRIVEN]: await this.isTemporalEventDrivenEnabled(),
      [GROWTH_FLAGS.TEMPORAL_BACKFILL]: await this.isTemporalBackfillEnabled(),
    };
  }
}
