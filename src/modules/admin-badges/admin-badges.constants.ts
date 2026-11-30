/**
 * Registre des signaux « nouveautés » de la sidebar Admin — VÉRIFIÉS dans le code métier
 * (statuts, colonnes, portée confirmés). Chaque signal = une table métier existante ;
 * un « événement » = une ligne dont l'id stable est `"<menuKey>:<pk>"`.
 *
 * Portée (scope) : la sidebar ADMIN n'admet que admin/super_admin (Admin.jsx failsafe +
 * RolesGuard). Les rôles superviseur/huissier utilisent des applications séparées
 * (supervisor.mazadtn.com, espace huissier) avec leur propre barre latérale. Les compteurs
 * ci-dessous sont donc GLOBAUX (admin). Si la fonctionnalité était un jour étendue à ces
 * rôles, brancher ici un prédicat de périmètre (common/supervisor-scope.util.ts
 * `supervisorSaleIds`, ou `sales.assigned_bailiff_id`) — champ `scope` prévu à cet effet.
 *
 * V1 = files D'ACTION bornées (un item résolu quitte le décompte). Les journaux insert-only
 * à fort volume (security_events, activity_logs) sont présents mais `enabled:false` : un badge
 * « nouveauté » dessus afficherait en permanence 99+ (bruit) — à activer sur décision produit.
 *
 * `tsExpr` = instant de l'événement (comparé à la baseline d'activation). `activeWhere` = état
 * « à traiter » (nouveauté encore pertinente). `pk` = clé primaire (id). `sectionId` doit
 * correspondre au groupe de la sidebar (AdminSidebar SECTIONS) pour l'agrégation parent.
 */
export interface BadgeSignal {
  menuKey: string;
  sectionId: string;
  table: string; // table qualifiée (schéma mazadtn)
  pk: string; // colonne clé primaire (castée en text pour l'event_id)
  tsExpr: string; // expression timestamptz de l'instant de l'événement
  activeWhere: string; // prédicat SQL de l'état « nouveauté à traiter »
  enabled: boolean; // V1 : seuls les signaux bornés et vérifiés
  label: string; // documentation (sens métier exact)
}

