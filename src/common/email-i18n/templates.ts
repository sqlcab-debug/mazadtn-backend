/**
 * PHASE 7 — Variantes AR / EN des e-mails transactionnels.
 *
 * NE REND QUE `ar` et `en` (type `NonFrLocale`). Le rendu `fr` reste assuré
 * VERBATIM par `EmailService` (non-régression §10). Les variables dynamiques,
 * liens, montants et références sont strictement préservés ; seules les chaînes
 * d'affichage sont traduites. Les montants/dates/URLs passent par le toolkit
 * `layout` (LTR isolé, chiffres latins, valeurs indépendantes de la langue).
 */
import {
  ctaButton,
  emailShell,
  esc,
  frontendUrl,
  ltr,
  money,
} from './layout';

export type NonFrLocale = 'ar' | 'en';

export interface RenderedEmail {
  subject: string;
  html: string;
}

const T = (locale: NonFrLocale, ar: string, en: string): string =>
  locale === 'ar' ? ar : en;

const BLUE = 'linear-gradient(135deg,#1e3a8a,#1d4ed8)';
const TEAL = 'linear-gradient(135deg,#0d4f7c,#1476b0)';

/** Carte « libellé + valeur » réutilisable. */
function infoLine(label: string, valueHtml: string): string {
  return `<div style="margin-top:10px;font-size:13px;color:#64748b;">${label}</div>
      <div style="font-weight:800;color:#1e293b;font-size:15px;">${valueHtml}</div>`;
}

function greeting(locale: NonFrLocale, name: string): string {
  const safe = esc(name);
  return `<p style="color:#1e293b;font-size:14px;margin:0 0 16px;">${T(
    locale,
    `مرحبًا <strong>${safe}</strong>،`,
    `Hello <strong>${safe}</strong>,`,
  )}</p>`;
}

// ── 1. Surenchéri ───────────────────────────────────────────────────────────
export function outbidEmail(
  locale: NonFrLocale,
  v: { buyerName: string; buyerEmail: string; lotTitle: string; lotId: string; currentPrice: number },
): RenderedEmail {
  const name = v.buyerName || v.buyerEmail;
  const title = esc(v.lotTitle);
  const body = `
      <div style="background:#fef3c7;border:2px solid #f59e0b;border-radius:12px;padding:14px 18px;margin-bottom:20px;">
        <div style="font-weight:800;color:#92400e;font-size:15px;">${T(locale, '⚡ تمّت المزايدة فوق عرضك!', '⚡ You have been outbid!')}</div>
        <div style="color:#b45309;font-size:12px;margin-top:2px;">${T(locale, 'تمّ تسجيل عرض أعلى على هذه القطعة.', 'A higher bid has been placed on this lot.')}</div>
      </div>
      ${greeting(locale, name)}
      <div style="background:#f8fafc;border-radius:10px;padding:16px 20px;margin-bottom:20px;">
        <div style="font-size:13px;color:#64748b;margin-bottom:4px;">${T(locale, 'القطعة المعنية', 'Lot concerned')}</div>
        <div style="font-weight:700;color:#1e293b;font-size:15px;">${title}</div>
        ${infoLine(T(locale, 'السعر الحالي', 'Current price'), `<span style="color:#1d4ed8;font-size:20px;">${money(v.currentPrice)}</span>`)}
      </div>
      ${ctaButton({ href: `${frontendUrl()}/lot/${v.lotId}`, label: T(locale, 'زايد من جديد', 'Bid again'), gradient: '#1d4ed8' })}`;
  return {
    subject: T(locale, `⚡ تمّت المزايدة فوق عرضك على "${v.lotTitle}" | MazadTN`, `⚡ You have been outbid on "${v.lotTitle}" | MazadTN`),
    html: emailShell({ locale, headerGradient: BLUE, bodyHtml: body }),
  };
}

