import { Injectable, Logger } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { BillsAdapter } from 'src/modules/Api/bills-payment/adapters/contracts/bills.adapter';
import {
  BillCustomerValidationInput,
  BillCustomerValidationResult,
  BillPaymentInput,
  BillPaymentRequirements,
  BillPaymentStatus,
  BillPaymentStatusQuery,
  BillPaymentStatusResult,
  BillPaymentSubmission,
  BillsProvider,
  ProviderBiller,
  ProviderBillerRef,
  ProviderBillItem,
  ProviderResponse,
} from 'src/modules/Api/bills-payment/types/bills-provider';
import { MoneyValueConverter } from 'src/shared/converter';
import { ProviderException } from 'src/shared/exceptions/provider.exception';
import { serviceConfigurationError } from 'src/shared/utils';
import { MonnifyClient } from '../monnify.client';
import {
  MonnifyBillCustomerValidation,
  MonnifyBiller,
  MonnifyBillerProduct,
  MonnifyVendResult,
} from '../monnify-bills.types';

@Injectable()
export class MonnifyBillsProvider implements BillsAdapter {
  readonly provider = BillsProvider.MONNIFY;
  readonly itemCategories = new Set([
    'AIRTIME',
    'DATA_BUNDLE',
    'CABLE_TV',
    'ELECTRICITY',
    'EDUCATION',
  ]);
  private readonly logger = new Logger(MonnifyBillsProvider.name);
  private readonly REFERENCE_PREFIX = 'Clevix-';
  private readonly CODE_SEPARATOR = ':';
  private readonly SUCCESS_STATUS = 'SUCCESS';
  private readonly FAILED_STATUS = 'FAILED';
  private readonly PENDING_STATUS = 'PENDING';
  private readonly FIXED_PRICE_TYPE = 'FIXED';
  private readonly RETRYABLE_HTTP_STATUSES = new Set([401, 403, 408, 429]);
  private readonly NOT_FOUND_HTTP_STATUS = 404;

  constructor(private readonly monnifyClient: MonnifyClient) {}

  generateReference(): string {
    return `${this.REFERENCE_PREFIX}${randomBytes(10).toString('hex')}`;
  }

  async listBillers(environment: string): Promise<ProviderBiller[]> {
    const billers = await this.monnifyClient.billers(environment);

    return billers
      .filter((biller) => biller.code)
      .flatMap((biller) => this.toProviderBillers(biller));
  }

  async listItems(
    environment: string,
    biller: ProviderBillerRef,
  ): Promise<ProviderBillItem[]> {
    const { billerCode, category } = this.billerAttributes(biller);
    const products = await this.monnifyClient.billerProducts(
      environment,
      billerCode,
    );

    return products
      .filter(
        (product) =>
          product.code &&
          this.productCategoryCodes(product).includes(category) &&
          this.productBillerCodes(product).includes(billerCode),
      )
      .map((product) => this.toProviderBillItem(product));
  }

  async validateCustomer(
    input: BillCustomerValidationInput,
  ): Promise<BillCustomerValidationResult> {
    try {
      const body = await this.monnifyClient.validateBillCustomer(
        input.environment,
        { productCode: input.itemCode, customerId: input.customerId },
      );

      return {
        valid: true,
        customerName: body?.customerName?.trim() || null,
        providerStatus: null,
        message: null,
      };
    } catch (error) {
      if (!this.isCustomerRejection(error)) {
        throw error;
      }

      return {
        valid: false,
        customerName: null,
        providerStatus: error.context.providerCode ?? null,
        message: error.context.providerMessage ?? null,
      };
    }
  }

  paymentRequirements(): BillPaymentRequirements {
    return { requiresPhoneNumber: false };
  }

  async submitPayment(input: BillPaymentInput): Promise<BillPaymentSubmission> {
    let validation: MonnifyBillCustomerValidation;

    try {
      validation = await this.monnifyClient.validateBillCustomer(
        input.environment,
        { productCode: input.itemCode, customerId: input.customerId },
      );
    } catch (error) {
      if (!this.isCustomerRejection(error)) {
        throw error;
      }

      return {
        accepted: false,
        providerStatus: error.context.providerCode ?? null,
        providerResponse: this.toProviderResponse(
          error.context.providerResponse,
        ),
      };
    }

    const requiresReference =
      validation?.vendInstruction?.requireValidationRef === true;
    const validationReference = validation?.validationReference?.trim();

    if (requiresReference && !validationReference) {
      this.logger.error(
        `Monnify bill validation missing validationReference reference=${input.reference} response=${JSON.stringify(validation)}`,
      );
      return {
        accepted: false,
        providerStatus: null,
        providerResponse: this.toProviderResponse(validation),
      };
    }

    const body = await this.monnifyClient.vendBill(input.environment, {
      productCode: input.itemCode,
      customerId: input.customerId,
      amount: MoneyValueConverter.fromKoboToNaira(input.amount),
      reference: input.reference,
      phoneNumber: input.phoneNumber ?? undefined,
      validationReference: requiresReference ? validationReference : undefined,
    });
    const vendStatus = body?.vendStatus?.trim().toUpperCase() ?? null;

    return {
      accepted: vendStatus !== this.FAILED_STATUS,
      providerStatus: vendStatus,
      providerResponse: this.toProviderResponse(body),
    };
  }

