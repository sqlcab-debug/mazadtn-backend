import type { Payment } from '../modules/payments/entities/payment.entity';
import * as QRCode from 'qrcode';
import { MAZADTN_LOGO_DATA_URI } from './mazadtn-logo.base64';

/** Coordonnées bancaires résolues (Centre de configuration bancaire). */
export interface AvisBanking {
  beneficiaryName?: string | null;
  bankName?: string | null;
  iban?: string | null;
  bankBranch?: string | null;
}

/** Identité légale MazadTN (RNE) — en-tête du bordereau. */
export const MAZADTN_LEGAL = {
  name: 'MazadTN — مزاد',
  raison: 'MAZADTN SARL',
  capital: '10 000 DT',
  mf: '1989610W',
  rc: 'B50335112026',
  activite: 'Intermédiaire / Courtier (activité 5248)',
  siege: 'Avenue Mohamed V — 4170 Zarzis, Tunisie',
  tel: '+216 26 99 99 92',
  web: 'www.mazadtn.com',
  email: 'contact@mazadtn.com',
};

const fmt = (n: number) =>
  Number(n || 0).toLocaleString('fr-TN', { minimumFractionDigits: 3, maximumFractionDigits: 3 });
const frDate = (d: Date | string | null | undefined) =>
  d ? new Date(d).toLocaleDateString('fr-TN', { year: 'numeric', month: 'long', day: 'numeric' }) : '—';

/**
 * BORDEREAU ACHETEUR (PROFORMA) — Variante A « courtier ». Template PARTAGÉ utilisé
 * À L'IDENTIQUE par l'e-mail (EmailService) et le PDF téléchargeable (PaymentsService)
 * → cohérence garantie. Inspiré du bordereau commissaire-priseur (Mercier & Cie).
 *
 * MazadTN = INTERMÉDIAIRE : document PROFORMA, PAS une facture fiscale (la facture du
 * bien est émise par le vendeur ; la commission MazadTN est facturée au vendeur).
 * Acheteur = 0 % (aucun honoraire acheteur).
 */
