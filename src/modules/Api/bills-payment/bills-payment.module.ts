import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { BullModule } from '@nestjs/bullmq';
import { VfdModule } from 'src/infrastructure/payments/providers/vfd/vfd.module';
import { MonnifyModule } from 'src/infrastructure/payments/providers/monnify/monnify.module';
import { JobQueueList } from 'src/shared/enum';
import { WalletModule } from 'src/modules/wallets/wallets.module';
import { FeesModule } from 'src/modules/fees-configuration/fees.module';
import { WalletTransactions } from 'src/modules/wallets/entity/wallet_transactions.entity';
import { ProvidersManagementModule } from '../providers/providers.management.module';
import { BillsAdapterFactory } from './adapters/bills.adapter.factory';
import { Billers } from './entity/billers.entity';
import { ProviderBillers } from './entity/provider-billers.entity';
import { BillPayments } from './entity/bill-payments.entity';
import { BillersService } from './service/billers.service';
import { BillPaymentsService } from './service/bill-payments.service';
import { BillsController } from './controller/bills.controller';
import { BillPaymentQueue } from './job/bill-payment-queue';
import { BillPaymentProcessor } from './job/bill-payment.processor';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      Billers,
      ProviderBillers,
      BillPayments,
      WalletTransactions,
    ]),
    BullModule.registerQueue({ name: JobQueueList.BILLS_PAYMENT_PROCESSOR }),
    VfdModule,
    MonnifyModule,
    ProvidersManagementModule,
    WalletModule,
    FeesModule,
  ],
  controllers: [BillsController],
  providers: [
    BillsAdapterFactory,
    BillersService,
    BillPaymentsService,
    BillPaymentQueue,
    BillPaymentProcessor,
  ],
  exports: [BillsAdapterFactory, BillersService, BillPaymentsService],
})
export class BillsPaymentModule {}
