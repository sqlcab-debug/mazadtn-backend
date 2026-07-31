import { BadRequestException } from '@nestjs/common';
import { SupportAttachmentsService } from '../support-attachments.service';

/**
 * F1.4a EVOL 1 — sécurité upload : MIME interdit, dépassement taille, signature binaire.
 * Tous les rejets surviennent AVANT tout appel S3 (aucune dépendance réseau).
 */
describe('SupportAttachmentsService — validation (F1.4a)', () => {
  const repo: any = { create: jest.fn(), save: jest.fn(), find: jest.fn(), findOne: jest.fn() };
  const svc = new SupportAttachmentsService(repo);
  const actor = { sub: 'u1', role: 'seller' };

  const pdf = () => Buffer.from([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31]); // %PDF-1
  const png = () => Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a]);

  it('refuse un MIME non autorisé (ex. text/plain)', async () => {
    await expect(
      svc.upload({ ticketId: 't1', actor, file: { buffer: pdf(), originalname: 'x.txt', mimetype: 'text/plain', size: 6 } }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('refuse un fichier > 20 Mo', async () => {
    const big = Buffer.alloc(20 * 1024 * 1024 + 1, 0x25);
    await expect(
      svc.upload({ ticketId: 't1', actor, file: { buffer: big, originalname: 'x.pdf', mimetype: 'application/pdf', size: big.length } }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('refuse un contenu ne correspondant pas au MIME déclaré (magic-bytes)', async () => {
    // déclaré PDF mais contenu PNG
    await expect(
      svc.upload({ ticketId: 't1', actor, file: { buffer: png(), originalname: 'x.pdf', mimetype: 'application/pdf', size: 6 } }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('refuse un buffer vide', async () => {
    await expect(
      svc.upload({ ticketId: 't1', actor, file: { buffer: Buffer.alloc(0), originalname: 'x.pdf', mimetype: 'application/pdf', size: 0 } } as any),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});
