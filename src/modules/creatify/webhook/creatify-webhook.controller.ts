import {
  Body,
  Controller,
  HttpCode,
  Logger,
  Post,
  UsePipes,
  ValidationPipe,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { Public } from '../../security/decorators/public.decorator';
import { CreatifyWebhookDto } from '../dto/webhook.dto';
import { CreatifyService } from '../creatify.service';

/**
 * Webhook Creatify : POST /api/integrations/creatify/webhook
 *
 * ⚠️ Creatify NE FOURNIT PAS de signature/HMAC documentée (vérifié dans la doc).
 * Conséquence (limite de confiance ASSUMÉE et documentée) :
 *  - le corps est traité comme NON FIABLE ;
 *  - seul `id` sert à corréler un job existant ;
 *  - un job INCONNU est IGNORÉ (aucune création/modification) ;
 *  - l'état réel est relu via un GET AUTHENTIFIÉ /link_to_videos/{id} (source d'autorité) ;
 *  - traitement IDEMPOTENT (jobs déjà terminaux non modifiés).
 * Protections raisonnables en place : @Public borné + throttle strict + validation +
 * corrélation stricte + re-vérification serveur-à-serveur. (Pas de signature à inventer.)
 */
@Controller('integrations/creatify')
export class CreatifyWebhookController {
  private readonly logger = new Logger('CreatifyWebhook');

  constructor(private readonly service: CreatifyService) {}

  @Public()
  @Post('webhook')
  @HttpCode(200)
  @Throttle({ default: { ttl: 60000, limit: 60 } })
  // Pipe tolérant : Creatify peut ajouter des champs → on ne rejette pas un webhook légitime.
  @UsePipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: false, transform: true }))
  async receive(@Body() body: CreatifyWebhookDto) {
    const result = await this.service.handleWebhook(body?.id);
    // Toujours 200 (même job inconnu) pour éviter les tempêtes de retry côté provider.
    return { received: true, ...result };
  }
}
