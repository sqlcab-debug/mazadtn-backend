import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Logger,
  Param,
  Patch,
  Post,
  Req,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import * as path from 'path';
import { LotPhotosService } from './lot-photos.service';
import { optimizeImageBuffer } from './image-optimizer';
import { uploadToS3, deleteFromS3, buildS3Key } from './s3-uploader';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../security/guards/roles.guard';
import { Roles, UserRole } from '../security/decorators/roles.decorator';

function sanitizeFileName(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9._-]/g, '_');
}

function generateFilename(originalName: string): string {
  const ext = path.extname(originalName || '').toLowerCase();
  const base = path.basename(originalName || 'photo', ext);
  const safe = sanitizeFileName(base);
  return `${Date.now()}_${Math.round(Math.random() * 100000)}_${safe}`;
}

/**
 * MIME magic-byte verification.
 * Validates the actual file content, not just the declared Content-Type or extension.
 */
function verifyImageMagicBytes(buffer: Buffer): boolean {
  if (!buffer || buffer.length < 4) return false;

  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return true;
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer[0] === 0x89 && buffer[1] === 0x50 &&
    buffer[2] === 0x4e && buffer[3] === 0x47
  ) return true;
  // WebP: 52 49 46 46 xx xx xx xx 57 45 42 50
  if (
    buffer[0] === 0x52 && buffer[1] === 0x49 &&
    buffer[2] === 0x46 && buffer[3] === 0x46 &&
    buffer.length >= 12 &&
    buffer[8] === 0x57 && buffer[9] === 0x45 &&
    buffer[10] === 0x42 && buffer[11] === 0x50
  ) return true;
  // GIF: 47 49 46 38
  if (
    buffer[0] === 0x47 && buffer[1] === 0x49 &&
    buffer[2] === 0x46 && buffer[3] === 0x38
  ) return true;

  return false;
}

// .heic / .heif ajoutés pour les photos iPhone (iOS Safari convertit en JPEG avant envoi,
// mais le nom original peut conserver l'extension HEIC)
const ALLOWED_EXTENSIONS = ['.jpg', '.jpeg', '.png', '.webp', '.heic', '.heif'];

const UPLOAD_INTERCEPTOR = FileInterceptor('file', {
  storage: memoryStorage(),
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    // SVG is explicitly blocked (XSS risk)
    if (file.mimetype === 'image/svg+xml' || ext === '.svg') {
      return cb(new BadRequestException('Les fichiers SVG ne sont pas autorisés.'), false);
    }
    if (!ALLOWED_EXTENSIONS.includes(ext)) {
      return cb(
        new BadRequestException('Format photo non supporté. Utiliser JPG, PNG, WEBP ou HEIC.'),
        false,
      );
    }
    cb(null, true);
  },
  limits: { fileSize: 10 * 1024 * 1024 },
});

@Controller('lot-photos')
export class LotPhotosController {
  private readonly logger = new Logger(LotPhotosController.name);
  constructor(private readonly lotPhotosService: LotPhotosService) {}

