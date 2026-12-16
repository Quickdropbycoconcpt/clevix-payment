import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { KycVerifications } from './entity/kyc-verification.entity';
import { KycVerificationLogService } from './service/kyc-verification-log.service';

@Module({
  imports: [TypeOrmModule.forFeature([KycVerifications])],
  providers: [KycVerificationLogService],
  exports: [KycVerificationLogService],
})
export class KycVerificationLogModule {}
