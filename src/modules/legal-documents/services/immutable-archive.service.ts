/**
 * ImmutableArchiveService
 * (Sprint legal-documents 2026-05-26)
 *
 * Archive les PDF de procès-verbaux dans S3 avec:
 *  - Versioning S3 activé (aucune suppression possible côté app)
 *  - Préfixe : legal-documents/YYYY/MM/DD/{documentNumber}.pdf
 *  - ContentType : application/pdf
 *  - Métadonnées S3 : documentNumber, actionType, saleId, sha256
 *  - Génération de signed URLs (expiration 1h pour download, 15min pour verify)
 *
 * SAFE MODE : si S3 est indisponible, le document est créé sans pdfS3Key
 * (le workflow n'est pas bloqué). Un retry peut être déclenché manuellement.
 *
 * Bucket S3 : configurable via env LEGAL_DOCUMENTS_S3_BUCKET
 * Défaut : mazadtn-legal-documents-prod
 *
 * AWS SDK v3 — @aws-sdk/client-s3 (déjà installé)
 */
import { Injectable, Logger } from '@nestjs/common';
import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { LegalDocumentActionType } from '../entities/legal-document.entity';
import { makeS3Client } from '../../../common/aws/s3-client';

export interface ArchiveInput {
  documentNumber: string;
  actionType: LegalDocumentActionType;
  pdfBuffer: Buffer;
  pdfSha256: string;
  saleId?: string | null;
  generatedBy: string;
  generatedAt: Date;
}

export interface ArchiveResult {
  /** Clé S3 du fichier (ex: legal-documents/2026/05/26/PV-20260526-3F7A2C1B.pdf) */
  s3Key: string;
  /** Bucket S3 */
  s3Bucket: string;
  /** Version ID S3 (si versioning activé sur le bucket) */
  s3VersionId: string | null;
  /** true si archivage réussi */
  success: boolean;
  error?: string;
}

@Injectable()
export class ImmutableArchiveService {
  private readonly logger = new Logger(ImmutableArchiveService.name);

  private readonly s3: S3Client;
  private readonly bucket: string;

  constructor() {
    this.bucket =
      process.env.LEGAL_DOCUMENTS_S3_BUCKET || 'mazadtn-legal-documents-prod';

    // DEV : makeS3Client cible MinIO si S3_ENDPOINT est posé (path-style).
    // PROD : S3_ENDPOINT absent → AWS S3 régional, credentials IAM/variables standards.
    this.s3 = makeS3Client();
  }

  /**
   * Archive un PDF dans S3.
   * Retourne toujours un ArchiveResult — jamais null — success=false si erreur.
   */
  async archivePdf(input: ArchiveInput): Promise<ArchiveResult> {
    const s3Key = this.buildS3Key(input.documentNumber, input.generatedAt);
    try {
      const cmd = new PutObjectCommand({
        Bucket: this.bucket,
        Key: s3Key,
        Body: input.pdfBuffer,
        ContentType: 'application/pdf',
        ContentLength: input.pdfBuffer.length,
        // Métadonnées S3 pour indexation et audit
        Metadata: {
          'document-number': input.documentNumber,
          'action-type': input.actionType,
          'sale-id': input.saleId || '',
          'generated-by': input.generatedBy,
          'generated-at': input.generatedAt.toISOString(),
          'pdf-sha256': input.pdfSha256,
          'platform': 'mazadtn',
        },
        // Chiffrement côté serveur (AES-256)
        ServerSideEncryption: 'AES256',
        // Empêche la suppression accidentelle (object lock si activé)
        ContentDisposition: `inline; filename="${input.documentNumber}.pdf"`,
      });

      const response = await this.s3.send(cmd);
      const versionId = response.VersionId || null;

      this.logger.log(
        `[S3] PV archivé — key=${s3Key} ` +
        `sha256=${input.pdfSha256.slice(0, 16)}… ` +
        `versionId=${versionId || 'N/A'}`,
      );

      return {
        s3Key,
        s3Bucket: this.bucket,
        s3VersionId: versionId,
        success: true,
      };
    } catch (err: any) {
      this.logger.error(
        `[S3] Erreur archivage PV ${input.documentNumber}: ${err?.message}`,
      );
      return {
        s3Key,
        s3Bucket: this.bucket,
        s3VersionId: null,
        success: false,
        error: err?.message,
      };
    }
  }

