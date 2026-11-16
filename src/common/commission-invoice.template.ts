import { MAZADTN_LEGAL } from './buyer-avis.template';
import { MAZADTN_LOGO_DATA_URI } from './mazadtn-logo.base64';

/**
 * FACTURE DE COMMISSION MazadTN → VENDEUR (pièce comptable officielle).
 *
 * MazadTN (courtier, activité 5248) facture au vendeur sa commission d'intermédiation
 * sur les lots adjugés d'un MOIS donné. Modèle : taux appliqué au prix adjugé = HT,
 * TVA 19 % ajoutée → TTC. Une facture = un vendeur × un mois, numérotée FC-AAAA-NNNNN.
 * Chiffres COPIÉS des financial_settlements LOCKED (aucun recalcul).
 */
export interface CommissionInvoiceLine {
  lotNumber?: string | number | null;
  lotTitle?: string | null;
  adjudicationPrice: number;
  commissionHt: number;
}

export interface CommissionInvoiceData {
  invoiceNumber: string;
  issuedAt: string | Date;
  year: number;
  month: number;
  seller: { name: string; taxId?: string | null; address?: string | null };
  lines: CommissionInvoiceLine[];
  totals: { ht: number; vat: number; ttc: number };
  vatRate: number;
}

const MONTHS_FR = [
  'Janvier', 'Février', 'Mars', 'Avril', 'Mai', 'Juin',
  'Juillet', 'Août', 'Septembre', 'Octobre', 'Novembre', 'Décembre',
];
const fmt = (n: number) =>
  Number(n || 0).toLocaleString('fr-TN', { minimumFractionDigits: 3, maximumFractionDigits: 3 });
const frDate = (d: string | Date | null | undefined) =>
  d ? new Date(d).toLocaleDateString('fr-TN', { year: 'numeric', month: 'long', day: 'numeric' }) : '—';

