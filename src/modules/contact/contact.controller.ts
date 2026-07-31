import { Body, Controller, Post, BadRequestException } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { EmailService } from '../email/email.service';
import { Public } from '../security/decorators/public.decorator';

/** Destinataire des demandes de contact (équipe MazadTN). */
const CONTACT_RECIPIENT = 'contact@mazadtn.com';

@Controller('contact')
export class ContactController {
  constructor(private readonly emailService: EmailService) {}

  /**
   * Demande vendeur — page « Devenir vendeur » (« Prêt à vendre sur MazadTN ? »).
   * Envoyée par e-mail à l'équipe. Public + throttlé (anti-spam : 3 / min / IP).
   * Avant ce endpoint, le formulaire postait dans le vide (404) → demandes perdues.
   */
  @Public()
  @Throttle({ default: { ttl: 60000, limit: 3 } })
  @Post('seller-inquiry')
  async sellerInquiry(
    @Body()
    body: {
      societe?: string;
      nom?: string;
      email?: string;
      telephone?: string;
      type?: string;
      message?: string;
    },
  ) {
    const societe = String(body?.societe || '').trim().slice(0, 200);
    const nom = String(body?.nom || '').trim().slice(0, 200);
    const email = String(body?.email || '').trim().slice(0, 200);
    const telephone = String(body?.telephone || '').trim().slice(0, 60);
    const type = String(body?.type || '').trim().slice(0, 120);
    const message = String(body?.message || '').trim().slice(0, 4000);

    if (!societe || !nom || !email) {
      throw new BadRequestException(
        'Société, nom complet et e-mail sont obligatoires.',
      );
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      throw new BadRequestException("L'adresse e-mail n'est pas valide.");
    }

    // Échappement HTML (saisie libre et publique).
    const esc = (s: string) =>
      String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

    const row = (label: string, value: string) =>
      value
        ? `<tr><td style="padding:4px 14px 4px 0;color:#64748b;">${label}</td>` +
          `<td style="padding:4px 0;font-weight:600;color:#1e293b;">${esc(value)}</td></tr>`
        : '';

    const html =
      `<div style="font-family:Arial,sans-serif;color:#1e293b;max-width:560px;">` +
      `<h2 style="color:#0d4f7c;margin:0 0 6px;">Nouvelle demande vendeur — MazadTN</h2>` +
      `<p style="color:#475569;font-size:14px;margin:0 0 14px;">Reçue depuis la page « Devenir vendeur ».</p>` +
      `<table style="font-size:14px;border-collapse:collapse;">` +
      row('Société', societe) +
      row('Nom complet', nom) +
      row('E-mail', email) +
      row('Téléphone', telephone) +
      row('Type de vendeur', type) +
      `</table>` +
      (message
        ? `<p style="margin:14px 0 4px;color:#64748b;font-size:14px;">Biens à vendre :</p>` +
          `<blockquote style="border-left:3px solid #1476b0;padding-left:12px;margin:0;color:#334155;font-size:14px;">` +
          `${esc(message).replace(/\n/g, '<br>')}</blockquote>`
        : '') +
      `<p style="margin-top:18px;color:#94a3b8;font-size:12px;">Pour répondre, écrivez directement à ${esc(email)}${telephone ? ` ou appelez le ${esc(telephone)}` : ''}.</p>` +
      `</div>`;

    const res = await this.emailService.send({
      to: CONTACT_RECIPIENT,
      subject: `Demande vendeur : ${societe}`,
      html,
    });

    // On ne divulgue pas l'échec SMTP en clair ; on loggue côté serveur.
    if (!res?.success) {
      throw new BadRequestException(
        "Impossible d'envoyer votre demande pour le moment. Réessayez plus tard.",
      );
    }
    return { success: true };
  }
}
