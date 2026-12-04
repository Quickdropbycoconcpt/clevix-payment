import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { InjectRepository } from '@nestjs/typeorm';
import { IsNull, LessThanOrEqual, QueryFailedError, Repository } from 'typeorm';
import { RedisConfig } from 'src/infrastructure/redis/redis.config';
import { getBusinessScope, RequestScope } from 'src/shared/business-scope';
import {
  WalletTransactionSource,
  WalletTransactionStatus,
} from 'src/shared/enum';
import { WalletService } from 'src/modules/wallets/service/wallets.service';
import { WalletTransactions } from 'src/modules/wallets/entity/wallet_transactions.entity';
import { FeeConfigurationService } from 'src/modules/fees-configuration/service/fees_revenue.service';
import {
  nextStatusCheckAt,
  NOT_FOUND_FAIL_AFTER_MS,
  PROVIDER_FAILURE_MESSAGE_PREFIX,
  STATUS_CHECK_BATCH_SIZE,
  STUCK_PENDING_AFTER_MS,
} from 'src/modules/Api/transfers/types/transfer-status-check';
import { BillsAdapterFactory } from '../adapters/bills.adapter.factory';
import { BillPayments } from '../entity/bill-payments.entity';
import { BillPaymentQueue } from '../job/bill-payment-queue';
import { PayBillDto } from '../dto/bills.dto';
import {
  BILL_NOT_FOUND_AFTER_SUBMISSION_MESSAGE,
  BILL_NOT_FOUND_BEFORE_SUBMISSION_MESSAGE,
  BillPaymentStatus,
  BillPaymentStatusResult,
} from '../types/bills-provider';
import { BillersService, ResolvedBiller } from './billers.service';

const PROCESSING_LOCK_KEY = 'lock:bills:tsq:processing';
const PROCESSING_LOCK_TTL_MS = 60_000;
const PENDING_LOCK_KEY = 'lock:bills:tsq:pending';
const PENDING_LOCK_TTL_MS = 5 * 60_000;
const UNIQUE_VIOLATION = '23505';

export type BillPaymentView = {
  reference: string;
  status: WalletTransactionStatus;
  code: string;
  success: boolean;
  billerCode: string;
  customerId: string;
  customerName: string | null;
  amount: string;
  charged: string;
  token: string | null;
};

@Injectable()
export class BillPaymentsService {
  private readonly logger = new Logger(BillPaymentsService.name);
  private readonly redis = new RedisConfig();

  constructor(
    private readonly billersService: BillersService,
    private readonly billsAdapterFactory: BillsAdapterFactory,
    private readonly feeConfigService: FeeConfigurationService,
    private readonly walletService: WalletService,
    private readonly billPaymentQueue: BillPaymentQueue,
    @InjectRepository(BillPayments)
    private readonly billPaymentRepo: Repository<BillPayments>,
    @InjectRepository(WalletTransactions)
    private readonly walletTransactionRepo: Repository<WalletTransactions>,
  ) {}

