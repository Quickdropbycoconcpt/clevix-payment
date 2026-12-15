import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { InjectRepository } from '@nestjs/typeorm';
import { randomUUID } from 'node:crypto';
import { In, Repository } from 'typeorm';
import { RedisConfig } from 'src/infrastructure/redis/redis.config';
import { TransferAdapterFactory } from 'src/modules/Api/transfers/adapters/transfer.adapter.factory';
import { StaticWalletAccounts } from 'src/modules/Api/collection/virtual-accounts/entity/wallet_account.entity';
import { RequestEnvironment, TransactionStatus } from 'src/shared/enum';
import { toIntegerAmountBigInt } from 'src/shared/utils';
import {
  CorporateAccountSweep,
  StaticAccountSweep,
  SweepDirection,
  SweepType,
} from '../interface/sweep-transfer.interface';
import { InternalCoporateAccount } from '../entity/internal-accounts.entity';
import { TransferStatusResult } from 'src/modules/Api/transfers/types/transfer-provider';
import { NOT_FOUND_FAIL_AFTER_MS } from 'src/modules/Api/transfers/types/transfer-status-check';
import { SweepPaymentTransactions } from '../entity/sweep-transactions.entity';
import { serviceConfigurationError } from 'src/shared/utils';

type ExecuteSweepInput = {
  provider: string;
  environment: string;
  businessId: string | null;
  staticAccountId: string | null;
  direction: SweepDirection;
  type: SweepType;
  amount: string;
  reference: string;
  fromAccount: string;
  toAccount: string;
  toBankCode: string;
};

const STATIC_SWEEP_LOCK_KEY = 'lock:sweeps:static-balances';
const STATIC_SWEEP_LOCK_TTL_MS = 30 * 60_000;
const STATIC_SWEEP_CONCURRENCY = 5;
const STATIC_SWEEP_FULL_BALANCE_MAX_KOBO = 100_000n;
const STATIC_SWEEP_PARTIAL_BALANCE_MIN_KOBO = 1_000_000n;
const STATIC_SWEEP_PARTIAL_AMOUNT_KOBO = 900_000n;
const MONNIFY_SWEEP_ACCOUNT_NUMBER = '8223434621';
const MONNIFY_SWEEP_BANK_CODE = '090405';
const VFD_TO_MONNIFY_RESERVE_KOBO = 5_000_000n;
const VFD_TO_MONNIFY_MIN_SWEEP_KOBO = 5_000_000n;
const VFD_TO_MONNIFY_LOCK_KEY = 'lock:sweeps:vfd-to-monnify';
const VFD_TO_MONNIFY_LOCK_TTL_MS = 5 * 60_000;

@Injectable()
export class InternalPaymentSweepService {
  private readonly logger = new Logger(InternalPaymentSweepService.name);
  private readonly redis = new RedisConfig();

  constructor(
    private readonly transferAdapterFactory: TransferAdapterFactory,
    @InjectRepository(StaticWalletAccounts)
    private readonly staticAccountRepo: Repository<StaticWalletAccounts>,
    @InjectRepository(InternalCoporateAccount)
    private readonly internalAccountRepo: Repository<InternalCoporateAccount>,
    @InjectRepository(SweepPaymentTransactions)
    private readonly sweepTransactionRepo: Repository<SweepPaymentTransactions>,
  ) {}
  private readonly mainCorporateAccount = '1047723548';
  async sweepCorporateToStatic(input: StaticAccountSweep) {
    const staticAccount = await this.getStaticAccount(
      input.staticAccountNumber,
    );
    const corporateAccount = await this.getCorporateAccount(
      staticAccount.provider,
    );

    return this.executeSweep({
      provider: staticAccount.provider,
      environment: staticAccount.environment,
      staticAccountId: staticAccount.walletAccountId,
      businessId: staticAccount.businessId,
      direction: SweepDirection.CORPORATE_TO_STATIC,
      type: input.type,
      amount: input.amount,
      reference: input.reference,
      fromAccount: corporateAccount.accountNumber,
      toAccount: staticAccount.accountNumber,
      toBankCode: corporateAccount.bankCode,
    });
  }

