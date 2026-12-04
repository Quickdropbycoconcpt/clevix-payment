import { BaseEntity } from 'src/infrastructure/database/base_entiy';
import {
  WalletTransactionSource,
  WalletTransactionStatus,
  WalletTransactionType,
} from 'src/shared/enum';
import {
  Check,
  Column,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { Wallets } from './wallet.entity';

@Entity('wallet_transactions')
@Index(['walletId', 'createdAt'])
@Index('IDX_wallet_transactions_status_next_check', [
  'status',
  'nextStatusCheckAt',
])
@Index(['businessId', 'environment', 'reference'], { unique: true })
@Check(
  'CHK_wallet_transactions_amount_breakdown',
  '"principalAmount" IS NULL OR "merchantFee" IS NULL OR "amount" = "principalAmount" + "merchantFee"',
)
export class WalletTransactions extends BaseEntity {
  @PrimaryGeneratedColumn('uuid')
  walletTransactionId: string;

  @Column({ type: 'uuid' })
  walletId: string;

  @ManyToOne(() => Wallets)
  @JoinColumn({ name: 'walletId' })
  wallet: Wallets;

  @Column({ type: 'varchar', unique: true })
  reference: string;

  @Column({ type: 'varchar', nullable: true })
  providerReference: string | null;

  @Column({ type: 'varchar', nullable: true })
  provider: string | null;

  @Column({ type: 'enum', enum: WalletTransactionType })
  transactionType: WalletTransactionType;

  @Column({ type: 'bigint' })
  amount: string;

  @Column({ type: 'bigint', nullable: true })
  principalAmount: string | null;

  @Column({ type: 'bigint', nullable: true })
  merchantFee: string | null;

  @Column({ type: 'bigint', nullable: true })
  providerFee: string | null;

  @Column({ type: 'bigint', nullable: true })
  providerCost: string | null;

  @Column({ type: 'bigint' })
  availableBalanceBefore: string;

  @Column({ type: 'bigint' })
  availableBalanceAfter: string;

  @Column({ type: 'varchar' })
  currency: string;

  @Column({ type: 'varchar' })
  narration: string;

  @Column({ type: 'text', nullable: true })
  message: string | null;

  @Column({ type: 'enum', enum: WalletTransactionStatus })
  status: WalletTransactionStatus;

  @Column({ type: 'enum', enum: WalletTransactionSource })
  source: WalletTransactionSource;

  @Column({ type: 'uuid', nullable: true })
  sourceId: string | null;

  @Column({ type: 'varchar', nullable: true, unique: true })
  idempotencyKey: string | null;

  @Column({ type: 'jsonb', nullable: true })
  metadata: Record<string, any> | null;

  @Column({ type: 'timestamp', nullable: true })
  nextStatusCheckAt: Date | null;

  @Column({ type: 'int', default: 0 })
  statusCheckAttempts: number;

  @Column({ type: 'timestamp', nullable: true })
  firstNotFoundAt: Date | null;
}
