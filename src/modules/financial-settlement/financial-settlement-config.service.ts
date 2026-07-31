import { Injectable } from '@nestjs/common';

/**
 * Sprint F0 — Feature flag du Financial Settlement Engine (modèle TTC).
 *
 *  FINANCIAL_SETTLEMENT_ENGINE_ENABLED (env, défaut false)
 *    - false → comportement existant inchangé (aucun settlement créé).
 *    - true  → à la clôture d'un lot vendu, création d'un financial_settlement
 *              verrouillé (commissions TTC déduites, TVA extraite depuis le TTC,
 *              aucun frais acheteur).
 *
 * Rollback = repasser la variable à false. Aucune donnée supprimée.
 */
@Injectable()
export class FinancialSettlementConfigService {
  isEnabled(): boolean {
    return (
      (process.env.FINANCIAL_SETTLEMENT_ENGINE_ENABLED || 'false')
        .toString()
        .trim()
        .toLowerCase() === 'true'
    );
  }

  /** Taux de TVA par défaut (%). Paramétrable plus tard ; 19 % Tunisie. */
  defaultVatRate(): number {
    const v = Number(process.env.FINANCIAL_SETTLEMENT_VAT_PERCENT || 19);
    return Number.isFinite(v) && v >= 0 ? v : 19;
  }
}
