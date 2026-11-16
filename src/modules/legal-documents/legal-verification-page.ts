/**
 * legal-verification-page.ts
 *
 * Page HTML publique de vérification d'un procès-verbal (scannée via QR code).
 *
 * ORIGINE : ce rendu était historiquement injecté en production par le patch
 * runtime de la task definition ECS (override de `legal-documents.controller.js`).
 * Il est désormais PORTÉ DANS LA SOURCE (Gate 1 du déploiement PV 2.0) afin que
 * l'image Docker soit auto-suffisante et que le patch runtime puisse être retiré
 * sans régression de la page de vérification.
 *
 * Rendu STRICTEMENT identique à la version live (aucun changement fonctionnel) :
 *  - page bilingue FR/AR ;
 *  - statut valide / révoqué / introuvable ;
 *  - détails du PV + intégrité cryptographique (hash + token) ;
 *  - aperçu / téléchargement du PDF si disponible.
 *
 * Sécurité : la CSP restrictive est posée par le contrôleur (script-src 'none').
 */

export interface VerificationData {
  valid: boolean;
  statusAr?: string;
  statusFr?: string;
  message?: string;
  verifiedAt?: string;
  document?: {
    id?: string;
    documentNumber?: string;
    actionType?: string;
    generatedByRole?: string;
    currentHash?: string | null;
    qrVerificationToken?: string | null;
    createdAt?: string | Date;
  };
}

const ACTION_LABELS_AR: Record<string, string> = {
  sale_publication: 'نشر وتفعيل المزاد',
  bailiff_assignment: 'تعيين العدل المنفذ',
  legal_resubmit: 'إعادة إرسال القضية',
  sale_rejection: 'رفض المزاد',
  cancellation_approved: 'قبول طلب الإلغاء',
  cancellation_rejected: 'رفض طلب الإلغاء',
  bailiff_decision: 'قرار العدل',
  sale_freeze: 'تجميد المزاد',
  sale_reopen: 'إعادة فتح المزاد',
};
const ACTION_LABELS_FR: Record<string, string> = {
  sale_publication: 'Publication de la vente',
  bailiff_assignment: "Assignation de l'huissier",
  legal_resubmit: 'Resoumission juridique',
  sale_rejection: "Rejet par l'huissier",
  cancellation_approved: 'Annulation approuvee',
  cancellation_rejected: 'Annulation rejetee',
  bailiff_decision: "Decision de l'huissier",
  sale_freeze: 'Gel de la vente',
  sale_reopen: 'Reouverture de la vente',
};
const ROLE_LABELS_AR: Record<string, string> = {
  bailiff: 'عدل منفذ',
  huissier: 'عدل منفذ',
  auctioneer: 'عدل منفذ',
  supervisor: 'مشرف قانوني',
  admin: 'مدير النظام',
  super_admin: 'مدير عام',
};
const ROLE_LABELS_FR: Record<string, string> = {
  bailiff: 'Huissier de Justice',
  huissier: 'Huissier de Justice',
  auctioneer: 'Huissier de Justice',
  supervisor: 'Superviseur Juridique',
  admin: 'Administrateur',
  super_admin: 'Super Administrateur',
};

