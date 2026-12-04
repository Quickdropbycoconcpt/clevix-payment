import {
  Column,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { BillCategory, FeeType } from 'src/shared/enum';
import { Billers } from 'src/modules/Api/bills-payment/entity/billers.entity';

@Entity('platform_fee_configuration')
@Index('IDX_platform_fee_bills_biller', ['provider', 'feeSource', 'billerId'], {
  unique: true,
  where: '"billerId" IS NOT NULL',
})
@Index(
  'IDX_platform_fee_bills_category',
  ['provider', 'feeSource', 'billCategory'],
  { unique: true, where: '"billerId" IS NULL AND "billCategory" IS NOT NULL' },
)
export class PlatformFeeConfiguration {
  @PrimaryGeneratedColumn('uuid')
  platformFeeId: string;

  @Column({ type: 'varchar' })
  provider: string;

  @Column({ type: 'decimal', default: 0 })
  providerPercentageFee: number;

  @Column({ type: 'decimal', default: 0 })
  providerPercentageFeeCap: number;

  @Column({ type: 'int', default: 0 })
  providerflatFee: number;

  @Column({ type: 'boolean', default: false })
  useFlatFee: boolean;

  @Column({ type: 'varchar' })
  feeSource: string;

  @Column({ type: 'uuid', nullable: true })
  billerId: string | null;

  @ManyToOne(() => Billers, { nullable: true, onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'billerId',
    referencedColumnName: 'billerId',
    foreignKeyConstraintName: 'FK_platform_fee_configuration_biller',
  })
  biller: Billers | null;

  @Column({ type: 'enum', enum: BillCategory, nullable: true })
  billCategory: BillCategory | null;

  @Column({ type: 'enum', enum: FeeType, default: FeeType.FEE })
  providerFeeType: FeeType;
}
