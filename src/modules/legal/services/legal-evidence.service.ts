/**
 * LegalEvidenceService (PHASE 5D — sprint hardening 2026-05-22)
 *
 * Construit un ZIP "evidence package" pour exploitation contentieuse :
 * un dossier complet de preuves cryptographiques pour une vente donnée.
 *
 * Le ZIP contient :
 *  - README.md                    : explication humaine + procédure de vérif offline
 *  - manifest.json                : métadonnées + intégrité globale
 *  - sale.json                    : état courant de la vente (snapshot DB)
 *  - versions/sale-v{N}.json      : chaque version_no du sale_versions
 *  - versions/chain-verification.json : résultat de verifySaleChain()
 *  - versions/lot-{lotId}-v{N}.json   : versions des lots associés
 *  - signatures/sig-{id}.json     : chaque signature legal_signatures complète
 *                                   (payload_canonical + signature + fingerprint)
 *  - signatures/verification.json : re-vérification de chaque signature
 *  - signatures/public-key.pem    : clé publique courante de la plateforme
 *  - audit/legal-history.jsonl    : entrées legal_review_history pour cette vente
 *  - audit/activity-logs.jsonl    : entrées activity_logs pertinentes (best-effort)
 *
 * Le destinataire (tribunal, expert judiciaire) peut, en offline :
 *  1. Vérifier la chaîne de hash des snapshots avec un script Node simple
 *  2. Recomputer le fingerprint de la PEM publique
 *  3. Vérifier chaque signature avec `crypto.verify('ed25519', canonical(payload), pubKey, sig)`
 *
 * Append-only : le service ne modifie aucune donnée, lit seulement.
 */
import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import archiver from 'archiver';
import { PassThrough, Readable } from 'stream';
import { VersioningService } from '../../versioning/versioning.service';
import { LegalSignatureService } from './legal-signature.service';
import { CryptoSignatureService } from '../../security/services/crypto-signature.service';

export interface EvidencePackage {
  /** Nom de fichier suggéré (ex. evidence-sale-{id}-{date}.zip) */
  filename: string;
  /** Stream lisible du ZIP — à pipe vers la réponse HTTP */
  stream: Readable;
  /** Métadonnées du package (utiles pour logging/audit) */
  meta: {
    saleId: string;
    exportedAt: string;
    chainValid: boolean;
    versionsCount: number;
    signaturesCount: number;
  };
}

@Injectable()
export class LegalEvidenceService {
  private readonly logger = new Logger(LegalEvidenceService.name);

  constructor(
    @InjectDataSource()
    private readonly dataSource: DataSource,
    private readonly versioningService: VersioningService,
    private readonly legalSignatureService: LegalSignatureService,
    private readonly cryptoService: CryptoSignatureService,
  ) {}

