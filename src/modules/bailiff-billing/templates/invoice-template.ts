/* eslint-disable */
// Template facture bilingue FR/AR — embarque en constante TS.
// (tsc ne copie pas les .html dans dist/ ; on evite ainsi toute dependance fichier en prod.)
// Source lisible : invoice-bilingual.template.html (a garder synchronise).
export const INVOICE_TEMPLATE_HTML = `<!DOCTYPE html>
<html lang="ar" dir="ltr">
<head>
<meta charset="UTF-8" />
<style>
  @page { size: A4; margin: 0; }
  * { box-sizing: border-box; }
  body { margin: 0; font-family: 'Noto Sans', 'Noto Sans Arabic', Arial, sans-serif; color: #1e293b; font-size: 12px; }
  .page { width: 210mm; min-height: 148mm; padding: 14mm 16mm; position: relative; }
  .page + .page { border-top: 2px dashed #cbd5e1; }
  .rtl { direction: rtl; text-align: right; }
  .ltr { direction: ltr; text-align: left; }
  h1 { font-size: 18px; margin: 0 0 2px; color: #0f172a; }
  .sub { font-size: 11px; color: #64748b; margin: 0 0 12px; }
  .hdr { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #0f172a; padding-bottom: 8px; margin-bottom: 12px; }
  .badge { display: inline-block; padding: 3px 10px; border-radius: 6px; font-size: 11px; font-weight: 600; background: #ecfdf5; color: #047857; border: 1px solid #6ee7b7; }
  table.kv { width: 100%; border-collapse: collapse; margin: 8px 0; }
  table.kv td { padding: 5px 8px; border-bottom: 1px solid #e2e8f0; font-size: 12px; vertical-align: top; }
  table.kv td.k { color: #64748b; width: 42%; }
  table.kv td.v { font-weight: 600; color: #0f172a; }
  .amounts { margin-top: 10px; border: 1px solid #cbd5e1; border-radius: 8px; overflow: hidden; }
  .amounts table { width: 100%; border-collapse: collapse; }
  .amounts td { padding: 6px 10px; font-size: 12px; border-bottom: 1px solid #e2e8f0; }
  .amounts tr.total td { background: #0f172a; color: #fff; font-weight: 700; font-size: 14px; border: none; }
  .foot { position: absolute; bottom: 8mm; left: 16mm; right: 16mm; font-size: 9px; color: #94a3b8; border-top: 1px solid #e2e8f0; padding-top: 6px; }
  .legal-note { font-size: 9px; color: #b45309; margin-top: 6px; }
  .hash { font-family: monospace; font-size: 8px; color: #94a3b8; word-break: break-all; }
</style>
</head>
<body>

  <!-- ══════════ PAGE 1 — النسخة العربية (RTL, version officielle) ══════════ -->
  <div class="page rtl">
    <div class="hdr">
      <div>
        <h1>فاتورة أتعاب العدل المنفذ</h1>
        <p class="sub">منصة مزاد تونس — MazadTN</p>
      </div>
      <div><span class="badge">{{STATUS_AR}}</span></div>
    </div>

    <table class="kv">
      <tr><td class="k">رقم الفاتورة</td><td class="v">{{INVOICE_NUMBER}}</td></tr>
      <tr><td class="k">تاريخ الإصدار</td><td class="v">{{ISSUED_AT}}</td></tr>
      <tr><td class="k">اسم العدل المنفذ / المكتب</td><td class="v">{{BAILIFF_NAME}}</td></tr>
      <tr><td class="k">المعرّف الجبائي</td><td class="v">{{FISCAL_ID}}</td></tr>
      <tr><td class="k">البيع المعني</td><td class="v">{{SALE_REF}}</td></tr>
      <tr><td class="k">القطعة المعنية</td><td class="v">{{LOT_REF}}</td></tr>
      <tr><td class="k">نوع الخدمة</td><td class="v">{{SERVICE_TYPE_AR}}</td></tr>
      <tr><td class="k">مرجع الدفع</td><td class="v">{{PAYMENT_REF}}</td></tr>
    </table>

    <div class="amounts">
      <table>
        <tr><td>المبلغ دون الأداء</td><td>{{SUBTOTAL}} {{CURRENCY}}</td></tr>
        <tr><td>الأداء ({{VAT_PERCENT}}%)</td><td>{{VAT_AMOUNT}} {{CURRENCY}}</td></tr>
        <tr><td>عمولة MazadTN</td><td>{{COMMISSION}} {{CURRENCY}}</td></tr>
        <tr><td>صافي مستحقات العدل المنفذ</td><td>{{NET}} {{CURRENCY}}</td></tr>
        <tr class="total"><td>المبلغ الجملي</td><td>{{TOTAL}} {{CURRENCY}}</td></tr>
      </table>
    </div>

    <p class="legal-note">النسخة العربية هي النسخة القانونية المعتمدة.</p>
    <div class="foot">
      مستند رقمي — منصة مزاد تونس · SHA-256: <span class="hash">{{CURRENT_HASH}}</span>
    </div>
  </div>

  <!-- ══════════ PAGE 2 — Version française (LTR, informative) ══════════ -->
  <div class="page ltr">
    <div class="hdr">
      <div>
        <h1>Facture d'honoraires d'huissier</h1>
        <p class="sub">Plateforme d'enchères MazadTN</p>
      </div>
      <div><span class="badge">{{STATUS_FR}}</span></div>
    </div>

    <table class="kv">
      <tr><td class="k">Numéro de facture</td><td class="v">{{INVOICE_NUMBER}}</td></tr>
      <tr><td class="k">Date d'émission</td><td class="v">{{ISSUED_AT}}</td></tr>
      <tr><td class="k">Huissier / Étude</td><td class="v">{{BAILIFF_NAME}}</td></tr>
      <tr><td class="k">Identifiant fiscal</td><td class="v">{{FISCAL_ID}}</td></tr>
      <tr><td class="k">Vente concernée</td><td class="v">{{SALE_REF}}</td></tr>
      <tr><td class="k">Lot concerné</td><td class="v">{{LOT_REF}}</td></tr>
      <tr><td class="k">Type de prestation</td><td class="v">{{SERVICE_TYPE_FR}}</td></tr>
      <tr><td class="k">Référence paiement</td><td class="v">{{PAYMENT_REF}}</td></tr>
    </table>

    <div class="amounts">
      <table>
        <tr><td>Montant HT</td><td>{{SUBTOTAL}} {{CURRENCY}}</td></tr>
        <tr><td>TVA ({{VAT_PERCENT}}%)</td><td>{{VAT_AMOUNT}} {{CURRENCY}}</td></tr>
        <tr><td>Commission MazadTN</td><td>{{COMMISSION}} {{CURRENCY}}</td></tr>
        <tr><td>Net Huissier</td><td>{{NET}} {{CURRENCY}}</td></tr>
        <tr class="total"><td>Montant TTC</td><td>{{TOTAL}} {{CURRENCY}}</td></tr>
      </table>
    </div>

    <p class="legal-note">La version arabe (page 1) constitue la version légale de référence.</p>
    <div class="foot">
      Document numérique — MazadTN · Statut paiement : {{STATUS_FR}} · SHA-256 : <span class="hash">{{CURRENT_HASH}}</span>
    </div>
  </div>

</body>
</html>
`;
