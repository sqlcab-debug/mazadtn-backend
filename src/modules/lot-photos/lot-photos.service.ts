import { Injectable, OnModuleInit } from '@nestjs/common';
import { InjectRepository, InjectDataSource } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { LotPhoto } from './entities/lot-photo.entity';
import { deleteFromS3 } from './s3-uploader';
import * as path from 'path';
import * as fs from 'fs';

/** Règle métier : nombre maximum de photos par lot. Au-delà, la/les plus
 *  ancienne(s) (FIFO par date d'import) sont supprimées automatiquement. */
export const MAX_PHOTOS_PER_LOT = 3;

@Injectable()
export class LotPhotosService implements OnModuleInit {
  private readonly uploadRoot = path.join(process.cwd(), 'uploads', 'seller-lots');

  constructor(
    @InjectRepository(LotPhoto)
    private readonly repo: Repository<LotPhoto>,
    @InjectDataSource()
    private readonly dataSource: DataSource,
  ) {}

  async onModuleInit() {
    // Ensure the table exists (safe to run multiple times)
    await this.dataSource.query(`
      CREATE TABLE IF NOT EXISTS mazadtn.lot_photos (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        lot_id UUID NOT NULL,
        url VARCHAR(600) NOT NULL,
        position INTEGER NOT NULL DEFAULT 0,
        created_at TIMESTAMP DEFAULT now()
      )
    `);
    await this.dataSource.query(`
      CREATE INDEX IF NOT EXISTS idx_lot_photos_lot_id ON mazadtn.lot_photos(lot_id)
    `);
  }

  ensureUploadRoot() {
    if (!fs.existsSync(this.uploadRoot)) {
      fs.mkdirSync(this.uploadRoot, { recursive: true });
    }
    return this.uploadRoot;
  }

  buildPublicUrl(filename: string): string {
    return `/uploads/seller-lots/${filename}`;
  }

  async findOne(photoId: string): Promise<LotPhoto | null> {
    return this.repo.findOne({ where: { id: photoId } as any });
  }

  async findByLot(lotId: string): Promise<LotPhoto[]> {
    return this.repo.find({
      where: { lotId } as any,
      order: { position: 'ASC', createdAt: 'ASC' },
    });
  }

  async addPhoto(lotId: string, url: string): Promise<LotPhoto> {
    // Insère la nouvelle photo.
    const count = await this.repo.count({ where: { lotId } as any });
    const saved = await this.repo.save(this.repo.create({ lotId, url, position: count }));

    // Règle métier : max MAX_PHOTOS_PER_LOT par lot. Au-delà, on supprime la/les
    // plus ANCIENNE(S) (FIFO par date d'import) — la nouvelle remplace donc la plus
    // ancienne. Nettoyage S3 best-effort. Idempotent / sûr en concurrence raisonnable.
    const all = await this.repo.find({
      where: { lotId } as any,
      order: { createdAt: 'ASC', id: 'ASC' },
    });
    if (all.length > MAX_PHOTOS_PER_LOT) {
      const toRemove = all.slice(0, all.length - MAX_PHOTOS_PER_LOT); // les plus anciennes
      for (const p of toRemove) {
        if (p.url) {
          try { await deleteFromS3(p.url); } catch { /* best-effort, non bloquant */ }
        }
        await this.repo.delete(p.id);
      }
    }

    // Renormalise les positions (0..n) des photos restantes, dans l'ordre d'import.
    const remaining = await this.repo.find({
      where: { lotId } as any,
      order: { createdAt: 'ASC', id: 'ASC' },
    });
    for (let i = 0; i < remaining.length; i++) {
      if (remaining[i].position !== i) {
        await this.repo.update(remaining[i].id, { position: i } as any);
      }
    }

    return saved;
  }

  async deletePhoto(photoId: string): Promise<{ success: boolean }> {
    await this.repo.delete(photoId);
    return { success: true };
  }

  async reorder(lotId: string, orderedIds: string[]): Promise<{ success: boolean }> {
    for (let i = 0; i < orderedIds.length; i++) {
      await this.repo.update({ id: orderedIds[i], lotId } as any, { position: i });
    }
    return { success: true };
  }

  async deleteAllForLot(lotId: string): Promise<void> {
    await this.repo.delete({ lotId } as any);
  }
}
