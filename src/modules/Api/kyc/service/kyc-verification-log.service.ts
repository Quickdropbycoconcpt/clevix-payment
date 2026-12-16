import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { ProviderException } from 'src/shared/exceptions/provider.exception';
import {
  KycVerificationStatus,
  KycVerificationType,
  KycVerifications,
} from '../entity/kyc-verification.entity';

const MAX_STORED_STRING_LENGTH = 2000;

export type KycVerificationLogInput = {
  businessId: string;
  environment: string;
  type: KycVerificationType;
  status: KycVerificationStatus;
  provider: string;
  bvn?: string | null;
  nin?: string | null;
  reference?: string | null;
  providerHttpStatus?: number | null;
  providerCode?: string | null;
  providerMessage?: string | null;
  providerResponse?: unknown;
  firstName?: string | null;
  lastName?: string | null;
  middleName?: string | null;
  dateOfBirth?: string | null;
  phoneNumber?: string | null;
  confidence?: number | null;
};

export type KycVerificationContext = Pick<
  KycVerificationLogInput,
  'businessId' | 'environment' | 'type' | 'provider' | 'bvn' | 'nin'
>;

@Injectable()
export class KycVerificationLogService {
  private readonly logger = new Logger(KycVerificationLogService.name);

  constructor(
    @InjectRepository(KycVerifications)
    private readonly kycVerificationRepo: Repository<KycVerifications>,
  ) {}

  async record(input: KycVerificationLogInput): Promise<void> {
    try {
      await this.kycVerificationRepo.insert({
        businessId: input.businessId,
        environment: input.environment,
        type: input.type,
        status: input.status,
        provider: input.provider,
        bvn: input.bvn?.trim() || null,
        nin: input.nin?.trim() || null,
        reference: input.reference ?? null,
        providerHttpStatus: input.providerHttpStatus ?? null,
        providerCode: input.providerCode ?? null,
        providerMessage: input.providerMessage ?? null,
        providerResponse:
          this.withoutLargeValues(input.providerResponse) ?? null,
        firstName: input.firstName || null,
        lastName: input.lastName || null,
        middleName: input.middleName || null,
        dateOfBirth: input.dateOfBirth || null,
        phoneNumber: input.phoneNumber || null,
        confidence: input.confidence ?? null,
      });
    } catch (error) {
      this.logger.error(
        `Failed to record KYC verification type=${input.type} status=${input.status} provider=${input.provider}: ${
          error instanceof Error ? error.message : JSON.stringify(error)
        }`,
      );
    }
  }

  async recordFailure(
    context: KycVerificationContext,
    error: unknown,
  ): Promise<void> {
    const providerContext =
      error instanceof ProviderException ? error.context : undefined;
    const providerMessage =
      providerContext?.providerMessage ??
      (error instanceof Error ? error.message : null);

    await this.record({
      ...context,
      status: this.isMismatch(providerContext?.providerResponse)
        ? KycVerificationStatus.MISMATCH
        : KycVerificationStatus.FAILED,
      providerHttpStatus: providerContext?.providerHttpStatus ?? null,
      providerCode: providerContext?.providerCode ?? null,
      providerMessage,
      providerResponse: providerContext?.providerResponse ?? null,
    });
  }

  private withoutLargeValues(value: unknown): unknown {
    if (typeof value === 'string') {
      return value.length > MAX_STORED_STRING_LENGTH
        ? `[omitted ${value.length} chars]`
        : value;
    }

    if (Array.isArray(value)) {
      return value.map((item) => this.withoutLargeValues(item));
    }

    if (value && typeof value === 'object') {
      return Object.fromEntries(
        Object.entries(value).map(([key, item]) => [
          key,
          this.withoutLargeValues(item),
        ]),
      );
    }

    return value;
  }

  private isMismatch(providerResponse: unknown): boolean {
    const nameMatch = (
      providerResponse as { data?: { nameMatch?: unknown } } | undefined
    )?.data?.nameMatch;

    return (
      nameMatch === false ||
      (typeof nameMatch === 'string' &&
        nameMatch.trim().toLowerCase() === 'false')
    );
  }
}
