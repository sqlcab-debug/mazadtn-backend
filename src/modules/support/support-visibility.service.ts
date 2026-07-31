import { Injectable, Logger } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { SupportTicket } from './entities/support-ticket.entity';

export interface SupportActorLite {
  sub: string;
  role: string; // normalisé minuscule
}

const ADMIN_ROLES = ['admin', 'super_admin', 'superadmin', 'administrator'];

/**
 * F1.3 multi-espaces — RG-020 Visibilité.
 *
 * Détermine quels tickets un acteur peut voir, selon son rôle et ses liens
 * métier (ventes possédées / supervisées / assignées). 100 % READ-ONLY.
 */
@Injectable()
export class SupportVisibilityService {
  private readonly logger = new Logger(SupportVisibilityService.name);

  constructor(private readonly dataSource: DataSource) {}

  isAdmin(role: string): boolean {
    return ADMIN_ROLES.includes(String(role || '').toLowerCase());
  }

  /** Ensemble des sale_id accessibles à l'acteur (null = admin → toutes). */
  async accessibleSaleIds(actor: SupportActorLite): Promise<Set<string> | null> {
    const role = String(actor.role || '').toLowerCase();
    if (this.isAdmin(role)) return null; // admin voit tout

    try {
      let rows: any[] = [];
      if (role === 'seller') {
        rows = await this.dataSource.query(
          `SELECT DISTINCT sale_id AS id FROM mazadtn.lots WHERE seller_id = $1 AND sale_id IS NOT NULL
           UNION SELECT id FROM mazadtn.sales WHERE created_by = $1`,
          [actor.sub],
        );
      } else if (role === 'bailiff') {
        rows = await this.dataSource.query(
          `SELECT id FROM mazadtn.sales WHERE assigned_bailiff_id = $1 OR created_by = $1`,
          [actor.sub],
        );
      } else if (role === 'supervisor') {
        rows = await this.dataSource.query(
          `SELECT DISTINCT ssal.real_sale_id AS id
             FROM mazadtn.supervisor_sellers ss
             JOIN mazadtn.sellers sel ON sel.id = ss.seller_id
             JOIN mazadtn.seller_sales ssal ON ssal.seller_user_id = sel.user_id
            WHERE ss.supervisor_user_id = $1 AND ssal.real_sale_id IS NOT NULL
           UNION SELECT id FROM mazadtn.sales WHERE created_by = $1`,
          [actor.sub],
        );
      }
      return new Set(rows.map((r) => r.id).filter(Boolean));
    } catch (e: any) {
      this.logger.warn(`accessibleSaleIds(${role}) fallback: ${e?.message}`);
      // Dégradé sûr : au minimum les ventes créées par l'acteur.
      try {
        const rows = await this.dataSource.query(
          `SELECT id FROM mazadtn.sales WHERE created_by = $1`,
          [actor.sub],
        );
        return new Set(rows.map((r: any) => r.id).filter(Boolean));
      } catch {
        return new Set();
      }
    }
  }

  /** Un acteur peut-il voir un ticket ? (RG-020) */
  async canView(actor: SupportActorLite, ticket: SupportTicket): Promise<boolean> {
    if (this.isAdmin(actor.role)) return true;
    if (ticket.requesterId && ticket.requesterId === actor.sub) return true; // créateur
    if (ticket.assignedToId && ticket.assignedToId === actor.sub) return true; // assigné
    if (ticket.relatedSaleId) {
      const ids = await this.accessibleSaleIds(actor);
      if (ids && ids.has(ticket.relatedSaleId)) return true;
    }
    return false;
  }
}
