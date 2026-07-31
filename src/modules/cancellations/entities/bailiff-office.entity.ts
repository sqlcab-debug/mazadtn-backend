import {
  Column,
  CreateDateColumn,
  Entity,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

/**
 * Bureau d'huissier — registre des offices habilités à créer/superviser
 * des ventes judiciaires.
 *
 * Un utilisateur avec role='bailiff' (ou 'huissier') a une foreign key
 * `bailiff_office_id` vers cette table.
 *
 * Une vente créée par un huissier porte également `bailiff_office_id`
 * pour faciliter le contrôle d'autorisation.
 */
@Entity({ name: 'bailiff_offices', schema: 'mazadtn' })
export class BailiffOffice {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'name', type: 'varchar', length: 255 })
  name!: string;

  @Column({ name: 'lawyer_card_number', type: 'varchar', length: 100, nullable: true })
  lawyerCardNumber!: string | null;

  @Column({ name: 'address', type: 'text', nullable: true })
  address!: string | null;

  @Column({ name: 'city', type: 'varchar', length: 255, nullable: true })
  city!: string | null;

  @Column({ name: 'governorate', type: 'varchar', length: 255, nullable: true })
  governorate!: string | null;

  @Column({ name: 'phone', type: 'varchar', length: 50, nullable: true })
  phone!: string | null;

  @Column({ name: 'email', type: 'varchar', length: 255, nullable: true })
  email!: string | null;

  @Column({ name: 'status', type: 'varchar', length: 30, default: 'active' })
  status!: string;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt!: Date;
}
