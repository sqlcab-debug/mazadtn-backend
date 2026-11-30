import { Module } from '@nestjs/common';
import { APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { PresenceInterceptor } from './common/interceptors/presence.interceptor';
import { MediaUrlInterceptor } from './common/interceptors/media-url.interceptor';
import { ScheduleModule } from '@nestjs/schedule';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ThrottlerModule } from '@nestjs/throttler';
import { ProxyThrottlerGuard } from './common/guards/proxy-throttler.guard';
import { AppController } from './app.controller';

import { SellersModule } from './modules/sellers/sellers.module';
import { CategoriesModule } from './modules/categories/categories.module';
import { LotsModule } from './modules/lots/lots.module';
import { UsersModule } from './modules/users/users.module';
import { AuthModule } from './modules/auth/auth.module';
import { SettingsModule } from './modules/settings/settings.module';
import { ActivityLogsModule } from './modules/activity-logs/activity-logs.module';
import { UploadsModule } from './modules/uploads/uploads.module';
import { BidsModule } from './modules/bids/bids.module';
import { SalesModule } from './modules/sales/sales.module';

import { LotPhotosModule } from './modules/lot-photos/lot-photos.module';

import { SellerSpaceModule } from './modules/seller-space/seller-space.module';
import { EmailModule } from './modules/email/email.module';
import { ContactModule } from './modules/contact/contact.module';
import { IntegrationsModule } from './modules/integrations/integrations.module';
import { DocumentsModule } from './modules/documents/documents.module';
import { PricingModule } from './modules/pricing/pricing.module';
import { SecurityModule } from './modules/security/security.module';
import { CgvModule } from './modules/cgv/cgv.module';
import { AddressesModule } from './modules/addresses/addresses.module';
import { PaymentsModule } from './modules/payments/payments.module';
import { BankingConfigurationModule } from './modules/banking-configuration/banking-configuration.module';
import { AnalyticsModule } from './modules/analytics/analytics.module';
import { FavoritesModule } from './modules/favorites/favorites.module';
import { MarketingContentModule } from './modules/marketing-content/marketing-content.module';
import { CampaignManagerModule } from './modules/campaign-manager/campaign-manager.module';
import { DecisionEngineModule } from './modules/decision-engine/decision-engine.module';
import { MLReadinessModule } from './modules/ml-readiness/ml-readiness.module';
import { TemporalCollectionModule } from './modules/temporal-collection/temporal-collection.module';
import { SitemapModule } from './modules/sitemap/sitemap.module';
import { PrerenderModule } from './modules/prerender/prerender.module';
import { SmsModule } from './modules/sms/sms.module';
import { SaleRegistrationsModule } from './modules/sale-registrations/sale-registrations.module';
import { SellerReviewsModule } from './modules/seller-reviews/seller-reviews.module';
import { CronModule } from './modules/cron/cron.module';
import { UserAlertsModule } from './modules/user-alerts/user-alerts.module';
import { SupervisorsModule } from './modules/supervisors/supervisors.module';
import { CancellationsModule } from './modules/cancellations/cancellations.module';
import { LegalModule } from './modules/legal/legal.module';
import { VersioningModule } from './modules/versioning/versioning.module';
import { WorkflowControlModule } from './modules/workflow-control/workflow-control.module';
import { LegalDocumentsModule } from './modules/legal-documents/legal-documents.module'; // Phase PV 2026-05-26
import { SellerSettlementModule } from './modules/seller-settlement/seller-settlement.module'; // F0.3 — État de règlement vendeur
import { BailiffBillingModule } from './modules/bailiff-billing/bailiff-billing.module'; // Sprint Facturation Huissier 2026-06
import { SupportModule } from './modules/support/support.module'; // F1.3 — Support Client (Incrément 1, additif)
import { CrmModule } from './modules/crm/crm.module'; // CRM Admin MVP — gated CRM_ENABLED (additif, isolé)
import { LeadsModule } from './modules/leads/leads.module'; // Import leads (FB) → compte + CRM, gated LEAD_IMPORT_ENABLED (additif)
import { GrowthFoundationsModule } from './modules/growth-foundations/growth-foundations.module'; // G0.2 — fondations event-driven (gated OFF)
import { GrowthEngineModule } from './modules/growth-engine/growth-engine.module'; // G0.3 — cœur Growth (consent/segmentation/campaigns/tracking/feed) gated OFF, monitor-only
import { GrowthAlertsModule } from './modules/growth-alerts/growth-alerts.module'; // G1.1 — Smart Alerts Engine (shadow, gated OFF, aucun envoi)
import { GrowthInterestsModule } from './modules/growth-interests/growth-interests.module'; // G1.2A — Interest Graph Engine (shadow, gated OFF, profils d'intérêt)
import { GrowthRecommendationsModule } from './modules/growth-recommendations/growth-recommendations.module'; // G1.2B — Recommendation Core (shadow, gated OFF, explicable)
import { GrowthRecommendationsActivationModule } from './modules/growth-recommendations-activation/growth-recommendations-activation.module'; // G1.3 — Activation shadow (Smart Alerts + Homepage consumers)
import { GrowthSeoModule } from './modules/growth-seo/growth-seo.module'; // G1.4 — SEO Intelligence Engine (shadow, gated OFF, ne publie rien)
import { GrowthExperimentsModule } from './modules/growth-experiments/growth-experiments.module'; // G1.4A — Feature Management Platform (gated OFF, aucune expé active)
import { GrowthPlacementsModule } from './modules/growth-placements/growth-placements.module'; // G2.1 — Placement Engine (shadow, gated OFF, aucun affichage réel)
import { GrowthReadinessModule } from './modules/growth-readiness/growth-readiness.module'; // G2.3 — Production Readiness (validation, whitelist, pipeline, drill)
import { WorkflowAuditModule } from './modules/workflow-audit/workflow-audit.module'; // Sprint V2 — Moteur d'audit Workflow READ-ONLY, gated WORKFLOW_AUDIT_ENABLED OFF
import { CreatifyModule } from './modules/creatify/creatify.module'; // Connecteur Creatify (vidéos marketing IA, ARABIC_ONLY), gated CREATIFY_ENABLED OFF
import { OpsMonitoringModule } from './modules/ops-monitoring/ops-monitoring.module'; // Gardien d'exploitation (capture 5xx → cockpit + ticket support), gated OPS_ERROR_WATCHER_ENABLED OFF
import { AdminBadgesModule } from './modules/admin-badges/admin-badges.module'; // Pastilles de nouveautés sidebar Admin — ADDITIF, gated ADMIN_BADGES_ENABLED OFF, lecture seule signaux + état lu par admin
import { FraudControlModule } from './modules/fraud-control/fraud-control.module'; // F1.2D — Contrôle Fraude (alerte+analyse, additif)
import { SecurityEngineModule } from './modules/security-engine/security-engine.module'; // SPRINT 6 — guard global monitor-only (inerte tant que flags OFF)
import { MigrationsService } from './database/migrations.service';

