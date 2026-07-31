import { Injectable, NotFoundException, ForbiddenException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Address } from './address.entity';

@Injectable()
export class AddressesService {
  constructor(
    @InjectRepository(Address)
    private readonly repo: Repository<Address>,
  ) {}

  async findByUser(userId: string): Promise<Address[]> {
    return this.repo.find({
      where: { userId } as any,
      order: { isDefault: 'DESC', createdAt: 'ASC' },
    });
  }

  async create(userId: string, data: any): Promise<Address> {
    const addr = this.repo.create({
      userId,
      label: data.label || null,
      firstName: data.first_name || data.firstName || null,
      lastName: data.last_name || data.lastName || null,
      address: String(data.address || '').trim(),
      city: data.city || null,
      postalCode: data.postal_code || data.postalCode || null,
      country: data.country || 'Tunisie',
      phone: data.phone || null,
      isDefault: !!data.is_default || !!data.isDefault,
    });

    if (addr.isDefault) {
      await this.repo.update({ userId } as any, { isDefault: false });
    }

    return this.repo.save(addr);
  }

  async update(userId: string, id: string, data: any): Promise<Address> {
    const addr = await this.repo.findOne({ where: { id, userId } as any });
    if (!addr) throw new NotFoundException('Adresse introuvable');

    if (data.label !== undefined) addr.label = data.label;
    if (data.first_name !== undefined || data.firstName !== undefined)
      addr.firstName = data.first_name ?? data.firstName;
    if (data.last_name !== undefined || data.lastName !== undefined)
      addr.lastName = data.last_name ?? data.lastName;
    if (data.address !== undefined) addr.address = String(data.address).trim();
    if (data.city !== undefined) addr.city = data.city;
    if (data.postal_code !== undefined || data.postalCode !== undefined)
      addr.postalCode = data.postal_code ?? data.postalCode;
    if (data.country !== undefined) addr.country = data.country;
    if (data.phone !== undefined) addr.phone = data.phone;

    return this.repo.save(addr);
  }

  async setDefault(userId: string, id: string): Promise<Address> {
    const addr = await this.repo.findOne({ where: { id, userId } as any });
    if (!addr) throw new NotFoundException('Adresse introuvable');

    await this.repo.update({ userId } as any, { isDefault: false });
    addr.isDefault = true;
    return this.repo.save(addr);
  }

  async remove(userId: string, id: string): Promise<{ success: boolean }> {
    const addr = await this.repo.findOne({ where: { id, userId } as any });
    if (!addr) throw new NotFoundException('Adresse introuvable');
    await this.repo.remove(addr);
    return { success: true };
  }
}
