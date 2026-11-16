import {
  CallHandler,
  ExecutionContext,
  Injectable,
  NestInterceptor,
} from '@nestjs/common';
import { Observable } from 'rxjs';
import { map } from 'rxjs/operators';

/**
 * Réécriture des URLs S3 « héritées » vers le domaine média maison.
 *
 * OBJECTIF : ne plus exposer le fournisseur cloud, la région ni le nom du bucket
 * (ex. `mazadtn-prod-uploads.s3.eu-west-3.amazonaws.com`) dans les réponses API.
 * Les nouvelles uploads sortent déjà en `media.mazadtn.com` (voir s3-uploader.ts) ;
 * cet intercepteur couvre les enregistrements ANCIENS déjà en base — sans migration,
 * réversible via l'env `MEDIA_REWRITE_ENABLED`.
 *
 * `media.mazadtn.com/<clé>` sert exactement le même objet S3 (CloudFront → S3),
 * donc le remplacement d'hôte est transparent.
 *
 * Sûreté : n'agit que sur les réponses JSON (objets/tableaux simples) ; laisse
 * intacts buffers, flux (fichiers/PDF) et primitives.
 */
@Injectable()
export class MediaUrlInterceptor implements NestInterceptor {
  private readonly enabled =
    (process.env.MEDIA_REWRITE_ENABLED || 'true').toLowerCase() === 'true';
  private readonly mediaHost = (
    process.env.MEDIA_BASE_URL || 'https://media.mazadtn.com'
  ).replace(/^https?:\/\//, '');
  // Hôte S3 hérité : `<bucket>.s3.<region>.amazonaws.com`
  private readonly s3HostRe =
    /[a-z0-9.-]*mazadtn-prod-uploads\.s3[.-][a-z0-9-]+\.amazonaws\.com/gi;

  intercept(_ctx: ExecutionContext, next: CallHandler): Observable<any> {
    if (!this.enabled) return next.handle();
    return next.handle().pipe(map((data) => this.rewrite(data)));
  }

  private rewrite(data: any): any {
    if (data == null) return data;
    // Ne pas toucher aux buffers ni aux flux (fichiers, PDF, images binaires).
    if (Buffer.isBuffer(data)) return data;
    if (typeof data === 'object' && typeof (data as any).pipe === 'function') {
      return data;
    }
    const t = typeof data;
    if (t === 'string') return this.replaceHost(data);
    if (t !== 'object') return data;
    try {
      const json = JSON.stringify(data);
      if (!this.s3HostRe.test(json)) return data;
      return JSON.parse(this.replaceHost(json));
    } catch {
      return data;
    }
  }

  private replaceHost(s: string): string {
    // reset lastIndex (regex global) puis remplacement
    this.s3HostRe.lastIndex = 0;
    return s.replace(this.s3HostRe, this.mediaHost);
  }
}
