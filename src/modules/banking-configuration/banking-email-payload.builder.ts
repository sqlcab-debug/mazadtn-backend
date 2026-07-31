/**
 * BANKING CONFIGURATION CENTER — Construction du contenu bancaire de l'e-mail gagnant.
 * PUR (aucune I/O). Utilisé par (a) l'enrichissement de sendLotWonEmail et (b) la
 * prévisualisation admin (données DEMO). Ne contient AUCUNE coordonnée codée en dur.
 */
export interface BankingEmailData {
  winnerName?: string | null;
  saleNumber?: string | null;
  lotNumber?: string | null;
  lotTitle?: string | null;
  amount?: number | null;
  currency?: string | null;
  paymentDueAt?: Date | string | null;
  // coordonnées (issues du snapshot immuable, jamais de la config live)
  beneficiaryName: string;
  bankName: string;
  bankBranch?: string | null;
  iban: string;
  bicSwift?: string | null;
  bankAddress?: string | null;
  accountReference: string;
  accountingEmail?: string | null;
  accountingPhone?: string | null;
  paymentInstructions?: string | null;
  proofUploadInstructions?: string | null;
  buyerPortalUrl?: string | null;
}

function esc(s: any): string {
  return String(s ?? '').replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c] as string));
}

function fmtDate(d?: Date | string | null): string {
  if (!d) return '';
  return new Date(d).toLocaleDateString('fr-TN', { year: 'numeric', month: 'long', day: 'numeric' });
}

function row(label: string, value: string): string {
  return `<tr><td style="padding:4px 0;color:#64748b;font-size:12px;white-space:nowrap;">${esc(label)}</td>` +
    `<td style="padding:4px 0 4px 12px;color:#0f172a;font-size:13px;font-weight:700;">${esc(value)}</td></tr>`;
}

/** Bloc HTML « Coordonnées bancaires » à insérer dans l'e-mail gagnant. */
export function bankingBlockHtml(d: BankingEmailData): string {
  const due = fmtDate(d.paymentDueAt);
  return `
  <div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:12px;padding:18px 20px;margin:0 0 18px;">
    <div style="font-size:13px;font-weight:800;color:#0d4f7c;margin-bottom:10px;">Coordonnées bancaires — règlement par virement</div>
    <table style="width:100%;border-collapse:collapse;">
      ${row('Bénéficiaire', d.beneficiaryName)}
      ${row('Banque', d.bankName)}
      ${d.bankBranch ? row('Agence', d.bankBranch) : ''}
      ${row('IBAN', d.iban)}
      ${d.bicSwift ? row('BIC / SWIFT', d.bicSwift) : ''}
      ${d.bankAddress ? row('Adresse', d.bankAddress) : ''}
    </table>
    <div style="margin-top:12px;background:#fff7ed;border:1px solid #fed7aa;border-radius:8px;padding:10px 12px;">
      <div style="font-size:11px;color:#9a3412;text-transform:uppercase;font-weight:700;">Référence obligatoire du virement</div>
      <div style="font-size:16px;color:#7c2d12;font-weight:900;letter-spacing:0.5px;">${esc(d.accountReference)}</div>
      <div style="font-size:11px;color:#9a3412;margin-top:2px;">Indiquez cette référence EXACTE dans votre virement.</div>
    </div>
    ${due ? `<div style="margin-top:10px;font-size:12px;color:#dc2626;font-weight:700;">Date limite de règlement : ${esc(due)}</div>` : ''}
    ${d.paymentInstructions ? `<div style="margin-top:10px;font-size:12px;color:#475569;">${esc(d.paymentInstructions)}</div>` : ''}
    ${d.proofUploadInstructions ? `<div style="margin-top:8px;font-size:12px;color:#475569;">${esc(d.proofUploadInstructions)}</div>` : ''}
    ${(d.accountingEmail || d.accountingPhone) ? `<div style="margin-top:10px;font-size:12px;color:#64748b;">Contact comptabilité : ${esc(d.accountingEmail || '')} ${esc(d.accountingPhone || '')}</div>` : ''}
  </div>`;
}

