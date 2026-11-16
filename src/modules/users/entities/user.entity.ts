import { Column, Entity } from 'typeorm';
import { AppBaseEntity } from '../../../common/entities/base.entity';

@Entity({ name: 'users', schema: 'mazadtn' })
export class User extends AppBaseEntity {
  @Column({ type: 'varchar' })
  email: string;

  @Column({ type: 'text', name: 'password_hash' })
  passwordHash: string;

  @Column({ type: 'varchar', name: 'first_name', nullable: true })
  firstName?: string | null;

  @Column({ type: 'varchar', name: 'last_name', nullable: true })
  lastName?: string | null;

  @Column({ type: 'boolean', name: 'is_email_verified', default: false })
  isEmailVerified: boolean;

  @Column({ type: 'boolean', name: 'is_phone_verified', default: false })
  isPhoneVerified: boolean;

  @Column({ type: 'varchar', nullable: true })
  phone?: string | null;

  @Column({ type: 'varchar', name: 'language_code', nullable: true })
  languageCode?: string | null;

  @Column({ type: 'timestamp without time zone', name: 'last_login_at', nullable: true })
  lastLoginAt?: Date | null;

  // Dernière activité (heartbeat / PresenceInterceptor). Colonne TIMESTAMPTZ créée
  // par migration ; alimente le KPI « En ligne » et l'affichage « Dernière activité ».
  @Column({ type: 'timestamp with time zone', name: 'last_seen_at', nullable: true })
  lastSeenAt?: Date | null;

  @Column({ type: 'varchar', default: 'buyer' })
  role: string;

  @Column({ type: 'varchar', default: 'active' })
  status: string;

  // Provenance du compte (ex. 'facebook_lead' pour un lead importé). NULL = inscription classique.
  @Column({ type: 'varchar', length: 40, name: 'acquisition_source', nullable: true })
  acquisitionSource?: string | null;

  // Extended profile fields
  @Column({ type: 'varchar', length: 20, nullable: true })
  civility?: string | null;

  @Column({ type: 'varchar', length: 30, name: 'phone_mobile', nullable: true })
  phoneMobile?: string | null;

  @Column({ type: 'varchar', length: 30, name: 'phone_landline', nullable: true })
  phoneLandline?: string | null;

  @Column({ type: 'text', name: 'postal_address', nullable: true })
  postalAddress?: string | null;

  @Column({ type: 'varchar', length: 20, name: 'postal_code', nullable: true })
  postalCode?: string | null;

  @Column({ type: 'varchar', length: 120, nullable: true })
  city?: string | null;

  @Column({ type: 'varchar', length: 120, nullable: true })
  country?: string | null;

  @Column({ type: 'varchar', length: 255, name: 'email_verification_token', nullable: true })
  emailVerificationToken?: string | null;

  @Column({ type: 'timestamp without time zone', name: 'email_verification_expires', nullable: true })
  emailVerificationExpires?: Date | null;

  @Column({ type: 'varchar', length: 255, name: 'password_reset_token', nullable: true })
  passwordResetToken?: string | null;

  @Column({ type: 'timestamp without time zone', name: 'password_reset_expires', nullable: true })
  passwordResetExpires?: Date | null;

  @Column({ type: 'varchar', length: 10, name: 'phone_verification_code', nullable: true })
  phoneVerificationCode?: string | null;

  @Column({ type: 'timestamp without time zone', name: 'phone_verification_expires', nullable: true })
  phoneVerificationExpires?: Date | null;
}