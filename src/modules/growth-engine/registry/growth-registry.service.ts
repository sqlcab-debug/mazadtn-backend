import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';

/**
 * GrowthRegistryService — Event Schema Registry (P4) + Version Registry (P5)
 * + Priority Matrix (P6) + KPI Catalog (P11).
 *
 * Seed idempotent des registres au démarrage (source de vérité versionnée),
 * puis lecture. Aucune action externe. 100 % additif.
 */
@Injectable()
export class GrowthRegistryService implements OnModuleInit {
  private readonly logger = new Logger('GrowthRegistry');
  constructor(@InjectDataSource() private readonly ds: DataSource) {}

  // Événements P0 (voir docs/growth-engine/G0.1B/05). Payload NON sensible.
  private readonly SCHEMAS: Array<{
    event_type: string;
    producer: string;
    consumers: string[];
    is_pii_safe: boolean;
    allowed: string[];
    forbidden: string[];
    description: string;
  }> = [
    { event_type: 'user.registered', producer: 'AuthService', consumers: ['crm', 'analytics'], is_pii_safe: true, allowed: ['userId', 'role', 'accountType', 'city'], forbidden: ['email', 'phone', 'passwordHash'], description: 'Nouvel inscrit' },
    { event_type: 'user.email_verified', producer: 'AuthService', consumers: ['analytics', 'crm'], is_pii_safe: true, allowed: ['userId'], forbidden: ['email'], description: 'Email vérifié' },
    { event_type: 'sale.published', producer: 'SalesService', consumers: ['notifications', 'seo'], is_pii_safe: true, allowed: ['saleId', 'title', 'startsAt', 'endsAt'], forbidden: [], description: 'Vente publiée' },
    { event_type: 'sale.activated', producer: 'SalesCron', consumers: ['notifications', 'alerts'], is_pii_safe: true, allowed: ['saleId'], forbidden: [], description: 'Vente activée' },
    { event_type: 'lot.activated', producer: 'SalesCron', consumers: ['alerts'], is_pii_safe: true, allowed: ['lotId', 'saleId', 'startingPrice'], forbidden: [], description: 'Lot activé' },
    { event_type: 'bid.placed', producer: 'BidsService', consumers: ['analytics', 'crm'], is_pii_safe: true, allowed: ['lotId', 'bidId', 'amount', 'bidderUserId'], forbidden: ['userEmail', 'userName'], description: 'Enchère placée' },
    { event_type: 'bid.outbid', producer: 'BidsService', consumers: ['notifications', 'analytics'], is_pii_safe: true, allowed: ['lotId', 'previousBidderUserId', 'newAmount'], forbidden: ['email'], description: 'Enchérisseur surenchéri' },
    { event_type: 'payment.created', producer: 'PaymentsService', consumers: ['emails', 'crm'], is_pii_safe: true, allowed: ['paymentId', 'lotId', 'winnerUserId', 'totalAmount', 'deadline'], forbidden: ['winnerEmail'], description: 'Paiement gagnant créé' },
    { event_type: 'payment.overdue', producer: 'PaymentsService', consumers: ['payments-followup', 'crm'], is_pii_safe: true, allowed: ['paymentId', 'winnerUserId', 'daysLate'], forbidden: ['winnerEmail'], description: 'Paiement en retard' },
    { event_type: 'payment.completed', producer: 'PaymentsService', consumers: ['crm', 'analytics'], is_pii_safe: true, allowed: ['paymentId', 'winnerUserId', 'totalAmount'], forbidden: [], description: 'Paiement réglé' },
    { event_type: 'user_alert.matched', producer: 'UserAlertsService', consumers: ['alerts'], is_pii_safe: true, allowed: ['userId', 'lotIds', 'alertId'], forbidden: ['email'], description: 'Alerte utilisateur déclenchée' },
  ];

