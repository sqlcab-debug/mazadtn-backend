import { guidToString, sidToString } from './ad-identifiers.util';

describe('AD identifiers util', () => {
  describe('guidToString', () => {
    it('convertit les octets objectGUID (3 premiers groupes little-endian)', () => {
      const bytes = Buffer.from([
        0x78, 0x56, 0x34, 0x12, // Data1 LE
        0x34, 0x12,             // Data2 LE
        0x78, 0x56,             // Data3 LE
        0x12, 0x34,             // Data4 (big-endian)
        0x56, 0x78, 0x12, 0x34, 0x56, 0x78,
      ]);
      expect(guidToString(bytes)).toBe('12345678-1234-5678-1234-567812345678');
    });

    it('rejette une longueur invalide', () => {
      expect(() => guidToString(Buffer.from([0x00, 0x01]))).toThrow();
    });
  });

  describe('sidToString', () => {
    it('convertit objectSid binaire -> S-1-5-32-544 (Builtin\\Administrators)', () => {
      const bytes = Buffer.from([
        0x01, 0x02,                         // revision=1, subCount=2
        0x00, 0x00, 0x00, 0x00, 0x00, 0x05, // authority=5 (big-endian)
        0x20, 0x00, 0x00, 0x00,             // 32 (LE)
        0x20, 0x02, 0x00, 0x00,             // 544 (LE)
      ]);
      expect(sidToString(bytes)).toBe('S-1-5-32-544');
    });

    it('rejette un buffer trop court', () => {
      expect(() => sidToString(Buffer.from([0x01]))).toThrow();
    });
  });
});
