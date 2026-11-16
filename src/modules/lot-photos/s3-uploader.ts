import { PutObjectCommand, DeleteObjectCommand } from '@aws-sdk/client-s3';
import * as path from 'path';
import { makeS3Client } from '../../common/aws/s3-client';

const REGION = process.env.AWS_REGION || 'eu-west-3';
const BUCKET = process.env.S3_UPLOADS_BUCKET || 'mazadtn-prod-uploads';
const S3_BASE_URL = `https://${BUCKET}.s3.${REGION}.amazonaws.com`;
// URL PUBLIQUE des objets : domaine média maison (CloudFront→S3) par défaut, afin
// de ne pas exposer cloud/région/bucket. Repli sur l'URL S3 directe si l'env force
// `MEDIA_BASE_URL=`vide (rollback). `media.mazadtn.com/<clé>` == même objet S3.
const PUBLIC_BASE_URL =
  process.env.MEDIA_BASE_URL === ''
    ? S3_BASE_URL
    : process.env.MEDIA_BASE_URL || 'https://media.mazadtn.com';

const s3 = makeS3Client(REGION);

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
  return `${PUBLIC_BASE_URL}/${s3Key}`;
}

/**
 * Delete an object from S3 by its public URL or key.
 */
export async function deleteFromS3(urlOrKey: string): Promise<void> {
  let key = urlOrKey;
  if (urlOrKey.startsWith('http')) {
    // Extraire la clé quel que soit l'hôte : S3 direct
    // (https://bucket.s3.region.amazonaws.com/KEY) OU domaine média
    // (https://media.mazadtn.com/KEY) → on prend tout ce qui suit le 1er « / » du path.
    const m = urlOrKey.match(/^https?:\/\/[^/]+\/(.+)$/);
    if (m) key = m[1];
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