/** Version TEXTE BRUT complète de l'e-mail gagnant (mêmes infos essentielles). */
export function winnerEmailPlainText(d: BankingEmailData): string {
  const cur = d.currency || 'TND';
  const amount = d.amount != null ? Number(d.amount).toLocaleString('fr-TN', { minimumFractionDigits: 3 }) : '';
  const L: string[] = [];
  L.push('MazadTN — Vous avez remporté votre lot');
  L.push('');
  L.push(`Félicitations ${d.winnerName || ''}`.trim() + ',');
  if (d.lotNumber || d.saleNumber) L.push(`Lot ${d.lotNumber || ''}${d.saleNumber ? ` — Vente ${d.saleNumber}` : ''}`.trim());
  if (d.lotTitle) L.push(`Désignation : ${d.lotTitle}`);
  if (amount) L.push(`Montant de l'adjudication : ${amount} ${cur}`);
  if (d.paymentDueAt) L.push(`Date limite de paiement : ${fmtDate(d.paymentDueAt)}`);
  L.push('');
  L.push('COORDONNÉES BANCAIRES');
  L.push(`Bénéficiaire : ${d.beneficiaryName}`);
  L.push(`Banque : ${d.bankName}`);
  if (d.bankBranch) L.push(`Agence : ${d.bankBranch}`);
  L.push(`IBAN : ${d.iban}`);
  if (d.bicSwift) L.push(`BIC / SWIFT : ${d.bicSwift}`);
  if (d.bankAddress) L.push(`Adresse : ${d.bankAddress}`);
  L.push('');
  L.push(`RÉFÉRENCE OBLIGATOIRE DU VIREMENT : ${d.accountReference}`);
  L.push('Merci d\'indiquer cette référence EXACTE dans votre virement.');
  L.push('');
  if (d.paymentInstructions) { L.push(d.paymentInstructions); L.push(''); }
  if (d.proofUploadInstructions) { L.push(d.proofUploadInstructions); L.push(''); }
  L.push('Après le règlement, déposez votre justificatif depuis votre espace MazadTN.');
  if (d.buyerPortalUrl) L.push(d.buyerPortalUrl);
  if (d.accountingEmail || d.accountingPhone) { L.push(''); L.push(`Contact : ${d.accountingEmail || ''} ${d.accountingPhone || ''}`.trim()); }
  return L.join('\n');
}

/** Aperçu HTML complet (shell + bloc) pour la prévisualisation admin (données DEMO). */
export function previewWinnerEmailHtml(d: BankingEmailData): string {
  const cur = d.currency || 'TND';
  const amount = d.amount != null ? Number(d.amount).toLocaleString('fr-TN', { minimumFractionDigits: 3 }) : '';
  return `<!DOCTYPE html>
<html lang="fr"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"></head>
<body style="margin:0;padding:0;background:#f1f5f9;font-family:Arial,sans-serif;">
  <div style="max-width:580px;margin:24px auto;background:#fff;border-radius:16px;overflow:hidden;box-shadow:0 4px 20px rgba(0,0,0,0.08);">
    <div style="background:linear-gradient(135deg,#0d4f7c,#1476b0);padding:22px 30px;color:#fff;font-size:20px;font-weight:900;">MazadTN</div>
    <div style="padding:26px 30px;">
      <div style="background:#dcfce7;border:2px solid #16a34a;border-radius:12px;padding:12px 16px;margin-bottom:18px;font-weight:800;color:#14532d;">🏆 Lot remporté !</div>
      <p style="color:#1e293b;font-size:14px;">Bonjour <strong>${esc(d.winnerName || 'Gagnant DEMO')}</strong>,</p>
      <div style="background:#f8fafc;border-radius:10px;padding:14px 18px;margin-bottom:16px;border-left:4px solid #0d4f7c;">
        <div style="font-weight:700;color:#1e293b;font-size:15px;">${esc(d.lotTitle || 'Lot DEMO')}</div>
        <div style="margin-top:8px;font-weight:900;color:#0d4f7c;font-size:20px;">${amount} ${esc(cur)}</div>
      </div>
      ${bankingBlockHtml(d)}
      <a href="${esc(d.buyerPortalUrl || '#')}" style="display:block;text-align:center;background:#0d4f7c;color:#fff;text-decoration:none;font-weight:700;padding:13px 22px;border-radius:10px;">Accéder à mon espace acheteur →</a>
    </div>
  </div>
</body></html>`;
}

// ─────────────────────────── Template BILINGUE (ARABE RTL puis FRANÇAIS LTR) ───────────────────────────

/** Isole une valeur en LTR à l'intérieur d'un contexte RTL (IBAN, BIC, référence, montants, dates…). */
export function ltrSpan(value: any): string {
  return `<span dir="ltr" style="direction:ltr;unicode-bidi:isolate;display:inline-block;">${esc(value)}</span>`;
}

