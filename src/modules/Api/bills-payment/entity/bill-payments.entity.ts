import { BaseEntity } from 'src/infrastructure/database/base_entiy';
import { WalletTransactions } from 'src/modules/wallets/entity/wallet_transactions.entity';
import {
  Column,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  OneToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { Billers } from './billers.entity';
import { ProviderBillers } from './provider-billers.entity';

@Entity('bill_payments')
@Index(
  'IDX_bill_payments_merchant_reference',
  ['businessId', 'environment', 'merchantReference'],
  { unique: true },
)
@Index('IDX_bill_payments_reference', ['reference'], { unique: true })
@Index('IDX_bill_payments_wallet_transaction', ['walletTransactionId'], {
  unique: true,
})
export class BillPayments extends BaseEntity {
  @PrimaryGeneratedColumn('uuid', {
    primaryKeyConstraintName: 'PK_bill_payments',
  })
  billPaymentId: string;

  @Column({ type: 'uuid' })
  walletTransactionId: string;

  @OneToOne(() => WalletTransactions)
  @JoinColumn({
    name: 'walletTransactionId',
    referencedColumnName: 'walletTransactionId',
    foreignKeyConstraintName: 'FK_bill_payments_wallet_transaction',
  })
  walletTransaction: WalletTransactions;

  @Column({ type: 'varchar' })
  merchantReference: string;

  @Column({ type: 'varchar' })
  reference: string;

  @Column({ type: 'uuid' })
  billerId: string;

  @ManyToOne(() => Billers)
  @JoinColumn({
    name: 'billerId',
    referencedColumnName: 'billerId',
    foreignKeyConstraintName: 'FK_bill_payments_biller',
  })
  biller: Billers;

  @Column({ type: 'uuid' })
  providerBillerId: string;

  @ManyToOne(() => ProviderBillers)
  @JoinColumn({
    name: 'providerBillerId',
    referencedColumnName: 'providerBillerId',
    foreignKeyConstraintName: 'FK_bill_payments_provider_biller',
  })
  providerBiller: ProviderBillers;

  @Column({ type: 'varchar' })
  provider: string;

  @Column({ type: 'varchar' })
  itemCode: string;

  @Column({ type: 'varchar' })
  customerId: string;

  @Column({ type: 'varchar', nullable: true })
  phoneNumber: string | null;

  @Column({ type: 'varchar', nullable: true })
  customerName: string | null;

  @Column({ type: 'text', nullable: true })
  token: string | null;

  @Column({ type: 'jsonb', nullable: true })
  submissionResponse: Record<string, unknown> | null;

  @Column({ type: 'jsonb', nullable: true })
  statusResponse: Record<string, unknown> | null;

  @Column({ type: 'varchar', nullable: true })
  providerStatus: string | null;
}