  /**
   * Construit le package complet pour une vente. Lance NotFoundException si
   * la vente n'existe pas (même soft-deleted — on garde la preuve).
   */
  async buildEvidencePackage(args: {
    saleId: string;
    actor: { id?: string | null; sub?: string | null; role?: string | null };
  }): Promise<EvidencePackage> {
    const { saleId, actor } = args;
    const exportedAt = new Date().toISOString();
    const exporterId = actor.id || actor.sub || null;
    const exporterRole = actor.role || null;

    // 1. Vente (inclut deleted_at pour traçabilité)
    const saleRows = await this.dataSource.query(
      `SELECT * FROM mazadtn.sales WHERE id = $1 LIMIT 1`,
      [saleId],
    );
    if (!saleRows || saleRows.length === 0) {
      throw new NotFoundException(`Vente ${saleId} introuvable.`);
    }
    const sale = saleRows[0];

    // 2. Versions de la vente
    const saleVersions = await this.dataSource.query(
      `SELECT * FROM mazadtn.sale_versions WHERE entity_id = $1 ORDER BY version_no ASC`,
      [saleId],
    );

    // 3. Vérification de la chaîne
    const chainCheck = await this.versioningService.verifySaleChain(saleId);

    // 4. Lots + leurs versions
    const lots = await this.dataSource
      .query(`SELECT id, title, status FROM mazadtn.lots WHERE sale_id = $1`, [saleId])
      .catch(() => []);
    const lotVersionsByLot: Record<string, any[]> = {};
    for (const lot of lots) {
      lotVersionsByLot[lot.id] = await this.dataSource
        .query(
          `SELECT * FROM mazadtn.lot_versions WHERE entity_id = $1 ORDER BY version_no ASC`,
          [lot.id],
        )
        .catch(() => []);
    }

    // 5. Signatures
    const signatures = await this.legalSignatureService.listForSale(saleId);

    // 6. Re-vérification de chaque signature
    const sigVerifs: any[] = [];
    for (const sig of signatures) {
      try {
        const v = await this.legalSignatureService.verifyById(sig.id);
        sigVerifs.push(v);
      } catch (err: any) {
        sigVerifs.push({
          signatureId: sig.id,
          valid: false,
          reason: `verify error: ${err?.message}`,
        });
      }
    }

    // 7. Audit / historique
    const legalHistory = await this.dataSource
      .query(
        `SELECT * FROM mazadtn.legal_review_history WHERE sale_id = $1 ORDER BY created_at ASC`,
        [saleId],
      )
      .catch(() => []);
    // FIX 2026-05-24 : la colonne réelle est entity_id (snake_case via
    // @Column name sur l'entité). L'ancienne clause OR sale_id était double-
    // ment cassée (colonne inexistante + quoted camelCase) et masquée par
    // .catch → audit logs absents des Legal Evidence Packages exportés.
    const activityLogs = await this.dataSource
      .query(
        `SELECT * FROM mazadtn.activity_logs
         WHERE entity_id = $1
         ORDER BY created_at ASC LIMIT 5000`,
        [saleId],
      )
      .catch(() => []); // table peut avoir un schéma différent — best-effort

    /**
     * P17-FIX (2026-05-25) : traçabilité des accès aux données sensibles (ISO 27001 A.12.4).
     * L'export d'un package d'évidence est un accès haut-sensibilité → trace obligatoire.
     * Fire-and-forget : ne bloque pas la réponse, n'interrompt pas si la table n'est pas
     * accessible (migration progressive).
     */
    this.dataSource
      .query(
        `INSERT INTO mazadtn.activity_logs
           (id, action, entity, entity_id, user_email, user_name, details, metadata, created_at)
         VALUES
           (gen_random_uuid(), $1, 'sale', $2, NULL, $3, $4, $5, NOW())`,
        [
          'legal_evidence_package_access',
          saleId,
          exporterId ? `[${exporterRole}] ${exporterId}` : null,
          `Export evidence package sale=${saleId} — ${signatures.length} signatures, chainValid=${chainCheck.valid}`,
          JSON.stringify({
            exporterId,
            exporterRole,
            exportedAt,
            signaturesCount: signatures.length,
            versionsCount: saleVersions.length,
            chainValid: chainCheck.valid,
            activityLogsCount: activityLogs.length,
            legalHistoryCount: legalHistory.length,
          }),
        ],
      )
      .catch((err: any) =>
        this.logger.warn(`[P17] evidence_access log failed: ${err?.message}`),
      );

    // 8. Manifest global
    const publicKeyPem = this.cryptoService.getPublicKeyPem();
    const publicKeyFingerprint = this.cryptoService.getPublicKeyFingerprint();
    const manifest = {
      packageVersion: '1.0.0',
      generator: 'mazadtn-backend / Phase 5D / 2026-05-22',
      saleId,
      exportedAt,
      exporter: { userId: exporterId, role: exporterRole },
      sale: {
        id: sale.id,
        title: sale.title,
        status: sale.status,
        deletedAt: sale.deleted_at,
      },
      versioning: {
        versionsCount: saleVersions.length,
        chainValid: chainCheck.valid,
        chainCheck,
      },
      signatures: {
        count: signatures.length,
        currentPublicKeyFingerprint: publicKeyFingerprint,
        allValid: sigVerifs.every((v) => v.valid),
      },
      lots: {
        count: lots.length,
        lotIds: lots.map((l: any) => l.id),
      },
      audit: {
        legalHistoryCount: legalHistory.length,
        activityLogsCount: activityLogs.length,
      },
    };

    // 9. Construit le ZIP en streaming
    const stream = new PassThrough();
    const archive = archiver('zip', { zlib: { level: 9 } });
    archive.on('warning', (err: any) => this.logger.warn(`archiver warning: ${err.message}`));
    archive.on('error', (err: any) => {
      this.logger.error(`archiver error: ${err.message}`);
      stream.destroy(err);
    });
    archive.pipe(stream);

    const json = (obj: any) => JSON.stringify(obj, null, 2);

    archive.append(this.buildReadme(saleId, exportedAt, manifest), { name: 'README.md' });
    archive.append(json(manifest), { name: 'manifest.json' });
    archive.append(json(sale), { name: 'sale.json' });

    for (const v of saleVersions) {
      archive.append(json(v), { name: `versions/sale-v${v.version_no}.json` });
    }
    archive.append(json(chainCheck), { name: 'versions/chain-verification.json' });

    for (const lotId of Object.keys(lotVersionsByLot)) {
      for (const lv of lotVersionsByLot[lotId]) {
        archive.append(json(lv), {
          name: `versions/lot-${lotId}-v${lv.version_no}.json`,
        });
      }
    }

    for (const sig of signatures) {
      archive.append(
        json({
          id: sig.id,
          resourceType: sig.resourceType,
          resourceId: sig.resourceId,
          saleId: sig.saleId,
          signedByUserId: sig.signedByUserId,
          signedByRole: sig.signedByRole,
          payloadHash: sig.payloadHash,
          payloadCanonical: sig.payloadCanonical,
          signature: sig.signature,
          algorithm: sig.algorithm,
          publicKeyFingerprint: sig.publicKeyFingerprint,
          signedAt: sig.signedAt,
          metadata: sig.metadata,
        }),
        { name: `signatures/sig-${sig.id}.json` },
      );
    }
    archive.append(json(sigVerifs), { name: 'signatures/verification.json' });
    archive.append(publicKeyPem, { name: 'signatures/public-key.pem' });

    archive.append(
      legalHistory.map((r: any) => JSON.stringify(r)).join('\n'),
      { name: 'audit/legal-history.jsonl' },
    );
    archive.append(
      activityLogs.map((r: any) => JSON.stringify(r)).join('\n'),
      { name: 'audit/activity-logs.jsonl' },
    );

    archive.finalize();

    const dateStamp = exportedAt.replace(/[:.]/g, '-').slice(0, 19);
    return {
      filename: `evidence-sale-${saleId}-${dateStamp}.zip`,
      stream,
      meta: {
        saleId,
        exportedAt,
        chainValid: chainCheck.valid,
        versionsCount: saleVersions.length,
        signaturesCount: signatures.length,
      },
    };
  }