  // Matrice de priorité (P6).
  private readonly PRIORITY: Array<{
    event_type: string; priority: string; realtime: boolean; target_queue: string;
    retry: boolean; dlq: boolean; sla_seconds: number; consumers: string[]; initial_mode: string;
  }> = [
    { event_type: 'bid.outbid', priority: 'P0', realtime: true, target_queue: 'notifications', retry: true, dlq: true, sla_seconds: 30, consumers: ['notifications', 'analytics', 'crm'], initial_mode: 'shadow' },
    { event_type: 'payment.overdue', priority: 'P0', realtime: false, target_queue: 'payments-followup', retry: true, dlq: true, sla_seconds: 3600, consumers: ['payments-followup', 'crm'], initial_mode: 'shadow' },
    { event_type: 'payment.created', priority: 'P0', realtime: false, target_queue: 'emails', retry: true, dlq: true, sla_seconds: 300, consumers: ['emails', 'crm'], initial_mode: 'shadow' },
    { event_type: 'user.registered', priority: 'P0', realtime: false, target_queue: 'crm', retry: true, dlq: true, sla_seconds: 600, consumers: ['crm', 'analytics'], initial_mode: 'shadow' },
    { event_type: 'user.email_verified', priority: 'P0', realtime: false, target_queue: 'analytics', retry: true, dlq: true, sla_seconds: 600, consumers: ['analytics', 'crm'], initial_mode: 'shadow' },
    { event_type: 'sale.published', priority: 'P0', realtime: false, target_queue: 'notifications', retry: true, dlq: true, sla_seconds: 900, consumers: ['notifications', 'seo'], initial_mode: 'shadow' },
    { event_type: 'sale.activated', priority: 'P0', realtime: false, target_queue: 'notifications', retry: true, dlq: true, sla_seconds: 300, consumers: ['notifications', 'alerts'], initial_mode: 'shadow' },
    { event_type: 'lot.activated', priority: 'P0', realtime: false, target_queue: 'alerts', retry: true, dlq: true, sla_seconds: 300, consumers: ['alerts'], initial_mode: 'shadow' },
    { event_type: 'bid.placed', priority: 'P0', realtime: false, target_queue: 'analytics', retry: true, dlq: true, sla_seconds: 600, consumers: ['analytics', 'crm'], initial_mode: 'shadow' },
    { event_type: 'payment.completed', priority: 'P0', realtime: false, target_queue: 'crm', retry: true, dlq: true, sla_seconds: 600, consumers: ['crm', 'analytics'], initial_mode: 'shadow' },
    { event_type: 'user_alert.matched', priority: 'P0', realtime: false, target_queue: 'alerts', retry: true, dlq: true, sla_seconds: 600, consumers: ['alerts'], initial_mode: 'shadow' },
  ];

  // Catalogue KPI (P11).
  private readonly KPIS: Array<{ key: string; label: string; category: string; unit: string; formula: string; placeholder?: boolean }> = [
    { key: 'visitor_to_signup_rate', label: 'Visiteur → inscription', category: 'acquisition', unit: '%', formula: 'signups / visitors' },
    { key: 'signup_to_verified_rate', label: 'Inscription → email vérifié', category: 'activation', unit: '%', formula: 'verified / signups' },
    { key: 'verified_to_bidder_rate', label: 'Vérifié → enchérisseur', category: 'activation', unit: '%', formula: 'bidders / verified' },
    { key: 'bidder_to_winner_rate', label: 'Enchérisseur → gagnant', category: 'conversion', unit: '%', formula: 'winners / bidders' },
    { key: 'payment_overdue_rate', label: 'Taux d\'impayés', category: 'revenu', unit: '%', formula: 'overdue / payments' },
    { key: 'average_payment_delay', label: 'Délai moyen de paiement', category: 'revenu', unit: 'jours', formula: 'avg(paid_at - created_at)' },
    { key: 'lots_per_sale', label: 'Lots par vente', category: 'activité', unit: 'nb', formula: 'lots / sales' },
    { key: 'bids_per_lot', label: 'Enchères par lot', category: 'engagement', unit: 'nb', formula: 'bids / lots' },
    { key: 'average_final_price', label: 'Prix d\'adjudication moyen', category: 'revenu', unit: 'TND', formula: 'avg(current_price sold)' },
    { key: 'seller_activation_rate', label: 'Activation vendeurs', category: 'offre', unit: '%', formula: 'active_sellers / sellers' },
    { key: 'sale_publication_delay', label: 'Délai de publication vente', category: 'ops', unit: 'jours', formula: 'avg(published_at - created_at)' },
    { key: 'bailiff_validation_delay', label: 'Délai validation huissier', category: 'ops', unit: 'jours', formula: 'avg(published_at - assigned_at)' },
    { key: 'email_open_rate', label: 'Taux d\'ouverture email', category: 'marketing', unit: '%', formula: 'opens / sends' },
    { key: 'email_click_rate', label: 'Taux de clic email', category: 'marketing', unit: '%', formula: 'clicks / sends' },
    { key: 'campaign_conversion_rate', label: 'Conversion campagne', category: 'marketing', unit: '%', formula: 'conversions / recipients' },
    { key: 'user_retention_30d', label: 'Rétention 30 j', category: 'rétention', unit: '%', formula: 'active_d30 / cohort' },
    { key: 'repeat_buyer_rate', label: 'Acheteurs récurrents', category: 'rétention', unit: '%', formula: 'repeat / buyers' },
    { key: 'cac_placeholder', label: 'CAC (placeholder)', category: 'finance', unit: 'TND', formula: 'ad_spend / new_customers', placeholder: true },
    { key: 'ltv_placeholder', label: 'LTV (placeholder)', category: 'finance', unit: 'TND', formula: 'avg_margin * lifetime', placeholder: true },
  ];

