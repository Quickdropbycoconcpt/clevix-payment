import { BaseEntity } from 'src/infrastructure/database/base_entiy';
import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

export enum KycVerificationType {
  BVN = 'BVN',
  NIN = 'NIN',
  BVN_IMAGE_MATCH = 'BVN_IMAGE_MATCH',
  STATIC_ACCOUNT = 'STATIC_ACCOUNT',
}

export enum KycVerificationStatus {
  SUCCESS = 'SUCCESS',
  FAILED = 'FAILED',
  MISMATCH = 'MISMATCH',
}

@Entity('kyc_verifications')
@Index(['businessId', 'createdAt'])
@Index(['bvn'])
@Index(['nin'])
export class KycVerifications extends BaseEntity {
  @PrimaryGeneratedColumn('uuid')
  kycVerificationId: string;

  @Column({ type: 'enum', enum: KycVerificationType })
  type: KycVerificationType;

  @Column({ type: 'enum', enum: KycVerificationStatus })
  status: KycVerificationStatus;

  @Column({ type: 'varchar' })
  provider: string;

  @Column({ type: 'varchar', nullable: true })
  bvn: string | null;

  @Column({ type: 'varchar', nullable: true })
  nin: string | null;

  @Column({ type: 'varchar', nullable: true })
  reference: string | null;

  @Column({ type: 'int', nullable: true })
  providerHttpStatus: number | null;

  @Column({ type: 'varchar', nullable: true })
  providerCode: string | null;

  @Column({ type: 'text', nullable: true })
  providerMessage: string | null;

  @Column({ type: 'jsonb', nullable: true })
  providerResponse: unknown;

  @Column({ type: 'varchar', nullable: true })
  firstName: string | null;

  @Column({ type: 'varchar', nullable: true })
  lastName: string | null;

  @Column({ type: 'varchar', nullable: true })
  middleName: string | null;

  @Column({ type: 'varchar', nullable: true })
  dateOfBirth: string | null;

  @Column({ type: 'varchar', nullable: true })
  phoneNumber: string | null;

  @Column({ type: 'double precision', nullable: true })
  confidence: number | null;
}
