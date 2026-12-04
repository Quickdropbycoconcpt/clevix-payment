import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import {
  DecimalValue,
  IntegerAmount,
  fromNairaToKoboAmount,
  toIntegerAmountBigInt,
  toRateRatio,
} from 'src/shared/utils';
import { IsNull, Repository } from 'typeorm';
import { BusinessFeeConfiguration } from '../entity/business_fee_config.entity';
import { PlatformFeeConfiguration } from '../entity/platformFee_config.entity';
import { MerchantPricing } from '../entity/merchant_pricing.entity';
import { serviceConfigurationError } from 'src/shared/utils';
import { BillCategory, FeeType, TransactionSource } from 'src/shared/enum';

type FeeAmount = IntegerAmount;
type FeeCalculationInput = {
  useFlatFee: boolean;
  flatFee: DecimalValue;
  percentageFee: DecimalValue;
  percentageFeeCap: DecimalValue;
};
type MerchantCharge = FeeCalculationInput & { feeType: FeeType };
type PricingScope = {
  feeSource: string;
  billerId?: string | null;
  billCategory?: BillCategory | null;
};

export type BillPricingInput = {
  provider: string;
  businessId: string;
  billerId: string;
  billCategory: BillCategory;
  faceAmount: FeeAmount;
};

export type BillPricing = {
  faceAmount: bigint;
  merchantAmount: bigint;
  providerCost: bigint;
};

@Injectable()
export class FeeConfigurationService {
  private readonly logger = new Logger(FeeConfigurationService.name);

  constructor(
    @InjectRepository(PlatformFeeConfiguration)
    private readonly platformFeeRepo: Repository<PlatformFeeConfiguration>,
    @InjectRepository(BusinessFeeConfiguration)
    private readonly businessFeeRepo: Repository<BusinessFeeConfiguration>,
    @InjectRepository(MerchantPricing)
    private readonly merchantPricingRepo: Repository<MerchantPricing>,
  ) {}

  async getFeeBySource(
    feeSource: string,
    businessId: string,
    provider: string,
    amount: FeeAmount,
    precomputedFee?: { feature: string; feeCollected: FeeAmount },
  ): Promise<{ providerFee: bigint; chargedFee: bigint; provider: string }> {
    const normalizedProvider = provider.trim().toLowerCase();
    const normalizedFeeSource = feeSource.trim();
    const normalizedBusinessId = businessId.trim();
    const amountInKobo = toIntegerAmountBigInt(amount, 'amount');

    this.logger.log(
      `Looking up fee config provider=${normalizedProvider} feeSource=${normalizedFeeSource} businessId=${normalizedBusinessId}`,
    );

    if (!normalizedProvider || !normalizedFeeSource || !normalizedBusinessId) {
      throw new BadRequestException(
        'Provider, fee source and business id are required',
      );
    }

    const providerConfig = await this.platformFeeRepo.findOne({
      where: {
        provider: normalizedProvider,
        feeSource: normalizedFeeSource,
        billerId: IsNull(),
        billCategory: IsNull(),
      },
    });

    if (!providerConfig) {
      throw serviceConfigurationError(
        `Provider fee not setup for ${normalizedProvider} ${normalizedFeeSource}`,
      );
    }

    const providerFee = this.calculateFee(
      {
        useFlatFee: providerConfig.useFlatFee,
        flatFee: providerConfig.providerflatFee,
        percentageFee: providerConfig.providerPercentageFee,
        percentageFeeCap: providerConfig.providerPercentageFeeCap,
      },
      amountInKobo,
    );

    if (precomputedFee) {
      return {
        providerFee,
        chargedFee: toIntegerAmountBigInt(
          precomputedFee.feeCollected,
          'feeCollected',
        ),
        provider: providerConfig.provider,
      };
    }

    const merchantCharge = await this.findMerchantCharge(normalizedBusinessId, [
      { feeSource: normalizedFeeSource },
    ]);

    if (merchantCharge.feeType !== FeeType.FEE) {
      throw serviceConfigurationError(
        `Merchant pricing for ${normalizedFeeSource} must be a fee`,
      );
    }

    return {
      providerFee,
      chargedFee: this.calculateFee(merchantCharge, amountInKobo),
      provider: providerConfig.provider,
    };
  }

