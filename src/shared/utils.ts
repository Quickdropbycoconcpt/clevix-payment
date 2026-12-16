import {
  BadRequestException,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { MoneyValueConverter } from './converter';
import { AxiosRequestConfig, isAxiosError } from 'axios';
import { RequestEnvironment } from './enum';
import { HttpsProxyAgent } from 'https-proxy-agent';
import { randomInt } from 'crypto';
import { POSTGRES_BIGINT_MAX } from './validators/is-bigint-amount-string.validator';
import { AppException } from './exceptions/app.exception';
import { ErrorCode } from './exceptions/error-codes';
import {
  ProviderErrorContext,
  ProviderException,
} from './exceptions/provider.exception';

export type IntegerAmount = string | number | bigint;
export type DecimalValue = string | number;

export type DecimalRatio = {
  numerator: bigint;
  denominator: bigint;
};
// const proxyUrl = process.env.QUOTAGUARDSTATIC_URL ?? 'https://example.com';

// const httpsAgent = new HttpsProxyAgent(proxyUrl);
export const toIntegerAmountString = (
  amount: IntegerAmount,
  fieldName: string,
  options: { allowNegative?: boolean } = {},
): string => {
  const allowNegative = options.allowNegative ?? false;

  if (typeof amount === 'bigint') {
    if (!allowNegative && amount < 0n) {
      throw new BadRequestException(`${fieldName} cannot be negative`);
    }

    assertWithinBigIntRange(amount, fieldName);

    return amount.toString();
  }

  if (typeof amount === 'number') {
    if (!Number.isSafeInteger(amount)) {
      throw new BadRequestException(`${fieldName} must be a safe integer`);
    }

    if (!allowNegative && amount < 0) {
      throw new BadRequestException(`${fieldName} cannot be negative`);
    }

    return amount.toString();
  }

  const trimmedAmount = amount.trim();
  const pattern = allowNegative ? /^-?\d+$/ : /^\d+$/;

  if (!pattern.test(trimmedAmount)) {
    throw new BadRequestException(`${fieldName} must be an integer string`);
  }

  assertWithinBigIntRange(BigInt(trimmedAmount), fieldName);

  return trimmedAmount;
};

const assertWithinBigIntRange = (amount: bigint, fieldName: string): void => {
  const absAmount = amount < 0n ? -amount : amount;

  if (absAmount > POSTGRES_BIGINT_MAX) {
    throw new BadRequestException(`${fieldName} is out of range`);
  }
};

export const toIntegerAmountBigInt = (
  amount: IntegerAmount,
  fieldName: string,
  options: { allowNegative?: boolean } = {},
): bigint => BigInt(toIntegerAmountString(amount, fieldName, options));

export const toDecimalRatio = (
  value: DecimalValue,
  fieldName: string,
): DecimalRatio => {
  const rawValue = typeof value === 'number' ? value.toString() : value.trim();

  if (!/^-?\d+(\.\d+)?$/.test(rawValue)) {
    throw new BadRequestException(`${fieldName} must be a valid number`);
  }

  const isNegative = rawValue.startsWith('-');
  const unsignedValue = isNegative ? rawValue.slice(1) : rawValue;
  const [whole, decimal = ''] = unsignedValue.split('.');
  const denominator = 10n ** BigInt(decimal.length);
  const numerator = BigInt(`${whole}${decimal}`) * (isNegative ? -1n : 1n);

  return { numerator, denominator };
};

export const toRateRatio = (
  rate: DecimalValue,
  fieldName: string,
): DecimalRatio => {
  const ratio = toDecimalRatio(rate, fieldName);

  if (ratio.numerator < 0n) {
    throw new BadRequestException(`${fieldName} cannot be negative`);
  }

  return {
    numerator: ratio.numerator,
    denominator: ratio.denominator,
  };
};

export const fromNairaToKoboAmount = (
  amount: DecimalValue,
  fieldName: string,
): bigint => {
  const normalizedAmount =
    typeof amount === 'number' ? amount.toString() : amount.trim();

  if (normalizedAmount.startsWith('-')) {
    throw new BadRequestException(`${fieldName} cannot be negative`);
  }

  if (!/^\d+(\.\d{1,2})?$/.test(normalizedAmount)) {
    throw new BadRequestException(
      `${fieldName} must be a valid amount with at most 2 decimal places`,
    );
  }

  return MoneyValueConverter.fromNairaToKobo(normalizedAmount);
};

export function axiosConfig(
  merchantEnvironment: string,
  token: string,
  timeout = 25000,
): AxiosRequestConfig {
  const axiosConfig: AxiosRequestConfig = {
    timeout,
    headers: { AccessToken: token },
  };

  if (merchantEnvironment === RequestEnvironment.LIVE) {
    // axiosConfig.httpsAgent = httpsAgent;

    return axiosConfig;
  }

  return axiosConfig;
}

export function randomNumber(length: number): string {
  const NUMERIC_VALUES = '01234567890';
  return Array.from({ length }, () => {
    const index = randomInt(NUMERIC_VALUES.length);

    return NUMERIC_VALUES[index];
  }).join('');
}

export function generateRrn(): string {
  const timestamp = Date.now().toString().slice(-8); // last 8 digits of unix ms
  const random = randomNumber(4); // 4 random digits
  return `${timestamp}${random}`; // 12 digits total
}

export function generateReadableReference(prefix: string): string {
  const digits = () => randomInt(0, 10000).toString().padStart(4, '0');
  const letters = () =>
    Array.from({ length: 4 }, () =>
      String.fromCodePoint(65 + randomInt(0, 26)),
    ).join('');

  return `${prefix}-${digits()}-${letters()}-${digits()}`;
}

export type SettlementSharingAllocation = {
  settlementBankAccountId: string | null;
  walletId?: string | null;
  grossAmount: string;
  deductFee?: boolean;
  metadata?: Record<string, unknown>;
};

export type SettlementShare = {
  settlementBankAccountId: string | null;
  walletId?: string | null;
  metadata?: Record<string, unknown>;
  amount: bigint;
};

/**
 * Fee-first, Hamilton's method: floors each allocation's own fee share
 * first (merchantFee * grossAmount_i / totalGrossAmount) — which always
 * undershoots `merchantFee` by a few kobo, since integer division
 * truncates — then hands out that shortfall one kobo at a time to
 * whichever allocation's fee lost the most to flooring (largest fee
 * remainder first). Once fees sum to exactly `merchantFee`,
 * `grossAmount - fee` per allocation automatically sums to exactly
 * `totalGrossAmount - merchantFee`, since the allocations' gross amounts
 * already sum to exactly `totalGrossAmount`.
 */
export function allocateSettlementShares(
  allocations: SettlementSharingAllocation[],
  feeCharged: boolean,
  merchantFee: bigint,
): SettlementShare[] {
  const totalGrossAmount = allocations.reduce(
    (sum, allocation) => sum + BigInt(allocation.grossAmount),
    0n,
  );

  if (totalGrossAmount <= 0n) {
    throw new BadRequestException(
      'Settlement allocations have no gross amount to prorate against',
    );
  }

  /**
   * The customer already covered the fee (it's baked into what they paid,
   * on top of the base amount) — the business is owed its actual, full
   * gross amount per allocation, nothing to subtract. No fee math needed
   * at all in this case.
   */
  if (feeCharged) {
    return allocations.map((allocation) => ({
      settlementBankAccountId: allocation.settlementBankAccountId,
      walletId: allocation.walletId,
      metadata: allocation.metadata,
      amount: BigInt(allocation.grossAmount),
    }));
  }

  const feeBearingAllocations = allocations.filter(
    (allocation) => allocation.deductFee !== false,
  );
  const feeBearingGrossAmount = feeBearingAllocations.reduce(
    (sum, allocation) => sum + BigInt(allocation.grossAmount),
    0n,
  );

  if (merchantFee > 0n && feeBearingGrossAmount <= 0n) {
    throw new BadRequestException(
      'Settlement allocations have no fee-bearing amount to deduct fee from',
    );
  }

  const feeShares = allocations.map((allocation) => {
    const grossAmount = BigInt(allocation.grossAmount);
    const shouldDeductFee = allocation.deductFee !== false;
    const feeProduct = shouldDeductFee ? merchantFee * grossAmount : 0n;

    return {
      settlementBankAccountId: allocation.settlementBankAccountId,
      walletId: allocation.walletId,
      metadata: allocation.metadata,
      grossAmount,
      deductFee: shouldDeductFee,
      fee: shouldDeductFee ? feeProduct / feeBearingGrossAmount : 0n,
      feeRemainder: shouldDeductFee ? feeProduct % feeBearingGrossAmount : 0n,
    };
  });

  const flooredFeeTotal = feeShares.reduce((sum, entry) => sum + entry.fee, 0n);
  let feeLeftover = merchantFee - flooredFeeTotal;

  const byFeeRemainderDesc = [...feeShares]
    .filter((entry) => entry.deductFee)
    .sort((a, b) =>
      b.feeRemainder > a.feeRemainder
        ? 1
        : b.feeRemainder < a.feeRemainder
          ? -1
          : 0,
    );

  for (let i = 0; i < byFeeRemainderDesc.length && feeLeftover > 0n; i++) {
    byFeeRemainderDesc[i].fee += 1n;
    feeLeftover -= 1n;
  }

  return feeShares.map(
    ({ settlementBankAccountId, walletId, metadata, grossAmount, fee }) => ({
      settlementBankAccountId,
      walletId,
      metadata,
      amount: grossAmount - fee,
    }),
  );
}

const DOB_MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

export function dobNormalize(dob: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(dob?.trim() ?? '');

  if (!match) {
    throw new BadRequestException('Date of birth must be in YYYY-MM-DD format');
  }

  const [, year, month, day] = match;
  const monthName = DOB_MONTHS[Number(month) - 1];
  const date = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));

  if (!monthName || date.getUTCDate() !== Number(day)) {
    throw new BadRequestException('Invalid date of birth');
  }

  return `${day}-${monthName}-${year}`;
}

