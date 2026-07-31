import { S3Client, PutObjectCommand, DeleteObjectCommand } from '@aws-sdk/client-s3';
import * as path from 'path';

const REGION = process.env.AWS_REGION || 'eu-west-3';
const BUCKET = process.env.S3_UPLOADS_BUCKET || 'mazadtn-prod-uploads';
const S3_BASE_URL = `https://${BUCKET}.s3.${REGION}.amazonaws.com`;

const s3 = new S3Client({ region: REGION });

/**
 * Upload a buffer to S3 and return the public URL.
 * @param buffer  - file contents
 * @param s3Key   - e.g. "uploads/seller-lots/photo.webp"
 * @param mime    - e.g. "image/webp"
 */
export async function uploadToS3(
  buffer: Buffer,
  s3Key: string,
  mime: string = 'image/webp',
): Promise<string> {
  await s3.send(
    new PutObjectCommand({
      Bucket: BUCKET,
      Key: s3Key,
      Body: buffer,
      ContentType: mime,
      CacheControl: 'public, max-age=31536000',
    }),
  );
  return `${S3_BASE_URL}/${s3Key}`;
}

/**
 * Delete an object from S3 by its public URL or key.
 */
export async function deleteFromS3(urlOrKey: string): Promise<void> {
  let key = urlOrKey;
  if (urlOrKey.startsWith('http')) {
    // Extract key from URL: https://bucket.s3.region.amazonaws.com/KEY
    const match = urlOrKey.match(/amazonaws\.com\/(.+)$/);
    if (match) key = match[1];
  }
  try {
    await s3.send(new DeleteObjectCommand({ Bucket: BUCKET, Key: key }));
  } catch {
    // Ignore delete errors (object may not exist)
  }
}

export function buildS3Key(filename: string): string {
  return `uploads/seller-lots/${filename}`;
}