  /**
   * Génère une URL signée pour le téléchargement sécurisé d'un PV.
   *
   * @param s3Key  Clé S3 du fichier PDF
   * @param expiresInSeconds  Expiration (défaut: 3600s = 1h)
   * @returns URL signée ou null si erreur
   */
  async getSignedDownloadUrl(
    s3Key: string,
    expiresInSeconds = 3600,
  ): Promise<string | null> {
    try {
      const cmd = new GetObjectCommand({
        Bucket: this.bucket,
        Key: s3Key,
        ResponseContentType: 'application/pdf',
        ResponseContentDisposition: `inline; filename="${this.filenameFromKey(s3Key)}"`,
      });
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const url = await getSignedUrl(this.s3 as any, cmd, { expiresIn: expiresInSeconds });
      return this.toBrowserUrl(url);
    } catch (err: any) {
      this.logger.error(
        `[S3] Erreur signed URL pour key=${s3Key}: ${err?.message}`,
      );
      return null;
    }
  }

  /**
   * Vérifie qu'un objet S3 existe et retourne ses métadonnées.
   * Utilisé pour validation d'intégrité.
   */
  async headObject(s3Key: string): Promise<{
    exists: boolean;
    contentLength?: number;
    sha256?: string;
    versionId?: string;
  }> {
    try {
      const cmd = new HeadObjectCommand({ Bucket: this.bucket, Key: s3Key });
      const resp = await this.s3.send(cmd);
      return {
        exists: true,
        contentLength: resp.ContentLength,
        sha256: resp.Metadata?.['pdf-sha256'],
        versionId: resp.VersionId,
      };
    } catch {
      return { exists: false };
    }
  }

  /**
   * Construit la clé S3 avec préfixe temporel pour partitionnement.
   * Format : legal-documents/YYYY/MM/DD/{documentNumber}.pdf
   */
  private buildS3Key(documentNumber: string, generatedAt: Date): string {
    const yyyy = generatedAt.getFullYear();
    const mm = String(generatedAt.getMonth() + 1).padStart(2, '0');
    const dd = String(generatedAt.getDate()).padStart(2, '0');
    return `legal-documents/${yyyy}/${mm}/${dd}/${documentNumber}.pdf`;
  }

  /** Extrait le nom de fichier depuis la clé S3 */
  private filenameFromKey(s3Key: string): string {
    return s3Key.split('/').pop() || 'document.pdf';
  }

  /**
   * Réécrit l'hôte d'une URL présignée destinée au NAVIGATEUR.
   *
   * DEV (S3-compatible local, ex. s3mock) : `S3_ENDPOINT` est posé vers un hôte
   * interne au réseau Docker (ex. http://s3:9090) ; l'URL présignée porte donc cet
   * hôte, NON résolvable depuis le navigateur de l'utilisateur (DNS_PROBE_FINISHED_
   * NXDOMAIN). On réécrit alors l'origine (schéma + hôte + port) vers l'endpoint
   * PUBLIC, pris dans `S3_PUBLIC_ENDPOINT` sinon dérivé de l'origine de
   * `MEDIA_BASE_URL` (ex. http://10.10.10.10:9090). s3mock ne vérifie PAS la
   * signature SigV4 → l'URL reste valide après réécriture du host.
   *
   * PROD : `S3_ENDPOINT` absent → aucune réécriture (URL AWS S3 native conservée).
   * Additif : réécrit uniquement si l'hôte de l'URL == hôte de `S3_ENDPOINT`.
   */
  private toBrowserUrl(url: string | null): string | null {
    if (!url) return url;
    const internal = process.env.S3_ENDPOINT;
    const publicBase =
      process.env.S3_PUBLIC_ENDPOINT || process.env.MEDIA_BASE_URL;
    if (!internal || !publicBase) return url;
    try {
      const u = new URL(url);
      const iu = new URL(internal);
      if (u.host !== iu.host) return url; // déjà public / autre hôte
      const pub = new URL(publicBase);
      u.protocol = pub.protocol;
      u.host = pub.host; // host inclut le port
      return u.toString();
    } catch {
      return url;
    }
  }
}