  async pay(dto: PayBillDto, scope: RequestScope): Promise<BillPaymentView> {
    const { businessId, environment } = getBusinessScope(scope);
    const merchantReference = dto.reference.trim();
    const phoneNumber = dto.phoneNumber?.trim() || null;

    const existing = await this.billPaymentRepo.findOne({
      where: { businessId, environment, merchantReference },
    });

    if (existing) {
      throw new BadRequestException('Reference exist');
    }

    const resolved = await this.billersService.resolveBiller(
      dto.billerCode,
      environment,
    );
    const { biller, provider } = resolved;
    const customerId = this.billersService.normalizeCustomerId(
      biller,
      dto.customerId,
    );
    const adapter = this.billsAdapterFactory.getBillsAdapter(provider);
    const itemCode = this.billersService.resolveItemCode(
      resolved,
      dto.planCode,
    );
    const faceAmount = await this.resolveFaceAmount(
      resolved,
      itemCode,
      dto.amount,
    );

    this.assertAmountLimits(resolved, faceAmount);

    const requiresPhoneNumber =
      biller.requiresPhoneNumber ||
      adapter.paymentRequirements(
        this.billersService.providerBillerRef(resolved.providerBiller),
        itemCode,
      ).requiresPhoneNumber;

    if (requiresPhoneNumber && !phoneNumber) {
      throw new BadRequestException('phoneNumber is required for this biller');
    }

    let customerName: string | null = null;

    if (biller.requiresValidation) {
      const validation = await adapter.validateCustomer({
        environment,
        biller: this.billersService.providerBillerRef(resolved.providerBiller),
        itemCode,
        customerId,
      });

      if (!validation.valid) {
        throw new BadRequestException('Customer validation failed');
      }

      customerName = validation.customerName;
    }

    const pricing = await this.feeConfigService.getBillPricing({
      provider,
      businessId,
      billerId: biller.billerId,
      billCategory: biller.category,
      faceAmount: faceAmount.toString(),
    });
    const reference = adapter.generateReference();

    let bill: BillPayments;

    try {
      bill = await this.billPaymentRepo.manager.transaction(async (manager) => {
        const debit = await this.walletService.debitWalletForBill(
          {
            businessId,
            environment,
            currency: 'NGN',
            provider,
            reference,
            merchantReference,
            narration: `${biller.name} ${customerId}`,
            faceAmount: pricing.faceAmount,
            merchantAmount: pricing.merchantAmount,
            providerCost: pricing.providerCost,
          },
          manager,
        );
        const record = manager.getRepository(BillPayments).create({
          businessId,
          environment,
          walletTransactionId: debit.walletTransactionId,
          merchantReference,
          reference,
          billerId: biller.billerId,
          providerBillerId: resolved.providerBiller.providerBillerId,
          provider,
          itemCode,
          customerId,
          phoneNumber,
          customerName,
          token: null,
          providerStatus: null,
          submissionResponse: null,
          statusResponse: null,
        });
        const saved = await manager.getRepository(BillPayments).save(record);
        saved.walletTransaction = debit;
        saved.biller = biller;

        return saved;
      });
    } catch (error) {
      if (
        error instanceof QueryFailedError &&
        (error.driverError as { code?: string })?.code === UNIQUE_VIOLATION
      ) {
        throw new BadRequestException('Reference exist');
      }
      throw error;
    }

    await this.billPaymentQueue.add({
      walletTransactionId: bill.walletTransactionId,
      reference,
    });

    return this.toView(bill);
  }

  async getStatus(
    reference: string,
    scope: RequestScope,
  ): Promise<BillPaymentView> {
    const { businessId, environment } = getBusinessScope(scope);
    const bill = await this.billPaymentRepo.findOne({
      where: { businessId, environment, merchantReference: reference.trim() },
      relations: { walletTransaction: true, biller: true },
    });

    if (!bill) {
      throw new NotFoundException('Transactions not found');
    }

    return this.toView(bill);
  }

  @Cron('*/5 * * * * *')
  async checkProcessingBillsCron() {
    try {
      await this.redis.withLock(
        PROCESSING_LOCK_KEY,
        PROCESSING_LOCK_TTL_MS,
        () => this.checkProcessingBills(),
      );
    } catch (error) {
      this.logger.error(
        'Failed to check processing bill payments',
        error instanceof Error ? error.stack : String(error),
      );
    }
  }

  @Cron(CronExpression.EVERY_MINUTE)
  async checkStuckPendingBillsCron() {
    try {
      await this.redis.withLock(PENDING_LOCK_KEY, PENDING_LOCK_TTL_MS, () =>
        this.checkPendingBills(),
      );
    } catch (error) {
      this.logger.error(
        'Failed to check pending bill payments',
        error instanceof Error ? error.stack : String(error),
      );
    }
  }

  private async checkProcessingBills() {
    const now = new Date();
    const bills = await this.walletTransactionRepo.find({
      where: [
        {
          status: WalletTransactionStatus.PROCESSING,
          source: WalletTransactionSource.BILLS_PAYMENT,
          nextStatusCheckAt: LessThanOrEqual(now),
        },
        {
          status: WalletTransactionStatus.PROCESSING,
          source: WalletTransactionSource.BILLS_PAYMENT,
          nextStatusCheckAt: IsNull(),
        },
      ],
      order: { nextStatusCheckAt: { direction: 'ASC', nulls: 'FIRST' } },
      take: STATUS_CHECK_BATCH_SIZE,
    });

    await Promise.allSettled(
      bills.map((bill) => this.settleProcessingBill(bill)),
    );
  }

  private async checkPendingBills() {
    const now = new Date();
    const stuckBefore = new Date(now.getTime() - STUCK_PENDING_AFTER_MS);
    const bills = await this.walletTransactionRepo.find({
      where: [
        {
          status: WalletTransactionStatus.PENDING,
          source: WalletTransactionSource.BILLS_PAYMENT,
          createdAt: LessThanOrEqual(stuckBefore),
          nextStatusCheckAt: LessThanOrEqual(now),
        },
        {
          status: WalletTransactionStatus.PENDING,
          source: WalletTransactionSource.BILLS_PAYMENT,
          createdAt: LessThanOrEqual(stuckBefore),
          nextStatusCheckAt: IsNull(),
        },
      ],
      order: { createdAt: 'ASC' },
      take: STATUS_CHECK_BATCH_SIZE,
    });

    await Promise.allSettled(
      bills.map((bill) => this.checkStuckPendingBill(bill)),
    );
  }