  async getBillPricing(input: BillPricingInput): Promise<BillPricing> {
    const provider = input.provider.trim().toLowerCase();
    const faceAmount = toIntegerAmountBigInt(input.faceAmount, 'amount');

    if (faceAmount <= 0n) {
      throw new BadRequestException('Amount must be greater than zero');
    }

    const scopes = this.billPricingScopes(input.billerId, input.billCategory);
    const providerConfig = await this.findBillProviderConfig(provider, scopes);
    const providerCharge = this.calculateFee(
      {
        useFlatFee: providerConfig.useFlatFee,
        flatFee: providerConfig.providerflatFee,
        percentageFee: providerConfig.providerPercentageFee,
        percentageFeeCap: providerConfig.providerPercentageFeeCap,
      },
      faceAmount,
      providerConfig.providerFeeType === FeeType.FEE,
    );
    const merchantCharge = await this.findMerchantCharge(
      input.businessId.trim(),
      scopes,
    );
    const merchantFee = this.calculateFee(
      merchantCharge,
      faceAmount,
      merchantCharge.feeType === FeeType.FEE,
    );

    const providerCost = this.applyCharge(
      faceAmount,
      providerCharge,
      providerConfig.providerFeeType,
    );
    const merchantAmount = this.applyCharge(
      faceAmount,
      merchantFee,
      merchantCharge.feeType,
    );

    if (providerCost <= 0n || merchantAmount <= 0n) {
      throw serviceConfigurationError(
        `Bill pricing for biller ${input.billerId} gives a non-positive amount`,
      );
    }

    return { faceAmount, merchantAmount, providerCost };
  }

  private billPricingScopes(
    billerId: string,
    billCategory: BillCategory,
  ): PricingScope[] {
    const feeSource = TransactionSource.BILLS_PAYMENT;

    return [
      { feeSource, billerId },
      { feeSource, billCategory },
      { feeSource },
    ];
  }

  private scopeWhere(scope: PricingScope) {
    if (scope.billerId) {
      return { feeSource: scope.feeSource, billerId: scope.billerId };
    }

    return {
      feeSource: scope.feeSource,
      billerId: IsNull(),
      billCategory: scope.billCategory ?? IsNull(),
    };
  }

  private async findMerchantCharge(
    businessId: string,
    scopes: PricingScope[],
  ): Promise<MerchantCharge> {
    for (const scope of scopes) {
      const override = await this.businessFeeRepo.findOne({
        where: { businessId, ...this.scopeWhere(scope) },
      });

      if (override) {
        return {
          feeType: override.feeType,
          useFlatFee: override.useFlatFee,
          flatFee: override.businessFeeFlat,
          percentageFee: override.businessPercentageFee,
          percentageFeeCap: override.businessPercentageFeeCap,
        };
      }
    }

    for (const scope of scopes) {
      const pricing = await this.merchantPricingRepo.findOne({
        where: this.scopeWhere(scope),
      });

      if (pricing) {
        return {
          feeType: pricing.feeType,
          useFlatFee: pricing.useFlatFee,
          flatFee: pricing.flatFee,
          percentageFee: pricing.percentageFee,
          percentageFeeCap: pricing.percentageFeeCap,
        };
      }
    }

    throw serviceConfigurationError(
      `Merchant pricing not setup for ${scopes[0].feeSource}`,
    );
  }

  private async findBillProviderConfig(
    provider: string,
    scopes: PricingScope[],
  ): Promise<PlatformFeeConfiguration> {
    for (const scope of scopes) {
      const config = await this.platformFeeRepo.findOne({
        where: { provider, ...this.scopeWhere(scope) },
      });

      if (config) {
        return config;
      }
    }

    throw serviceConfigurationError(
      `Bill provider cost not setup for ${provider}`,
    );
  }

  private applyCharge(
    faceAmount: bigint,
    charge: bigint,
    feeType: FeeType,
  ): bigint {
    return feeType === FeeType.DISCOUNT
      ? faceAmount - charge
      : faceAmount + charge;
  }

  private calculateFee(
    config: FeeCalculationInput,
    amountInKobo: bigint,
    roundUp = true,
  ): bigint {
    if (config.useFlatFee) {
      return fromNairaToKoboAmount(config.flatFee, 'flatFee');
    }

    const feeRate = toRateRatio(config.percentageFee, 'percentageFee');
    if (feeRate.numerator <= 0n) {
      return 0n;
    }

    const numeratorProduct = amountInKobo * feeRate.numerator;
    /***Fees are always rounding up to  esnure amount are charged
     *
     */
    const fee = roundUp
      ? (numeratorProduct + feeRate.denominator - 1n) / feeRate.denominator
      : numeratorProduct / feeRate.denominator;
    const cap = fromNairaToKoboAmount(
      config.percentageFeeCap,
      'percentageFeeCap',
    );

    return cap > 0n && fee > cap ? cap : fee;
  }
}
