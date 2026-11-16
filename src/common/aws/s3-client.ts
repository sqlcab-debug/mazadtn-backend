import { S3Client, S3ClientConfig } from '@aws-sdk/client-s3';

/**
 * Fabrique un client S3 partagé.
 *
 * PROD : `S3_ENDPOINT` absent → comportement identique à `new S3Client({ region })`
 *        (endpoint AWS régional, credentials via IAM role / variables standards).
 * DEV  : `S3_ENDPOINT` défini (ex. MinIO local `http://minio:9000`) → on cible cet
 *        endpoint en **path-style** (requis par MinIO). Les credentials viennent de
 *        la chaîne AWS standard (`AWS_ACCESS_KEY_ID` / `AWS_SECRET_ACCESS_KEY`).
 *
 * Additif : aucun changement de comportement tant que `S3_ENDPOINT` n'est pas posé.
 */
export function makeS3Client(region?: string): S3Client {
  const cfg: S3ClientConfig = {
    region: region || process.env.AWS_REGION || 'eu-west-3',
  };
  const endpoint = process.env.S3_ENDPOINT;
  if (endpoint) {
    cfg.endpoint = endpoint;
    cfg.forcePathStyle =
      (process.env.S3_FORCE_PATH_STYLE || 'true').toLowerCase() === 'true';
  }
  return new S3Client(cfg);
}