function esc(s: unknown): string {
  if (!s) return '';
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Construit la page HTML de vérification publique.
 * @param data  résultat de LegalDocumentService.verifyByToken
 * @param pdfUrl URL signée du PDF (ou null)
 */
export function renderVerificationPage(
  data: VerificationData,
  pdfUrl: string | null,
): string {
  const valid = data.valid === true;
  const doc = data.document || {};
  const aFr = ACTION_LABELS_FR[doc.actionType || ''] || doc.actionType || 'N/A';
  const aAr = ACTION_LABELS_AR[doc.actionType || ''] || '';
  const rFr =
    ROLE_LABELS_FR[doc.generatedByRole || ''] || doc.generatedByRole || 'N/A';
  const rAr = ROLE_LABELS_AR[doc.generatedByRole || ''] || '';
  const ts = doc.createdAt
    ? new Date(doc.createdAt).toISOString().replace('T', ' ').slice(0, 19) +
      ' UTC'
    : 'N/A';
  const sc = valid ? '#1a7a1a' : '#b00020';
  const sb = valid ? '#eafaea' : '#ffeaea';
  const sbr = valid ? '#4caf50' : '#f44336';
  const si = valid ? '✅' : '❌';
  const sfr = valid
    ? 'Document authentique et valide'
    : 'Document invalide ou révoqué';
  const sar = valid
    ? 'الوثيقة أصيلة وصحيحة'
    : 'الوثيقة غير صالحة';

  const pdfHtml = pdfUrl
    ? '<div class=sec><div class=st>📄 Procès-Verbal PDF</div>' +
      '<div style="background:#f9f9f9;border:1px solid #ddd;border-top:none">' +
      '<div style="padding:10px;text-align:center"><a href="' +
      esc(pdfUrl) +
      '" target="_blank" class=btn>⬇️ Télécharger le PV</a></div>' +
      '<iframe src="' +
      esc(pdfUrl) +
      '#navpanes=0" width="100%" height="920px" style="border:none;display:block" title="PV MazadTN"></iframe>' +
      '</div></div>'
    : '<div class=sec><div class=st>📄 PDF</div>' +
      '<div style="padding:12px;color:#888;font-style:italic;border:1px solid #ddd;border-top:none">Aucun PDF disponible pour ce document.</div></div>';

  const css =
    '@font-face{font-family:NA;src:local("Noto Naskh Arabic"),local("Noto Sans Arabic")}' +
    '*{margin:0;padding:0;box-sizing:border-box}body{font-family:Arial,sans-serif;background:#f0f2f5;color:#1a1a2e}' +
    '.tb{background:#1a1a2e;padding:10px 22px;display:flex;justify-content:space-between;align-items:center;gap:12px}' +
    '.tv{text-align:center;flex:1}.tv .tf{color:#fff;font-size:10.5pt;font-weight:700;letter-spacing:.5px}.tv .ts{color:#8899bb;font-size:7.5pt;margin-top:3px}' +
    '.wr{max-width:860px;margin:20px auto;padding:0 16px}' +
    '.cd{border-radius:8px;border:2px solid ' +
    sbr +
    ';background:' +
    sb +
    ';padding:18px;margin-bottom:14px;text-align:center}' +
    '.ic{font-size:40px;margin-bottom:6px}' +
    '.sfr{font-size:15pt;font-weight:700;color:' +
    sc +
    '}' +
    '.sar{font-family:NA,serif;font-size:13pt;color:' +
    sc +
    ';direction:rtl;margin-top:4px}' +
    '.dnum{font-family:monospace;font-size:11pt;color:#444;margin-top:8px;font-weight:600}' +
    '.sec{margin-bottom:12px;border-radius:6px;overflow:hidden;box-shadow:0 1px 3px rgba(0,0,0,.1)}' +
    '.st{background:#eaf0fb;padding:8px 14px;font-size:9.5pt;font-weight:700;color:#1a1a2e;border-bottom:1px solid #d0d8f0}' +
    'table.dt{width:100%;border-collapse:collapse;background:#fff}' +
    'table.dt td{padding:6px 14px;font-size:9.5pt;border-bottom:1px solid #f0f0f0;vertical-align:middle}' +
    'table.dt tr:last-child td{border-bottom:none}' +
    'table.dt .lb{font-weight:600;color:#555;width:42%;background:#fafafa;border-right:1px solid #eee}' +
    '.ar{font-family:NA,serif;direction:rtl;text-align:right}' +
    '.mono{font-family:monospace;font-size:8pt;direction:ltr;word-break:break-all}' +
    '.hb{background:#0f0f23;color:#a0f0a0;padding:10px 14px;font-family:monospace;font-size:7.5pt;word-break:break-all;line-height:1.9}' +
    '.ft{text-align:center;padding:14px;color:#999;font-size:8pt}' +
    '.btn{display:inline-block;background:#1a1a2e;color:#fff;padding:10px 24px;border-radius:6px;text-decoration:none;font-weight:600;font-size:10pt;margin-bottom:8px}';

  const detHtml = valid
    ? '<div class=sec><div class=st>📋 Détails</div>' +
      '<table class=dt>' +
      '<tr><td class=lb>N&deg; document</td><td class="vl mono">' +
      esc(doc.documentNumber) +
      '</td></tr>' +
      '<tr><td class=lb>Action (FR)</td><td class=vl><strong>' +
      esc(aFr) +
      '</strong></td></tr>' +
      '<tr><td class=lb>Action (عر)</td><td class="vl ar">' +
      esc(aAr) +
      '</td></tr>' +
      '<tr><td class=lb>Date (UTC)</td><td class="vl mono">' +
      esc(ts) +
      '</td></tr>' +
      '<tr><td class=lb>Rôle (FR)</td><td class=vl>' +
      esc(rFr) +
      '</td></tr>' +
      '<tr><td class=lb>Rôle (عر)</td><td class="vl ar">' +
      esc(rAr) +
      '</td></tr>' +
      '</table></div>' +
      '<div class=sec><div class=st>🔐 Intégrité cryptographique</div>' +
      '<div class=hb><span style="color:#6080c0;font-weight:700">HASH &nbsp;:</span> ' +
      esc(doc.currentHash || 'N/A') +
      '<br><span style="color:#6080c0;font-weight:700">TOKEN:</span> ' +
      esc(doc.qrVerificationToken || 'N/A') +
      '</div></div>' +
      pdfHtml
    : '<div class=sec><div class=st>ℹ️ Info</div>' +
      '<div style="padding:14px;background:#fff">' +
      esc(data.message || 'Document non trouvé.') +
      '</div></div>';

  return (
    '<!DOCTYPE html><html lang=fr><head><meta charset=UTF-8>' +
    '<meta name=viewport content="width=device-width,initial-scale=1">' +
    '<title>Vérification PV — ' +
    esc(doc.documentNumber || 'N/A') +
    '</title>' +
    '<style>' +
    css +
    '</style></head><body>' +
    '<div class=tb><img src="https://mazadtn.com/logo-mazadtn.png" alt="MazadTN" style="height:52px;display:block;flex-shrink:0">' +
    '<div class=tv><div class=tf>VÉRIFICATION OFFICIELLE</div><div class=ts>Plateforme officielle — منصة مزادTN الرسمية</div></div>' +
    '<div style="color:#fff;text-align:center;font-size:5.5pt;font-weight:700;line-height:1.7;min-width:58px;flex-shrink:0">⚖<br>HUISSIER<br>DE JUSTICE<br><span style="color:#f0a050">TUNISIE</span></div></div>' +
    '<div class=wr>' +
    '<div class=cd><div class=ic>' +
    si +
    '</div>' +
    '<div class=sfr>' +
    esc(sfr) +
    '</div>' +
    '<div class=sar>' +
    esc(sar) +
    '</div>' +
    (doc.documentNumber
      ? '<div class=dnum>' + esc(doc.documentNumber) + '</div>'
      : '') +
    '<div style="font-size:7pt;color:#aaa;margin-top:4px">Vérif : ' +
    esc(data.verifiedAt || new Date().toISOString()) +
    '</div></div>' +
    detHtml +
    '</div>' +
    '<div class=ft>MazadTN &#9733; Plateforme officielle &mdash; <strong style="color:#c0392b">La version arabe fait foi juridiquement.</strong></div>' +
    '</body></html>'
  );
}
