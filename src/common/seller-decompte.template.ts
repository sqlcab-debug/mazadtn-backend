import { MAZADTN_LEGAL } from './buyer-avis.template';
import { MAZADTN_LOGO_DATA_URI } from './mazadtn-logo.base64';

/**
 * DÉCOMPTE DE VERSEMENT VENDEUR (relevé de vente) — modèle courtier.
 *
 * Montre au vendeur ce que MazadTN lui verse pour une vente :
 *   Montant adjugé − Commission MazadTN (HT) − TVA 19 % sur la commission
 *   − Commission huissier (si vente judiciaire) = NET À VERSER.
 *
 * Les chiffres sont COPIÉS depuis financial_settlements (LOCKED) — AUCUN recalcul :
 * commission TTC = HT + TVA (TVA assise sur la commission), net = adjugé − comm. TTC
 * − comm. huissier TTC. Template PARTAGÉ e-mail + PDF.
 */
export interface SellerDecompteLot {
  lotNumber?: string | number | null;
  title?: string | null;
  adjudicationPrice: number;
  platformCommissionTtc: number;
  bailiffCommissionTtc: number;
  sellerNetAmount: number;
}

export interface SellerDecompte {
  saleId: string;
  saleTitle?: string | null;
  sellerName?: string | null;
  currency: string;
  vatRate: number;
  generatedAt: string; // ISO
  lots: SellerDecompteLot[];
  totals: {
    adjudication: number;
    platformCommissionHt: number;
    platformCommissionVat: number;
    platformCommissionTtc: number;
    bailiffCommissionTtc: number;
    sellerNetAmount: number;
  };
}

const fmt = (n: number) =>
  Number(n || 0).toLocaleString('fr-TN', { minimumFractionDigits: 3, maximumFractionDigits: 3 });
const frDate = (d: string | Date | null | undefined) =>
  d ? new Date(d).toLocaleDateString('fr-TN', { year: 'numeric', month: 'long', day: 'numeric' }) : '—';