// ── 2. Meilleur enchérisseur ─────────────────────────────────────────────────
export function highestBidderEmail(
  locale: NonFrLocale,
  v: { buyerName: string; buyerEmail: string; lotTitle: string; lotId: string; amount: number; isFirstBid: boolean; reserveNotMet?: boolean },
): RenderedEmail {
  const name = v.buyerName || v.buyerEmail;
  const title = esc(v.lotTitle);
  const reserveBox = v.reserveNotMet
    ? `<div style="background:#fef3c7;border:1px solid #d97706;border-radius:10px;padding:10px 14px;margin-bottom:20px;">
        <div style="color:#92400e;font-size:12px;font-weight:700;">${T(locale, '⚠️ لم يتم بلوغ السعر الاحتياطي بعد', '⚠️ Reserve price not yet met')}</div>
        <div style="color:#b45309;font-size:12px;margin-top:2px;">${T(locale, 'تصدّر المزايدة لا يضمن الرسو: إذا لم يُبلَغ السعر الاحتياطي الذي حدّده البائع عند الإغلاق، لن تُباع القطعة.', 'Leading does not guarantee a sale: if the reserve price set by the seller is not reached at close, the lot will not be sold.')}</div>
      </div>`
    : '';
  const body = `
      <div style="background:#dcfce7;border:2px solid #16a34a;border-radius:12px;padding:14px 18px;margin-bottom:20px;">
        <div style="font-weight:800;color:#14532d;font-size:15px;">${T(locale, '🏆 أنت صاحب أعلى مزايدة!', '🏆 You are the highest bidder!')}</div>
        <div style="color:#166534;font-size:12px;margin-top:2px;">${v.isFirstBid ? T(locale, 'تمّ تسجيل عرضك.', 'Your bid has been recorded.') : T(locale, 'مزايدتك هي الأعلى حاليًا.', 'Your bid is currently the highest.')}</div>
      </div>
      ${reserveBox}
      ${greeting(locale, name)}
      <div style="background:#f8fafc;border-radius:10px;padding:16px 20px;margin-bottom:20px;">
        <div style="font-size:13px;color:#64748b;margin-bottom:4px;">${T(locale, 'القطعة المعنية', 'Lot concerned')}</div>
        <div style="font-weight:700;color:#1e293b;font-size:15px;">${title}</div>
        ${infoLine(T(locale, 'مزايدتك', 'Your bid'), `<span style="color:#16a34a;font-size:22px;">${money(v.amount)}</span>`)}
      </div>
      <p style="color:#475569;font-size:13px;margin:0 0 20px;">${T(locale, 'ابقَ منتبهًا — قد يزايد مشاركون آخرون فوق عرضك. سنعلمك فورًا عند حدوث ذلك.', 'Stay tuned — other bidders may outbid you. You will be notified immediately if that happens.')}</p>
      ${ctaButton({ href: `${frontendUrl()}/lot/${v.lotId}`, label: T(locale, 'تابع المزاد', 'Follow the auction'), gradient: '#1d4ed8' })}`;
  return {
    subject: T(locale, `🏆 أنت صاحب أعلى مزايدة على "${v.lotTitle}" | MazadTN`, `🏆 You are the highest bidder on "${v.lotTitle}" | MazadTN`),
    html: emailShell({ locale, headerGradient: BLUE, bodyHtml: body }),
  };
}

// ── 3. Alerte nouveau lot ────────────────────────────────────────────────────
export function alertEmail(
  locale: NonFrLocale,
  v: { buyerName: string; buyerEmail: string; alertKeyword: string; lotTitle: string; lotId: string; price: number },
): RenderedEmail {
  const kw = esc(v.alertKeyword);
  const title = esc(v.lotTitle);
  const body = `
      <div style="background:#dcfce7;border:2px solid #16a34a;border-radius:12px;padding:14px 18px;margin-bottom:20px;">
        <div style="font-weight:800;color:#14532d;font-size:15px;">${T(locale, '🔔 قطعة جديدة متاحة لتنبيهك!', '🔔 New lot available for your alert!')}</div>
        <div style="color:#15803d;font-size:12px;margin-top:2px;">${T(locale, `أصبحت قطعة مطابقة لتنبيهك "<strong>${kw}</strong>" متاحة الآن.`, `A lot matching your alert "<strong>${kw}</strong>" is now available.`)}</div>
      </div>
      <div style="background:#f8fafc;border-radius:10px;padding:16px 20px;margin-bottom:20px;">
        <div style="font-weight:700;color:#1e293b;font-size:15px;">${title}</div>
        ${infoLine(T(locale, 'سعر الانطلاق', 'Starting price'), `<span style="color:#1d4ed8;font-size:18px;">${money(v.price)}</span>`)}
      </div>
      ${ctaButton({ href: `${frontendUrl()}/lot/${v.lotId}`, label: T(locale, 'عرض القطعة', 'View the lot'), gradient: '#16a34a' })}`;
  return {
    subject: T(locale, `🔔 قطعة جديدة متاحة لتنبيهك "${v.alertKeyword}" | MazadTN`, `🔔 New lot available for your alert "${v.alertKeyword}" | MazadTN`),
    html: emailShell({ locale, headerGradient: BLUE, bodyHtml: body }),
  };
}

