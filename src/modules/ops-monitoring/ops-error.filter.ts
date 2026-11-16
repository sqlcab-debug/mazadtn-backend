import { ArgumentsHost, Catch, HttpException } from '@nestjs/common';
import { BaseExceptionFilter } from '@nestjs/core';
import { OpsMonitoringService } from './ops-monitoring.service';

/**
 * Gardien d'exploitation — filtre d'exceptions GLOBAL.
 *
 * Enregistré via le token APP_FILTER (voir ops-monitoring.module) pour bénéficier
 * de l'injection de dépendances et de l'adaptateur HTTP de BaseExceptionFilter.
 *
 * INVARIANT : le comportement HTTP par défaut est strictement préservé — on
 * délègue toujours à `super.catch()`. L'enregistrement de l'incident est
 * best-effort, fire-and-forget, et n'altère NI la réponse NI le flux.
 *
 * Seules les erreurs serveur (HTTP >= 500) et les exceptions non-HTTP (⇒ 500)
 * sont captées ; les 4xx métier (400/401/403/404/409…) sont ignorées : ce sont
 * des réponses normales, pas des incidents.
 */
@Catch()
export class OpsErrorFilter extends BaseExceptionFilter {
  constructor(private readonly ops: OpsMonitoringService) {
    super();
  }

  catch(exception: unknown, host: ArgumentsHost): void {
    // 1) Capture best-effort — ne doit jamais interrompre le flux.
    try {
      if (host.getType() === 'http' && this.ops.isEnabled()) {
        const status =
          exception instanceof HttpException ? exception.getStatus() : 500;
        const err: any = exception;
        // Abandons côté CLIENT (onglet fermé, navigation, réseau coupé) : ce ne
        // sont PAS des incidents serveur — on ne les enregistre pas pour éviter le
        // bruit et les tickets inutiles. body-parser lève « request aborted »
        // (type 'request.aborted') ; sockets : ECONNRESET / ECONNABORTED / EPIPE.
        const errType = String(err?.type || '');
        const errCode = String(err?.code || '');
        const errMsg = String(err?.message || '');
        const isClientAbort =
          errType === 'request.aborted' ||
          ['ECONNRESET', 'ECONNABORTED', 'EPIPE'].includes(errCode) ||
          /request aborted/i.test(errMsg) ||
          /aborted/i.test(errType);
        if (status >= 500 && !isClientAbort) {
          const ctx = host.switchToHttp();
          const req: any = ctx.getRequest();
          const rawUrl: string = req?.originalUrl || req?.url || '';
          this.ops
            .record({
              httpStatus: status,
              method: req?.method || null,
              route: req?.route?.path || null,
              path: String(rawUrl).split('?')[0] || null,
              exceptionName: err?.name || err?.constructor?.name || 'Error',
              message:
                typeof err?.message === 'string'
                  ? err.message
                  : JSON.stringify(err?.message ?? err ?? ''),
              stack: typeof err?.stack === 'string' ? err.stack : null,
            })
            // fire-and-forget : on avale toute erreur du gardien.
            .catch(() => undefined);
        }
      }
    } catch {
      // Silencieux par conception : le gardien ne doit jamais casser une requête.
    }

    // 2) Comportement par défaut Nest — INCHANGÉ.
    super.catch(exception, host);
  }
}
