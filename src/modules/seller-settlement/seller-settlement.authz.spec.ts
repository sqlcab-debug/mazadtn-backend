import { SellerSettlementService } from './seller-settlement.service';

describe('SellerSettlementService — F-AUTHZ-SETTLE (régression audit 2026-11-16)', () => {
  describe('buildForSale : scoping par rôle', () => {
    function svc() {
      const s = new (SellerSettlementService as any)();
      const spy = jest
        .spyOn(s as any, 'getSettlementsForSale')
        .mockResolvedValue([]); // vide → buildForSale renvoie null (pas de statics)
      return { s, spy };
    }

    it('vendeur → settlements scopés à son user_id', async () => {
      const { s, spy } = svc();
      await s.buildForSale('sale-x', { userId: 'seller-1', role: 'seller', generatedAt: 'now' });
      expect(spy).toHaveBeenCalledWith('sale-x', 'seller-1');
    });

    it('admin → vue complète (non scopée)', async () => {
      const { s, spy } = svc();
      await s.buildForSale('sale-x', { userId: 'admin', role: 'admin', generatedAt: 'now' });
      expect(spy).toHaveBeenCalledWith('sale-x', null);
    });

    it('superviseur → vue complète (non scopée)', async () => {
      const { s, spy } = svc();
      await s.buildForSale('sale-x', { userId: 'sup', role: 'supervisor', generatedAt: 'now' });
      expect(spy).toHaveBeenCalledWith('sale-x', null);
    });

    it('chemin interne (sans rôle) → inchangé (non scopé)', async () => {
      const { s, spy } = svc();
      await s.buildForSale('sale-x', { userId: 'x', generatedAt: 'now' });
      expect(spy).toHaveBeenCalledWith('sale-x', null);
    });
  });

  describe('getSettlementsForSale : filtre les lots des autres vendeurs', () => {
    function svcWith(ownedRows: any[]) {
      const s = new (SellerSettlementService as any)();
      (s as any).isEnabled = () => true;
      (s as any).settlementRepo = {
        find: jest.fn().mockResolvedValue([{ lotId: 'L1' }, { lotId: 'L2' }]),
      };
      (s as any).resolveSellerId = jest.fn().mockResolvedValue('seller-123');
      (s as any).dataSource = { query: jest.fn().mockResolvedValue(ownedRows) };
      (s as any).logger = { warn: jest.fn() };
      return s;
    }

    it("ne renvoie QUE les lots du vendeur appelant", async () => {
      const s = svcWith([{ id: 'L1' }]); // seul L1 appartient au vendeur
      const out = await s.getSettlementsForSale('sale-x', 'user-1');
      expect(out.map((x: any) => x.lotId)).toEqual(['L1']);
    });

    it('sans ownerUserId → tous les settlements (chemin interne inchangé)', async () => {
      const s = svcWith([]);
      const out = await s.getSettlementsForSale('sale-x');
      expect(out).toHaveLength(2);
    });
  });
});