type ProviderResponseBody =
  | {
      status?: string;
      code?: string;
      responseCode?: string;
      message?: string;
      responseMessage?: string;
      error?: string;
    }
  | undefined;

const providerErrorLogger = new Logger('ProviderError');

export function providerError(
  provider: string,
  operation: string,
  error: unknown,
  fallback: ErrorCode,
): HttpException {
  if (error instanceof HttpException) {
    return error;
  }

  const axiosError = isAxiosError<ProviderResponseBody>(error)
    ? error
    : undefined;
  const providerHttpStatus = axiosError?.response?.status;
  const data = axiosError?.response?.data;
  const errorMessage = error instanceof Error ? error.message : undefined;

  return buildProviderException(
    {
      provider,
      operation,
      providerHttpStatus,
      providerCode: providerCodeFrom(data),
      providerMessage: providerMessageFrom(data) ?? errorMessage,
      providerResponse: data,
    },
    resolveProviderErrorCode(error, providerHttpStatus, fallback),
    data ?? { message: errorMessage },
  );
}

export function providerResponseError(
  provider: string,
  operation: string,
  data: ProviderResponseBody,
  errorCode: ErrorCode,
): ProviderException {
  return buildProviderException(
    {
      provider,
      operation,
      providerCode: providerCodeFrom(data),
      providerMessage: providerMessageFrom(data),
      providerResponse: data,
    },
    errorCode,
    data,
  );
}

