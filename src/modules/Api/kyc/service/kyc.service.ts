import { Injectable } from '@nestjs/common';
import {
  BvnImageMatchResult,
  KycAdapter,
  VerifyBvnResult,
  VerifyNinResult,
} from 'src/infrastructure/kyc/adapters/kyc.adapter';
import { KycAdapterFactory } from 'src/infrastructure/kyc/adapters/kyc.adapter.factory';
import { RequestScope, getBusinessScope } from 'src/shared/business-scope';
import { ProviderServiceType } from 'src/shared/enum';
import { ProviderService } from '../../providers/service/providers.service';
import { BvnImageMatchDto } from '../dto/bvn-image-match.dto';
import { VerifyBvnDto } from '../dto/verify-bvn.dto';
import { VerifyNinDto } from '../dto/verify-nin.dto';
import {
  KycVerificationStatus,
  KycVerificationType,
} from '../entity/kyc-verification.entity';
import {
  KycVerificationContext,
  KycVerificationLogService,
} from './kyc-verification-log.service';

@Injectable()
export class KycService {
  constructor(
    private readonly kycAdapterFactory: KycAdapterFactory,
    private readonly providerService: ProviderService,
    private readonly kycVerificationLog: KycVerificationLogService,
  ) {}

  async verifyBvn(
    dto: VerifyBvnDto,
    scope: RequestScope,
  ): Promise<VerifyBvnResult> {
    const businessScope = getBusinessScope(scope);
    const adapter = await this.getActiveKycAdapter();
    const bvn = dto.bvn.trim();
    const context: KycVerificationContext = {
      ...businessScope,
      type: KycVerificationType.BVN,
      provider: adapter.provider,
      bvn,
    };

    const result = await this.withFailureLog(context, () =>
      adapter.verifyBvn({ ...businessScope, bvn }),
    );

    await this.kycVerificationLog.record({
      ...context,
      status: KycVerificationStatus.SUCCESS,
      providerResponse: result.raw ?? result,
      firstName: result.firstName,
      lastName: result.lastName,
      middleName: result.middleName,
      dateOfBirth: result.dateOfBirth,
      phoneNumber: result.phoneNumber,
    });

    return result;
  }

  async verifyNin(
    dto: VerifyNinDto,
    scope: RequestScope,
  ): Promise<VerifyNinResult> {
    const businessScope = getBusinessScope(scope);
    const adapter = await this.getActiveKycAdapter();
    const nin = dto.nin.trim();
    const context: KycVerificationContext = {
      ...businessScope,
      type: KycVerificationType.NIN,
      provider: adapter.provider,
      nin,
    };

    const result = await this.withFailureLog(context, () =>
      adapter.verifyNin({ ...businessScope, nin }),
    );

    await this.kycVerificationLog.record({
      ...context,
      status: KycVerificationStatus.SUCCESS,
      providerResponse: result.raw ?? result,
      firstName: result.firstName,
      lastName: result.lastName,
      middleName: result.middleName,
      dateOfBirth: result.dateOfBirth,
      phoneNumber: result.phoneNumber,
    });

    return result;
  }

  async bvnImageMatch(
    dto: BvnImageMatchDto,
    scope: RequestScope,
  ): Promise<BvnImageMatchResult> {
    const businessScope = getBusinessScope(scope);
    const adapter = await this.getActiveKycAdapter();
    const bvn = dto.bvn.trim();
    const context: KycVerificationContext = {
      ...businessScope,
      type: KycVerificationType.BVN_IMAGE_MATCH,
      provider: adapter.provider,
      bvn,
    };

    const result = await this.withFailureLog(context, () =>
      adapter.bvnImageMatch({
        ...businessScope,
        bvn,
        base64Image: dto.base64Image,
      }),
    );

    await this.kycVerificationLog.record({
      ...context,
      status: result.match
        ? KycVerificationStatus.SUCCESS
        : KycVerificationStatus.MISMATCH,
      providerResponse: result,
      firstName: result.firstName,
      lastName: result.lastName,
      middleName: result.middleName,
      dateOfBirth: result.dateOfBirth,
      phoneNumber: result.phoneNumber,
      confidence: result.confidence,
    });

    return result;
  }

  private async withFailureLog<T>(
    context: KycVerificationContext,
    fn: () => Promise<T>,
  ): Promise<T> {
    try {
      return await fn();
    } catch (error) {
      await this.kycVerificationLog.recordFailure(context, error);
      throw error;
    }
  }

  private async getActiveKycAdapter(): Promise<KycAdapter> {
    const provider = await this.providerService.getActiveProviderForService(
      ProviderServiceType.KYC,
    );

    return this.kycAdapterFactory.getKycAdapter(provider.value);
  }
}