// ── 4. Code de validation de compte ──────────────────────────────────────────
export function accountValidationEmail(
  locale: NonFrLocale,
  v: { email: string; name: string; code: string },
): RenderedEmail {
  const name = esc(v.name);
  const body = `
      <div style="background:#dbeafe;border:2px solid #3b82f6;border-radius:12px;padding:16px 20px;margin-bottom:24px;">
        <div style="font-weight:800;color:#1e3a8a;font-size:15px;">${T(locale, '✉️ فعِّل عنوان بريدك الإلكتروني', '✉️ Verify your email address')}</div>
        <div style="color:#1d4ed8;font-size:12px;margin-top:4px;">${T(locale, 'أدخل هذا الرمز عند تسجيل دخولك القادم.', 'Enter this code at your next sign-in.')}</div>
      </div>
      <p style="color:#1e293b;font-size:14px;margin:0 0 8px;">${T(locale, `مرحبًا <strong>${name}</strong>،`, `Hello <strong>${name}</strong>,`)}</p>
      <p style="color:#475569;font-size:14px;margin:0 0 24px;">${T(locale, 'شكرًا لتسجيلك في <strong>MazadTN</strong>. لتفعيل حسابك، أدخل الرمز أدناه عند تسجيل الدخول.', 'Thank you for registering on <strong>MazadTN</strong>. To activate your account, enter the code below when you sign in.')}</p>
      <div style="text-align:center;margin:0 0 24px;">
        <div style="display:inline-block;background:#f0f9ff;border:2px dashed #1d4ed8;border-radius:16px;padding:20px 40px;">
          <div style="color:#64748b;font-size:12px;font-weight:600;letter-spacing:0.1em;margin-bottom:8px;">${T(locale, 'رمز التحقّق', 'VERIFICATION CODE')}</div>
          <div style="color:#1e3a8a;font-size:42px;font-weight:900;letter-spacing:0.25em;font-family:monospace;">${ltr(esc(v.code))}</div>
          <div style="color:#94a3b8;font-size:11px;margin-top:8px;">${T(locale, 'صالح لمدة <strong>ساعة واحدة</strong>', 'Valid for <strong>1 hour</strong>')}</div>
        </div>
      </div>
      <p style="color:#475569;font-size:13px;margin:0 0 16px;">${T(locale, 'عُد إلى صفحة تسجيل الدخول في MazadTN وأدخل هذا الرمز المكوّن من 6 أرقام لتأكيد حسابك نهائيًا.', 'Return to the MazadTN sign-in page and enter this 6-digit code to confirm your account.')}</p>
      <p style="color:#94a3b8;font-size:12px;margin:0 0 8px;">${T(locale, 'إذا لم تُنشئ حسابًا على MazadTN، تجاهل هذه الرسالة.', 'If you did not create an account on MazadTN, please ignore this email.')}</p>`;
  return {
    subject: T(locale, `${v.code} — رمز التحقّق الخاص بك في MazadTN`, `${v.code} — Your MazadTN verification code`),
    html: emailShell({ locale, headerGradient: BLUE, bodyHtml: body }),
  };
}