/** Sujet bilingue (arabe d'abord). */
export function winnerEmailBilingualSubject(lotNumber?: string | null): string {
  const ln = lotNumber ?? '';
  return `MazadTN | مبروك، لقد فزتم بالقطعة رقم ${ln} | Félicitations, vous avez remporté le lot n° ${ln}`;
}

function arRow(label: string, value: string, ltr = false): string {
  return `<tr><td style="padding:4px 0;color:#64748b;font-size:12px;">${esc(label)}</td>` +
    `<td style="padding:4px 12px 4px 0;color:#0f172a;font-size:13px;font-weight:700;">${ltr ? ltrSpan(value) : esc(value)}</td></tr>`;
}

/** Bloc ARABE (dir=rtl, lang=ar). Valeurs sensibles isolées LTR. */
function arabicBlock(d: BankingEmailData): string {
  const cur = d.currency || 'TND';
  const amount = d.amount != null ? Number(d.amount).toLocaleString('en-US', { minimumFractionDigits: 3 }) : '';
  const due = fmtDate(d.paymentDueAt);
  return `
  <div lang="ar" dir="rtl" style="direction:rtl;text-align:right;padding:20px 24px;font-family:Arial,sans-serif;">
    <div style="background:#dcfce7;border:2px solid #16a34a;border-radius:12px;padding:12px 16px;margin-bottom:16px;font-weight:800;color:#14532d;">🏆 مبروك، لقد فزتم بهذه القطعة</div>
    <p style="font-size:14px;color:#1e293b;">مرحباً ${esc(d.winnerName || '')}،</p>
    <p style="font-size:13px;color:#334155;">لقد فزتم بالقطعة رقم ${ltrSpan(d.lotNumber || '')} من البيع رقم ${ltrSpan(d.saleNumber || '')}.</p>
    <div style="background:#f8fafc;border-radius:10px;padding:12px 16px;margin:12px 0;border-right:4px solid #0d4f7c;">
      <div style="font-size:12px;color:#64748b;">المبلغ الإجمالي للرسو</div>
      <div style="font-weight:900;color:#0d4f7c;font-size:20px;">${ltrSpan(`${amount} ${cur}`)}</div>
      ${due ? `<div style="margin-top:8px;font-size:12px;color:#dc2626;font-weight:700;">الأجل الأقصى للدفع: ${ltrSpan(due)}</div>` : ''}
    </div>
    <div style="font-size:13px;font-weight:800;color:#0d4f7c;margin:8px 0;">المعطيات البنكية — الدفع عن طريق التحويل</div>
    <table style="width:100%;border-collapse:collapse;">
      ${arRow('المستفيد', d.beneficiaryName)}
      ${arRow('البنك', d.bankName)}
      ${d.bankBranch ? arRow('الوكالة', d.bankBranch) : ''}
      ${arRow('رقم الحساب (IBAN)', d.iban, true)}
      ${d.bicSwift ? arRow('الرمز البنكي (BIC/SWIFT)', d.bicSwift, true) : ''}
    </table>
    <div style="margin-top:12px;background:#fff7ed;border:1px solid #fed7aa;border-radius:8px;padding:10px 12px;">
      <div style="font-size:11px;color:#9a3412;font-weight:700;">المرجع الإجباري للتحويل</div>
      <div style="font-size:16px;color:#7c2d12;font-weight:900;">${ltrSpan(d.accountReference)}</div>
      <div style="font-size:11px;color:#9a3412;margin-top:2px;">يرجى ذكر هذا المرجع بدقة في التحويل.</div>
    </div>
    ${d.paymentInstructions ? `<div style="margin-top:10px;font-size:12px;color:#475569;">${esc(d.paymentInstructions)}</div>` : ''}
    <div style="margin-top:8px;font-size:12px;color:#475569;">بعد الدفع، يرجى تحميل الوصل من فضاء MazadTN الخاص بكم.</div>
    ${(d.accountingEmail || d.accountingPhone) ? `<div style="margin-top:8px;font-size:12px;color:#64748b;">للاستفسار: ${ltrSpan(d.accountingEmail || '')} ${ltrSpan(d.accountingPhone || '')}</div>` : ''}
  </div>`;
}