export function buildCommissionInvoiceHtml(d: CommissionInvoiceData): string {
  const L = MAZADTN_LEGAL;
  const periode = `${MONTHS_FR[d.month - 1] || d.month} ${d.year}`;

  const rows = (d.lines || [])
    .map(
      (l, i) => `
        <tr>
          <td style="border:1px solid #333;padding:6px 8px;text-align:center;">${i + 1}</td>
          <td style="border:1px solid #333;padding:6px 8px;text-align:center;">${l.lotNumber ?? '—'}</td>
          <td style="border:1px solid #333;padding:6px 8px;">${l.lotTitle || 'Lot adjugé'}</td>
          <td style="border:1px solid #333;padding:6px 8px;text-align:right;">${fmt(l.adjudicationPrice)}</td>
          <td style="border:1px solid #333;padding:6px 8px;text-align:right;font-weight:600;">${fmt(l.commissionHt)}</td>
        </tr>`,
    )
    .join('');

  return `<!DOCTYPE html>
<html lang="fr"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>Facture ${d.invoiceNumber} — MazadTN</title></head>
<body style="margin:0;padding:0;background:#eef1f5;">
  <div style="max-width:820px;margin:24px auto;background:#fff;padding:40px 48px 34px;font-family:'Times New Roman',Georgia,serif;color:#111;box-shadow:0 4px 24px rgba(0,0,0,.10);">

    <!-- En-tête émetteur (MazadTN) -->
    <div style="text-align:center;">
      <img src="${MAZADTN_LOGO_DATA_URI}" alt="MazadTN" style="max-width:240px;height:auto;margin:0 auto 8px;display:block;" />
      <div style="font-size:15px;font-weight:600;margin-top:2px;">${L.raison}</div>
      <div style="font-style:italic;font-size:13px;margin-top:2px;">Plateforme d'enchères en ligne — ${L.activite}</div>
      <div style="font-size:12px;margin-top:4px;">RC ${L.rc} — Matricule Fiscal ${L.mf} — Capital ${L.capital}</div>
      <div style="font-size:14px;font-weight:700;margin-top:8px;">${L.siege}</div>
      <div style="font-size:12px;">Tél : ${L.tel} — ${L.web}</div>
    </div>

    <!-- Titre + n° + client -->
    <table width="100%" style="margin-top:28px;font-size:13px;">
      <tr>
        <td style="width:55%;vertical-align:top;">
          <div style="font-size:18px;font-weight:800;letter-spacing:1px;">FACTURE</div>
          <div style="margin-top:4px;">N° <span style="font-weight:700;">${d.invoiceNumber}</span></div>
          <div>Émise le ${frDate(d.issuedAt)}</div>
          <div>Période : <span style="font-weight:700;">${periode}</span></div>
        </td>
        <td style="width:45%;vertical-align:top;">
          <div style="border:1px solid #ccc;border-radius:6px;padding:10px 12px;">
            <div style="font-size:11px;color:#666;text-transform:uppercase;letter-spacing:.5px;">Facturé à</div>
            <div style="font-weight:700;font-size:14px;margin-top:2px;">${d.seller.name || 'Vendeur'}</div>
            ${d.seller.taxId ? `<div style="font-size:12px;margin-top:2px;">Matricule Fiscal : ${d.seller.taxId}</div>` : ''}
            ${d.seller.address ? `<div style="font-size:12px;margin-top:2px;">${d.seller.address}</div>` : ''}
          </div>
        </td>
      </tr>
    </table>

    <div style="margin-top:16px;font-size:13px;">
      <strong>Objet :</strong> Commission d'intermédiation sur les lots adjugés — ${periode}.
    </div>

    <!-- Détail des lots + totaux (MÊME tableau → colonnes parfaitement alignées) -->
    <table width="100%" style="border-collapse:collapse;margin-top:12px;font-size:12.5px;table-layout:fixed;">
      <colgroup>
        <col style="width:6%;" />
        <col style="width:12%;" />
        <col />
        <col style="width:19%;" />
        <col style="width:19%;" />
      </colgroup>
      <thead><tr style="background:#f3f4f6;">
        <th style="border:1px solid #333;padding:6px 8px;">#</th>
        <th style="border:1px solid #333;padding:6px 8px;">Lot</th>
        <th style="border:1px solid #333;padding:6px 8px;">Désignation</th>
        <th style="border:1px solid #333;padding:6px 8px;">Prix adjugé</th>
        <th style="border:1px solid #333;padding:6px 8px;">Commission HT</th>
      </tr></thead>
      <tbody>${rows}</tbody>
      <tfoot>
        <tr>
          <td colspan="4" style="border:1px solid #333;padding:8px 10px;text-align:right;font-weight:700;">Total Commission HT</td>
          <td style="border:1px solid #333;padding:8px 10px;text-align:right;font-weight:700;">${fmt(d.totals.ht)}</td>
        </tr>
        <tr>
          <td colspan="4" style="border:1px solid #333;padding:8px 10px;text-align:right;">TVA ${String(d.vatRate).replace('.0','')} %</td>
          <td style="border:1px solid #333;padding:8px 10px;text-align:right;">${fmt(d.totals.vat)}</td>
        </tr>
        <tr>
          <td colspan="4" style="border:1px solid #333;padding:8px 10px;text-align:right;font-weight:800;font-size:14px;background:#f0fdf4;">TOTAL TTC À PAYER</td>
          <td style="border:1px solid #333;padding:8px 10px;text-align:right;font-weight:800;font-size:14px;background:#f0fdf4;">${fmt(d.totals.ttc)} TND</td>
        </tr>
      </tfoot>
    </table>

    <div style="margin-top:24px;font-size:11px;color:#555;border-top:1px solid #ccc;padding-top:8px;">
      Arrêtée la présente facture à la somme de <strong>${fmt(d.totals.ttc)} TND TTC</strong> (${d.lines.length} lot(s)).<br>
      Montants en dinars tunisiens, issus du règlement financier officiel (aucun recalcul). MazadTN agit en qualité d'intermédiaire / courtier (activité 5248) ; la présente facture porte sur sa commission d'intermédiation, TVA 19 % assise sur la commission.
    </div>

  </div>
</body></html>`;
}