// ── 5. Réinitialisation du mot de passe ───────────────────────────────────────
export function passwordResetEmail(
  locale: NonFrLocale,
  v: { email: string; name: string; token: string },
): RenderedEmail {
  const name = esc(v.name);
  const link = `${frontendUrl()}/reset-password?token=${encodeURIComponent(v.token)}`;
  const body = `
      <div style="background:#fef3c7;border:2px solid #f59e0b;border-radius:12px;padding:16px 20px;margin-bottom:24px;">
        <div style="font-weight:800;color:#92400e;font-size:15px;">${T(locale, '🔑 إعادة تعيين كلمة المرور', '🔑 Password reset')}</div>
        <div style="color:#b45309;font-size:12px;margin-top:4px;">${T(locale, 'لقد طلبت إعادة تعيين كلمة المرور الخاصة بك.', 'You requested to reset your password.')}</div>
      </div>
      <p style="color:#1e293b;font-size:14px;margin:0 0 8px;">${T(locale, `مرحبًا <strong>${name}</strong>،`, `Hello <strong>${name}</strong>,`)}</p>
      <p style="color:#475569;font-size:14px;margin:0 0 24px;">${T(locale, 'تلقّينا طلبًا لإعادة تعيين كلمة مرور حسابك في <strong>MazadTN</strong>. اضغط الزر أدناه لتعيين كلمة مرور جديدة.', 'We received a request to reset the password of your <strong>MazadTN</strong> account. Click the button below to set a new password.')}</p>
      ${ctaButton({ href: link, label: T(locale, 'إعادة تعيين كلمة المرور', 'Reset my password'), gradient: '#f59e0b' })}
      <p style="color:#94a3b8;font-size:12px;margin:0 0 8px;">${T(locale, 'هذا الرابط صالح لمدة <strong>ساعة واحدة</strong>. إذا لم تطلب ذلك، تجاهل هذه الرسالة.', 'This link is valid for <strong>1 hour</strong>. If you did not request this, please ignore this email.')}</p>
      <p style="color:#cbd5e1;font-size:11px;margin:0;">${T(locale, 'رابط بديل:', 'Alternative link:')} <a href="${link}" style="color:#93c5fd;" dir="ltr">${link}</a></p>`;
  return {
    subject: T(locale, '🔑 إعادة تعيين كلمة مرور MazadTN', '🔑 Reset your MazadTN password'),
    html: emailShell({ locale, headerGradient: BLUE, bodyHtml: body }),
  };
}

// ── 6. Activation de compte (lead importé) ────────────────────────────────────
export function leadActivationEmail(
  locale: NonFrLocale,
  v: { email: string; name: string; token: string },
): RenderedEmail {
  const name = esc(v.name);
  const link = `${frontendUrl()}/reset-password?token=${encodeURIComponent(v.token)}`;
  const body = `
      <div style="background:#dbeafe;border:2px solid #1d4ed8;border-radius:12px;padding:16px 20px;margin-bottom:24px;">
        <div style="font-weight:800;color:#1e3a8a;font-size:15px;">${T(locale, '👋 مرحبًا بك في MazadTN', '👋 Welcome to MazadTN')}</div>
        <div style="color:#1d4ed8;font-size:12px;margin-top:4px;">${T(locale, 'فعّل حسابك عبر تعيين كلمة المرور.', 'Activate your account by setting your password.')}</div>
      </div>
      <p style="color:#1e293b;font-size:14px;margin:0 0 8px;">${T(locale, `مرحبًا <strong>${name}</strong>،`, `Hello <strong>${name}</strong>,`)}</p>
      <p style="color:#475569;font-size:14px;margin:0 0 24px;">${T(locale, 'بناءً على اهتمامك بـ<strong>MazadTN</strong>، تمّ تحضير حساب لك. لتفعيله والوصول إلى المزادات، عيّن كلمة المرور بالضغط أدناه.', 'Following your interest in <strong>MazadTN</strong>, an account has been prepared for you. To activate it and access the auctions, set your password below.')}</p>
      ${ctaButton({ href: link, label: T(locale, 'تفعيل حسابي', 'Activate my account'), gradient: '#1d4ed8' })}
      <p style="color:#94a3b8;font-size:12px;margin:0 0 8px;">${T(locale, 'إذا كنت لا ترغب في حساب على MazadTN، تجاهل هذه الرسالة.', 'If you do not want a MazadTN account, simply ignore this email.')}</p>
      <p style="color:#cbd5e1;font-size:11px;margin:0;">${T(locale, 'رابط بديل:', 'Alternative link:')} <a href="${link}" style="color:#93c5fd;" dir="ltr">${link}</a></p>`;
  return {
    subject: T(locale, '👋 فعّل حسابك في MazadTN', '👋 Activate your MazadTN account'),
    html: emailShell({ locale, headerGradient: BLUE, bodyHtml: body }),
  };
}

