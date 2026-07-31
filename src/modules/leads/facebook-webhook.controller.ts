import {
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import type { Response } from 'express';
import { FacebookLeadService } from './facebook-lead.service';

/**
 * Webhook PUBLIC Facebook Lead Ads → /api/webhooks/facebook/leadgen.
 * PAS de JWT (Facebook appelle sans auth) : sécurisé par la SIGNATURE HMAC.
 * Inerte tant que FB_LEADGEN_WEBHOOK_ENABLED != true.
 */
@Controller('webhooks/facebook')
export class FacebookWebhookController {
  constructor(private readonly fb: FacebookLeadService) {}

  /** Vérification de l'abonnement (Facebook renvoie le challenge à échoer). */
  @Get('leadgen')
  verify(@Query() query: any, @Res() res: Response) {
    const challenge = this.fb.handleVerification(query);
    if (challenge !== null) {
      return res.status(200).type('text/plain').send(challenge);
    }
    return res.status(403).send('Forbidden');
  }

  /** Réception d'un événement leadgen. Toujours 200 rapide (sauf signature invalide). */
  @Post('leadgen')
  @HttpCode(200)
  async receive(@Req() req: any) {
    // Désactivé → on acquitte simplement (Facebook ne renvoie pas), aucun traitement.
    if (!this.fb.webhookEnabled()) {
      return { received: true, ignored: 'disabled' };
    }
    const signature = req.headers['x-hub-signature-256'];
    if (!this.fb.verifySignature(req.rawBody, signature)) {
      throw new ForbiddenException('Invalid signature');
    }
    const r = await this.fb.processWebhook(req.body);
    return { received: true, processed: r.processed };
  }
}
