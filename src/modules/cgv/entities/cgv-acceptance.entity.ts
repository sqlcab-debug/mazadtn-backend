import { Column, Entity, PrimaryGeneratedColumn } from 'typeorm';

@Entity({ name: 'user_cgv_acceptances', schema: 'mazadtn' })
export class CgvAcceptance {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid', name: 'user_id' })
  userId: string;

  @Column({ type: 'varchar', name: 'cgv_type' })
  cgvType: string;

  @Column({ type: 'varchar', name: 'accepted_version' })
  acceptedVersion: string;

  @Column({ type: 'timestamptz', name: 'accepted_at', default: () => 'NOW()' })
  acceptedAt: Date;

  @Column({ type: 'varchar', name: 'ip_address', nullable: true })
  ipAddress?: string;
}