// ── 7. Lot remporté (gagnant) ─────────────────────────────────────────────────
export function lotWonEmail(
  locale: NonFrLocale,
  v: { winnerEmail: string; winnerName: string; lotTitle: string; lotId: string; amount: number; deadlineStr?: string | null; bankingBlockHtml?: string },
): RenderedEmail {
  const name = v.winnerName || v.winnerEmail;
  const title = esc(v.lotTitle);
  const deadline = v.deadlineStr
    ? `<div style="margin-top:10px;font-size:12px;color:#dc2626;font-weight:600;">${T(locale, 'آخر أجل للدفع:', 'Payment deadline:')} ${ltr(esc(v.deadlineStr))}</div>`
    : '';
  const body = `
      <div style="background:#dcfce7;border:2px solid #16a34a;border-radius:12px;padding:14px 18px;margin-bottom:20px;">
        <div style="font-weight:800;color:#14532d;font-size:16px;">${T(locale, '🏆 لقد ربحت القطعة!', '🏆 Lot won!')}</div>
        <div style="color:#166534;font-size:13px;margin-top:4px;">${T(locale, 'تهانينا، لقد ربحت هذه القطعة في المزاد.', 'Congratulations, you have won this lot at auction.')}</div>
      </div>
      ${greeting(locale, name)}
      <div style="background:#f8fafc;border-radius:10px;padding:16px 20px;margin-bottom:20px;border-left:4px solid #0d4f7c;">
        <div style="font-size:12px;color:#64748b;font-weight:600;text-transform:uppercase;margin-bottom:4px;">${T(locale, 'القطعة المربوحة', 'Lot won')}</div>
        <div style="font-weight:700;color:#1e293b;font-size:15px;">${title}</div>
        ${infoLine(T(locale, 'المبلغ النهائي', 'Winning amount'), `<span style="color:#0d4f7c;font-size:22px;">${money(v.amount)}</span>`)}
        ${deadline}
      </div>
      ${v.bankingBlockHtml || ''}
      ${ctaButton({ href: `${frontendUrl()}/mes-achats`, label: T(locale, 'عرض مشترياتي', 'View my purchases'), gradient: TEAL })}`;
  return {
    subject: T(locale, `🏆 تهانينا! لقد ربحت "${v.lotTitle}" | MazadTN`, `🏆 Congratulations! You won "${v.lotTitle}" | MazadTN`),
    html: emailShell({ locale, headerGradient: TEAL, bodyHtml: body }),
  };
}

// ── 8. Code de retrait ────────────────────────────────────────────────────────
export function pickupCodeEmail(
  locale: NonFrLocale,
  v: { email: string; name: string; lotTitle: string; lotNumber?: string | null; code: string; sellerName?: string | null; sellerEmail?: string | null; sellerPhone?: string | null; sellerAddress?: string | null },
): RenderedEmail {
  const name = esc(v.name);
  const title = esc(v.lotTitle);
  const ref = v.lotNumber ? ` ${ltr(`(${T(locale, 'القطعة رقم', 'Lot no.')} ${esc(v.lotNumber)})`)}` : '';
  const sName = esc(v.sellerName);
  const sEmail = esc(v.sellerEmail);
  const sPhone = esc(v.sellerPhone);
  const sAddr = esc(v.sellerAddress);
  const sellerBlock =
    v.sellerEmail || v.sellerPhone || v.sellerAddress
      ? `<div style="background:#f0f9ff;border:1px solid #bae6fd;border-radius:10px;padding:14px 18px;margin-bottom:20px;">
        <div style="font-size:12px;color:#075985;font-weight:700;text-transform:uppercase;margin-bottom:8px;">${T(locale, 'بيانات البائع', 'Seller contact')}</div>
        ${sName ? `<div style="color:#0c4a6e;font-size:13px;margin-bottom:4px;"><strong>${sName}</strong></div>` : ''}
        ${sEmail ? `<div style="color:#0c4a6e;font-size:13px;margin-bottom:3px;">✉️ <a href="mailto:${sEmail}" style="color:#0369a1;text-decoration:none;" dir="ltr">${sEmail}</a></div>` : ''}
        ${sPhone ? `<div style="color:#0c4a6e;font-size:13px;margin-bottom:3px;">📞 ${ltr(sPhone)}</div>` : ''}
        ${sAddr ? `<div style="color:#0c4a6e;font-size:13px;">📍 ${sAddr}</div>` : ''}
        <div style="color:#64748b;font-size:11px;margin-top:8px;">${T(locale, 'اتصل بالبائع للاتفاق على مكان وموعد استلام قطعتك.', 'Contact the seller to arrange the place and time to collect your lot.')}</div>
      </div>`
      : '';
  const body = `
      ${greeting(locale, name)}
      <p style="color:#1e293b;font-size:14px;margin:0 0 18px;">${T(locale, `تمّ تسجيل دفعتك بنجاح. إليك <strong>رمز الاستلام</strong> الخاص بالقطعة <strong>${title}</strong>${ref}.`, `Your payment has been recorded. Here is your <strong>pickup code</strong> for the lot <strong>${title}</strong>${ref}.`)}</p>
      <div style="background:#f8fafc;border:2px dashed #0d4f7c;border-radius:12px;padding:18px 20px;margin-bottom:20px;text-align:center;">
        <div style="font-size:12px;color:#64748b;font-weight:600;text-transform:uppercase;margin-bottom:8px;">${T(locale, 'رمز الاستلام', 'Pickup code')}</div>
        <div style="font-weight:900;color:#0d4f7c;font-size:34px;letter-spacing:6px;font-family:'Courier New',monospace;">${ltr(esc(v.code))}</div>
      </div>
      <div style="background:#fef9c3;border:1px solid #fde047;border-radius:10px;padding:14px 18px;margin-bottom:20px;">
        <div style="color:#854d0e;font-size:13px;line-height:1.5;">${T(locale, '🔐 <strong>قدّم هذا الرمز للبائع</strong> عند استلام قطعتك. سيتحقّق منه البائع لتأكيد التسليم. <strong>لا تُطلِع عليه أي شخص آخر.</strong>', '🔐 <strong>Show this code to the seller</strong> when collecting your lot. The seller will check it to confirm handover. <strong>Do not share it with anyone else.</strong>')}</div>
      </div>
      ${sellerBlock}
      ${ctaButton({ href: `${frontendUrl()}/mes-achats`, label: T(locale, 'عرض مشترياتي', 'View my purchases'), gradient: TEAL })}`;
  return {
    subject: T(locale, `🔐 رمز الاستلام الخاص بـ "${v.lotTitle}" | MazadTN`, `🔐 Your pickup code for "${v.lotTitle}" | MazadTN`),
    html: emailShell({ locale, headerGradient: TEAL, bodyHtml: body }),
  };
}

