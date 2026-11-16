/**
 * PHASE 8B-2 — validation des champs multilingues des DTO de vente.
 * Vérifie @MaxLength (titre 200, description 10 000), le caractère facultatif
 * (champs absents = valides) et le typage string. `forbidNonWhitelisted` est
 * assuré par le ValidationPipe global (whitelist) — ici on valide les bornes.
 */
import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { CreateSaleDto, UpdateSaleDto } from './update-sale.dto';

const errorsFor = (cls: any, obj: any) =>
  validateSync(plainToInstance(cls, obj), { whitelist: true, forbidNonWhitelisted: true });

describe('PHASE 8B-2 — DTO ventes multilingue', () => {
  it('CreateSaleDto : titre + variantes valides', () => {
    const e = errorsFor(CreateSaleDto, {
      title: 'Vente FR', titleAr: 'عربي', titleEn: 'EN',
      descriptionAr: 'وصف', descriptionEn: 'desc',
    });
    expect(e.length).toBe(0);
  });

  it('CreateSaleDto : champs multilingues ABSENTS = valides (compat ascendante)', () => {
    const e = errorsFor(CreateSaleDto, { title: 'Vente FR' });
    expect(e.length).toBe(0);
  });

  it('UpdateSaleDto : titleAr > 200 caractères → erreur', () => {
    const e = errorsFor(UpdateSaleDto, { titleAr: 'x'.repeat(201) });
    expect(e.some((x) => x.property === 'titleAr')).toBe(true);
  });

  it('UpdateSaleDto : titleAr = 200 caractères → valide', () => {
    const e = errorsFor(UpdateSaleDto, { titleAr: 'x'.repeat(200) });
    expect(e.length).toBe(0);
  });

  it('UpdateSaleDto : descriptionEn jusqu’à 10 000 caractères → valide', () => {
    const e = errorsFor(UpdateSaleDto, { descriptionEn: 'x'.repeat(10_000) });
    expect(e.length).toBe(0);
  });

  it('UpdateSaleDto : type non-string refusé', () => {
    const e = errorsFor(UpdateSaleDto, { titleEn: 123 as any });
    expect(e.some((x) => x.property === 'titleEn')).toBe(true);
  });
});