  async sweepStaticToCorporate(input: StaticAccountSweep) {
    const staticAccount = await this.getStaticAccount(
      input.staticAccountNumber,
    );
    const corporateAccount = await this.getCorporateAccount(
      staticAccount.provider,
    );

    return this.executeSweep({
      provider: staticAccount.provider,
      environment: staticAccount.environment,
      staticAccountId: staticAccount.walletAccountId,
      businessId: staticAccount.businessId,
      direction: SweepDirection.STATIC_TO_CORPORATE,
      type: input.type,
      amount: input.amount,
      reference: input.reference,
      fromAccount: staticAccount.accountNumber,
      toAccount: corporateAccount.accountNumber,
      toBankCode: corporateAccount.bankCode,
    });
  }

  async sweepSubCorporateToCorporate(input: CorporateAccountSweep) {
    return this.executeSweep({
      provider: 'vfd',
      environment: input.environment,
      businessId: null,
      staticAccountId: null,
      direction: SweepDirection.CORPORATE_TO_CORPORATE,
      type: input.type,
      amount: input.amount,
      reference: input.reference,
      fromAccount: input.subAccountNumber,
      toAccount: this.mainCorporateAccount,
      toBankCode: '999999',
    });
  }

  @Cron(CronExpression.EVERY_10_MINUTES)
  async sweepFromVfdToMonnifyCron() {
    try {
      await this.redis.withLock(
        VFD_TO_MONNIFY_LOCK_KEY,
        VFD_TO_MONNIFY_LOCK_TTL_MS,
        () => this.sweepFromVfdToMonnify(),
      );
    } catch (error) {
      this.logger.error(
        'Failed to sweep VFD to Monnify',
        error instanceof Error ? error.stack : String(error),
      );
    }
  }

  async sweepFromVfdToMonnify() {
    const vfdAccount = await this.getCorporateAccount('vfd');
    this.logger.log(`from vfd ${vfdAccount.accountNumber}`);

    const inFlightSweep = await this.sweepTransactionRepo.findOne({
      where: {
        fromAccount: vfdAccount.accountNumber,
        status: In([TransactionStatus.INITIATED, TransactionStatus.PROCESSING]),
      },
    });

    if (inFlightSweep) {
      this.logger.log(
        `Skipping VFD to Monnify sweep: reference=${inFlightSweep.reference} still in flight`,
      );
      return null;
    }

    const { balance } = await this.transferAdapterFactory
      .getTransferdapter(vfdAccount.provider)
      .accountBalanceEnquiry({
        environment: RequestEnvironment.LIVE,
        accountNumber: vfdAccount.accountNumber,
      });
    const amount = BigInt(balance) - VFD_TO_MONNIFY_RESERVE_KOBO;

    if (amount < VFD_TO_MONNIFY_MIN_SWEEP_KOBO) {
      this.logger.log(
        `Skipping VFD to Monnify sweep: balance=${balance} is below threshold`,
      );
      return null;
    }

    return this.executeSweep({
      provider: vfdAccount.provider,
      environment: RequestEnvironment.LIVE,
      businessId: null,
      staticAccountId: null,
      direction: SweepDirection.CORPORATE_TO_CORPORATE,
      type: SweepType.DEPOSIT,
      amount: amount.toString(),
      reference: `MONNIFY-${randomUUID()}`,
      fromAccount: vfdAccount.accountNumber,
      toAccount: MONNIFY_SWEEP_ACCOUNT_NUMBER,
      toBankCode: MONNIFY_SWEEP_BANK_CODE,
    });
  }

