import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Job } from 'bullmq';
import { Repository } from 'typeorm';
import { JobQueueList, WalletTransactionStatus } from 'src/shared/enum';
import { WalletTransactions } from 'src/modules/wallets/entity/wallet_transactions.entity';
import { FIRST_STATUS_CHECK_DELAY_MS } from 'src/modules/Api/transfers/types/transfer-status-check';
import { BillsAdapterFactory } from '../adapters/bills.adapter.factory';
import { BillPayments } from '../entity/bill-payments.entity';
import { BillPaymentJobData } from './bill-payment-queue';

@Processor(JobQueueList.BILLS_PAYMENT_PROCESSOR)
export class BillPaymentProcessor extends WorkerHost {
  private readonly logger = new Logger(BillPaymentProcessor.name);

  constructor(
    private readonly billsAdapterFactory: BillsAdapterFactory,
    @InjectRepository(BillPayments)
    private readonly billPaymentRepo: Repository<BillPayments>,
    @InjectRepository(WalletTransactions)
    private readonly walletTransactionRepo: Repository<WalletTransactions>,
  ) {
    super();
  }

  async process(job: Job<BillPaymentJobData>) {
    const { walletTransactionId, reference } = job.data;
    const bill = await this.billPaymentRepo.findOne({
      where: { walletTransactionId },
      relations: { walletTransaction: true, providerBiller: true },
    });

    if (bill?.walletTransaction?.status !== WalletTransactionStatus.PENDING) {
      this.logger.warn(
        `Skipped bill payment reference=${reference}: status=${bill?.walletTransaction?.status}`,
      );
      return;
    }

    try {
      const adapter = this.billsAdapterFactory.getBillsAdapter(bill.provider);
      const submission = await adapter.submitPayment({
        environment: bill.environment,
        biller: {
          code: bill.providerBiller.providerCode,
          attributes: bill.providerBiller.attributes,
        },
        itemCode: bill.itemCode,
        customerId: bill.customerId,
        amount: bill.walletTransaction.principalAmount,
        reference: bill.reference,
        phoneNumber: bill.phoneNumber,
      });

      this.logger.log(
        `Bill payment submission reference=${reference} provider=${bill.provider} response=${JSON.stringify(submission.providerResponse)}`,
      );

      await this.billPaymentRepo.update(
        { billPaymentId: bill.billPaymentId },
        {
          providerStatus: submission.providerStatus,
          submissionResponse: submission.providerResponse,
        },
      );

      if (!submission.accepted) {
        return;
      }

      await this.walletTransactionRepo.update(
        { walletTransactionId, status: WalletTransactionStatus.PENDING },
        {
          status: WalletTransactionStatus.PROCESSING,
          statusCheckAttempts: 0,
          firstNotFoundAt: null,
          nextStatusCheckAt: new Date(Date.now() + FIRST_STATUS_CHECK_DELAY_MS),
        },
      );
    } catch (error) {
      this.logger.error(
        `Bill payment submission error reference=${reference}; left PENDING for status check: ${
          error instanceof Error ? error.message : JSON.stringify(error)
        }`,
      );
    }
  }
}
