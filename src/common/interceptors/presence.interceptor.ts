import {
  CallHandler,
  ExecutionContext,
  Injectable,
  NestInterceptor,
} from '@nestjs/common';
import { DataSource } from 'typeorm';
import { Observable } from 'rxjs';

/**
 * PresenceInterceptor — présence temps réel des UTILISATEURS authentifiés.
 *
 * Sur chaque requête portant un JWT valide (req.user.sub renseigné par le
 * JwtAuthGuard global), rafraîchit `users.last_seen_at`. Alimente le KPI
 * « Utilisateurs connectés » du dashboard admin.
 *
 * - Fire-and-forget : la mise à jour n'attend JAMAIS dans le chemin de réponse
 *   (aucune latence ajoutée, erreur silencieuse).
 * - Anti-écriture : throttle SQL via `WHERE last_seen_at IS NULL OR
 *   last_seen_at < NOW() - INTERVAL '30 seconds'` → au plus un UPDATE / 30 s / user.
 */
@Injectable()
export class PresenceInterceptor implements NestInterceptor {
  constructor(private readonly dataSource: DataSource) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<any> {
    try {
      if (context.getType() === 'http') {
        const req = context.switchToHttp().getRequest();
        const uid = req?.user?.sub || req?.user?.id;
        if (uid) {
          // fire-and-forget — hors du chemin de réponse
          this.dataSource
            .query(
              `UPDATE mazadtn.users
                 SET last_seen_at = NOW()
               WHERE id = $1
                 AND (last_seen_at IS NULL
                      OR last_seen_at < NOW() - INTERVAL '30 seconds')`,
              [uid],
            )
            .catch(() => {});
        }
      }
    } catch {
      /* présence best-effort : ne jamais casser la requête */
    }
    return next.handle();
  }
}