import { JwtAuthGuard } from './modules/auth/guards/jwt-auth.guard';

@Module({
  imports: [
    ScheduleModule.forRoot(),
    ThrottlerModule.forRoot([{
      // NB: le nom DOIT être 'default' pour matcher les @Throttle({ default: {...} })
      // des contrôleurs (login 10/min, register 5/min, …). Nommé 'global' auparavant,
      // les overrides par route étaient donc ignorés (tout retombait sur 120/min).
      name: 'default',
      ttl: 60000,   // 1-minute window
      limit: 120,   // 120 requests per minute (défaut global, par IP client réelle)
    }]),
    SellerSpaceModule,
    LotPhotosModule,
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: '.env',
    }),

    TypeOrmModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        type: 'postgres',
        host: config.get<string>('DB_HOST'),
        port: parseInt(config.get<string>('DB_PORT', '5432'), 10),
        username: config.get<string>('DB_USER'),
        password: config.get<string>('DB_PASSWORD'),
        database: config.get<string>('DB_NAME'),
        autoLoadEntities: true,
        // SECURITY: synchronize MUST be false in production AND in preprod (managed env) to
        // avoid accidental schema drift/data loss. Only genuine local dev/test may synchronize.
        // (PREPROD uses controlled DDL migrations, exactly like PROD — cf. ADR-035.)
        synchronize: ['development', 'dev', 'test', 'local'].includes(
          (config.get<string>('NODE_ENV', 'development') || '').toLowerCase(),
        ),
        // TLS for managed databases (PROD + PREPROD RDS). Local dev/test = no TLS.
        ssl: ['production', 'prod', 'preprod'].includes((config.get<string>('NODE_ENV') || '').toLowerCase())
          ? { rejectUnauthorized: false }
          : false,
      }),
    }),

    SellersModule,
    CategoriesModule,
    LotsModule,
    UsersModule,
    AuthModule,
    SettingsModule,
    ActivityLogsModule,
    UploadsModule,
    BidsModule,
    SalesModule,
    EmailModule,
    ContactModule,
    IntegrationsModule,
    DocumentsModule,
    PricingModule,
    SecurityModule,
    CgvModule,
    AddressesModule,
    PaymentsModule,
    BankingConfigurationModule,
    AnalyticsModule,
    FavoritesModule,
    MarketingContentModule,
    CampaignManagerModule,
    DecisionEngineModule,
    MLReadinessModule,
    TemporalCollectionModule,
    SitemapModule,
    PrerenderModule,
    SmsModule,
    SaleRegistrationsModule,
    SellerReviewsModule,
    CronModule,
    UserAlertsModule,
    SupervisorsModule,
    CancellationsModule,
    LegalModule,
    VersioningModule,
    WorkflowControlModule, // Phase 2-3 — Workflow Control Center (health checks + validation rules + scan)
    LegalDocumentsModule,  // Phase PV 2026-05-26 — Procès-Verbaux Numériques d'Huissier
    BailiffBillingModule,  // Sprint Facturation Huissier 2026-06 — gated par BAILIFF_BILLING_ENABLED
    SellerSettlementModule, // F0.3 — État de règlement vendeur (gaté FINANCIAL_SETTLEMENT_ENGINE_ENABLED)
    SupportModule,          // F1.3 — Support Client (Incrément 1) — tables support_tickets / support_ticket_messages
    FraudControlModule,     // F1.2D — Contrôle Fraude (EXPLOITATION) — tables fraud_alerts / fraud_alert_events
    CrmModule,              // CRM Admin MVP — gated par CRM_ENABLED — table crm_client_profiles (isolée, additive)
    LeadsModule,            // Import leads (FB Lead Ads) → compte provisionné + CRM — gated LEAD_IMPORT_ENABLED (additif)
    SecurityEngineModule,   // SPRINT 6 — Risk Engine + SecurityRiskGuard global MONITOR ONLY (flags OFF par défaut)
    GrowthFoundationsModule, // Sprint G0.2 — Fondations event-driven (outbox/queue/workers) ADDITIF, gated OFF par défaut, INERTE sans ENV
    GrowthEngineModule,      // Sprint G0.3 — Cœur Growth (consent RGPD, registres, segmentation, campaigns, tracking, feed, dashboard, kill-switch) ADDITIF, OFF/monitor-only, aucun appel externe
    GrowthAlertsModule,      // Sprint G1.1 — Smart Alerts Engine (matching/frequency/priorité/scheduler/consent) ADDITIF, gated growth.alerts.enabled OFF, SHADOW, AUCUN envoi
    GrowthInterestsModule,   // Sprint G1.2A — Interest Graph Engine (signals/scoring 0-100/decay/segments) ADDITIF, gated growth.interests.enabled OFF, SHADOW, source unique de vérité des intérêts
    GrowthRecommendationsModule, // Sprint G1.2B — Recommendation Core (scoring explicable/cache/replay) ADDITIF, gated growth.recommendations.enabled OFF, SHADOW, seule source des recommandations
    GrowthRecommendationsActivationModule, // Sprint G1.3 — Activation shadow (Smart Alerts + Homepage consomment la reco) ADDITIF, tout OFF, aucun envoi/affichage forcé
    GrowthSeoModule,         // Sprint G1.4 — SEO Intelligence Engine (landing pages/meta/JSON-LD/sitemaps) ADDITIF, gated growth.seoEngine.enabled OFF, SHADOW, ne publie rien
    GrowthExperimentsModule, // Sprint G1.4A — Feature Management Platform (A/B, rollout, canary, guard rails, rollback auto) ADDITIF, gated growth.experiments.enabled OFF, aucune expé active
    GrowthPlacementsModule,  // Sprint G2.1 — Placement Engine (décide où/quoi/combien afficher via FeatureDecision + Reco Core) ADDITIF, gated growth.placements.enabled OFF, SHADOW, aucun affichage réel
    GrowthReadinessModule,   // Sprint G2.3 — Production Readiness (validation pipeline, whitelist testeurs internes, canary policy, rollback drill) ADDITIF, lecture seule
    WorkflowAuditModule,     // Sprint V2 — Moteur d'audit Workflow READ-ONLY (runs/findings) ADDITIF, gated WORKFLOW_AUDIT_ENABLED OFF, aucune mutation métier, aucun cron
    CreatifyModule,          // Connecteur Creatify (vidéos marketing IA, ARABIC_ONLY) — ADDITIF, gated CREATIFY_ENABLED OFF, secrets backend, action admin explicite
    OpsMonitoringModule,     // Gardien d'exploitation — capture 5xx (filtre APP_FILTER) → cockpit Exploitation + ticket support système. ADDITIF, gated OPS_ERROR_WATCHER_ENABLED OFF, table vide hors activation
    AdminBadgesModule,       // Pastilles de nouveautés sidebar Admin — ADDITIF, gated ADMIN_BADGES_ENABLED OFF, SQL brut lecture seule + tables admin_badge_* (état lu par admin), aucun couplage métier
  ],
  controllers: [AppController],
  providers: [
    // ─── H2: DENY BY DEFAULT ───────────────────────────────────────────────
    // JwtAuthGuard is applied globally. Every route that should be publicly
    // accessible MUST be decorated with @Public().
    {
      provide: APP_GUARD,
      useClass: JwtAuthGuard,
    },
    // Global rate-limiting guard (120 req/min default, overrideable with @Throttle).
    // ProxyThrottlerGuard clé sur la VRAIE IP client (CF-Connecting-IP / X-Forwarded-For)
    // et non l'IP de l'ALB — sinon tous les clients partagent le même quota.
    {
      provide: APP_GUARD,
      useClass: ProxyThrottlerGuard,
    },
    // Présence temps réel : rafraîchit users.last_seen_at sur chaque requête
    // authentifiée (fire-and-forget, throttlé 30 s) → KPI « Utilisateurs connectés ».
    {
      provide: APP_INTERCEPTOR,
      useClass: PresenceInterceptor,
    },
    // Réécrit les URLs S3 héritées → media.mazadtn.com dans les réponses JSON
    // (masque cloud/région/bucket ; réversible via MEDIA_REWRITE_ENABLED).
    {
      provide: APP_INTERCEPTOR,
      useClass: MediaUrlInterceptor,
    },
    // Migrations auto-exécutées au démarrage (IF NOT EXISTS — idempotentes)
    MigrationsService,
  ],
})
export class AppModule {}
