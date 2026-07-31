/**
 * P0-9 — PDF arabe : fail-fast + suppression du fallback silencieux.
 *
 * Vérifie : la politique fail-closed (prod), le refus de produire un PV sans
 * arabe RTL en mode fail-closed, le garde-fou au démarrage (onModuleInit), et
 * la présence des pages bilingues RTL/LTR dans le template officiel.
 */
import * as fs from 'fs';
import * as path from 'path';
import { LegalDocumentsConfigService } from '../../src/modules/legal-documents/services/legal-documents-config.service';
import { PdfGenerationService } from '../../src/modules/legal-documents/services/pdf-generation.service';

const SAVED = { ...process.env };

function mockConfigService(store: Record<string, any>): any {
  return {
    get: (key: string, def?: any) => (store[key] !== undefined ? store[key] : def),
  };
}

/** Mock "config legal-documents" : objet plat avec les propriétés lues. */
function pdfConfig(overrides: Partial<Record<string, any>> = {}): any {
  return {
    enabled: true,
    failClosedOnArabicLoss: true,
    bilingualEnabled: true,
    pdfEngine: 'puppeteer',
    chromiumPath: '/usr/bin/chromium-browser',
    ...overrides,
  };
}

const inputStub: any = {
  documentNumber: 'PV-TEST-1',
  documentNumberAr: 'م.إ-مزاد-2026-000000001',
  actionType: 'official_pv',
  qrToken: 'tok',
  generatedAt: new Date(0),
  actor: { id: 'a1', role: 'bailiff' },
};

describe('P0-9 — failClosedOnArabicLoss (config)', () => {
  afterEach(() => {
    process.env = { ...SAVED };
  });

  it('default: fail-closed in production', () => {
    const svc = new LegalDocumentsConfigService(mockConfigService({ NODE_ENV: 'production' }));
    expect(svc.failClosedOnArabicLoss).toBe(true);
  });

  it('default: open (false) in development', () => {
    const svc = new LegalDocumentsConfigService(mockConfigService({ NODE_ENV: 'development' }));
    expect(svc.failClosedOnArabicLoss).toBe(false);
  });

  it('explicit override false wins in production', () => {
    const svc = new LegalDocumentsConfigService(
      mockConfigService({ NODE_ENV: 'production', LEGAL_DOCUMENTS_PDF_FAIL_CLOSED: 'false' }),
    );
    expect(svc.failClosedOnArabicLoss).toBe(false);
  });

  it('explicit override true wins in development', () => {
    const svc = new LegalDocumentsConfigService(
      mockConfigService({ NODE_ENV: 'development', LEGAL_DOCUMENTS_PDF_FAIL_CLOSED: 'true' }),
    );
    expect(svc.failClosedOnArabicLoss).toBe(true);
  });
});

describe('P0-9 — generatePv fail-closed (no silent fallback)', () => {
  it('refuses pdfkit for a bilingual PV in fail-closed mode', async () => {
    const svc = new PdfGenerationService({} as any, pdfConfig({ pdfEngine: 'pdfkit' }));
    await expect(svc.generatePv(inputStub)).rejects.toThrow(/ARABIC/);
  });
});

describe('P0-9 — onModuleInit boot guard', () => {
  it('throws when engine=pdfkit in fail-closed bilingual prod', async () => {
    const svc = new PdfGenerationService({} as any, pdfConfig({ pdfEngine: 'pdfkit' }));
    await expect(svc.onModuleInit()).rejects.toThrow(/pdfkit/i);
  });

  it('throws when Chromium executable is missing', async () => {
    const svc = new PdfGenerationService(
      {} as any,
      pdfConfig({ pdfEngine: 'puppeteer', chromiumPath: '/nonexistent/chromium-xyz' }),
    );
    await expect(svc.onModuleInit()).rejects.toThrow(/Chromium introuvable/i);
  });

  it('is a no-op when fail-closed is disabled (dev)', async () => {
    const svc = new PdfGenerationService(
      {} as any,
      pdfConfig({ failClosedOnArabicLoss: false, chromiumPath: '/nonexistent' }),
    );
    await expect(svc.onModuleInit()).resolves.toBeUndefined();
  });

  it('is a no-op when PV generation is disabled', async () => {
    const svc = new PdfGenerationService(
      {} as any,
      pdfConfig({ enabled: false, pdfEngine: 'pdfkit' }),
    );
    await expect(svc.onModuleInit()).resolves.toBeUndefined();
  });
});

describe('P0-9 — bilingual template (FR/AR + RTL)', () => {
  const templatePath = path.join(
    __dirname,
    '../../src/modules/legal-documents/templates/pv-bilingual.template.html',
  );
  const html = fs.readFileSync(templatePath, 'utf8');

  it('contains an Arabic RTL page and a French LTR page', () => {
    expect(html).toContain('class="page rtl"');
    expect(html).toContain('class="page ltr"');
    expect(html).toMatch(/direction:\s*rtl/);
  });

  it('contains the official Arabic legal footer', () => {
    expect(html).toContain('النسخة العربية هي النسخة القانونية المعتمدة');
  });
});
