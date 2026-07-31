import { Injectable } from '@nestjs/common';
import { ThrottlerGuard } from '@nestjs/throttler';

/**
 * ThrottlerGuard conscient du proxy (chaîne Cloudflare → ALB → ECS).
 *
 * PROBLÈME corrigé : sans `trust proxy`, `req.ip` vaut l'IP de l'ALB (ex. 10.20.x.x).
 * Le ThrottlerGuard standard clé alors le compteur sur cette IP de proxy → TOUS les
 * clients partagent le même quota (120 req/min globaux, login 10/min globaux, …),
 * ce qui bride toute la plateforme et provoque des 429 dès une concurrence modeste.
 *
 * FIX : on clé sur la VRAIE IP client, dans l'ordre de confiance :
 *   1. `CF-Connecting-IP` — header posé par Cloudflare, garanti = IP client réelle.
 *   2. `X-Forwarded-For` — premier élément (client d'origine), si pas de Cloudflare.
 *   3. `req.ip` — repli.
 *
 * Note : lecture d'en-tête uniquement (pas de `trust proxy` global, pour ne pas
 * modifier le comportement de req.ip ailleurs). Comportement de comptage inchangé,
 * seule la CLÉ de regroupement change.
 */
@Injectable()
export class ProxyThrottlerGuard extends ThrottlerGuard {
  protected async getTracker(req: Record<string, any>): Promise<string> {
    const headers = req?.headers || {};
    const cf = headers['cf-connecting-ip'];
    if (typeof cf === 'string' && cf.trim()) return cf.trim();

    const xff = headers['x-forwarded-for'];
    if (typeof xff === 'string' && xff.trim()) return xff.split(',')[0].trim();
    if (Array.isArray(xff) && xff.length) return String(xff[0]).split(',')[0].trim();

    return req?.ip || 'unknown';
  }
}