export function buildBuyerAvisHtml(
  payment: Payment,
  banking?: AvisBanking | null,
  opts?: { qrDataUri?: string | null },
): string {
  const isPaid = payment.status === 'paid';
  const no = payment.invoiceNumber || `AP-${String(payment.id || '').slice(0, 8).toUpperCase()}`;
  const issued = frDate(payment.createdAt);
  const due = payment.paymentDeadline ? frDate(payment.paymentDeadline) : 'À réception';
  const amount = fmt(payment.adjudicationPrice);
  const L = MAZADTN_LEGAL;

  const settle = isPaid
    ? `<div style="margin-top:18px;border:1.5px solid #16a34a;background:#f0fdf4;border-radius:6px;padding:12px 16px;font-size:12.5px;color:#166534;">
         <strong>✅ Paiement confirmé</strong> — reçu le ${frDate(payment.paidAt)}. Merci pour votre confiance.
       </div>`
    : `<div style="margin-top:18px;border:1.5px solid #b45309;background:#fffbeb;border-radius:6px;padding:12px 16px;font-size:12.5px;color:#78350f;">
         <strong>💳 Règlement</strong> — au plus tard le <strong>${due}</strong> (3 jours ouvrables).<br>
         Virement à l'ordre de <strong>${banking?.beneficiaryName || 'MAZADTN'}</strong> —
         ${banking?.bankName ? `Banque <strong>${banking.bankName}</strong>${banking?.bankBranch ? ` (${banking.bankBranch})` : ''}` : 'Banque <em>à compléter</em>'} —
         RIB / IBAN ${banking?.iban ? `<strong>${banking.iban}</strong>` : '<em>à compléter</em>'}<br>
         Référence à indiquer : <strong>${no}</strong>
       </div>`;

  return `<!DOCTYPE html>
<html lang="fr">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Bordereau acheteur ${no} — MazadTN</title>
</head>
<body style="margin:0;padding:0;background:#eef1f5;">
  <div style="max-width:800px;margin:24px auto;background:#fff;padding:40px 48px 34px;font-family:'Times New Roman',Georgia,serif;color:#111;box-shadow:0 4px 24px rgba(0,0,0,.10);">

    <!-- En-tête légal -->
    <div style="text-align:center;">
      <img src="${MAZADTN_LOGO_DATA_URI}" alt="MazadTN" style="max-width:240px;height:auto;margin:0 auto 8px;display:block;" />
      <div style="font-size:15px;font-weight:600;margin-top:2px;">${L.raison}</div>
      <div style="font-style:italic;font-size:13px;margin-top:2px;">Plateforme d'enchères en ligne — ${L.activite}</div>
      <div style="font-size:12px;margin-top:4px;">RC ${L.rc} — Matricule Fiscal ${L.mf} — Capital ${L.capital}</div>
      <div style="font-size:14px;font-weight:700;margin-top:8px;">${L.siege}</div>
      <div style="font-size:12px;">Tél : ${L.tel}</div>
      <div style="font-style:italic;font-size:12px;margin-top:2px;color:#334;">Internet : ${L.web} — Email : ${L.email}</div>
    </div>

    <!-- Métadonnées -->
    <table width="100%" style="margin-top:28px;font-size:13px;">
      <tr><td style="font-weight:700;width:54%;padding:2px 0;">${isPaid ? 'BORDEREAU ACHETEUR' : 'PROFORMA'}</td><td style="padding:2px 0;">${payment.winnerName || 'N/A'}</td></tr>
      <tr><td style="font-weight:700;padding:2px 0;">Bordereau acheteur N° ${no}</td><td style="padding:2px 0;">${payment.winnerEmail || ''}</td></tr>
      <tr><td style="padding:2px 0;">Émis le ${issued}</td><td style="padding:2px 0;">Tunisie</td></tr>
    </table>

    <!-- Tableau des lots -->
    <table width="100%" style="border-collapse:collapse;margin-top:20px;font-size:12.5px;">
      <thead>
        <tr style="background:#f3f4f6;">
          <th style="border:1px solid #333;padding:6px 8px;width:7%;">N°</th>
          <th style="border:1px solid #333;padding:6px 8px;width:15%;">Lot</th>
          <th style="border:1px solid #333;padding:6px 8px;">Désignation</th>
          <th style="border:1px solid #333;padding:6px 8px;width:8%;">%</th>
          <th style="border:1px solid #333;padding:6px 8px;width:13%;">Frais</th>
          <th style="border:1px solid #333;padding:6px 8px;width:16%;">Adjudic.</th>
        </tr>
      </thead>
      <tbody>
        <tr>
          <td style="border:1px solid #333;padding:8px;text-align:center;">1</td>
          <td style="border:1px solid #333;padding:8px;text-align:center;">${payment.lotNumber || '—'}</td>
          <td style="border:1px solid #333;padding:8px;">${payment.lotTitle || 'Lot adjugé'}<br><em style="color:#555;">Honoraires acheteur</em></td>
          <td style="border:1px solid #333;padding:8px;text-align:center;vertical-align:bottom;">0,00</td>
          <td style="border:1px solid #333;padding:8px;text-align:right;vertical-align:bottom;">0,000</td>
          <td style="border:1px solid #333;padding:8px;text-align:right;">${amount}</td>
        </tr>
      </tbody>
    </table>

    <!-- Cascade de totaux -->
    <table width="100%" style="border-collapse:collapse;font-size:13px;">
      <tr><td style="border:1px solid #333;padding:8px 10px;font-weight:700;">Montant des lots adjugés</td><td style="border:1px solid #333;padding:8px 10px;text-align:right;">${amount}</td></tr>
      <tr><td style="border:1px solid #333;padding:8px 10px;">Honoraires acheteur <span style="font-size:11.5px;color:#166534;font-style:italic;">(0 % — aucun frais acheteur chez MazadTN)</span></td><td style="border:1px solid #333;padding:8px 10px;text-align:right;">0,000</td></tr>
      <tr><td style="border:1px solid #333;padding:8px 10px;font-weight:700;">Total des frais</td><td style="border:1px solid #333;padding:8px 10px;text-align:right;">0,000</td></tr>
      <tr><td style="border:1px solid #333;padding:8px 10px;font-weight:800;font-size:15px;">MONTANT À RÉGLER TTC</td><td style="border:1px solid #333;padding:8px 10px;text-align:right;font-weight:800;font-size:15px;">${amount} TND</td></tr>
    </table>

    ${settle}

    ${opts?.qrDataUri ? `
    <div style="margin-top:18px;text-align:center;">
      <img src="${opts.qrDataUri}" alt="QR bordereau" style="width:104px;height:104px;" />
      <div style="font-size:10px;color:#94a3b8;margin-top:3px;">Scanner pour consulter le lot en ligne</div>
    </div>` : ''}

    <div style="margin-top:24px;font-size:11px;color:#555;border-top:1px solid #ccc;padding-top:8px;">
      Bordereau acheteur ${no} — ${payment.winnerName || ''}<br>
      MazadTN agit en qualité d'intermédiaire (courtier). Document PROFORMA — ce n'est pas une facture fiscale (la facture du bien est émise par le vendeur). Acheteur : aucun frais (0 %).
    </div>

  </div>
</body>
</html>`;
}

/**
 * QR code (data URI PNG) du bordereau : encode le lien public du lot (consultation),
 * sinon la référence du bordereau. Best-effort — renvoie null en cas d'échec.
 */
export async function buildAvisQrDataUri(payment: Payment): Promise<string | null> {
  try {
    const lotId = (payment as any).lotId || (payment as any).lot_id;
    const target = lotId
      ? `https://www.mazadtn.com/lot/${lotId}`
      : `MazadTN — Bordereau ${payment.invoiceNumber || payment.id}`;
    return await QRCode.toDataURL(target, {
      margin: 1,
      width: 220,
      errorCorrectionLevel: 'M',
    });
  } catch {
    return null;
  }
}
