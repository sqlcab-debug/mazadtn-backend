/**
 * Tests de la règle de gestion « Inscription d'un enchérisseur à une vente ».
 * DataSource factice : dispatch par contenu SQL. Voir
 * docs/business-rules/RG-inscription-vente-encherisseur.md.
 */
import {
  BadRequestException,
  ForbiddenException,
} from '@nestjs/common';
import { SaleRegistrationsService } from './sale-registrations.service';

type Sale = {
  id: string;
  status: string;
  caution_enabled?: boolean;
  deposit_amount?: number | null;
  ends_at?: string | null;
};
type Buyer = { status: string; is_email_verified: boolean } | null;

function makeService(opts: {
  sale?: Sale | null;
  existing?: any[];
  buyer?: Buyer;
}) {
  const sale = opts.sale === undefined ? { id: 's1', status: 'active' } : opts.sale;
  const existing = opts.existing ?? [];
  const buyer =
    opts.buyer === undefined ? { status: 'active', is_email_verified: true } : opts.buyer;

  const dataSource: any = {
    query: async (sql: string, params: any[]) => {
      if (sql.includes('FROM mazadtn.sales')) return sale ? [sale] : [];
      if (sql.includes('FROM mazadtn.sale_registrations') && sql.trim().startsWith('SELECT'))
        return existing;
      if (sql.includes('FROM mazadtn.users')) return buyer ? [buyer] : [];
      if (sql.includes('INSERT INTO mazadtn.sale_registrations')) {
        // params: [saleId, buyerUserId, buyerEmail, buyerName, initialStatus, cautionAmount, cautionPaid]
        return [
          {
            id: 'reg1',
            sale_id: params[0],
            buyer_user_id: params[1],
            buyer_email: params[2],
            buyer_name: params[3],
            status: params[4],
            caution_amount: params[5],
            caution_paid: params[6],
            terms_accepted_at: new Date().toISOString(),
            registered_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          },
        ];
      }
      return [];
    },
  };
  return new SaleRegistrationsService(dataSource);
}

const OK_DTO = { accept_terms: true };
const call = (svc: SaleRegistrationsService, dto: any = OK_DTO) =>
  svc.register('s1', 'buyer1', 'b@x.tn', dto);

describe('SaleRegistrationsService.register — règle de gestion', () => {
  it('happy path sans caution → approved', async () => {
    const svc = makeService({ sale: { id: 's1', status: 'active', caution_enabled: false } });
    const r = await call(svc);
    expect(r.status).toBe('approved');
    expect(r.terms_accepted_at).toBeTruthy();
  });

  it('caution activée → pending_payment', async () => {
    const svc = makeService({
      sale: { id: 's1', status: 'active', caution_enabled: true, deposit_amount: 500 },
    });
    const r = await call(svc);
    expect(r.status).toBe('pending_payment');
    expect(r.caution_amount).toBe(500);
  });

  it('V1 vente annulée → BadRequest', async () => {
    const svc = makeService({ sale: { id: 's1', status: 'cancelled' } });
    await expect(call(svc)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('V2 vente terminée (statut) → BadRequest', async () => {
    const svc = makeService({ sale: { id: 's1', status: 'closed' } });
    await expect(call(svc)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('V2 vente terminée (ends_at dépassé) → BadRequest', async () => {
    const svc = makeService({
      sale: { id: 's1', status: 'active', ends_at: '2000-01-01T00:00:00Z' },
    });
    await expect(call(svc)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('A2 compte suspendu → Forbidden', async () => {
    const svc = makeService({ buyer: { status: 'suspended', is_email_verified: true } });
    await expect(call(svc)).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('A3 email non vérifié → Forbidden', async () => {
    const svc = makeService({ buyer: { status: 'active', is_email_verified: false } });
    await expect(call(svc)).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('A4 conditions non acceptées → BadRequest', async () => {
    const svc = makeService({});
    await expect(call(svc, { accept_terms: false })).rejects.toBeInstanceOf(BadRequestException);
  });

  it('idempotent : déjà inscrit → renvoie l’existant sans re-valider', async () => {
    const svc = makeService({
      existing: [{ id: 'reg1', sale_id: 's1', buyer_user_id: 'buyer1', status: 'approved' }],
      buyer: null, // prouve qu'on ne lit même pas l'acheteur
    });
    const r = await call(svc, { accept_terms: false });
    expect(r.status).toBe('approved');
    expect(r.id).toBe('reg1');
  });

  it('vente introuvable → NotFound', async () => {
    const svc = makeService({ sale: null });
    await expect(call(svc)).rejects.toThrow();
  });
});
