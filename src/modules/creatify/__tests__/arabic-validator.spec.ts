import { validateArabicScript } from '../arabic/arabic-validator';
import { buildArabicScript } from '../arabic/arabic-script.builder';

describe('ARABIC_ONLY — validateArabicScript', () => {
  it('Arabic script -> ACCEPT', () => {
    const r = validateArabicScript('مرحبا بكم في مزاد تونس. سجّل الآن وشارك في المزاد.');
    expect(r.passed).toBe(true);
  });

  it('French script -> REJECT', () => {
    const r = validateArabicScript(
      "Bonjour, découvrez cette vente aux enchères exceptionnelle sur notre plateforme.",
    );
    expect(r.passed).toBe(false);
    expect(r.reasons).toContain('LATIN_PARAGRAPH_DETECTED');
  });

  it('English script -> REJECT', () => {
    const r = validateArabicScript(
      'Hello, discover this exceptional auction on our platform and place your bid now.',
    );
    expect(r.passed).toBe(false);
  });

  it('Arabic + JCB -> ACCEPT (marque latine autorisée)', () => {
    const r = validateArabicScript('مزاد تونس يقدّم لكم JCB. سجّل الآن وشارك في المزاد.');
    expect(r.passed).toBe(true);
  });

  it('Arabic + Mercedes-Benz -> ACCEPT', () => {
    const r = validateArabicScript('سيارة Mercedes-Benz للبيع في المزاد. لا تفوّت الفرصة.');
    expect(r.passed).toBe(true);
  });

  it('Arabic + référence TLT35 -> ACCEPT', () => {
    const r = validateArabicScript('المعروض: JCB TLT35. ينطلق المزاد قريبًا، سجّل الآن.');
    expect(r.passed).toBe(true);
  });

  it('Arabic + chiffres -> ACCEPT', () => {
    const r = validateArabicScript('ينطلق المزاد من 15000 دينار تونسي. قدّم عرضك الآن.');
    expect(r.passed).toBe(true);
  });

  it('empty script -> REJECT', () => {
    expect(validateArabicScript('').passed).toBe(false);
    expect(validateArabicScript('   ').passed).toBe(false);
  });
});

describe('ARABIC_ONLY — buildArabicScript', () => {
  it('produit un script arabe valide et préserve marque/modèle/référence latins', () => {
    const script = buildArabicScript({
      title: 'حفارة JCB TLT35',
      brand: 'JCB',
      model: 'TLT35',
      year: 2019,
      reference: 'V200MD',
      category: 'معدات أشغال',
      startingPrice: 15000,
      currency: 'TND',
      location: 'صفاقس',
      saleDate: '2026-10-01T09:00:00.000Z',
      specs: ['ساعات العمل: 3200', 'محرك ديزل'],
    });
    // Marques/références NON traduites.
    expect(script).toContain('JCB');
    expect(script).toContain('TLT35');
    expect(script).toContain('V200MD');
    // Chiffres conservés.
    expect(script).toContain('15,000');
    // Validation ARABIC_ONLY réussie.
    const r = validateArabicScript(script);
    expect(r.passed).toBe(true);
    expect(r.ctaPresent).toBe(true);
  });

  it('reste valide même sans données optionnelles', () => {
    const script = buildArabicScript({ title: 'سلعة نادرة' });
    expect(validateArabicScript(script).passed).toBe(true);
  });
});
