import { Module } from '@nestjs/common';
import { KycAdapterFactory } from 'src/infrastructure/kyc/adapters/kyc.adapter.factory';
import { DojahKycProvider } from 'src/infrastructure/kyc/providers/dojah/dojah-kyc.adapter';
import { DojahApiClient } from 'src/infrastructure/kyc/providers/dojah/dojah-api-client';
import { FcmbKycProvider } from 'src/infrastructure/kyc/providers/fcmb/fcmb-kyc.adapter';
import { VfdKycProvider } from 'src/infrastructure/kyc/providers/vfd/vfd-kyc.adapter';
import { KycController } from './controller/kyc.controllers';
import { KycService } from './service/kyc.service';
import { VfdClient } from 'src/infrastructure/payments/providers/vfd/vfd.client';
import { ProvidersManagementModule } from '../providers/providers.management.module';
import { KycVerificationLogModule } from './kyc-verification-log.module';

@Module({
  imports: [ProvidersManagementModule, KycVerificationLogModule],
  controllers: [KycController],
  providers: [
    KycAdapterFactory,
    VfdKycProvider,
    VfdClient,
    DojahKycProvider,
    DojahApiClient,
    FcmbKycProvider,
    KycService,
  ],
  exports: [KycAdapterFactory],
})
export class KycModule {}
