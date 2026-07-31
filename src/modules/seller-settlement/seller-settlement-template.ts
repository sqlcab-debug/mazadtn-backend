/**
 * F0.3 — Rendu HTML de l'État de règlement vendeur (FR / AR / bilingue).
 * PUR (aucune dépendance). Le contenu, les chiffres et le hash sont identiques
 * entre les langues (même `statement` source).
 */
import {
  SellerSettlementStatement,
  SELLER_SETTLEMENT_VAT_NOTE_FR,
  SELLER_SETTLEMENT_VAT_NOTE_AR,
} from './seller-settlement.service';

function esc(s: any): string {
  return String(s ?? '').replace(/[&<>"]/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c] as string),
  );
}

function fmt(n: number): string {
  return Number(n || 0).toLocaleString('fr-TN', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 3,
  });
}

export const SELLER_SETTLEMENT_MENTIONS_FR = [
  'Tous les montants sont exprimés en dinars tunisiens.',
  'Les commissions sont TTC.',
  'La TVA est incluse dans les commissions.',
  'Le présent document est généré à partir du règlement financier officiel.',
];

export const SELLER_SETTLEMENT_MENTIONS_AR = [
  'جميع المبالغ بالدينار التونسي',
  'العمولات تتضمن الأداء على القيمة المضافة',
  'تم إنشاء هذا المستند انطلاقا من التسوية المالية الرسمية',
];

function frTable(stmt: SellerSettlementStatement): string {
  const rows = stmt.lots
    .map(
      (l) => `<tr>
      <td class="mono">${esc(l.lotId)}</td>
      <td>${esc(l.title || '—')}</td>
      <td class="num">${fmt(l.adjudicationPrice)}</td>
      <td class="num">${fmt(l.platformCommissionTtc)}</td>
      <td class="num">${fmt(l.bailiffCommissionTtc)}</td>
      <td class="num">${fmt(l.sellerNetAmount)}</td>
    </tr>`,
    )
    .join('\n');
  return `<table class="data-table">
    <thead><tr>
      <th>Lot</th><th>Titre</th><th>Prix adjugé</th>
      <th>Comm. MazadTN TTC</th><th>Comm. Huissier TTC</th><th>Net vendeur</th>
    </tr></thead>
    <tbody>${rows}</tbody>
    <tfoot><tr class="totals">
      <td colspan="2">TOTAUX (${stmt.soldCount} lot(s) vendu(s), ${stmt.unsoldCount} invendu(s))</td>
      <td class="num">${fmt(stmt.totals.adjudication)}</td>
      <td class="num">${fmt(stmt.totals.platformCommissionTtc)}</td>
      <td class="num">${fmt(stmt.totals.bailiffCommissionTtc)}</td>
      <td class="num"><strong>${fmt(stmt.totals.sellerNetAmount)}</strong></td>
    </tr></tfoot>
  </table>`;
}

function arTable(stmt: SellerSettlementStatement): string {
  const rows = stmt.lots
    .map(
      (l) => `<tr>
      <td class="mono">${esc(l.lotId)}</td>
      <td>${esc(l.title || '—')}</td>
      <td class="num">${fmt(l.adjudicationPrice)}</td>
      <td class="num">${fmt(l.platformCommissionTtc)}</td>
      <td class="num">${fmt(l.bailiffCommissionTtc)}</td>
      <td class="num">${fmt(l.sellerNetAmount)}</td>
    </tr>`,
    )
    .join('\n');
  return `<table class="data-table rtl">
    <thead><tr>
      <th>اللوت</th><th>العنوان</th><th>السعر النهائي</th>
      <th>عمولة مزاد تونس</th><th>عمولة العدل المنفذ</th><th>صافي البائع</th>
    </tr></thead>
    <tbody>${rows}</tbody>
    <tfoot><tr class="totals">
      <td colspan="2">المجاميع (${stmt.soldCount} لوت مُباع، ${stmt.unsoldCount} غير مُباع)</td>
      <td class="num">${fmt(stmt.totals.adjudication)}</td>
      <td class="num">${fmt(stmt.totals.platformCommissionTtc)}</td>
      <td class="num">${fmt(stmt.totals.bailiffCommissionTtc)}</td>
      <td class="num"><strong>${fmt(stmt.totals.sellerNetAmount)}</strong></td>
    </tr></tfoot>
  </table>`;
}

