import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  Logger,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { BAILIFF_ROLES, SUPER_ADMIN_ROLE } from '../enums/cancellation.enums';

/**
 * BailiffGuard
 *
 * Vérifie que :
 *  1. L'utilisateur a un rôle huissier (bailiff/huissier) OU est super_admin (bypass).
 *  2. SI une ressource est ciblée (`:saleId` ou `:lotId` dans la route),
 *     l'huissier doit être :
 *      - explicitement assigné à la vente (sales.assigned_bailiff_id = user.id),
 *        OU
 *      - rattaché au bureau propriétaire (sales.bailiff_office_id = user.bailiff_office_id).
 *  3. Pour un lot, on remonte via sales.id pour récupérer ces champs.
 *
 * Ce guard est appliqué APRÈS JwtAuthGuard (req.user.sub disponible).
 */
@Injectable()
export class BailiffGuard implements CanActivate {
  private readonly logger = new Logger(BailiffGuard.name);

  constructor(
    @InjectDataSource()
    private readonly dataSource: DataSource,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest();
    const user = req.user;

    if (!user || !user.sub) {
      throw new ForbiddenException('Authentification requise.');
    }

    const role = String(user.role || '').toLowerCase();
    const isBailiff = BAILIFF_ROLES.includes(role);
    const isSuperAdmin = role === SUPER_ADMIN_ROLE;

    if (!isBailiff && !isSuperAdmin) {
      throw new ForbiddenException(
        'Accès réservé aux huissiers. Votre rôle actuel ne permet pas cette action.',
      );
    }

    // Super-admin bypasse l'assignment check
    if (isSuperAdmin) return true;

    // Récupérer le user en base pour son bailiff_office_id
    const userRow = await this.dataSource.query(
      `SELECT id, bailiff_office_id FROM mazadtn.users WHERE id = $1 LIMIT 1`,
      [user.sub],
    );
    const officeId: string | null = userRow?.[0]?.bailiff_office_id ?? null;

    // Récupérer l'ID de vente cible depuis la route
    const params = req.params || {};
    const saleIdParam: string | undefined = params.saleId || params.id;
    const lotIdParam: string | undefined = params.lotId;

    // Si pas de ressource ciblée, on passe (l'endpoint fera ses propres checks)
    if (!saleIdParam && !lotIdParam) return true;

    let saleId: string | null = saleIdParam || null;
    if (!saleId && lotIdParam) {
      // Remonter de lot -> sale
      const lotRow = await this.dataSource.query(
        `SELECT sale_id FROM mazadtn.lots WHERE id = $1 LIMIT 1`,
        [lotIdParam],
      );
      saleId = lotRow?.[0]?.sale_id ?? null;
    }

    if (!saleId) {
      // Pas de vente associée — l'endpoint gérera le 404
      return true;
    }

    const saleRow = await this.dataSource.query(
      `SELECT id, created_by_role, bailiff_office_id, assigned_bailiff_id
       FROM mazadtn.sales WHERE id = $1 LIMIT 1`,
      [saleId],
    );
    const sale = saleRow?.[0];
    if (!sale) return true; // 404 sera géré par l'endpoint

    const saleOfficeId: string | null = sale.bailiff_office_id ?? null;
    const saleAssignedBailiffId: string | null = sale.assigned_bailiff_id ?? null;

    // Cas 1 : l'huissier est explicitement assigné à la vente
    if (saleAssignedBailiffId && saleAssignedBailiffId === user.sub) return true;

    // Cas 2 : l'huissier appartient au même bureau que la vente
    if (saleOfficeId && officeId && saleOfficeId === officeId) return true;

    throw new ForbiddenException(
      'Vous n\'êtes pas autorisé à intervenir sur cette vente : ' +
        'ni huissier assigné, ni membre du bureau propriétaire.',
    );
  }
}
