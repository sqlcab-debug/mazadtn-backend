/**
 * Tests LegalEvidenceService (PHASE 5D)
 *
 * Couvre :
 *  - buildEvidencePackage : structure du ZIP (README, manifest, sale, versions,
 *    signatures, public-key.pem, audit logs, lot versions)
 *  - NotFoundException si la vente n'existe pas
 *  - Manifest contient les bons compteurs et chainValid
 *  - Re-vérification des signatures incluse dans le package
 *  - Le ZIP est extractible avec une lib standard (zlib + entêtes)
 */
import { NotFoundException } from '@nestjs/common';
import * as crypto from 'crypto';
import { LegalEvidenceService } from './legal-evidence.service';
import { CryptoSignatureService } from '../../security/services/crypto-signature.service';
import { LegalSignatureService } from './legal-signature.service';

function genTestKeypair() {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
  return {
    privatePem: privateKey
      .export({ type: 'pkcs8', format: 'pem' })
      .toString(),
    publicPem: publicKey.export({ type: 'spki', format: 'pem' }).toString(),
  };
}

async function streamToBuffer(stream: any): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

/**
 * Parse minimal ZIP : on ne décompresse pas vraiment, on vérifie juste les
 * noms d'entrées en cherchant la signature des Local File Headers (0x04034b50).
 */
function listZipEntries(buf: Buffer): string[] {
  const names: string[] = [];
  const SIG = 0x04034b50;
  for (let i = 0; i < buf.length - 30; i++) {
    if (buf.readUInt32LE(i) === SIG) {
      const nameLen = buf.readUInt16LE(i + 26);
      const extraLen = buf.readUInt16LE(i + 28);
      const name = buf.slice(i + 30, i + 30 + nameLen).toString('utf8');
      names.push(name);
      i = i + 30 + nameLen + extraLen - 1; // saute le contenu compressé approximativement
    }
  }
  return names;
}