  /**
   * Upload a lot photo — requires authentication (seller or admin).
   * SECURITY: magic-byte MIME check, server-side filename rename, SVG blocked.
   */
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN, UserRole.SELLER, UserRole.SUPERVISOR, UserRole.BAILIFF)
  @Post('upload')
  @UseInterceptors(UPLOAD_INTERCEPTOR)
  async upload(
    @UploadedFile() file: Express.Multer.File,
    @Body() body: any,
    @Req() _req: any,
  ) {
    if (!file) {
      throw new BadRequestException('Aucun fichier reçu');
    }

    // SECURITY: verify actual file bytes, not just declared MIME/extension
    // HEIC/HEIF (iPhone photos) have their own magic bytes — skip check, sharp handles them
    const ext = path.extname(file.originalname || '').toLowerCase();
    const isHeic = ext === '.heic' || ext === '.heif' ||
      file.mimetype === 'image/heic' || file.mimetype === 'image/heif';
    if (!isHeic && !verifyImageMagicBytes(file.buffer)) {
      throw new BadRequestException('Le contenu du fichier ne correspond pas à une image valide.');
    }

    const baseFilename = generateFilename(file.originalname);
    let finalBuffer = file.buffer;
    let finalFilename = baseFilename + path.extname(file.originalname).toLowerCase();
    let optimizationInfo: any = null;

    // Optimize image in memory with sharp
    try {
      const result = await optimizeImageBuffer(file.buffer, baseFilename + '.jpg', {});
      finalBuffer = result.buffer;
      finalFilename = result.outputFilename.startsWith(baseFilename)
        ? result.outputFilename
        : `${baseFilename}.webp`;
      optimizationInfo = {
        originalSize: result.originalSize,
        optimizedSize: result.optimizedSize,
        savedPercent: result.savedPercent,
      };
      this.logger.log(
        `Image optimized: ${file.originalname} — ${Math.round(result.originalSize / 1024)}KB → ${Math.round(result.optimizedSize / 1024)}KB (-${result.savedPercent}%)`,
      );
    } catch (err) {
      this.logger.warn(`Image optimization failed for ${file.originalname}: ${err?.message}`);
    }

    // Upload to S3 with server-generated key (never trust client filename)
    const s3Key = buildS3Key(finalFilename);
    const publicUrl = await uploadToS3(finalBuffer, s3Key, 'image/webp');

    this.logger.log(`Uploaded to S3: ${s3Key}`);

    let photo: any = null;
    if (body?.lotId) {
      photo = await this.lotPhotosService.addPhoto(String(body.lotId), publicUrl);
    }

    return {
      ok: true,
      filename: finalFilename,
      originalName: file.originalname,
      size: file.size,
      mimeType: 'image/webp',
      url: publicUrl,
      optimization: optimizationInfo,
      photo,
    };
  }

  /** Legacy route — same implementation */
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN, UserRole.SELLER, UserRole.SUPERVISOR, UserRole.BAILIFF)
  @Post('seller/lot-photos/upload')
  @UseInterceptors(UPLOAD_INTERCEPTOR)
  async uploadLegacy(
    @UploadedFile() file: Express.Multer.File,
    @Body() body: any,
    @Req() req: any,
  ) {
    return this.upload(file, body, req);
  }

  /** List photos for a lot — public read */
  @Get('lot/:lotId')
  async findByLot(@Param('lotId') lotId: string) {
    return this.lotPhotosService.findByLot(lotId);
  }

  /**
   * Add a photo by URL — admin or seller (seller uses this after creating a lot).
   */
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN, UserRole.SELLER, UserRole.SUPERVISOR, UserRole.BAILIFF)
  @Post('lot/:lotId')
  async addPhoto(@Param('lotId') lotId: string, @Body() body: { url: string }) {
    if (!body?.url) throw new BadRequestException('URL manquante');
    return this.lotPhotosService.addPhoto(lotId, body.url);
  }

  /**
   * Delete a photo — admin or seller (ownership check optional if lotId is checked).
   */
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN, UserRole.SELLER, UserRole.SUPERVISOR, UserRole.BAILIFF)
  @Delete(':photoId')
  async deletePhoto(@Param('photoId') photoId: string) {
    const photo = await this.lotPhotosService.findOne(photoId);
    if (photo?.url) {
      await deleteFromS3(photo.url).catch(() => {});
    }
    return this.lotPhotosService.deletePhoto(photoId);
  }

  /**
   * Reorder photos — admin or seller.
   */
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN, UserRole.SELLER, UserRole.SUPERVISOR, UserRole.BAILIFF)
  @Patch('reorder/:lotId')
  async reorder(
    @Param('lotId') lotId: string,
    @Body() body: { orderedIds: string[] },
  ) {
    if (!Array.isArray(body?.orderedIds))
      throw new BadRequestException('orderedIds requis');
    return this.lotPhotosService.reorder(lotId, body.orderedIds);
  }
}