// ── 9. Lot adjugé (vendeur) ───────────────────────────────────────────────────
export function sellerLotSoldEmail(
  locale: NonFrLocale,
  v: { sellerEmail: string; sellerName: string; lotTitle: string; lotId: string; amount: number; winnerName: string },
): RenderedEmail {
  const name = v.sellerName || v.sellerEmail;
  const title = esc(v.lotTitle);
  const body = `
      <div style="background:#dcfce7;border:2px solid #16a34a;border-radius:12px;padding:14px 18px;margin-bottom:20px;">
        <div style="font-weight:800;color:#14532d;font-size:16px;">${T(locale, '✅ تمّ الرسو!', '✅ Sold!')}</div>
        <div style="color:#166534;font-size:13px;margin-top:4px;">${T(locale, 'تمّ بيع قطعتك بنجاح في المزاد.', 'Your lot has been sold successfully at auction.')}</div>
      </div>
      ${greeting(locale, name)}
      <div style="background:#f8fafc;border-radius:10px;padding:16px 20px;margin-bottom:20px;border-left:4px solid #16a34a;">
        <div style="font-size:12px;color:#64748b;font-weight:600;text-transform:uppercase;margin-bottom:4px;">${T(locale, 'القطعة المباعة', 'Lot sold')}</div>
        <div style="font-weight:700;color:#1e293b;font-size:15px;">${title}</div>
        ${infoLine(T(locale, 'ثمن الرسو', 'Sale price'), `<span style="color:#16a34a;font-size:22px;">${money(v.amount)}</span>`)}
        ${infoLine(T(locale, 'المشتري', 'Buyer'), `${esc(v.winnerName) || T(locale, 'مشترٍ', 'Buyer')}`)}
      </div>
      ${ctaButton({ href: `${frontendUrl()}/espace-vendeur`, label: T(locale, 'عرض مبيعاتي', 'View my sales'), gradient: TEAL })}`;
  return {
    subject: T(locale, `✅ تمّ رسو قطعتك "${v.lotTitle}" | MazadTN`, `✅ Your lot "${v.lotTitle}" has been sold | MazadTN`),
    html: emailShell({ locale, headerGradient: TEAL, bodyHtml: body }),
  };
}