  @Cron(CronExpression.EVERY_10_MINUTES)
  async sweepStaticBalances() {
    try {
      await this.redis.withLock(
        STATIC_SWEEP_LOCK_KEY,
        STATIC_SWEEP_LOCK_TTL_MS,
        async () => {
          const queue = await this.staticAccountRepo.find({
            where: { provider: 'vfd', environment: RequestEnvironment.LIVE },
          });

          const worker = async (): Promise<void> => {
            const account = queue.shift();

            if (!account) {
              return;
            }

            await this.sweepStaticBalance(account);

            return worker();
          };

          await Promise.all(
            Array.from({ length: STATIC_SWEEP_CONCURRENCY }, () => worker()),
          );
        },
      );
    } catch (error) {
      this.logger.error(
        'Failed to sweep static account balances',
        error instanceof Error ? error.stack : String(error),
      );
    }
  }

  private async sweepStaticBalance(account: StaticWalletAccounts) {
    try {
      const { balance } = await this.transferAdapterFactory
        .getTransferdapter(account.provider)
        .accountBalanceEnquiry({
          environment: account.environment,
          accountNumber: account.accountNumber,
        });

      const amount = this.staticSweepAmount(BigInt(balance));

      if (amount <= 0n) {
        return;
      }

      const inFlightSweep = await this.sweepTransactionRepo.findOne({
        where: {
          fromAccount: account.accountNumber,
          status: In([
            TransactionStatus.INITIATED,
            TransactionStatus.PROCESSING,
          ]),
        },
      });

      if (inFlightSweep) {
        this.logger.log(
          `Skipping static sweep account=${account.accountNumber}: reference=${inFlightSweep.reference} still in flight`,
        );
        return;
      }

      await this.sweepStaticToCorporate({
        type: SweepType.DEPOSIT,
        staticAccountNumber: account.accountNumber,
        amount: amount.toString(),
        reference: `STATIC-${randomUUID()}`,
      });
    } catch (error) {
      this.logger.error(
        `Static sweep failed account=${account.accountNumber}: ${
          error instanceof Error ? error.message : JSON.stringify(error)
        }`,
      );
    }
  }

  private staticSweepAmount(balance: bigint): bigint {
    if (balance <= STATIC_SWEEP_FULL_BALANCE_MAX_KOBO) {
      return balance;
    }

    if (balance >= STATIC_SWEEP_PARTIAL_BALANCE_MIN_KOBO) {
      return STATIC_SWEEP_PARTIAL_AMOUNT_KOBO;
    }

    return 0n;
  }

  @Cron('*/3 * * * *')
  async confirmSweepTransactionStatus() {
    try {
      const processingSweeps = await this.sweepTransactionRepo.find({
        where: { status: TransactionStatus.PROCESSING },
        order: { createdAt: 'ASC' },
        take: 200,
      });

      if (processingSweeps.length === 0) {
        return;
      }

      await Promise.allSettled(
        processingSweeps.map(async (sweep) => {
          const adapter = this.transferAdapterFactory.getTransferdapter(
            sweep.provider,
          );
          const result = await adapter.transactionStatusQuery({
            environment: sweep.environment,
            reference: sweep.reference,
          });

          const notFoundTooLong =
            result.status === TransferStatusResult.NOT_FOUND &&
            Date.now() - new Date(sweep.createdAt).getTime() >=
              NOT_FOUND_FAIL_AFTER_MS;

          if (
            result.status !== TransferStatusResult.SUCCESS &&
            result.status !== TransferStatusResult.FAILED &&
            !notFoundTooLong
          ) {
            return;
          }

          const status =
            result.status === TransferStatusResult.SUCCESS
              ? TransactionStatus.SUCCESS
              : TransactionStatus.FAILED;
          const settled = await this.sweepTransactionRepo.update(
            {
              sweepTransactionId: sweep.sweepTransactionId,
              status: TransactionStatus.PROCESSING,
            },
            { status },
          );

          if (settled.affected === 1) {
            this.logger.log(
              `Settled sweep reference=${sweep.reference} status=${status} providerStatus=${result.providerStatus}`,
            );
          }
        }),
      );
    } catch (error) {
      this.logger.error(
        'Failed to confirm sweep transaction status',
        error instanceof Error ? error.stack : String(error),
      );
    }
  }