/** Bloc FRANÇAIS (dir=ltr, lang=fr) — après l'arabe. */
function frenchBlock(d: BankingEmailData): string {
  const cur = d.currency || 'TND';
  const amount = d.amount != null ? Number(d.amount).toLocaleString('fr-TN', { minimumFractionDigits: 3 }) : '';
  return `
  <div lang="fr" dir="ltr" style="direction:ltr;text-align:left;padding:20px 24px;font-family:Arial,sans-serif;">
    <div style="font-weight:800;color:#14532d;margin-bottom:12px;">🏆 Félicitations, vous avez remporté ce lot</div>
    <p style="font-size:13px;color:#334155;">Lot n° ${esc(d.lotNumber || '')} — Vente ${esc(d.saleNumber || '')} · Montant : <strong>${esc(amount)} ${esc(cur)}</strong></p>
    ${bankingBlockHtml(d)}
  </div>`;
}

/** E-mail gagnant BILINGUE complet : ARABE d'abord, séparateur, puis FRANÇAIS. */
export function winnerEmailBilingualHtml(d: BankingEmailData): string {
  return `<!DOCTYPE html>
<html><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"></head>
<body style="margin:0;padding:0;background:#f1f5f9;font-family:Arial,sans-serif;">
  <div style="max-width:600px;margin:24px auto;background:#fff;border-radius:16px;overflow:hidden;box-shadow:0 4px 20px rgba(0,0,0,0.08);">
    <div style="background:linear-gradient(135deg,#0d4f7c,#1476b0);padding:20px 24px;color:#fff;font-size:20px;font-weight:900;">MazadTN</div>
    ${arabicBlock(d)}
    <div style="height:1px;background:#e2e8f0;margin:0 24px;"></div>
    ${frenchBlock(d)}
    ${d.buyerPortalUrl ? `<div style="padding:0 24px 22px;"><a href="${esc(d.buyerPortalUrl)}" style="display:block;text-align:center;background:#0d4f7c;color:#fff;text-decoration:none;font-weight:700;padding:13px 22px;border-radius:10px;">فضائي / Mon espace →</a></div>` : ''}
  </div>
</body></html>`;
}

/** Version TEXTE BRUT bilingue : ARABE puis séparateur puis FRANÇAIS (aucun HTML). */
export function winnerEmailBilingualText(d: BankingEmailData): string {
  const cur = d.currency || 'TND';
  const amount = d.amount != null ? Number(d.amount).toLocaleString('en-US', { minimumFractionDigits: 3 }) : '';
  const ar: string[] = [];
  ar.push('العربية');
  ar.push('====================');
  ar.push(`مبروك ${d.winnerName || ''}،`.trim());
  ar.push(`القطعة رقم ${d.lotNumber || ''} — البيع رقم ${d.saleNumber || ''}`);
  ar.push(`المبلغ: ${amount} ${cur}`);
  if (d.paymentDueAt) ar.push(`الأجل الأقصى للدفع: ${fmtDate(d.paymentDueAt)}`);
  ar.push(`المستفيد: ${d.beneficiaryName}`);
  ar.push(`البنك: ${d.bankName}`);
  ar.push(`IBAN: ${d.iban}`);
  if (d.bicSwift) ar.push(`BIC/SWIFT: ${d.bicSwift}`);
  ar.push(`المرجع الإجباري: ${d.accountReference}`);
  const fr = winnerEmailPlainText(d);
  return [...ar, '', '====================', 'FRANÇAIS', '====================', fr].join('\n');
}

/** Données DEMO pour la prévisualisation (jamais de vraie adresse utilisateur). */
export function demoBankingEmailData(cfgLike: Partial<BankingEmailData>): BankingEmailData {
  return {
    winnerName: 'Gagnant DEMO',
    saleNumber: 'S-DEMO-0001',
    lotNumber: 'L-DEMO-003',
    lotTitle: 'Lot de démonstration',
    amount: 12500,
    currency: cfgLike.currency || 'TND',
    paymentDueAt: new Date(Date.now() + 15 * 24 * 3600_000),
    beneficiaryName: cfgLike.beneficiaryName || 'MAZADTN SARL',
    bankName: cfgLike.bankName || 'Banque DEMO',
    bankBranch: cfgLike.bankBranch || 'Agence DEMO',
    iban: cfgLike.iban || 'TN0000000000000000000000',
    bicSwift: cfgLike.bicSwift || 'DEMOTNTT',
    bankAddress: cfgLike.bankAddress || null,
    accountReference: cfgLike.accountReference || 'MAZ-DEMO-0001-003',
    accountingEmail: cfgLike.accountingEmail || 'compta@mazadtn.com',
    accountingPhone: cfgLike.accountingPhone || null,
    paymentInstructions: cfgLike.paymentInstructions || null,
    proofUploadInstructions: cfgLike.proofUploadInstructions || null,
    buyerPortalUrl: cfgLike.buyerPortalUrl || null,
  };
}
