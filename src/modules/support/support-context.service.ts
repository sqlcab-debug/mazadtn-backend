import { Injectable, Logger } from '@nestjs/common';
import { DataSource } from 'typeorm';

/**
 * F1.4 EVOL 3 — Contexte métier d'un ticket (LECTURE SEULE).
 * Agrège, à partir des liens du ticket, l'état vente/validation/lots/paiement/facture.
 * N'écrit jamais ; ne modifie aucun workflow.
 */
@Injectable()
export class SupportContextService {
  private readonly logger = new Logger(SupportContextService.name);
  constructor(private readonly dataSource: DataSource) {}

  async getContext(ticket: { relatedSaleId?: string | null; relatedLotId?: string | null; paymentId?: string | null }) {
    const ctx: any = {
      sale: null,
      validation: { supervisor: null, bailiff: null },
      lots: { count: 0, estimatedValue: 0 },
      payments: null,
      invoice: null,
    };
    const saleId = ticket.relatedSaleId || null;
    if (!saleId && !ticket.relatedLotId && !ticket.paymentId) return ctx;

    try {
      // Vente + validation superviseur (dérivée du statut) + n° (slug/id)
      if (saleId) {
        const s = await this.dataSource.query(
          `SELECT id, title, slug, status FROM mazadtn.sales WHERE id = $1 LIMIT 1`,
          [saleId],
        );
        if (s?.[0]) {
          const st = String(s[0].status || '').toLowerCase();
          ctx.sale = { id: s[0].id, number: s[0].slug || s[0].id, title: s[0].title, status: s[0].status };
          // Validation superviseur : pending = en attente ; au-delà = validée.
          ctx.validation.supervisor =
            st === 'draft' || st === 'preparation' ? 'non soumise'
              : st === 'pending' ? 'en attente superviseur'
              : 'validée';
        }
        // Validation huissier : dernier legal_review de la vente.
        try {
          const lr = await this.dataSource.query(
            `SELECT status FROM mazadtn.legal_reviews WHERE sale_id = $1 ORDER BY created_at DESC LIMIT 1`,
            [saleId],
          );
          ctx.validation.bailiff = lr?.[0]?.status || 'aucune';
        } catch { ctx.validation.bailiff = 'n/a'; }

        // Lots : nombre + valeur estimée (somme prix courant/de départ)
        const lots = await this.dataSource.query(
          `SELECT COUNT(*) n, COALESCE(SUM(COALESCE(current_price, starting_price, 0)),0) val
             FROM mazadtn.lots WHERE sale_id = $1 AND deleted_at IS NULL`,
          [saleId],
        );
        ctx.lots = { count: parseInt(lots?.[0]?.n, 10) || 0, estimatedValue: Number(lots?.[0]?.val) || 0 };

        // Paiements de la vente (par statut)
        const pays = await this.dataSource.query(
          `SELECT status, COUNT(*) c FROM mazadtn.payments
             WHERE lot_id IN (SELECT id FROM mazadtn.lots WHERE sale_id = $1) GROUP BY status`,
          [saleId],
        );
        if (pays?.length) {
          const byStatus: Record<string, number> = {};
          for (const r of pays) byStatus[r.status] = parseInt(r.c, 10) || 0;
          ctx.payments = byStatus;
        }
        // Facture : existence d'un invoice_number sur les paiements de la vente
        const inv = await this.dataSource.query(
          `SELECT COUNT(*) c FROM mazadtn.payments
             WHERE invoice_number IS NOT NULL
               AND lot_id IN (SELECT id FROM mazadtn.lots WHERE sale_id = $1)`,
          [saleId],
        );
        ctx.invoice = { issued: (parseInt(inv?.[0]?.c, 10) || 0) > 0 };
      }

      // Paiement direct lié au ticket
      if (ticket.paymentId) {
        const p = await this.dataSource.query(
          `SELECT status, adjudication_price, invoice_number FROM mazadtn.payments WHERE id = $1 LIMIT 1`,
          [ticket.paymentId],
        );
        if (p?.[0]) ctx.payments = { ...(ctx.payments || {}), linked: p[0].status, invoiceNumber: p[0].invoice_number || null };
      }
    } catch (e: any) {
      this.logger.warn(`getContext best-effort: ${e?.message}`);
    }
    return ctx;
  }
}
