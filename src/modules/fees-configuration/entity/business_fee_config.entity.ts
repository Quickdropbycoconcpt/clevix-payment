import { Billers } from 'src/modules/Api/bills-payment/entity/billers.entity';
import { BillCategory, FeeType } from 'src/shared/enum';
import {
  Column,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';

@Entity('business_fee_configuration')
@Index('IDX_business_fee_source', ['businessId', 'feeSource'], {
  unique: true,
  where: '"billerId" IS NULL AND "billCategory" IS NULL',
})
@Index('IDX_business_fee_biller', ['businessId', 'feeSource', 'billerId'], {
  unique: true,
  where: '"billerId" IS NOT NULL',
})
@Index(
  'IDX_business_fee_category',
  ['businessId', 'feeSource', 'billCategory'],
  {
    unique: true,
    where: '"billerId" IS NULL AND "billCategory" IS NOT NULL',
  },
)
export class BusinessFeeConfiguration {
  @PrimaryGeneratedColumn('uuid')
  businessFeeId: string;

  @Column({ type: 'uuid' })
  businessId: string;

  @Column({ type: 'varchar' })
  feeSource: string;

  @Column({ type: 'uuid', nullable: true })
  billerId: string | null;

  @ManyToOne(() => Billers, { nullable: true, onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'billerId',
    referencedColumnName: 'billerId',
    foreignKeyConstraintName: 'FK_business_fee_configuration_biller',
  })
  biller: Billers | null;

  @Column({ type: 'enum', enum: BillCategory, nullable: true })
  billCategory: BillCategory | null;

  @Column({ type: 'enum', enum: FeeType, default: FeeType.FEE })
  feeType: FeeType;

  @Column({ type: 'decimal', default: 0 })
  businessPercentageFee: number;

  @Column({ type: 'decimal', default: 0 })
  businessPercentageFeeCap: number;

  @Column({ type: 'int', default: 0 })
  businessFeeFlat: number;

  @Column({ type: 'boolean', default: false })
  useFlatFee: boolean;
}