// ── 10. Réserve non atteinte (acheteur) ───────────────────────────────────────
export function reserveNotMetBuyerEmail(
  locale: NonFrLocale,
  v: { buyerEmail: string; buyerName: string; lotTitle: string; lotId: string; amount: number },
): RenderedEmail {
  const name = v.buyerName || v.buyerEmail;
  const title = esc(v.lotTitle);
  const body = `
      <div style="background:#fef3c7;border:2px solid #d97706;border-radius:12px;padding:14px 18px;margin-bottom:20px;">
        <div style="font-weight:800;color:#92400e;font-size:15px;">${T(locale, 'انتهى المزاد — لم يُبلَغ السعر الاحتياطي', 'Auction ended — reserve not met')}</div>
        <div style="color:#b45309;font-size:12px;margin-top:2px;">${T(locale, 'لم يتم بلوغ السعر الاحتياطي الذي حدّده البائع. لم تُرسَ القطعة.', 'The reserve price set by the seller was not reached. The lot was not sold.')}</div>
      </div>
      ${greeting(locale, name)}
      <div style="background:#f8fafc;border-radius:10px;padding:16px 20px;margin-bottom:20px;">
        <div style="font-size:13px;color:#64748b;margin-bottom:4px;">${T(locale, 'القطعة المعنية', 'Lot concerned')}</div>
        <div style="font-weight:700;color:#1e293b;font-size:15px;">${title}</div>
        ${infoLine(T(locale, 'أعلى عرض لديك', 'Your highest bid'), `<span style="color:#475569;font-size:22px;">${money(v.amount)}</span>`)}
      </div>
      <p style="color:#475569;font-size:13px;margin:0 0 20px;">${T(locale, 'لا يترتّب عليك <strong>أي دفع</strong> لهذه القطعة. قد تُعرض للبيع مجددًا لاحقًا.', 'You have <strong>no payment</strong> to make for this lot. It may be put up for sale again later.')}</p>
      ${ctaButton({ href: `${frontendUrl()}/catalogue`, label: T(locale, 'تصفّح القطع الأخرى', 'Browse other lots'), gradient: '#1d4ed8' })}`;
  return {
    subject: T(locale, `انتهى المزاد — لم يُبلَغ السعر الاحتياطي لـ "${v.lotTitle}" | MazadTN`, `Auction ended — reserve not met for "${v.lotTitle}" | MazadTN`),
    html: emailShell({ locale, headerGradient: TEAL, bodyHtml: body }),
  };
}

// ── 11. Réserve non atteinte (vendeur) ────────────────────────────────────────
export function reserveNotMetSellerEmail(
  locale: NonFrLocale,
  v: { sellerEmail: string; sellerName: string; lotTitle: string; lotId: string; amount: number; reserveStr?: string | null },
): RenderedEmail {
  const name = v.sellerName || v.sellerEmail;
  const title = esc(v.lotTitle);
  const reserveLine = v.reserveStr
    ? infoLine(T(locale, 'السعر الاحتياطي', 'Reserve price'), `<span style="color:#92400e;font-size:16px;">${ltr(`${esc(v.reserveStr)} TND`)}</span>`)
    : '';
  const body = `
      <div style="background:#fef3c7;border:2px solid #d97706;border-radius:12px;padding:14px 18px;margin-bottom:20px;">
        <div style="font-weight:800;color:#92400e;font-size:16px;">${T(locale, 'لم يُبلَغ السعر الاحتياطي', 'Reserve not met')}</div>
        <div style="color:#b45309;font-size:13px;margin-top:4px;">${T(locale, 'انتهى مزاد قطعتك دون بلوغ السعر الاحتياطي. لم تُرسَ القطعة.', 'The auction for your lot ended without reaching the reserve price. The lot was not sold.')}</div>
      </div>
      ${greeting(locale, name)}
      <div style="background:#f8fafc;border-radius:10px;padding:16px 20px;margin-bottom:20px;border-left:4px solid #d97706;">
        <div style="font-size:12px;color:#64748b;font-weight:600;text-transform:uppercase;margin-bottom:4px;">${T(locale, 'القطعة المعنية', 'Lot concerned')}</div>
        <div style="font-weight:700;color:#1e293b;font-size:15px;">${title}</div>
        ${infoLine(T(locale, 'أعلى عرض مستلَم', 'Highest bid received'), `<span style="color:#475569;font-size:22px;">${money(v.amount)}</span>`)}
        ${reserveLine}
      </div>
      ${ctaButton({ href: `${frontendUrl()}/espace-vendeur`, label: T(locale, 'عرض مبيعاتي', 'View my sales'), gradient: TEAL })}`;
  return {
    subject: T(locale, `لم يُبلَغ السعر الاحتياطي لـ "${v.lotTitle}" | MazadTN`, `Reserve not met for "${v.lotTitle}" | MazadTN`),
    html: emailShell({ locale, headerGradient: TEAL, bodyHtml: body }),
  };
}