  private async executeSweep(input: ExecuteSweepInput) {
    const { provider, environment, direction, amount } = input;
    const reference = input.reference.trim();

    if (toIntegerAmountBigInt(amount, 'amount') <= 0n) {
      throw new BadRequestException('Amount must be greater than zero');
    }

    const existingSweep = await this.sweepTransactionRepo.findOne({
      where: { reference },
    });

    if (existingSweep) {
      throw new ConflictException('Sweep reference already exists');
    }

    const sweepTransaction = await this.sweepTransactionRepo.save(
      this.sweepTransactionRepo.create({
        businessId: input.businessId,
        staticAccountId: input.staticAccountId,
        environment,
        reference,
        amount,
        type: input.type,
        direction,
        fromAccount: input.fromAccount,
        toAccount: input.toAccount,
        provider,
        status: TransactionStatus.INITIATED,
      }),
    );

    const adapter = this.transferAdapterFactory.getTransferdapter(provider);
    let result: unknown;

    try {
      result = await adapter.processPaypout({
        senderAccount: input.fromAccount,
        accountNumber: input.toAccount,
        accountName: input.toAccount,
        bankCode: input.toBankCode,
        amount,
        narration: `Internal sweep ${input.type}`,
        reference,
        merchantReference: reference,
        currency: 'NGN',
        environment,
        provider,
      });
    } catch (error) {
      await this.markSweepProcessing(sweepTransaction.sweepTransactionId);

      this.logger.error(
        `Sweep submission outcome unknown reference=${reference} direction=${direction}; left PROCESSING for status check`,
        error instanceof Error ? error.stack : String(error),
      );

      return { reference, status: TransactionStatus.PROCESSING };
    }

    if (!adapter.isAcceptedSubmission(result)) {
      await this.markSweepFailed(sweepTransaction.sweepTransactionId);

      this.logger.error(
        `Rejected sweep reference=${reference} direction=${direction} response=${JSON.stringify(result)}`,
      );

      throw new BadRequestException('Unable to initiate sweep');
    }

    await this.markSweepProcessing(sweepTransaction.sweepTransactionId);

    this.logger.log(
      `Initiated sweep reference=${reference} direction=${direction} amount=${amount}`,
    );

    return { reference, status: TransactionStatus.PROCESSING };
  }

  private async markSweepProcessing(sweepTransactionId: string) {
    await this.sweepTransactionRepo.update(
      { sweepTransactionId, status: TransactionStatus.INITIATED },
      { status: TransactionStatus.PROCESSING },
    );
  }

  private async markSweepFailed(sweepTransactionId: string) {
    await this.sweepTransactionRepo.update(
      { sweepTransactionId, status: TransactionStatus.INITIATED },
      { status: TransactionStatus.FAILED },
    );
  }

  private staticAccountContext(staticAccount: StaticWalletAccounts) {
    return {
      provider: staticAccount.provider,
      environment: staticAccount.environment,
      businessId: staticAccount.businessId,
      staticAccountId: staticAccount.walletAccountId,
    };
  }

  private async getStaticAccount(accountNumber: string) {
    const staticAccount = await this.staticAccountRepo.findOne({
      where: { accountNumber: accountNumber?.trim() },
    });

    if (!staticAccount) {
      throw new NotFoundException('Static account not found');
    }

    return staticAccount;
  }

  private async getCorporateAccount(provider: string) {
    const corporateAccount = await this.internalAccountRepo.findOne({
      where: { provider, isDefault: true },
    });

    if (!corporateAccount) {
      throw serviceConfigurationError(
        `No default internal corporate account configured for ${provider}`,
      );
    }

    return corporateAccount;
  }

  private sweepFromMVfdToMonnify() {}
}
