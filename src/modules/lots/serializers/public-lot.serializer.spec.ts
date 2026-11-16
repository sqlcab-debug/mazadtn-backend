import {
  serializeLotForViewer,
  serializeLotsForViewer,
  stripConfidentialLot,
  canViewConfidentialLot,
  CONFIDENTIAL_LOT_FIELDS,
} from './public-lot.serializer';

const lot = () => ({
  id: '02f43d14',
  title: 'XADV 750',
  slug: 'xadv-750-re9eq',
  startingPrice: '48000.000',
  currentPrice: '48000.000',
  reservePrice: '52000.000',   // CONFIDENTIEL
  reserve_price: '52000.000',  // alias éventuel
  status: 'active',
});

describe('public-lot.serializer — confidentialité prix de réserve', () => {
  // TEST 1 — anonyme : la clé reservePrice ne doit PAS EXISTER (pas juste null)
  it('anonyme : reservePrice ABSENT (clé supprimée, pas null)', () => {
    const out = serializeLotForViewer(lot(), undefined) as any;
    expect('reservePrice' in out).toBe(false);
    expect('reserve_price' in out).toBe(false);
    expect(Object.prototype.hasOwnProperty.call(out, 'reservePrice')).toBe(false);
    // champs publics conservés
    expect(out.currentPrice).toBe('48000.000');
    expect(out.title).toBe('XADV 750');
  });

  // TEST 2 — liste/catalogue anonyme : chaque lot sans reservePrice
  it('liste anonyme : aucun lot n’expose reservePrice', () => {
    const out = serializeLotsForViewer([lot(), lot()], null) as any[];
    for (const l of out) {
      expect('reservePrice' in l).toBe(false);
      expect('reserve_price' in l).toBe(false);
    }
  });

  // TEST 3 — acheteur authentifié : pas de reservePrice
  it('buyer : reservePrice ABSENT', () => {
    const out = serializeLotForViewer(lot(), { role: 'buyer' }) as any;
    expect('reservePrice' in out).toBe(false);
    const out2 = serializeLotForViewer(lot(), { role: 'encherisseur' }) as any;
    expect('reservePrice' in out2).toBe(false);
  });

  // TEST 4 — rôles autorisés : reservePrice PRÉSENT
  it('admin/super_admin/supervisor/bailiff : reservePrice conservé', () => {
    for (const role of ['admin', 'super_admin', 'supervisor', 'bailiff', 'huissier', 'auctioneer', 'superadmin']) {
      const out = serializeLotForViewer(lot(), { role }) as any;
      expect(out.reservePrice).toBe('52000.000');
    }
  });

  it('canViewConfidentialLot : politique de rôles', () => {
    expect(canViewConfidentialLot(undefined)).toBe(false);
    expect(canViewConfidentialLot({ role: 'buyer' })).toBe(false);
    expect(canViewConfidentialLot({ role: 'seller' })).toBe(false);
    expect(canViewConfidentialLot({ role: 'admin' })).toBe(true);
    expect(canViewConfidentialLot({ role: 'supervisor' })).toBe(true);
    expect(canViewConfidentialLot({ role: 'bailiff' })).toBe(true);
  });

  it('stripConfidentialLot retire TOUS les champs de la denylist', () => {
    const out = stripConfidentialLot(lot()) as any;
    for (const f of CONFIDENTIAL_LOT_FIELDS) {
      expect(f in out).toBe(false);
    }
  });

  it('robuste sur null / non-objet', () => {
    expect(serializeLotForViewer(null as any, undefined)).toBeNull();
    expect(serializeLotsForViewer(null, undefined)).toBeNull();
    expect(serializeLotsForViewer(undefined, undefined)).toBeUndefined();
  });
});
