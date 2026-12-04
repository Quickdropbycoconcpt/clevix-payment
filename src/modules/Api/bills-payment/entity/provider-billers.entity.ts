import { NonEnvironmentBaseEntity } from 'src/infrastructure/database/base_entiy';
import {
  Column,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { Billers } from './billers.entity';

@Entity('provider_billers')
@Index(
  'IDX_provider_billers_provider_code',
  ['provider', 'environment', 'providerCode'],
  { unique: true, where: '"providerItemCode" IS NULL' },
)
@Index(
  'IDX_provider_billers_provider_code_item',
  ['provider', 'environment', 'providerCode', 'providerItemCode'],
  { unique: true, where: '"providerItemCode" IS NOT NULL' },
)
@Index(
  'IDX_provider_billers_provider_biller',
  ['provider', 'environment', 'billerId'],
  { unique: true, where: '"billerId" IS NOT NULL' },
)
export class ProviderBillers extends NonEnvironmentBaseEntity {
  @PrimaryGeneratedColumn('uuid', {
    primaryKeyConstraintName: 'PK_provider_billers',
  })
  providerBillerId: string;

  @Column({ type: 'uuid', nullable: true })
  billerId: string | null;

  @ManyToOne(() => Billers, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({
    name: 'billerId',
    referencedColumnName: 'billerId',
    foreignKeyConstraintName: 'FK_provider_billers_biller',
  })
  biller: Billers | null;

  @Column({ type: 'varchar' })
  provider: string;

  @Column({ type: 'varchar' })
  environment: string;

  @Column({ type: 'varchar' })
  providerCode: string;

  @Column({ type: 'varchar', nullable: true })
  providerItemCode: string | null;

  @Column({ type: 'varchar' })
  name: string;

  @Column({ type: 'varchar', nullable: true })
  providerCategory: string | null;

  @Column({ type: 'jsonb', default: () => "'{}'" })
  attributes: Record<string, string>;

  @Column({ type: 'bigint', nullable: true })
  convenienceFee: string | null;

  @Column({ type: 'boolean', default: true })
  isActive: boolean;
}