  private async settleProcessingBill(transaction: WalletTransactions) {
    const result = await this.queryStatus(transaction);

    if (result.status === BillPaymentStatusResult.SUCCESS) {
      const settled = await this.walletTransactionRepo.manager.transaction(
        async (manager) => {
          const updated = await manager
            .getRepository(WalletTransactions)
            .update(
              {
                walletTransactionId: transaction.walletTransactionId,
                status: WalletTransactionStatus.PROCESSING,
              },
              {
                status: WalletTransactionStatus.COMPLETED,
                nextStatusCheckAt: null,
                statusCheckAttempts: transaction.statusCheckAttempts + 1,
              },
            );

          if (updated.affected !== 1) {
            return false;
          }

          await manager.getRepository(BillPayments).update(
            { walletTransactionId: transaction.walletTransactionId },
            {
              token: result.token,
              providerStatus: result.providerStatus ?? null,
              statusResponse: result.providerResponse ?? null,
            },
          );

          return true;
        },
      );

      if (settled) {
        this.logger.log(
          `Settled bill payment reference=${transaction.reference} providerStatus=${result.providerStatus}`,
        );
      }
      return;
    }

    if (result.status === BillPaymentStatusResult.FAILED) {
      await this.saveStatusResponse(transaction, result);
      await this.failAndRefund(
        transaction,
        WalletTransactionStatus.PROCESSING,
        `${PROVIDER_FAILURE_MESSAGE_PREFIX} ${result.providerStatus ?? ''}`.trim(),
      );
      return;
    }

    if (result.status === BillPaymentStatusResult.NOT_FOUND) {
      if (this.notFoundLongEnough(transaction)) {
        const failed = await this.walletTransactionRepo.update(
          {
            walletTransactionId: transaction.walletTransactionId,
            status: WalletTransactionStatus.PROCESSING,
          },
          {
            status: WalletTransactionStatus.FAILED,
            message: BILL_NOT_FOUND_AFTER_SUBMISSION_MESSAGE,
            nextStatusCheckAt: null,
            statusCheckAttempts: transaction.statusCheckAttempts + 1,
          },
        );

        if (failed.affected === 1) {
          await this.saveStatusResponse(transaction, result);
          this.logger.warn(
            `Failed bill payment reference=${transaction.reference}: provider has no record since ${new Date(transaction.firstNotFoundAt).toISOString()}; needs manual review`,
          );
        }
        return;
      }

      await this.scheduleNextCheck(
        transaction,
        WalletTransactionStatus.PROCESSING,
        { firstNotFoundAt: transaction.firstNotFoundAt ?? new Date() },
      );
      return;
    }

    await this.scheduleNextCheck(
      transaction,
      WalletTransactionStatus.PROCESSING,
      result.providerStatus ? { firstNotFoundAt: null } : {},
    );
  }

  private async checkStuckPendingBill(transaction: WalletTransactions) {
    if (await this.billPaymentQueue.isQueued(transaction.reference)) {
      return;
    }

    const result = await this.queryStatus(transaction);

    if (result.status === BillPaymentStatusResult.NOT_FOUND) {
      if (this.notFoundLongEnough(transaction)) {
        await this.failAndRefund(
          transaction,
          WalletTransactionStatus.PENDING,
          BILL_NOT_FOUND_BEFORE_SUBMISSION_MESSAGE,
        );
        return;
      }

      await this.scheduleNextCheck(
        transaction,
        WalletTransactionStatus.PENDING,
        {
          firstNotFoundAt: transaction.firstNotFoundAt ?? new Date(),
        },
      );
      return;
    }

    if (
      result.status === BillPaymentStatusResult.PENDING &&
      !result.providerStatus
    ) {
      await this.scheduleNextCheck(
        transaction,
        WalletTransactionStatus.PENDING,
      );
      return;
    }

    const moved = await this.walletTransactionRepo.update(
      {
        walletTransactionId: transaction.walletTransactionId,
        status: WalletTransactionStatus.PENDING,
      },
      {
        status: WalletTransactionStatus.PROCESSING,
        statusCheckAttempts: 0,
        firstNotFoundAt: null,
        nextStatusCheckAt: new Date(),
      },
    );

    if (moved.affected === 1) {
      this.logger.warn(
        `Stuck pending bill payment reference=${transaction.reference} found at provider; moved to PROCESSING`,
      );
    }
  }

