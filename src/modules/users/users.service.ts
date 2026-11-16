import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Raw, Repository } from 'typeorm';
import { User } from './entities/user.entity';
import * as bcrypt from 'bcrypt';
import { SmsService } from '../sms/sms.service';
import { CrmService } from '../crm/crm.service';
import { normalizeLocale } from '../../common/email-i18n';

@Injectable()
export class UsersService {
  constructor(
    @InjectRepository(User)
    private readonly usersRepository: Repository<User>,
    private readonly smsService: SmsService,
    private readonly crm: CrmService,
    private readonly dataSource: DataSource,
  ) {}

  /**
   * Provisionne une ligne `sellers` pour un utilisateur promu vendeur.
   * Idempotent (WHERE NOT EXISTS) et non bloquant : la promotion réussit
   * même si l'insertion échoue. Sans cette ligne, les routes /seller/lots
   * et /seller/payments renvoient 404 (resolveSellerIdByUserId).
   */
  private async ensureSellerProfile(userId: string): Promise<void> {
    try {
      await this.dataSource.query(
        `INSERT INTO mazadtn.sellers (user_id, created_at, updated_at)
         SELECT $1, NOW(), NOW()
         WHERE NOT EXISTS (SELECT 1 FROM mazadtn.sellers WHERE user_id = $1)`,
        [userId],
      );
    } catch {
      /* non bloquant */
    }
  }

  async findAll(): Promise<User[]> {
    return this.usersRepository.find({
      order: {
        createdAt: 'DESC',
      },
    });
  }

  async findByEmail(email: string): Promise<User | null> {
    return this.usersRepository.findOne({
      where: {
        email: Raw((alias) => `LOWER(${alias}) = LOWER(:email)`, { email }),
      },
    });
  }

  async findById(id: string): Promise<User | null> {
    return this.usersRepository.findOne({
      where: { id } as any,
    });
  }

  async updateLastLogin(id: string): Promise<void> {
    await this.usersRepository.update(id, {
      lastLoginAt: new Date(),
      updatedAt: new Date(),
    } as any);
  }

  async update(
    id: string,
    data: Partial<{
      firstName: string;
      lastName: string;
      phone: string;
      languageCode: string;
      status: string;
      role: string;
      password: string;
      isEmailVerified: boolean;
      isPhoneVerified: boolean;
    }>,
  ): Promise<User> {
    const user = await this.usersRepository.findOne({
      where: { id } as any,
    });

    if (!user) {
      throw new NotFoundException('Utilisateur introuvable');
    }

    if (data.firstName !== undefined) user.firstName = data.firstName ? String(data.firstName).trim() : null as any;
    if (data.lastName !== undefined) user.lastName = data.lastName ? String(data.lastName).trim() : null as any;
    if (data.phone !== undefined) user.phone = data.phone ? String(data.phone).trim() : null as any;
    if (data.languageCode !== undefined) user.languageCode = data.languageCode ? String(data.languageCode).trim() : null as any;
    if (data.status !== undefined) user.status = String(data.status) as any;
    if (data.role !== undefined) user.role = String(data.role) as any;
    if (data.password) user.passwordHash = await bcrypt.hash(data.password, 10);
    if (data.isEmailVerified !== undefined) user.isEmailVerified = !!data.isEmailVerified;
    if (data.isPhoneVerified !== undefined) user.isPhoneVerified = !!data.isPhoneVerified;

    user.updatedAt = new Date();

    const saved = await this.usersRepository.save(user);

    // Promotion vers vendeur → garantir un profil `sellers` (sinon 404 sur /seller/lots|payments).
    if (data.role !== undefined && String(saved.role).toLowerCase() === 'seller') {
      await this.ensureSellerProfile(saved.id);
    }

    return saved;
  }

  async remove(id: string): Promise<{ success: true; id: string }> {
    const user = await this.usersRepository.findOne({
      where: { id } as any,
    });

    if (!user) {
      throw new NotFoundException('Utilisateur introuvable');
    }

    await this.usersRepository.remove(user);

    return {
      success: true,
      id,
    };
  }
  async create(data: {
    email: string;
    password: string;
    firstName?: string;
    lastName?: string;
    role?: string;
    status?: string;
  }): Promise<User> {
    const existing = await this.findByEmail(data.email);
    if (existing) {
      throw new BadRequestException('Un compte existe déjà avec cette adresse e-mail');
    }

    const passwordHash = await bcrypt.hash(data.password, 10);
    const user = this.usersRepository.create({
      email: data.email,
      passwordHash,
      firstName: data.firstName || null,
      lastName: data.lastName || null,
      fullName: [data.firstName, data.lastName].filter(Boolean).join(' ') || null,
      role: (data.role || 'buyer') as any,
      status: (data.status || 'active') as any,
      isEmailVerified: false,
      isPhoneVerified: false,
    } as any);

    const saved = await this.usersRepository.save(user as any);
    // CRM — auto-enrôlement (non bloquant : n'altère jamais la création).
    await this.crm.autoEnroll((saved as any).id);
    return saved;
  }

