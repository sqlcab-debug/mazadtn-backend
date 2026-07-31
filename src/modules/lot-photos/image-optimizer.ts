// eslint-disable-next-line @typescript-eslint/no-var-requires
const sharp = require('sharp');
import * as path from 'path';
import * as fs from 'fs';

export interface OptimizeOptions {
  maxWidth?: number;   // px — default 1200
  maxHeight?: number;  // px — default 900
  quality?: number;    // 1-100 — default 82
  format?: 'webp' | 'jpeg' | 'png'; // default webp
}

export interface OptimizeResult {
  buffer: Buffer;
  originalSize: number;
  optimizedSize: number;
  savedPercent: number;
  outputFilename: string; // filename with correct extension
}

/**
 * Optimize an image buffer in memory:
 * - Resize to max dimensions (keeping aspect ratio)
 * - Convert to WebP (best compression/quality ratio)
 * - Returns buffer and size info (no disk I/O)
 */
export async function optimizeImageBuffer(
  inputBuffer: Buffer,
  originalFilename: string,
  opts: OptimizeOptions = {},
): Promise<OptimizeResult> {
  const {
    maxWidth = 1000,
    maxHeight = 750,
    quality = 78,
    format = 'webp',
  } = opts;

  const originalSize = inputBuffer.length;

  // Replace original extension with .webp (or chosen format)
  const base = path.basename(originalFilename, path.extname(originalFilename));
  const outputFilename = `${base}.${format}`;

  const optimized = await sharp(inputBuffer)
    .resize(maxWidth, maxHeight, {
      fit: 'inside',
      withoutEnlargement: true,
    })
    .toFormat(format as any, { quality })
    .toBuffer();

  const optimizedSize = optimized.length;
  const savedPercent = Math.round((1 - optimizedSize / originalSize) * 100);

  return {
    buffer: optimized,
    originalSize,
    optimizedSize,
    savedPercent,
    outputFilename,
  };
}

/**
 * Legacy: Optimize an image file on disk (kept for backwards compatibility).
 */
export async function optimizeImage(
  inputPath: string,
  opts: OptimizeOptions = {},
): Promise<{ outputPath: string; originalSize: number; optimizedSize: number; savedPercent: number }> {
  const {
    maxWidth = 1200,
    maxHeight = 900,
    quality = 82,
    format = 'webp',
  } = opts;

  const originalSize = fs.statSync(inputPath).size;
  const ext = path.extname(inputPath);
  const outputPath = inputPath.replace(ext, `.${format}`);

  await sharp(inputPath)
    .resize(maxWidth, maxHeight, { fit: 'inside', withoutEnlargement: true })
    .toFormat(format as any, { quality })
    .toFile(outputPath);

  if (outputPath !== inputPath && fs.existsSync(inputPath)) {
    fs.unlinkSync(inputPath);
  }

  const optimizedSize = fs.statSync(outputPath).size;
  const savedPercent = Math.round((1 - optimizedSize / originalSize) * 100);

  return { outputPath, originalSize, optimizedSize, savedPercent };
}