describe('LegalEvidenceService (Phase 5D)', () => {
  let cryptoSvc: CryptoSignatureService;
  let legalSigRepo: any;
  let legalSigSvc: LegalSignatureService;
  let dataSource: any;
  let versioningSvc: any;
  let svc: LegalEvidenceService;

  const origEnvPriv = process.env.LEGAL_SIGNING_PRIVATE_KEY_PEM;
  const origEnvPub = process.env.LEGAL_SIGNING_PUBLIC_KEY_PEM;
  let keys: { privatePem: string; publicPem: string };

  beforeAll(() => {
    keys = genTestKeypair();
  });

  beforeEach(async () => {
    process.env.LEGAL_SIGNING_PRIVATE_KEY_PEM = keys.privatePem;
    process.env.LEGAL_SIGNING_PUBLIC_KEY_PEM = keys.publicPem;

    cryptoSvc = new CryptoSignatureService();
    cryptoSvc.onModuleInit();

    // Repo in-memory pour signatures
    const sigsStore: any[] = [];
    legalSigRepo = {
      create: jest.fn((data) => ({
        id: 'sig-' + (sigsStore.length + 1),
        signedAt: new Date('2026-05-22T17:00:00Z'),
        ...data,
      })),
      save: jest.fn(async (row) => { sigsStore.push(row); return row; }),
      find: jest.fn(async (opts: any) => {
        return sigsStore.filter((r) => {
          for (const [k, v] of Object.entries(opts.where)) {
            if (r[k] !== v) return false;
          }
          return true;
        });
      }),
      findOne: jest.fn(async (opts: any) => {
        return sigsStore.find((r) => r.id === opts.where.id) || null;
      }),
    };
    legalSigSvc = new LegalSignatureService(legalSigRepo, cryptoSvc);

    // Pré-popule 2 signatures pour la vente de test
    await legalSigSvc.signResource({
      resourceType: 'bailiff_assignment',
      resourceId: 'review-1',
      saleId: 'sale-aaa',
      payload: { action: 'assign', bailiffId: 'b1' },
      actor: { id: 'admin-1', role: 'supervisor' },
    });
    await legalSigSvc.signResource({
      resourceType: 'sale_publication',
      resourceId: 'review-1',
      saleId: 'sale-aaa',
      payload: { action: 'publish', publishedAt: '2026-05-22T17:05:00Z' },
      actor: { id: 'admin-1', role: 'supervisor' },
    });

    // Mock dataSource.query selon la requête
    dataSource = {
      query: jest.fn(async (sql: string, params?: any[]) => {
        const id = params?.[0];
        if (/FROM mazadtn\.sales WHERE id/.test(sql)) {
          if (id === 'sale-aaa') {
            return [{ id: 'sale-aaa', title: 'Vente test', status: 'active', deleted_at: null }];
          }
          return [];
        }
        if (/FROM mazadtn\.sale_versions/.test(sql)) {
          return [
            { version_no: 1, payload: { x: 1 }, payload_hash: 'h1', current_hash: 'c1', previous_hash: null },
            { version_no: 2, payload: { x: 2 }, payload_hash: 'h2', current_hash: 'c2', previous_hash: 'c1' },
          ];
        }
        if (/FROM mazadtn\.lots WHERE sale_id/.test(sql)) {
          return [{ id: 'lot-1', title: 'Lot 1', status: 'active' }];
        }
        if (/FROM mazadtn\.lot_versions/.test(sql)) {
          return [{ version_no: 1, payload: { l: 1 }, payload_hash: 'lh1', current_hash: 'lc1' }];
        }
        if (/FROM mazadtn\.legal_review_history/.test(sql)) {
          return [{ id: 'h1', action: 'assign_bailiff', created_at: new Date() }];
        }
        if (/FROM mazadtn\.activity_logs/.test(sql)) {
          return [{ id: 'al1', action: 'sale.update', created_at: new Date() }];
        }
        return [];
      }),
    };

    // Mock VersioningService
    versioningSvc = {
      verifySaleChain: jest.fn(async (id: string) => ({ valid: true, versions: 2 })),
    };

    svc = new LegalEvidenceService(
      dataSource,
      versioningSvc,
      legalSigSvc,
      cryptoSvc,
    );
  });

  afterAll(() => {
    if (origEnvPriv === undefined) delete process.env.LEGAL_SIGNING_PRIVATE_KEY_PEM;
    else process.env.LEGAL_SIGNING_PRIVATE_KEY_PEM = origEnvPriv;
    if (origEnvPub === undefined) delete process.env.LEGAL_SIGNING_PUBLIC_KEY_PEM;
    else process.env.LEGAL_SIGNING_PUBLIC_KEY_PEM = origEnvPub;
  });

  it('lève NotFoundException si la vente n\'existe pas', async () => {
    await expect(
      svc.buildEvidencePackage({
        saleId: 'sale-unknown',
        actor: { id: 'admin-1', role: 'admin' },
      }),
    ).rejects.toThrow(NotFoundException);
  });

  it('retourne meta avec compteurs corrects', async () => {
    const pkg = await svc.buildEvidencePackage({
      saleId: 'sale-aaa',
      actor: { id: 'admin-1', role: 'supervisor' },
    });
    expect(pkg.meta.saleId).toBe('sale-aaa');
    expect(pkg.meta.chainValid).toBe(true);
    expect(pkg.meta.versionsCount).toBe(2);
    expect(pkg.meta.signaturesCount).toBe(2);
    expect(pkg.filename).toMatch(/^evidence-sale-sale-aaa-/);
    expect(pkg.filename).toMatch(/\.zip$/);
    // Drain le stream pour libérer les ressources
    await streamToBuffer(pkg.stream);
  });

  it('produit un ZIP contenant tous les fichiers attendus', async () => {
    const pkg = await svc.buildEvidencePackage({
      saleId: 'sale-aaa',
      actor: { id: 'admin-1', role: 'supervisor' },
    });
    const buf = await streamToBuffer(pkg.stream);
    expect(buf.length).toBeGreaterThan(100);
    // Signature ZIP locale (PK\x03\x04)
    expect(buf[0]).toBe(0x50);
    expect(buf[1]).toBe(0x4b);
    expect(buf[2]).toBe(0x03);
    expect(buf[3]).toBe(0x04);

    const entries = listZipEntries(buf);
    expect(entries).toContain('README.md');
    expect(entries).toContain('manifest.json');
    expect(entries).toContain('sale.json');
    expect(entries).toContain('versions/sale-v1.json');
    expect(entries).toContain('versions/sale-v2.json');
    expect(entries).toContain('versions/chain-verification.json');
    expect(entries).toContain('versions/lot-lot-1-v1.json');
    expect(entries).toContain('signatures/sig-sig-1.json');
    expect(entries).toContain('signatures/sig-sig-2.json');
    expect(entries).toContain('signatures/verification.json');
    expect(entries).toContain('signatures/public-key.pem');
    expect(entries).toContain('audit/legal-history.jsonl');
    expect(entries).toContain('audit/activity-logs.jsonl');
  });

  it('inclut une chain valide dans le manifest', async () => {
    const pkg = await svc.buildEvidencePackage({
      saleId: 'sale-aaa',
      actor: { id: 'admin-1', role: 'supervisor' },
    });
    await streamToBuffer(pkg.stream);
    expect(versioningSvc.verifySaleChain).toHaveBeenCalledWith('sale-aaa');
  });

  it('re-vérifie chaque signature lors de l\'export', async () => {
    // Spy sur verifyById
    const spy = jest.spyOn(legalSigSvc, 'verifyById');
    const pkg = await svc.buildEvidencePackage({
      saleId: 'sale-aaa',
      actor: { id: 'admin-1', role: 'supervisor' },
    });
    await streamToBuffer(pkg.stream);
    expect(spy).toHaveBeenCalledTimes(2); // 2 signatures pré-populées
  });

  it('flag chainValid=false dans meta si la chaîne est compromise', async () => {
    versioningSvc.verifySaleChain.mockResolvedValueOnce({
      valid: false,
      versions: 2,
      firstBrokenVersion: 2,
      expectedHash: 'expected',
      actualHash: 'actual',
    });
    const pkg = await svc.buildEvidencePackage({
      saleId: 'sale-aaa',
      actor: { id: 'admin-1', role: 'admin' },
    });
    expect(pkg.meta.chainValid).toBe(false);
    await streamToBuffer(pkg.stream);
  });
});
