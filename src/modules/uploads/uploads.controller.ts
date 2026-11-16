import {
  BadRequestException,
  Controller,
  Logger,
  Post,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { memoryStorage } from 'multer';
import * as path from 'path';
import { optimizeImageBuffer } from '../lot-photos/image-optimizer';
import { uploadToS3, buildS3Key } from '../lot-photos/s3-uploader';

/** Server-side filename sanitization — never trust the client filename */
function safeName(originalName: string) {
  const base = originalName
    .replace(/\.[^/.]+$/, '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return base || 'upload';
}

/**
 * Magic-byte MIME verification.
 * Validates the actual file content independently of the declared Content-Type.
 */
function verifyImageMagicBytes(buffer: Buffer): boolean {
  if (!buffer || buffer.length < 4) return false;
  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return true;
  // PNG: 89 50 4E 47
  if (buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) return true;
  // WebP: RIFF????WEBP
  if (
    buffer.length >= 12 &&
    buffer[0] === 0x52 && buffer[1] === 0x49 && buffer[2] === 0x46 && buffer[3] === 0x46 &&
    buffer[8] === 0x57 && buffer[9] === 0x45 && buffer[10] === 0x42 && buffer[11] === 0x50
  ) return true;
  // GIF: GIF8
  if (buffer[0] === 0x47 && buffer[1] === 0x49 && buffer[2] === 0x46 && buffer[3] === 0x38) return true;
  return false;
}

/**
 * PDF magic-byte verification.
 */
function verifyPdfMagicBytes(buffer: Buffer): boolean {
  if (!buffer || buffer.length < 5) return false;
  // PDF: %PDF-
  return (
    buffer[0] === 0x25 && buffer[1] === 0x50 &&
    buffer[2] === 0x44 && buffer[3] === 0x46 &&
    buffer[4] === 0x2d
  );
}

@Controller('uploads')
export class UploadsController {
  private readonly logger = new Logger(UploadsController.name);

  @UseGuards(JwtAuthGuard)
  @Post('image')
  @UseInterceptors(
    FileInterceptor('file', {
      storage: memoryStorage(),
      fileFilter: (_req, file, cb) => {
        // SECURITY: block SVG (XSS risk), only allow raster images
        const blockedTypes = ['image/svg+xml'];
        if (blockedTypes.includes(file.mimetype)) {
          return cb(new BadRequestException('Les fichiers SVG ne sont pas autorisés.'), false);
        }
        const ok = /image\/(jpeg|jpg|png|webp|gif)/i.test(file.mimetype);
        cb(ok ? null : new BadRequestException('Fichier image invalide (JPG, PNG, WEBP, GIF uniquement)'), ok);
      },
      limits: { fileSize: 10 * 1024 * 1024 },
    }),
  )
  async uploadImage(@UploadedFile() file: any) {
    if (!file) throw new BadRequestException('Aucun fichier reçu');

    // SECURITY: verify actual file bytes, not just declared MIME/extension
    if (!verifyImageMagicBytes(file.buffer)) {
      throw new BadRequestException('Le contenu du fichier ne correspond pas à une image valide.');
    }

    const ext = path.extname(file.originalname || '').toLowerCase() || '.jpg';
    const base = safeName(file.originalname);
    // SECURITY: server-generated unique filename — never use client-provided filename
    const uniqueName = `${base}-${Date.now()}-${Math.round(Math.random() * 1e6)}`;

    let finalBuffer = file.buffer as Buffer;
    let finalFilename = `${uniqueName}.webp`;

    try {
      const result = await optimizeImageBuffer(file.buffer, uniqueName + ext);
      finalBuffer = result.buffer;
      finalFilename = result.outputFilename.startsWith(uniqueName)
        ? result.outputFilename
        : `${uniqueName}.webp`;
      this.logger.log(
        `Image optimized: ${file.originalname} — ${Math.round(result.originalSize / 1024)}KB → ${Math.round(result.optimizedSize / 1024)}KB (-${result.savedPercent}%)`,
      );
    } catch (err) {
      this.logger.warn(`Optimization failed: ${err?.message}`);
    }

    const s3Key = buildS3Key(finalFilename);
    const publicUrl = await uploadToS3(finalBuffer, s3Key, 'image/webp');

    this.logger.log(`Uploaded to S3: ${s3Key}`);

    return {
      success: true,
      filename: finalFilename,
      url: publicUrl,
      fileUrl: publicUrl,
      imageUrl: publicUrl,
    };
  }

  @UseGuards(JwtAuthGuard)
  @Post('document')
  @UseInterceptors(
    FileInterceptor('file', {
      storage: memoryStorage(),
      fileFilter: (_req, file, cb) => {
        // SECURITY: block SVG, only allow images and PDF
        const blockedTypes = ['image/svg+xml'];
        if (blockedTypes.includes(file.mimetype)) {
          return cb(new BadRequestException('Les fichiers SVG ne sont pas autorisés.'), false);
        }
        const ok =
          /image\/(jpeg|jpg|png|webp|gif)/i.test(file.mimetype) ||
          file.mimetype === 'application/pdf';
        cb(ok ? null : new BadRequestException('Format non supporté (JPG, PNG, PDF uniquement)'), ok);
      },
      limits: { fileSize: 20 * 1024 * 1024 },
    }),
  )
  async uploadDocument(@UploadedFile() file: any) {
    if (!file) throw new BadRequestException('Aucun fichier reçu');

    // SECURITY: verify actual file bytes
    const isPdf = file.mimetype === 'application/pdf';
    const isImage = /image\//i.test(file.mimetype);

    if (isPdf && !verifyPdfMagicBytes(file.buffer)) {
      throw new BadRequestException('Le fichier PDF est invalide ou corrompu.');
    }
    if (isImage && !verifyImageMagicBytes(file.buffer)) {
      throw new BadRequestException('Le contenu du fichier ne correspond pas à une image valide.');
    }

    const ext = path.extname(file.originalname || '').toLowerCase() || '.pdf';
    const base = safeName(file.originalname);
    const uniqueName = `${base}-${Date.now()}-${Math.round(Math.random() * 1e6)}`;

    let finalBuffer = file.buffer as Buffer;
    let finalFilename = `${uniqueName}${ext}`;
    let contentType = isPdf ? 'application/pdf' : 'image/webp';

    if (isImage) {
      try {
        const result = await optimizeImageBuffer(file.buffer, uniqueName + ext);
        finalBuffer = result.buffer;
        finalFilename = `${uniqueName}.webp`;
        contentType = 'image/webp';
        this.logger.log(`Document image optimized: ${file.originalname}`);
      } catch (err) {
        this.logger.warn(`Optimization failed: ${err?.message}`);
      }
    }

    // Sous le préfixe `uploads/` : SEUL ce préfixe est public dans la bucket policy
    // (mazadtn-prod-uploads/uploads/*). Un PDF sous `documents/` renverrait 403 →
    // la carte fiscale ne serait pas consultable. Aligné sur les images (uploads/seller-lots/).
    const s3Key = `uploads/documents/${finalFilename}`;
    const publicUrl = await uploadToS3(finalBuffer, s3Key, contentType);

    this.logger.log(`Document uploaded to S3: ${s3Key}`);

    return {
      success: true,
      filename: finalFilename,
      url: publicUrl,
      fileUrl: publicUrl,
    };
  }
}
