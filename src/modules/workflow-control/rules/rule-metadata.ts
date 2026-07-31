/**
 * Règles de validation métadonnées vente (Phase 2 — 2026-05-23)
 *
 * Vérifient les champs requis et la cohérence basique d'une vente.
 */
import { WorkflowViolation } from '../dto/workflow-violation.dto';
import { ValidationContext } from './index';

/** Titre obligatoire, non vide après trim. */
export function ruleTitleRequired(sale: any): WorkflowViolation[] {
  const title = String(sale.title ?? '').trim();
  if (!title) {
    return [{
      code: 'METADATA_TITLE_EMPTY',
      severity: 'high',
      category: 'metadata',
      title: 'Titre de vente manquant ou vide',
      description: 'Le titre est obligatoire pour identifier la vente dans le catalogue public et les recherches.',
      blocking: true,
      autoFixable: false,
    }];
  }
  if (title.length < 3) {
    return [{
      code: 'METADATA_TITLE_TOO_SHORT',
      severity: 'medium',
      category: 'metadata',
      title: 'Titre trop court',
      description: `Titre actuel "${title}" (${title.length} car.) — minimum recommandé 3 caractères.`,
      blocking: false,
      autoFixable: false,
    }];
  }
  return [];
}

/** Dates startsAt et endsAt cohérentes (startsAt < endsAt). */
export function ruleDatesCoherent(sale: any): WorkflowViolation[] {
  const out: WorkflowViolation[] = [];
  const starts = sale.starts_at || sale.startsAt;
  const ends = sale.ends_at || sale.endsAt;
  if (starts && ends) {
    const s = new Date(starts).getTime();
    const e = new Date(ends).getTime();
    if (!Number.isNaN(s) && !Number.isNaN(e) && s >= e) {
      out.push({
        code: 'METADATA_DATES_INVERTED',
        severity: 'high',
        category: 'metadata',
        title: 'Dates incohérentes — fin ≤ début',
        description: `startsAt (${new Date(s).toISOString()}) doit être strictement antérieur à endsAt (${new Date(e).toISOString()}).`,
        evidence: { startsAt: starts, endsAt: ends, deltaSeconds: (e - s) / 1000 },
        blocking: true,
        autoFixable: false,
      });
    }
  }
  // Statuts publics doivent avoir des dates
  const status = String(sale.status || '').toLowerCase();
  const publicStatuses = ['upcoming', 'active', 'published'];
  if (publicStatuses.includes(status) && !starts) {
    out.push({
      code: 'METADATA_STARTS_AT_MISSING',
      severity: 'high',
      category: 'metadata',
      title: 'startsAt manquant pour vente publique',
      description: `Une vente en statut "${status}" doit avoir une date de début.`,
      blocking: true,
    });
  }
  if (publicStatuses.includes(status) && !ends) {
    out.push({
      code: 'METADATA_ENDS_AT_MISSING',
      severity: 'high',
      category: 'metadata',
      title: 'endsAt manquant pour vente publique',
      description: `Une vente en statut "${status}" doit avoir une date de fin.`,
      blocking: true,
    });
  }
  return out;
}

/** Deposit amount ≥ 0 si défini. */
export function ruleDepositPositive(sale: any): WorkflowViolation[] {
  const deposit = sale.deposit_amount ?? sale.depositAmount;
  if (deposit === null || deposit === undefined) return [];
  const n = Number(deposit);
  if (Number.isNaN(n)) {
    return [{
      code: 'METADATA_DEPOSIT_NOT_NUMERIC',
      severity: 'high',
      category: 'metadata',
      title: 'Caution non numérique',
      description: `Valeur courante : "${deposit}" — la caution doit être un nombre.`,
      blocking: true,
    }];
  }
  if (n < 0) {
    return [{
      code: 'METADATA_DEPOSIT_NEGATIVE',
      severity: 'critical',
      category: 'metadata',
      title: 'Caution négative',
      description: `Valeur courante : ${n} ${sale.currency || 'TND'} — une caution ne peut pas être négative.`,
      evidence: { deposit: n },
      blocking: true,
      autoFixable: true,
    }];
  }
  return [];
}

/** Vendeur référencé via created_by (FK vers users). */
export function ruleSellerPresent(sale: any): WorkflowViolation[] {
  if (!sale.created_by && !sale.createdBy) {
    return [{
      code: 'METADATA_CREATOR_MISSING',
      severity: 'high',
      category: 'metadata',
      title: 'Aucun créateur enregistré',
      description: 'La vente n\'a pas de created_by — impossible d\'identifier le vendeur/responsable.',
      blocking: true,
    }];
  }
  return [];
}