  async queryPaymentStatus(
    input: BillPaymentStatusQuery,
  ): Promise<BillPaymentStatus> {
    const { reference } = input;

    try {
      const body = await this.monnifyClient.requeryBill(
        input.environment,
        reference,
      );
      const providerStatus = body?.vendStatus?.trim().toUpperCase() ?? '';

      return {
        status: this.toStatusResult(providerStatus, reference),
        providerStatus: providerStatus || undefined,
        token: this.tokenFrom(body),
        amount: this.nairaToKobo(body?.vendAmount),
        reference,
        providerResponse: this.toProviderResponse(body),
      };
    } catch (error) {
      if (this.isTransactionNotFound(error)) {
        return this.statusResult(reference, {
          status: BillPaymentStatusResult.NOT_FOUND,
          providerStatus: error.context.providerCode,
          providerResponse: this.toProviderResponse(
            error.context.providerResponse,
          ),
        });
      }

      this.logger.error(
        `Monnify bill status query failed reference=${reference} response=${JSON.stringify(
          error instanceof ProviderException
            ? error.context.providerResponse
            : { message: error instanceof Error ? error.message : undefined },
        )}`,
      );
      return this.statusResult(reference);
    }
  }

  private toStatusResult(
    providerStatus: string,
    reference: string,
  ): BillPaymentStatusResult {
    if (providerStatus === this.SUCCESS_STATUS) {
      return BillPaymentStatusResult.SUCCESS;
    }

    if (providerStatus === this.FAILED_STATUS) {
      return BillPaymentStatusResult.FAILED;
    }

    if (providerStatus !== this.PENDING_STATUS) {
      this.logger.warn(
        `Monnify bill status query unrecognised vendStatus=${providerStatus} reference=${reference}`,
      );
    }

    return BillPaymentStatusResult.PENDING;
  }

  private isTransactionNotFound(error: unknown): error is ProviderException {
    return (
      this.isMonnifyRejection(error) &&
      error.context.providerHttpStatus === this.NOT_FOUND_HTTP_STATUS
    );
  }

  private isMonnifyRejection(error: unknown): error is ProviderException {
    return (
      error instanceof ProviderException &&
      (
        error.context.providerResponse as
          | { requestSuccessful?: unknown }
          | undefined
      )?.requestSuccessful === false
    );
  }

  private isCustomerRejection(error: unknown): error is ProviderException {
    if (!this.isMonnifyRejection(error)) {
      return false;
    }

    const { providerHttpStatus } = error.context;

    return (
      providerHttpStatus === undefined ||
      (providerHttpStatus >= 400 &&
        providerHttpStatus < 500 &&
        !this.RETRYABLE_HTTP_STATUSES.has(providerHttpStatus))
    );
  }

  private tokenFrom(body: MonnifyVendResult | undefined): string | null {
    return typeof body?.token === 'string' && body.token.trim()
      ? body.token.trim()
      : null;
  }

  private statusResult(
    reference: string,
    overrides: Partial<BillPaymentStatus> = {},
  ): BillPaymentStatus {
    return {
      status: BillPaymentStatusResult.PENDING,
      token: null,
      amount: null,
      reference,
      ...overrides,
    };
  }

  private toProviderResponse(body: unknown): ProviderResponse | null {
    return body && typeof body === 'object' ? (body as ProviderResponse) : null;
  }

  private billerAttributes(biller: ProviderBillerRef) {
    const billerCode = biller.attributes?.billerCode;
    const category = biller.attributes?.category;

    if (!billerCode || !category) {
      throw serviceConfigurationError(
        `Monnify biller ${biller.code} is missing billerCode or category`,
      );
    }

    return { billerCode, category };
  }

  private toProviderBillers(biller: MonnifyBiller): ProviderBiller[] {
    return (biller.categories ?? [])
      .filter((category) => category.code)
      .map((category) => ({
        code: `${biller.code}${this.CODE_SEPARATOR}${category.code}`,
        name: biller.name?.trim() || biller.code,
        category: category.code,
        attributes: { billerCode: biller.code, category: category.code },
        convenienceFee: null,
      }));
  }

  private productCategoryCodes(product: MonnifyBillerProduct): string[] {
    return [product.category, ...(product.categories ?? [])]
      .map((item) => item?.code)
      .filter((code): code is string => Boolean(code));
  }

  private productBillerCodes(product: MonnifyBillerProduct): string[] {
    const billers = Array.isArray(product.biller)
      ? product.biller
      : [product.biller];

    return billers
      .map((item) => item?.code)
      .filter((code): code is string => Boolean(code));
  }

  private toProviderBillItem(product: MonnifyBillerProduct): ProviderBillItem {
    const isAmountFixed = product.priceType === this.FIXED_PRICE_TYPE;
    const amount = this.nairaToKobo(product.price);

    return {
      code: product.code,
      name: product.name?.trim() || product.code,
      amount: isAmountFixed && amount && amount !== '0' ? amount : null,
      isAmountFixed,
      fee: null,
    };
  }

  private nairaToKobo(value?: string | number | null): string | null {
    const match = /^(\d+)(?:\.(\d*))?$/.exec(String(value ?? '').trim());

    if (!match) {
      return null;
    }

    const [, whole, decimal = ''] = match;

    return BigInt(`${whole}${decimal.slice(0, 2).padEnd(2, '0')}`).toString();
  }
}