export function buildSellerDecompteHtml(d: SellerDecompte): string {
  const L = MAZADTN_LEGAL;
  const t = d.totals;
  const hasBailiff = (t.bailiffCommissionTtc || 0) > 0;

  const rows = (d.lots || [])
    .map(
      (l, i) => `
        <tr>
          <td style="border:1px solid #333;padding:7px 8px;text-align:center;">${i + 1}</td>
          <td style="border:1px solid #333;padding:7px 8px;text-align:center;">${l.lotNumber ?? '—'}</td>
          <td style="border:1px solid #333;padding:7px 8px;">${l.title || 'Lot adjugé'}</td>
          <td style="border:1px solid #333;padding:7px 8px;text-align:right;">${fmt(l.adjudicationPrice)}</td>
          <td style="border:1px solid #333;padding:7px 8px;text-align:right;">${fmt(l.platformCommissionTtc)}</td>
          ${hasBailiff ? `<td style="border:1px solid #333;padding:7px 8px;text-align:right;">${fmt(l.bailiffCommissionTtc)}</td>` : ''}
          <td style="border:1px solid #333;padding:7px 8px;text-align:right;font-weight:700;">${fmt(l.sellerNetAmount)}</td>
        </tr>`,
    )
    .join('');

  return `<!DOCTYPE html>
<html lang="fr">
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>Décompte de versement vendeur — MazadTN</title></head>
<body style="margin:0;padding:0;background:#eef1f5;">
  <div style="max-width:820px;margin:24px auto;background:#fff;padding:40px 48px 34px;font-family:'Times New Roman',Georgia,serif;color:#111;box-shadow:0 4px 24px rgba(0,0,0,.10);">

    <!-- En-tête légal -->
    <div style="text-align:center;">
      <img src="${MAZADTN_LOGO_DATA_URI}" alt="MazadTN" style="max-width:240px;height:auto;margin:0 auto 8px;display:block;" />
      <div style="font-size:15px;font-weight:600;margin-top:2px;">${L.raison}</div>
      <div style="font-style:italic;font-size:13px;margin-top:2px;">Plateforme d'enchères en ligne — ${L.activite}</div>
      <div style="font-size:12px;margin-top:4px;">RC ${L.rc} — Matricule Fiscal ${L.mf} — Capital ${L.capital}</div>
      <div style="font-size:14px;font-weight:700;margin-top:8px;">${L.siege}</div>
      <div style="font-size:12px;">Tél : ${L.tel} — ${L.web}</div>
    </div>

    <!-- Métadonnées -->
    <table width="100%" style="margin-top:28px;font-size:13px;">
      <tr><td style="font-weight:700;width:54%;padding:2px 0;">DÉCOMPTE DE VERSEMENT VENDEUR</td><td style="padding:2px 0;">${d.sellerName || 'Vendeur'}</td></tr>
      <tr><td style="font-weight:700;padding:2px 0;">Vente : ${d.saleTitle || d.saleId}</td><td style="padding:2px 0;">Émis le ${frDate(d.generatedAt)}</td></tr>
      <tr><td style="padding:2px 0;">${d.lots.length} lot(s) adjugé(s)</td><td style="padding:2px 0;">Devise : ${d.currency}</td></tr>
    </table>

    <!-- Tableau des lots + cascade (MÊME table → colonnes alignées) -->
    <table width="100%" style="border-collapse:collapse;margin-top:20px;font-size:12.5px;table-layout:fixed;">
      <colgroup>
        <col style="width:5%;" />
        <col style="width:11%;" />
        <col />
        <col style="width:15%;" />
        <col style="width:15%;" />
        ${hasBailiff ? `<col style="width:14%;" />` : ''}
        <col style="width:15%;" />
      </colgroup>
      <thead><tr style="background:#f3f4f6;">
        <th style="border:1px solid #333;padding:6px 8px;">#</th>
        <th style="border:1px solid #333;padding:6px 8px;">Lot</th>
        <th style="border:1px solid #333;padding:6px 8px;">Désignation</th>
        <th style="border:1px solid #333;padding:6px 8px;">Prix adjugé</th>
        <th style="border:1px solid #333;padding:6px 8px;">Comm. MazadTN TTC</th>
        ${hasBailiff ? `<th style="border:1px solid #333;padding:6px 8px;">Comm. Huissier TTC</th>` : ''}
        <th style="border:1px solid #333;padding:6px 8px;">Net vendeur</th>
      </tr></thead>
      <tbody>${rows}</tbody>
      <tfoot>
        <tr><td colspan="${hasBailiff ? 6 : 5}" style="border:1px solid #333;padding:8px 10px;text-align:right;font-weight:700;">Montant total adjugé</td><td style="border:1px solid #333;padding:8px 10px;text-align:right;">${fmt(t.adjudication)}</td></tr>
        <tr><td colspan="${hasBailiff ? 6 : 5}" style="border:1px solid #333;padding:8px 10px;text-align:right;">− Commission MazadTN (HT)</td><td style="border:1px solid #333;padding:8px 10px;text-align:right;">− ${fmt(t.platformCommissionHt)}</td></tr>
        <tr><td colspan="${hasBailiff ? 6 : 5}" style="border:1px solid #333;padding:8px 10px;text-align:right;">− TVA ${fmt(d.vatRate).replace(',000','')} % sur la commission</td><td style="border:1px solid #333;padding:8px 10px;text-align:right;">− ${fmt(t.platformCommissionVat)}</td></tr>
        <tr><td colspan="${hasBailiff ? 6 : 5}" style="border:1px solid #333;padding:8px 10px;text-align:right;color:#555;">= Commission MazadTN TTC</td><td style="border:1px solid #333;padding:8px 10px;text-align:right;color:#555;">${fmt(t.platformCommissionTtc)}</td></tr>
        ${hasBailiff ? `<tr><td colspan="6" style="border:1px solid #333;padding:8px 10px;text-align:right;">− Commission huissier (TTC)</td><td style="border:1px solid #333;padding:8px 10px;text-align:right;">− ${fmt(t.bailiffCommissionTtc)}</td></tr>` : ''}
        <tr><td colspan="${hasBailiff ? 6 : 5}" style="border:1px solid #333;padding:8px 10px;text-align:right;font-weight:800;font-size:14px;background:#f0fdf4;">NET À VERSER AU VENDEUR</td><td style="border:1px solid #333;padding:8px 10px;text-align:right;font-weight:800;font-size:14px;background:#f0fdf4;">${fmt(t.sellerNetAmount)} ${d.currency}</td></tr>
      </tfoot>
    </table>

    <div style="margin-top:24px;font-size:11px;color:#555;border-top:1px solid #ccc;padding-top:8px;">
      Décompte de versement — ${d.sellerName || ''}<br>
      Montants en dinars tunisiens, issus du règlement financier officiel (aucun recalcul). Les commissions sont TTC ; la TVA (19 %) est assise uniquement sur la commission. MazadTN reverse au vendeur le NET indiqué après déduction de sa commission (et, le cas échéant, de la commission de l'huissier pour les ventes judiciaires).
    </div>

  </div>
</body>
</html>`;
}