  private async failAndRefund(
    transaction: WalletTransactions,
    expectedStatus: WalletTransactionStatus,
    message: string,
  ) {
    try {
      const refund = await this.walletService.failAndReverseBillPayment(
        transaction.walletTransactionId,
        expectedStatus,
        { message, statusCheckAttempts: transaction.statusCheckAttempts + 1 },
      );

      if (refund) {
        this.logger.warn(
          `Failed and refunded bill payment reference=${transaction.reference} reason="${message}" amount=${refund.amount}`,
        );
      }
    } catch (error) {
      this.logger.error(
        `Failed to refund bill payment reference=${transaction.reference} reason="${message}"; left ${expectedStatus} for retry`,
        error instanceof Error ? error.stack : String(error),
      );
      await this.scheduleNextCheck(transaction, expectedStatus);
    }
  }

  private async saveStatusResponse(
    transaction: WalletTransactions,
    result: BillPaymentStatus,
  ) {
    try {
      await this.billPaymentRepo.update(
        { walletTransactionId: transaction.walletTransactionId },
        {
          providerStatus: result.providerStatus ?? null,
          statusResponse: result.providerResponse ?? null,
        },
      );
    } catch (error) {
      this.logger.error(
        `Failed to save bill status response reference=${transaction.reference}`,
        error instanceof Error ? error.stack : String(error),
      );
    }
  }

  private async queryStatus(transaction: WalletTransactions) {
    return this.billsAdapterFactory
      .getBillsAdapter(transaction.provider)
      .queryPaymentStatus({
        environment: transaction.environment,
        reference: transaction.reference,
      });
  }

  private notFoundLongEnough(transaction: WalletTransactions): boolean {
    return (
      !!transaction.firstNotFoundAt &&
      Date.now() - new Date(transaction.firstNotFoundAt).getTime() >=
        NOT_FOUND_FAIL_AFTER_MS
    );
  }

  private async scheduleNextCheck(
    transaction: WalletTransactions,
    status: WalletTransactionStatus,
    extra: Partial<Pick<WalletTransactions, 'firstNotFoundAt'>> = {},
  ) {
    await this.walletTransactionRepo.update(
      { walletTransactionId: transaction.walletTransactionId, status },
      {
        ...extra,
        statusCheckAttempts: transaction.statusCheckAttempts + 1,
        nextStatusCheckAt: nextStatusCheckAt(
          transaction.statusCheckAttempts + 1,
        ),
      },
    );
  }

  private async resolveFaceAmount(
    resolved: ResolvedBiller,
    itemCode: string,
    amount?: string,
  ): Promise<bigint> {
    const requested = amount ? BigInt(amount) : null;

    if (resolved.biller.hasPlans) {
      const plans = await this.billsAdapterFactory
        .getBillsAdapter(resolved.provider)
        .listItems(
          resolved.environment,
          this.billersService.providerBillerRef(resolved.providerBiller),
        );
      const plan = plans.find((item) => item.code === itemCode);

      if (!plan) {
        throw new BadRequestException('Invalid planCode');
      }

      if (plan.isAmountFixed && plan.amount) {
        const planAmount = BigInt(plan.amount);

        if (requested !== null && requested !== planAmount) {
          throw new BadRequestException(
            `amount must be ${planAmount.toString()} for this plan`,
          );
        }

        return planAmount;
      }
    }

    if (requested === null || requested <= 0n) {
      throw new BadRequestException('amount is required');
    }

    return requested;
  }

  private assertAmountLimits(resolved: ResolvedBiller, amount: bigint) {
    const { minAmount, maxAmount } = resolved.biller;

    if (minAmount && amount < BigInt(minAmount)) {
      throw new BadRequestException(
        `amount must be at least ${minAmount} for this biller`,
      );
    }

    if (maxAmount && amount > BigInt(maxAmount)) {
      throw new BadRequestException(
        `amount must not exceed ${maxAmount} for this biller`,
      );
    }
  }

  private toView(bill: BillPayments): BillPaymentView {
    const status = bill.walletTransaction.status;
    const success = status === WalletTransactionStatus.COMPLETED;

    return {
      reference: bill.merchantReference,
      status,
      code: success ? '00' : '01',
      success,
      billerCode: bill.biller.code,
      customerId: bill.customerId,
      customerName: bill.customerName,
      amount: bill.walletTransaction.principalAmount,
      charged: bill.walletTransaction.amount,
      token: bill.token,
    };
  }
}