  async updateProfile(
    id: string,
    data: {
      firstName?: string;
      lastName?: string;
      phone?: string;
      civility?: string;
      phoneMobile?: string;
      phoneLandline?: string;
      postalAddress?: string;
      postalCode?: string;
      city?: string;
      country?: string;
      password?: string;
      currentPassword?: string;
      languageCode?: string | null;
    },
  ): Promise<User> {
    const user = await this.usersRepository.findOne({ where: { id } as any });
    if (!user) throw new NotFoundException('Utilisateur introuvable');

    if (data.firstName !== undefined) user.firstName = data.firstName?.trim() || null as any;
    if (data.lastName !== undefined) user.lastName = data.lastName?.trim() || null as any;
    if (data.civility !== undefined) (user as any).civility = data.civility || null;
    if (data.phoneMobile !== undefined) {
      (user as any).phoneMobile = data.phoneMobile?.trim() || null;
      user.phone = data.phoneMobile?.trim() || null as any; // keep phone in sync
    }
    if (data.phone !== undefined) user.phone = data.phone?.trim() || null as any;
    if (data.phoneLandline !== undefined) (user as any).phoneLandline = data.phoneLandline?.trim() || null;
    if (data.postalAddress !== undefined) (user as any).postalAddress = data.postalAddress?.trim() || null;
    if (data.postalCode !== undefined) (user as any).postalCode = data.postalCode?.trim() || null;
    if (data.city !== undefined) (user as any).city = data.city?.trim() || null;
    if (data.country !== undefined) (user as any).country = data.country?.trim() || null;
    // PHASE 7 — préférence linguistique (fr/ar/en). Vide → null (aucune préférence).
    if (data.languageCode !== undefined) {
      const lc = (data.languageCode ?? '').toString().trim();
      (user as any).languageCode = lc ? normalizeLocale(lc) : null;
    }

    if (data.password) {
      // F-AUTH-PWD (audit sécurité 2026-11-16) : un porteur de JWT valide ne peut
      // pas changer le mot de passe sans prouver le mot de passe ACTUEL (empêche la
      // prise de contrôle via token volé / session non révoquée). Les comptes sans
      // mot de passe (OAuth) peuvent en définir un initial (rien à comparer).
      if (user.passwordHash) {
        const ok =
          !!data.currentPassword &&
          (await bcrypt.compare(data.currentPassword, user.passwordHash));
        if (!ok) {
          throw new BadRequestException(
            'Mot de passe actuel incorrect ou manquant.',
          );
        }
      }
      user.passwordHash = await bcrypt.hash(data.password, 10);
    }

    user.updatedAt = new Date();
    return this.usersRepository.save(user as any);
  }

  /** Génère un code OTP à 6 chiffres et l'envoie par SMS */
  async requestPhoneVerification(userId: string): Promise<{ success: boolean; error?: string }> {
    const user = await this.usersRepository.findOne({ where: { id: userId } as any });
    if (!user) throw new NotFoundException('Utilisateur introuvable');

    const phone = (user as any).phoneMobile || user.phone;
    if (!phone) {
      throw new BadRequestException('Aucun numéro de téléphone mobile enregistré sur votre profil');
    }

    if (user.isPhoneVerified) {
      throw new BadRequestException('Votre numéro de téléphone est déjà vérifié');
    }

    // Génère un code à 6 chiffres
    const code = String(Math.floor(100000 + Math.random() * 900000));
    const expires = new Date(Date.now() + 10 * 60 * 1000); // 10 minutes

    // Stocke le code et l'expiration
    (user as any).phoneVerificationCode = code;
    (user as any).phoneVerificationExpires = expires;
    user.updatedAt = new Date();
    await this.usersRepository.save(user as any);

    // Envoie le SMS
    const message = `Votre code de vérification MazadTN est : ${code}. Valable 10 minutes.`;
    return this.smsService.send(phone, message);
  }

  /** Vérifie le code OTP saisi par l'utilisateur */
  async verifyPhoneCode(userId: string, code: string): Promise<{ success: boolean; error?: string }> {
    const user = await this.usersRepository.findOne({ where: { id: userId } as any });
    if (!user) throw new NotFoundException('Utilisateur introuvable');

    const storedCode = (user as any).phoneVerificationCode;
    const expires    = (user as any).phoneVerificationExpires;

    if (!storedCode || !expires) {
      throw new BadRequestException('Aucun code de vérification en attente. Veuillez en demander un nouveau.');
    }

    if (new Date() > new Date(expires)) {
      // Nettoie le code expiré
      (user as any).phoneVerificationCode = null;
      (user as any).phoneVerificationExpires = null;
      await this.usersRepository.save(user as any);
      throw new BadRequestException('Code expiré. Veuillez en demander un nouveau.');
    }

    if (String(code).trim() !== String(storedCode).trim()) {
      throw new BadRequestException('Code incorrect. Vérifiez le SMS reçu et réessayez.');
    }

    // Code valide — marque le téléphone comme vérifié et nettoie le code
    user.isPhoneVerified = true;
    (user as any).phoneVerificationCode = null;
    (user as any).phoneVerificationExpires = null;
    user.updatedAt = new Date();
    await this.usersRepository.save(user as any);

    return { success: true };
  }

  async findSellers(): Promise<any[]> {
    const users = await this.usersRepository.find({
      order: { createdAt: 'DESC' } as any,
    });

    return (users || [])
      .filter((u: any) => {
        const role = String(u.role || '').toLowerCase();
        const isActive = u.isActive ?? (String(u.status || '').toLowerCase() !== 'inactive');
        return isActive && (role === 'seller' || role === 'admin' || role === 'supervisor');
      })
      .map((u: any) => ({
        id: u.id,
        email: u.email,
        firstName: u.firstName ?? u.first_name ?? null,
        lastName: u.lastName ?? u.last_name ?? null,
        fullName:
          [u.firstName ?? u.first_name, u.lastName ?? u.last_name]
            .filter(Boolean)
            .join(' ')
            .trim() || u.email,
        role: u.role,
        status: u.status ?? null,
      }));
  }

}