function providerCodeFrom(data: ProviderResponseBody): string | undefined {
  return data?.responseCode ?? data?.status ?? data?.code;
}

function providerMessageFrom(data: ProviderResponseBody): string | undefined {
  return data?.responseMessage ?? data?.message ?? data?.error;
}

function buildProviderException(
  context: ProviderErrorContext,
  errorCode: ErrorCode,
  logged: unknown,
): ProviderException {
  providerErrorLogger.error(
    `${context.provider} ${context.operation} failed errorCode=${errorCode} status=${
      context.providerHttpStatus ?? 'none'
    } response=${JSON.stringify(logged ?? {})}`,
  );

  return new ProviderException(errorCode, context);
}

function resolveProviderErrorCode(
  error: unknown,
  providerHttpStatus: number | undefined,
  fallback: ErrorCode,
): ErrorCode {
  if (isAxiosError(error) && !error.response) {
    return ErrorCode.SERVICE_UNAVAILABLE;
  }

  if (providerHttpStatus === 401 || providerHttpStatus === 403) {
    return ErrorCode.SERVICE_CONFIGURATION_ERROR;
  }

  if (providerHttpStatus >= 500) {
    return ErrorCode.SERVICE_UNAVAILABLE;
  }

  return fallback;
}

export function serviceConfigurationError(detail: string): AppException {
  providerErrorLogger.error(`Service configuration error: ${detail}`);

  return new AppException(
    ErrorCode.SERVICE_CONFIGURATION_ERROR,
    HttpStatus.BAD_REQUEST,
  );
}