function frPage(stmt: SellerSettlementStatement, documentHash: string): string {
  return `<section class="page ltr">
    <h1>ÉTAT DE RÈGLEMENT VENDEUR</h1>
    <p class="meta">Vente : <span class="mono">${esc(stmt.saleId)}</span> · Vendeur : <span class="mono">${esc(stmt.sellerId || '—')}</span> · Devise : ${esc(stmt.currency)} · Généré le ${esc(stmt.generatedAt)}</p>
    ${frTable(stmt)}
    <div class="mentions">
      ${SELLER_SETTLEMENT_MENTIONS_FR.map((m) => `<p>• ${esc(m)}</p>`).join('')}
      <p>${esc(SELLER_SETTLEMENT_VAT_NOTE_FR)}</p>
    </div>
    <p class="hash">Empreinte (seller_settlement_hash) : <span class="mono">${esc(documentHash)}</span></p>
    <p class="signed">📄 Document signé électroniquement (Ed25519).</p>
  </section>`;
}

function arPage(stmt: SellerSettlementStatement, documentHash: string): string {
  return `<section class="page rtl" dir="rtl">
    <h1>كشف تسوية البائع</h1>
    <p class="meta">البيع : <span class="mono">${esc(stmt.saleId)}</span> · البائع : <span class="mono">${esc(stmt.sellerId || '—')}</span> · العملة : ${esc(stmt.currency)} · أُنشئ في ${esc(stmt.generatedAt)}</p>
    ${arTable(stmt)}
    <div class="mentions">
      ${SELLER_SETTLEMENT_MENTIONS_AR.map((m) => `<p>• ${esc(m)}</p>`).join('')}
    </div>
    <p class="hash">بصمة المستند : <span class="mono">${esc(documentHash)}</span></p>
    <p class="signed">📄 وثيقة موقّعة إلكترونيًا (Ed25519).</p>
  </section>`;
}

const CSS = `<style>
  body{font-family:Arial,'Noto Sans Arabic',sans-serif;color:#1a1a2e}
  .page{padding:16px}
  .rtl{direction:rtl;text-align:right}
  h1{font-size:16pt;margin-bottom:8px}
  .meta{font-size:9pt;color:#555;margin-bottom:10px}
  .data-table{width:100%;border-collapse:collapse;font-size:9pt}
  .data-table th,.data-table td{border:1px solid #ddd;padding:5px 7px}
  .data-table th{background:#eaf0fb}
  .num{text-align:right;font-variant-numeric:tabular-nums}
  .data-table.rtl .num{text-align:left}
  .totals td{background:#f5f7fb;font-weight:600}
  .mono{font-family:'Courier New',monospace;font-size:8pt}
  .mentions{margin-top:10px;font-size:8.5pt;color:#444}
  .hash{margin-top:8px;font-size:8pt;word-break:break-all}
  .signed{margin-top:6px;font-size:9pt;font-weight:600;color:#1a5276}
</style>`;

/**
 * Rend le document. lang : 'fr' | 'ar' | 'bilingual'. Le bloc financier
 * (chiffres + hash) est identique quelle que soit la langue.
 */
export function renderSellerSettlementHtml(
  stmt: SellerSettlementStatement,
  documentHash: string,
  lang: 'fr' | 'ar' | 'bilingual' = 'bilingual',
): string {
  const body =
    lang === 'fr'
      ? frPage(stmt, documentHash)
      : lang === 'ar'
        ? arPage(stmt, documentHash)
        : arPage(stmt, documentHash) + frPage(stmt, documentHash);
  return `<!DOCTYPE html><html><head><meta charset="UTF-8">${CSS}</head><body>${body}</body></html>`;
}