export const BADGE_SIGNALS: BadgeSignal[] = [
  {
    // Panneau « Supervision juridique » (AdminLegalReviewPanel mode=supervision) : affiche
    // les reviews status IN (pending, resubmitted). « Vente soumise » = pending (nouvellement
    // flaggée), resubmitted = retournée au superviseur. ⇒ activeWhere aligné sur ce panneau.
    menuKey: 'supervision',
    sectionId: 'validation',
    table: 'mazadtn.legal_reviews',
    pk: 'id',
    tsExpr: 'created_at',
    activeWhere: `status IN ('pending','resubmitted')`,
    enabled: true,
    label: 'Vente soumise / renvoyée au superviseur (legal_reviews.status pending|resubmitted).',
  },
  {
    // Panneau « Validation Huissier » (AdminLegalReviewPanel mode=bailiff) : affiche les
    // reviews status IN (assigned, in_review). File de l'huissier (déjà assignées). ⇒ aligné.
    menuKey: 'validation-huissier',
    sectionId: 'validation',
    table: 'mazadtn.legal_reviews',
    pk: 'id',
    tsExpr: 'created_at',
    activeWhere: `status IN ('assigned','in_review')`,
    enabled: true,
    label: 'Vente assignée à l\'huissier en attente de validation (legal_reviews assigned|in_review).',
  },
  {
    menuKey: 'cancellations',
    sectionId: 'ventes',
    table: 'mazadtn.cancellation_requests',
    pk: 'id',
    tsExpr: 'created_at',
    activeWhere: `status = 'REQUESTED'`,
    enabled: true,
    label: 'Demande d\'annulation initiale (cancellation_requests.status=REQUESTED).',
  },
  {
    menuKey: 'unpaid-defaults',
    sectionId: 'exploitation',
    table: 'mazadtn.payments',
    pk: 'id',
    tsExpr: 'created_at',
    // Parité stricte avec le panneau Dunning (getAdminDunningOverview) : onglet Impayés =
    // status='overdue' ; onglet Défauts = status='cancelled' AND notes ILIKE '%Défaut de
    // paiement%' (seul `processDefaultedPayments` pose ce statut+note). On exclut donc un
    // 'cancelled' sans cette note (jamais affiché ⇒ non acquittable) pour que tout événement
    // compté soit affichable et acquittable.
    activeWhere: `(status = 'overdue' OR (status = 'cancelled' AND notes ILIKE '%Défaut de paiement%'))`,
    enabled: true,
    // NB : 'overdue' = impayé en retard (relance) ; 'cancelled'+note = DÉFAUT de paiement du
    // gagnant (forfait J+5), PAS un échec de passerelle ni une annulation de vente.
    label: 'Impayés & défauts (overdue=retard / cancelled+note défaut gagnant) — parité panneau Dunning.',
  },
  {
    menuKey: 'support',
    sectionId: 'exploitation',
    table: 'mazadtn.support_tickets',
    pk: 'id',
    tsExpr: 'created_at',
    activeWhere: `status = 'open'`,
    enabled: true,
    label: 'Ticket support nouvellement ouvert (support_tickets.status=open).',
  },
  {
    menuKey: 'lot-questions',
    sectionId: 'exploitation',
    table: 'mazadtn.lot_questions',
    pk: 'id',
    tsExpr: 'created_at',
    activeWhere: `status = 'open'`,
    enabled: true,
    // Distinction documentée : l'ancien badge Admin.jsx = « backlog » (nb de questions
    // ouvertes, absolu, identique pour tous). Ici = nouveauté NON VUE par l'admin connecté
    // (créée après baseline, pas encore acquittée). Données non scopées ⇒ mêmes candidats
    // pour tous les admins ; seul l'acquittement est par admin.
    label: 'Question lot ouverte (lot_questions.status=open) — nouveauté non vue (≠ backlog).',
  },
  {
    menuKey: 'fraud-control',
    sectionId: 'exploitation',
    table: 'mazadtn.fraud_alerts',
    pk: 'id',
    tsExpr: 'created_at',
    activeWhere: `status = 'open'`,
    enabled: true,
    label: 'Alerte fraude ouverte/non triée (fraud_alerts.status=open, monitor-only).',
  },
  {
    menuKey: 'exploitation-errors',
    sectionId: 'exploitation',
    table: 'mazadtn.ops_error_events',
    pk: 'id',
    tsExpr: 'last_seen_at', // upserté par empreinte ⇒ instant pertinent = dernière occurrence
    activeWhere: `acknowledged_at IS NULL`,
    enabled: true,
    // Inerte tant que OPS_ERROR_WATCHER_ENABLED=false (table vide ⇒ compteur 0).
    label: 'Incident backend non acquitté (ops_error_events.acknowledged_at IS NULL).',
  },
  {
    menuKey: 'crm-relances',
    sectionId: 'crm',
    table: 'mazadtn.crm_relances',
    pk: 'id',
    tsExpr: 'created_at',
    activeWhere: `status = 'todo'`,
    enabled: true,
    // Menu masqué/404 si CRM désactivé (CrmEnabledGuard côté CRM) ; le compteur reste inoffensif.
    label: 'Relance CRM à faire (crm_relances.status=todo).',
  },
  // ── Présents mais DÉSACTIVÉS en V1 (journaux insert-only à fort volume) ──
  {
    menuKey: 'sec-events',
    sectionId: 'audit',
    table: 'mazadtn.security_events',
    pk: 'id',
    tsExpr: 'created_at',
    activeWhere: `TRUE`,
    enabled: false,
    label: 'Événements sécurité (insert-only) — désactivé V1 (volume → bruit).',
  },
  {
    menuKey: 'activity',
    sectionId: 'audit',
    // created_at est un `timestamp` (sans tz) ⇒ normaliser en UTC pour comparer à la baseline.
    table: 'mazadtn.activity_logs',
    pk: 'id',
    tsExpr: `(created_at AT TIME ZONE 'UTC')`,
    activeWhere: `TRUE`,
    enabled: false,
    label: 'Journal d\'activité (append-only) — désactivé V1 (volume → bruit).',
  },
];

/** Signaux actifs en V1 (le reste est documenté mais ne produit aucun badge). */
export function activeSignals(): BadgeSignal[] {
  return BADGE_SIGNALS.filter((s) => s.enabled);
}

export function signalByMenuKey(menuKey: string): BadgeSignal | undefined {
  return BADGE_SIGNALS.find((s) => s.enabled && s.menuKey === menuKey);
}

export function isBadgesEnabled(): boolean {
  return (process.env.ADMIN_BADGES_ENABLED || 'false').toLowerCase() === 'true';
}
