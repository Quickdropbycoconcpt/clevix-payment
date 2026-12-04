import { NonEnvironmentBaseEntity } from 'src/infrastructure/database/base_entiy';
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

@Entity('merchant_pricing')
@Index('IDX_merchant_pricing_source', ['feeSource'], {
  unique: true,
  where: '"billerId" IS NULL AND "billCategory" IS NULL',
})
@Index('IDX_merchant_pricing_biller', ['feeSource', 'billerId'], {
  unique: true,
  where: '"billerId" IS NOT NULL',
})
@Index('IDX_merchant_pricing_category', ['feeSource', 'billCategory'], {
  unique: true,
  where: '"billerId" IS NULL AND "billCategory" IS NOT NULL',
})
export class MerchantPricing extends NonEnvironmentBaseEntity {
  @PrimaryGeneratedColumn('uuid', {
    primaryKeyConstraintName: 'PK_merchant_pricing',
  })
  merchantPricingId: string;

  @Column({ type: 'varchar' })
  feeSource: string;

  @Column({ type: 'uuid', nullable: true })
  billerId: string | null;

  @ManyToOne(() => Billers, { nullable: true, onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'billerId',
    referencedColumnName: 'billerId',
    foreignKeyConstraintName: 'FK_merchant_pricing_biller',
  })
  biller: Billers | null;

  @Column({ type: 'enum', enum: BillCategory, nullable: true })
  billCategory: BillCategory | null;

  @Column({ type: 'enum', enum: FeeType, default: FeeType.FEE })
  feeType: FeeType;

  @Column({ type: 'boolean', default: false })
  useFlatFee: boolean;

  @Column({ type: 'int', default: 0 })
  flatFee: number;

  @Column({ type: 'decimal', default: 0 })
  percentageFee: number;

  @Column({ type: 'decimal', default: 0 })
  percentageFeeCap: number;
}
