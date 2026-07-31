/**
 * F1.2D — Contrôle Fraude. Énumérations (valeurs miroir des colonnes varchar).
 * Mode ALERTE + ANALYSE uniquement — aucune sanction/blocage automatique.
 */

export enum FraudAlertType {
  MULTIPLE_ACCOUNTS = 'multiple_accounts',
  SUSPICIOUS_BIDDING = 'suspicious_bidding',
  BID_SHILLING = 'bid_shilling',
  PAYMENT_RISK = 'payment_risk',
  SELLER_RISK = 'seller_risk',
  BUYER_RISK = 'buyer_risk',
  REPEATED_CANCELLATIONS = 'repeated_cancellations',
  ABNORMAL_ACTIVITY = 'abnormal_activity',
}

export enum FraudSeverity {
  LOW = 'low',
  MEDIUM = 'medium',
  HIGH = 'high',
  CRITICAL = 'critical',
}

export enum FraudAlertStatus {
  OPEN = 'open',
  INVESTIGATING = 'investigating',
  RESOLVED = 'resolved',
  DISMISSED = 'dismissed',
}

/** Statuts « actifs » (à traiter) pour les compteurs KPI. */
export const FRAUD_ACTIVE_STATUSES: FraudAlertStatus[] = [
  FraudAlertStatus.OPEN,
  FraudAlertStatus.INVESTIGATING,
];

/** Type d'événement journalisé sur le fil d'une alerte. */
export enum FraudEventType {
  CREATED = 'created',
  COMMENT = 'comment',
  STATUS = 'status',
  ASSIGN = 'assign',
  RESOLVE = 'resolve',
  DISMISS = 'dismiss',
}
