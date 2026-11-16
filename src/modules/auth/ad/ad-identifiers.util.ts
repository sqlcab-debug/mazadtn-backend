/**
 * Convertisseurs d'identifiants AD binaires → chaîne.
 * Fonctions pures (testables sans infra).
 */

/** objectGUID (16 octets AD) → GUID canonique (3 premiers groupes little-endian). */
export function guidToString(buf: Buffer): string {
  if (!buf || buf.length !== 16) {
    throw new Error('objectGUID invalide (16 octets attendus)');
  }
  const h = Array.from(buf).map((b) => b.toString(16).padStart(2, '0'));
  return (
    h[3] + h[2] + h[1] + h[0] + '-' +
    h[5] + h[4] + '-' +
    h[7] + h[6] + '-' +
    h[8] + h[9] + '-' +
    h.slice(10, 16).join('')
  );
}

/** objectSid binaire → chaîne S-1-5-… */
export function sidToString(buf: Buffer): string {
  if (!buf || buf.length < 8) {
    throw new Error('objectSid invalide');
  }
  const revision = buf[0];
  const subCount = buf[1];
  let authority = 0;
  for (let i = 2; i < 8; i++) authority = authority * 256 + buf[i];
  let sid = `S-${revision}-${authority}`;
  let offset = 8;
  for (let i = 0; i < subCount; i++) {
    sid += `-${buf.readUInt32LE(offset)}`;
    offset += 4;
  }
  return sid;
}
