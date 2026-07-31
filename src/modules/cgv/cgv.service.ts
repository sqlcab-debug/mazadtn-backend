import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { CgvAcceptance } from './entities/cgv-acceptance.entity';
import { SettingsService } from '../settings/settings.service';

@Injectable()
export class CgvService {
  constructor(
    @InjectRepository(CgvAcceptance)
    private repo: Repository<CgvAcceptance>,
    private settings: SettingsService,
  ) {}

  async getCurrentVersion(type: 'buyer' | 'seller'): Promise<string> {
    const key = type === 'buyer' ? 'cgv_buyer_version' : 'cgv_seller_version';
    const s = await this.settings.get(key);
    return s?.value || '1.0';
  }

  async getContent(type: 'buyer' | 'seller'): Promise<string> {
    const key = type === 'buyer' ? 'cgv_buyer_content' : 'cgv_seller_content';
    const s = await this.settings.get(key);
    return s?.value || '';
  }

  async checkAcceptance(userId: string, role: string): Promise<{
    required: boolean;
    type: string;
    currentVersion: string;
    content: string;
  }> {
    const roleL = role.toLowerCase();
    // Admins and supervisors don't need to accept
    if (roleL === 'admin' || roleL === 'supervisor') {
      return { required: false, type: '', currentVersion: '', content: '' };
    }

    const cgvType = roleL.includes('seller') || roleL.includes('vendeur') ? 'seller' : 'buyer';
    const currentVersion = await this.getCurrentVersion(cgvType as 'buyer' | 'seller');
    const content = await this.getContent(cgvType as 'buyer' | 'seller');

    const existing = await this.repo.findOne({
      where: { userId, cgvType },
    });

    const required = !existing || existing.acceptedVersion !== currentVersion;
    return { required, type: cgvType, currentVersion, content };
  }

  async recordAcceptance(userId: string, cgvType: string, ip: string): Promise<void> {
    const type = cgvType as 'buyer' | 'seller';
    const currentVersion = await this.getCurrentVersion(type);

    let existing = await this.repo.findOne({ where: { userId, cgvType } });
    if (!existing) {
      existing = this.repo.create({ userId, cgvType, acceptedVersion: currentVersion, ipAddress: ip });
    } else {
      existing.acceptedVersion = currentVersion;
      existing.acceptedAt = new Date();
      existing.ipAddress = ip;
    }
    await this.repo.save(existing);
  }

  async getUserAcceptances(userIds: string[]): Promise<Map<string, CgvAcceptance[]>> {
    if (!userIds.length) return new Map();
    const rows = await this.repo
      .createQueryBuilder('a')
      .where('a.user_id IN (:...userIds)', { userIds })
      .getMany();
    const map = new Map<string, CgvAcceptance[]>();
    rows.forEach(r => {
      if (!map.has(r.userId)) map.set(r.userId, []);
      map.get(r.userId)!.push(r);
    });
    return map;
  }
}