  async onModuleInit(): Promise<void> {
    try {
      await this.seed();
    } catch (e: any) {
      this.logger.warn(`Seed registres échoué (non bloquant): ${e?.message}`);
    }
  }

  private async seed(): Promise<void> {
    for (const s of this.SCHEMAS) {
      const schemaJson = JSON.stringify({ allowed: s.allowed, forbidden: s.forbidden, version: 1 });
      await this.ds.query(
        `INSERT INTO mazadtn.growth_event_schemas (event_type, version, schema_json, status, description, producer, consumers, is_pii_safe)
         VALUES ($1,1,$2,'ACTIVE',$3,$4,$5,$6)
         ON CONFLICT (event_type, version) DO UPDATE SET schema_json=EXCLUDED.schema_json, consumers=EXCLUDED.consumers, is_pii_safe=EXCLUDED.is_pii_safe`,
        [s.event_type, schemaJson, s.description, s.producer, JSON.stringify(s.consumers), s.is_pii_safe],
      );
      await this.ds.query(
        `INSERT INTO mazadtn.growth_event_versions (event_type, version, change_type, compatible, supported_by, notes)
         SELECT $1,1,'initial',true,$2,'Version initiale'
         WHERE NOT EXISTS (SELECT 1 FROM mazadtn.growth_event_versions WHERE event_type=$1 AND version=1)`,
        [s.event_type, JSON.stringify(['worker-v1'])],
      );
    }
    for (const p of this.PRIORITY) {
      await this.ds.query(
        `INSERT INTO mazadtn.growth_event_priority (event_type, priority, realtime, target_queue, retry, dlq, sla_seconds, consumers, initial_mode)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
         ON CONFLICT (event_type) DO UPDATE SET priority=EXCLUDED.priority, realtime=EXCLUDED.realtime, target_queue=EXCLUDED.target_queue, sla_seconds=EXCLUDED.sla_seconds, consumers=EXCLUDED.consumers`,
        [p.event_type, p.priority, p.realtime, p.target_queue, p.retry, p.dlq, p.sla_seconds, JSON.stringify(p.consumers), p.initial_mode],
      );
    }
    for (const k of this.KPIS) {
      await this.ds.query(
        `INSERT INTO mazadtn.growth_kpis (key, label, description, category, unit, formula, is_placeholder)
         VALUES ($1,$2,$3,$4,$5,$6,$7)
         ON CONFLICT (key) DO UPDATE SET label=EXCLUDED.label, formula=EXCLUDED.formula`,
        [k.key, k.label, k.label, k.category, k.unit, k.formula, !!k.placeholder],
      );
    }
    this.logger.log(`Registres seedés : ${this.SCHEMAS.length} schemas, ${this.PRIORITY.length} priorités, ${this.KPIS.length} KPIs.`);
  }

  // ─── Lecture ───
  listSchemas() {
    return this.ds.query(`SELECT * FROM mazadtn.growth_event_schemas ORDER BY event_type, version`);
  }
  listVersions() {
    return this.ds.query(`SELECT * FROM mazadtn.growth_event_versions ORDER BY event_type, version`);
  }
  listPriority() {
    return this.ds.query(`SELECT * FROM mazadtn.growth_event_priority ORDER BY priority, event_type`);
  }
  listKpis() {
    return this.ds.query(`SELECT * FROM mazadtn.growth_kpis ORDER BY category, key`);
  }
}