// ── 12. Demande d'avis sur le vendeur ─────────────────────────────────────────
export function sellerReviewRequestEmail(
  locale: NonFrLocale,
  v: { buyerEmail: string; buyerName: string; lotTitle: string; lotId: string; sellerName: string; paymentId: string },
): RenderedEmail {
  const name = esc(v.buyerName || v.buyerEmail);
  const title = esc(v.lotTitle);
  const seller = esc(v.sellerName);
  const reviewUrl = `${frontendUrl()}/mes-achats?review=${encodeURIComponent(v.paymentId)}`;
  const body = `
      <h2 style="color:#1e293b;font-size:20px;font-weight:800;margin:0 0 12px;">${T(locale, '⭐ كيف كانت تجربتك؟', '⭐ How was your experience?')}</h2>
      <p style="color:#475569;font-size:14px;line-height:1.7;margin:0 0 20px;">
        ${T(locale, `مرحبًا <strong>${name}</strong>،`, `Hello <strong>${name}</strong>,`)}<br><br>
        ${T(locale, `لقد ربحت <strong>${title}</strong> الذي يبيعه <strong>${seller}</strong>. تقييمك يساعد مجتمع MazadTN على اختيار أفضل البائعين!`, `You won <strong>${title}</strong> sold by <strong>${seller}</strong>. Your review helps the MazadTN community choose the best sellers!`)}
      </p>
      <div style="text-align:center;font-size:36px;letter-spacing:4px;margin-bottom:20px;">⭐⭐⭐⭐⭐</div>
      ${ctaButton({ href: reviewUrl, label: T(locale, 'أضف تقييمك', 'Leave my review'), gradient: 'linear-gradient(135deg,#f59e0b,#d97706)' })}
      <div style="background:#f8fafc;border-radius:12px;padding:16px 20px;margin-bottom:20px;border-left:4px solid #0d4f7c;">
        <div style="font-size:12px;color:#64748b;font-weight:600;text-transform:uppercase;margin-bottom:4px;">${T(locale, 'القطعة المربوحة', 'Lot won')}</div>
        <div style="font-weight:700;color:#1e293b;font-size:15px;">${title}</div>
        <div style="color:#64748b;font-size:13px;margin-top:4px;">${T(locale, 'البائع:', 'Seller:')} ${seller}</div>
      </div>
      <p style="color:#94a3b8;font-size:11px;text-align:center;margin:0;">${T(locale, 'تتلقّى هذه الرسالة لأنك أجريت عملية شراء على MazadTN.', 'You are receiving this email because you made a purchase on MazadTN.')}</p>`;
  return {
    subject: T(locale, `⭐ قيّم البائع — ${v.lotTitle} | MazadTN`, `⭐ Rate your seller — ${v.lotTitle} | MazadTN`),
    html: emailShell({ locale, headerGradient: TEAL, bodyHtml: body }),
  };
}

/**
 * Sujet localisé du bordereau acheteur (PROFORMA). Le CORPS du bordereau reste
 * FR (document financier/juridique) en attente de validation juridique AR/EN
 * (cf. anomalie A8). Seul le sujet est localisé ici.
 */
export function buyerAvisSubject(
  locale: NonFrLocale,
  v: { invoiceNo: string; lotTitle: string; isPaid: boolean },
): string {
  const no = v.invoiceNo;
  const title = v.lotTitle || (locale === 'ar' ? 'قطعة' : 'Lot');
  if (v.isPaid) {
    return T(locale, `بيان المشتري مسدَّد ${no} — ${title} | MazadTN`, `Buyer slip paid ${no} — ${title} | MazadTN`);
  }
  return T(locale, `🔔 بيان المشتري ${no} — في انتظار التسوية | MazadTN`, `🔔 Buyer slip ${no} — Payment expected | MazadTN`);
}
