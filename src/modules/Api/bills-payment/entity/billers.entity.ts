import { NonEnvironmentBaseEntity } from 'src/infrastructure/database/base_entiy';
import { BillCategory } from 'src/shared/enum';
import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

@Entity('billers')
@Index('IDX_billers_code', ['code'], { unique: true })
@Index('IDX_billers_category', ['category'])
export class Billers extends NonEnvironmentBaseEntity {
  @PrimaryGeneratedColumn('uuid', { primaryKeyConstraintName: 'PK_billers' })
  billerId: string;

  @Column({ type: 'varchar' })
  code: string;

  @Column({ type: 'varchar' })
  name: string;

  @Column({ type: 'enum', enum: BillCategory })
  category: BillCategory;

  @Column({ type: 'boolean', default: false })
  hasPlans: boolean;

  @Column({ type: 'boolean', default: false })
  requiresValidation: boolean;

  @Column({ type: 'boolean', default: false })
  requiresPhoneNumber: boolean;

  @Column({ type: 'bigint', nullable: true })
  minAmount: string | null;

  @Column({ type: 'bigint', nullable: true })
  maxAmount: string | null;

  @Column({ type: 'boolean', default: true })
  isActive: boolean;
}
