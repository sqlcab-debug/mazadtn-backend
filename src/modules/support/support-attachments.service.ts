import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { PutObjectCommand, GetObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { makeS3Client } from '../../common/aws/s3-client';
import * as crypto from 'crypto';
import { SupportAttachment } from './entities/support-attachment.entity';

/** Formats officiels autorisés (EVOL 1). */
const ALLOWED: Record<string, string[]> = {
  'application/pdf': ['pdf'],
  'image/jpeg': ['jpg', 'jpeg'],
  'image/png': ['png'],
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': ['docx'],
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': ['xlsx'],
};
const MAX_SIZE = 20 * 1024 * 1024; // 20 Mo

/** Vérifie la signature binaire (anti-spoofing MIME). */
function magicOk(mime: string, buf: Buffer): boolean {
  if (!buf || buf.length < 4) return false;
  if (mime === 'application/pdf') return buf[0] === 0x25 && buf[1] === 0x50 && buf[2] === 0x44 && buf[3] === 0x46;
  if (mime === 'image/jpeg') return buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  if (mime === 'image/png') return buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
  // DOCX / XLSX = conteneur ZIP OOXML → entête PK\x03\x04
  if (mime.includes('openxmlformats')) return buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04;
  return false;
}

function safeBase(name: string): string {
  return (
    String(name || 'fichier')
      .replace(/\.[^/.]+$/, '')
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .replace(/[^a-zA-Z0-9_-]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 60) || 'fichier'
  );
}

@Injectable()
export class SupportAttachmentsService {
  private readonly logger = new Logger(SupportAttachmentsService.name);
  private readonly region = process.env.AWS_REGION || 'eu-west-3';
  private readonly bucket = process.env.S3_UPLOADS_BUCKET || 'mazadtn-prod-uploads';
  private readonly s3 = makeS3Client(this.region);

  constructor(
    @InjectRepository(SupportAttachment)
    private readonly repo: Repository<SupportAttachment>,
  ) {}

  /** Valide + chiffre + stocke en S3 privé + enregistre la pièce jointe. */
  async upload(input: {
    ticketId: string;
    messageId?: string | null;
    file: { buffer: Buffer; originalname: string; mimetype: string; size: number };
    actor: { sub?: string | null; role?: string | null };
  }) {
    const f = input.file;
    if (!f || !f.buffer) throw new BadRequestException('Aucun fichier reçu.');
    if (f.size > MAX_SIZE || f.buffer.length > MAX_SIZE) {
      throw new BadRequestException('Fichier trop volumineux (max 20 Mo).');
    }
    const exts = ALLOWED[f.mimetype];
    if (!exts) throw new BadRequestException('Format non autorisé (PDF, JPG, PNG, DOCX, XLSX uniquement).');
    if (!magicOk(f.mimetype, f.buffer)) {
      throw new BadRequestException('Le contenu du fichier ne correspond pas au type déclaré.');
    }

    const ext = exts[0];
    const checksum = crypto.createHash('sha256').update(f.buffer).digest('hex');
    const rand = crypto.randomBytes(6).toString('hex');
    const filename = `${safeBase(f.originalname)}-${rand}.${ext}`;
    const storageKey = `support-attachments/${input.ticketId}/${filename}`;

    try {
      await this.s3.send(
        new PutObjectCommand({
          Bucket: this.bucket,
          Key: storageKey,
          Body: f.buffer,
          ContentType: f.mimetype,
          ContentLength: f.buffer.length,
          ServerSideEncryption: 'AES256', // chiffrement S3
          Metadata: { 'ticket-id': input.ticketId, 'sha256': checksum, platform: 'mazadtn' },
        }),
      );
    } catch (e: any) {
      this.logger.error(`Upload S3 échoué: ${e?.message}`);
      throw new BadRequestException('Stockage du fichier impossible.');
    }

    const att = await this.repo.save(
      this.repo.create({
        ticketId: input.ticketId,
        messageId: input.messageId || null,
        uploadedBy: input.actor.sub || null,
        uploadedByRole: input.actor.role || null,
        filename,
        originalFilename: String(f.originalname).slice(0, 255),
        mimeType: f.mimetype,
        size: f.buffer.length,
        storageKey,
        checksum,
      }),
    );
    return this.serialize(att);
  }

  async listForTicket(ticketId: string) {
    const rows = await this.repo.find({ where: { ticketId }, order: { createdAt: 'ASC' } });
    return rows.map((a) => this.serialize(a));
  }

  async findById(id: string): Promise<SupportAttachment> {
    const a = await this.repo.findOne({ where: { id } });
    if (!a) throw new NotFoundException('Pièce jointe introuvable.');
    return a;
  }

  /** URL signée S3 (téléchargement temporaire, 5 min). */
  async signedDownloadUrl(att: SupportAttachment): Promise<string> {
    const cmd = new GetObjectCommand({
      Bucket: this.bucket,
      Key: att.storageKey,
      ResponseContentDisposition: `attachment; filename="${att.originalFilename}"`,
      ResponseContentType: att.mimeType,
    });
    return getSignedUrl(this.s3 as any, cmd, { expiresIn: 300 });
  }

  private serialize(a: SupportAttachment) {
    return {
      id: a.id,
      ticketId: a.ticketId,
      messageId: a.messageId,
      filename: a.originalFilename,
      mimeType: a.mimeType,
      size: a.size,
      checksum: a.checksum,
      uploadedBy: a.uploadedBy,
      uploadedByRole: a.uploadedByRole,
      createdAt: a.createdAt,
    };
  }
}