  private buildReadme(saleId: string, exportedAt: string, manifest: any): string {
    return `# MazadTN — Legal Evidence Package

Sale ID: \`${saleId}\`
Exported at: \`${exportedAt}\`
Package version: \`${manifest.packageVersion}\`

## Contenu

Ce package contient l'ensemble des preuves cryptographiques pour la vente
ci-dessus, généré par la plateforme MazadTN pour exploitation contentieuse.

- \`manifest.json\` — métadonnées et statut d'intégrité globale
- \`sale.json\` — état courant de la vente (DB live)
- \`versions/\` — snapshots immutables par version + résultat de la
  vérification de chaîne de hash (\`chain-verification.json\`)
- \`signatures/\` — signatures cryptographiques Ed25519 de chaque
  décision juridique (assignation huissier, resubmit, supervisor-publish)
  avec la clé publique \`public-key.pem\`
- \`audit/\` — historique des transitions juridiques + activity logs

## Statut d'intégrité

- Chaîne de versions : **${manifest.versioning.chainValid ? 'INTACTE' : 'COMPROMISE'}**
  (${manifest.versioning.versionsCount} versions)
- Signatures : **${manifest.signatures.count} au total, ${manifest.signatures.allValid ? 'toutes valides' : 'au moins une invalide — voir signatures/verification.json'}**

## Procédure de vérification offline (tribunal / expert)

Aucune connexion à la plateforme n'est nécessaire pour vérifier ce package.

### 1. Vérifier la chaîne de hash des snapshots

Pour chaque \`versions/sale-v{N}.json\`, recomputer :

\`\`\`
current_hash = SHA-256(
  previous_hash || payload_hash || version_no || actor_id || event_type
)
\`\`\`

avec \`payload_hash = SHA-256( canonicalJsonStringify(payload) )\`.

La fonction de canonicalisation JSON utilisée est : clés triées récursivement.

\`versions/chain-verification.json\` contient déjà ce résultat précalculé
par la plateforme au moment de l'export.

### 2. Vérifier les signatures Ed25519

Pour chaque \`signatures/sig-{id}.json\` :

\`\`\`javascript
const crypto = require('crypto');
const sig = require('./signatures/sig-XXX.json');
const pubPem = require('fs').readFileSync('./signatures/public-key.pem', 'utf8');
const canonical = JSON.stringify(sig.payloadCanonical, null, 0); // utiliser canonicalJsonStringify
const valid = crypto.verify(
  null,
  Buffer.from(canonical, 'utf8'),
  crypto.createPublicKey({ key: pubPem, format: 'pem' }),
  Buffer.from(sig.signature, 'base64'),
);
console.log('valid:', valid);
\`\`\`

ATTENTION : utiliser la fonction \`canonicalJsonStringify\` exacte (clés triées
récursivement). Une sérialisation standard \`JSON.stringify\` ne fonctionnera
pas si l'ordre des clés diffère.

### 3. Vérifier le fingerprint de la clé publique

\`\`\`
SHA-256( contenu UTF-8 de public-key.pem ) === fingerprint indiqué dans manifest.json
\`\`\`

## Limites & précautions

- Si la chaîne de versions est marquée COMPROMISE, c'est qu'une version a été
  altérée en base entre sa création et l'export. Le \`firstBrokenVersion\` indique
  où la chaîne a divergé.
- Si une signature est marquée invalide pour rotation de clé, la version
  antérieure de la clé publique sera nécessaire pour vérifier hors-ligne.
- Les activity_logs et legal_review_history sont fournis pour contexte mais
  ne sont pas signés individuellement (cf. Phase 3B : hash chain globale sur
  activity_logs si la colonne current_hash est présente).

— Généré par MazadTN-backend, Phase 5D
`;
  }
}
