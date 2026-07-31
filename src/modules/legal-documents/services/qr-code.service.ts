/**
 * QrCodeService
 * (Sprint legal-documents 2026-05-26)
 *
 * Génère les QR codes pour les procès-verbaux numériques.
 * Chaque QR code encode l'URL de vérification du document :
 *   https://mazadtn.com/api/legal-documents/verify/{token}
 *
 * Utilise le package `qrcode` (v1.5.4 — déjà installé).
 * Retourne un Data URL base64 PNG pour inclusion dans le PDF.
 */
import { Injectable, Logger } from '@nestjs/common';
import * as QRCode from 'qrcode';

export interface QrCodeResult {
  /** Data URL base64 PNG: data:image/png;base64,... */
  dataUrl: string;
  /** URL encodée dans le QR code */
  verificationUrl: string;
  /** Token UUID extrait de l'URL */
  token: string;
}

@Injectable()
export class QrCodeService {
  private readonly logger = new Logger(QrCodeService.name);

  /** URL de base pour la vérification des PV */
  private readonly BASE_VERIFY_URL =
    process.env.LEGAL_DOCUMENT_VERIFY_URL ||
    'https://mazadtn.com/api/legal-documents/verify';

  /**
   * Génère un QR code PNG (Data URL base64) pour un token de vérification.
   *
   * @param token   UUID de vérification unique du document
   * @returns       QrCodeResult avec dataUrl, verificationUrl, token
   */
  async generateVerificationQr(token: string): Promise<QrCodeResult> {
    const verificationUrl = `${this.BASE_VERIFY_URL}/${token}`;
    try {
      const dataUrl = await QRCode.toDataURL(verificationUrl, {
        errorCorrectionLevel: 'H', // Haute correction — meilleure lisibilité imprimée
        type: 'image/png',
        width: 200,
        margin: 2,
        color: {
          dark: '#1a1a2e',  // Bleu marine foncé — plus professionnel qu'un noir pur
          light: '#ffffff',
        },
      });
      this.logger.debug(`[QR] Généré pour token=${token.slice(0, 8)}…`);
      return { dataUrl, verificationUrl, token };
    } catch (err: any) {
      this.logger.error(`[QR] Erreur génération QR pour token=${token}: ${err?.message}`);
      // Retourner un QR code vide plutôt que de lancer
      return {
        dataUrl: '',
        verificationUrl,
        token,
      };
    }
  }

  /**
   * Génère un QR code Buffer PNG (pour insertion directe dans pdfkit).
   * Utilisé par PdfGenerationService.
   */
  async generateVerificationQrBuffer(token: string): Promise<Buffer | null> {
    const verificationUrl = `${this.BASE_VERIFY_URL}/${token}`;
    try {
      const buffer = await QRCode.toBuffer(verificationUrl, {
        errorCorrectionLevel: 'H',
        type: 'png',
        width: 200,
        margin: 2,
        color: {
          dark: '#1a1a2e',
          light: '#ffffff',
        },
      });
      return buffer;
    } catch (err: any) {
      this.logger.error(`[QR] Erreur génération QR Buffer pour token=${token}: ${err?.message}`);
      return null;
    }
  }
}
