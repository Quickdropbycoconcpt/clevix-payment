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
import { serviceConfigurationError } from 'src/shared/utils';
import { VfdClient } from '../vfd.client';
import { VfdBiller, VfdBillerItem } from '../vfd-bills.types';

@Injectable()
export class VfdBillsProvider implements BillsAdapter {
  readonly provider = BillsProvider.VFD;
  private readonly logger = new Logger(VfdBillsProvider.name);
  private readonly REFERENCE_PREFIX = 'Clevix-';
  private readonly ACCEPTED_PAYMENT_CODES = ['00', '09'];
  private readonly SUCCESS_CODE = '00';
  private readonly FAILED_CODE = '99';
  private readonly PENDING_CODE = '09';
  private readonly NOT_FOUND_CODE = '108';
  private readonly PHONE_NUMBER_REQUIRED_BILLERS = new Set([
    'IKEDC',
    'OFFLINE_PREPAID_IKEDC',
    'OFFLINE_POSTPAID_IKEDC',
  ]);

  constructor(private readonly vfdClient: VfdClient) {}

  generateReference(): string {
    return `${this.REFERENCE_PREFIX}${randomBytes(10).toString('hex')}`;
  }

  async listBillers(environment: string): Promise<ProviderBiller[]> {
    const billers = await this.vfdClient.billerList(environment);

    return billers
      .filter((biller) => biller.id && biller.division && biller.product)
      .map((biller) => this.toProviderBiller(biller));
  }

  async listItems(
    environment: string,
    biller: ProviderBillerRef,
  ): Promise<ProviderBillItem[]> {
    const { divisionId, productId } = this.billerAttributes(biller);
    const items = await this.vfdClient.billerItems(environment, {
      billerId: biller.code,
      divisionId,
      productId,
    });

    return items
      .filter((item) => item.paymentCode)
      .map((item) => this.toProviderBillItem(item));
  }

  async validateCustomer(
    input: BillCustomerValidationInput,
  ): Promise<BillCustomerValidationResult> {
    const { divisionId } = this.billerAttributes(input.biller);
    const body = await this.vfdClient.validateBillCustomer(input.environment, {
      billerId: input.biller.code,
      divisionId,
      paymentItem: input.itemCode,
      customerId: input.customerId,
    });

    return {
      valid: body.status === this.SUCCESS_CODE,
      customerName: null,
      providerStatus: body.status ?? null,
      message: body.message ?? null,
    };
  }

  paymentRequirements(biller: ProviderBillerRef): BillPaymentRequirements {
    return {
      requiresPhoneNumber: this.PHONE_NUMBER_REQUIRED_BILLERS.has(biller.code),
    };
  }

  async submitPayment(input: BillPaymentInput): Promise<BillPaymentSubmission> {
    const { divisionId, productId } = this.billerAttributes(input.biller);
    const body = await this.vfdClient.payBill(input.environment, {
      customerId: input.customerId,
      amount: input.amount,
      division: divisionId,
      paymentItem: input.itemCode,
      productId,
      billerId: input.biller.code,
      reference: input.reference,
      phoneNumber: input.phoneNumber ?? undefined,
    });

    return {
      accepted: this.ACCEPTED_PAYMENT_CODES.includes(body.status),
      providerStatus: body.status ?? null,
      providerResponse: this.toProviderResponse(body),
    };
  }

  async queryPaymentStatus(
    input: BillPaymentStatusQuery,
  ): Promise<BillPaymentStatus> {
    const { reference } = input;

    try {
      const body = await this.vfdClient.billTransactionStatus(
        input.environment,
        reference,
      );

      if (body.status === this.NOT_FOUND_CODE) {
        return this.statusResult(input.reference, {
          status: BillPaymentStatusResult.NOT_FOUND,
          providerStatus: this.NOT_FOUND_CODE,
          providerResponse: this.toProviderResponse(body),
        });
      }

      if (body.status !== this.SUCCESS_CODE) {
        this.logger.error(
          `VFD bill status query unexpected response reference=${reference} response=${JSON.stringify(body)}`,
        );
        return this.statusResult(input.reference, {
          providerResponse: this.toProviderResponse(body),
        });
      }

      const providerStatus = body.data?.transactionStatus?.trim() ?? '';

      return {
        status: this.toStatusResult(providerStatus, reference),
        providerStatus: providerStatus || undefined,
        token: body.data?.token?.trim() || null,
        amount: this.nairaToKobo(body.data?.amount),
        reference: input.reference,
        providerResponse: this.toProviderResponse(body),
      };
    } catch (error) {
      this.logger.error(
        `VFD bill status query failed reference=${reference}: ${
          error instanceof Error ? error.message : JSON.stringify(error)
        }`,
      );
      return this.statusResult(input.reference);
    }
  }

  private toStatusResult(
    providerStatus: string,
    reference: string,
  ): BillPaymentStatusResult {
    if (providerStatus === this.SUCCESS_CODE) {
      return BillPaymentStatusResult.SUCCESS;
    }

    if (providerStatus === this.FAILED_CODE) {
      return BillPaymentStatusResult.FAILED;
    }

    if (providerStatus !== this.PENDING_CODE) {
      this.logger.warn(
        `VFD bill status query unrecognised transactionStatus=${providerStatus} reference=${reference}`,
      );
    }

    return BillPaymentStatusResult.PENDING;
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
    const divisionId = biller.attributes?.divisionId;
    const productId = biller.attributes?.productId;

    if (!divisionId || !productId) {
      throw serviceConfigurationError(
        `VFD biller ${biller.code} is missing divisionId or productId`,
      );
    }

    return { divisionId, productId };
  }

  private toProviderBiller(biller: VfdBiller): ProviderBiller {
    return {
      code: biller.id,
      name: biller.name?.trim() ?? biller.id,
      category: biller.category?.trim() || null,
      attributes: { divisionId: biller.division, productId: biller.product },
      convenienceFee: this.nairaToKobo(biller.convenienceFee),
    };
  }

  private toProviderBillItem(item: VfdBillerItem): ProviderBillItem {
    const amount = this.nairaToKobo(item.amount);

    return {
      code: item.paymentCode,
      name: item.paymentitemname?.trim() ?? item.paymentCode,
      amount: amount && amount !== '0' ? amount : null,
      isAmountFixed: ['true', '1'].includes(
        String(item.isAmountFixed).trim().toLowerCase(),
      ),
      fee: this.nairaToKobo(item.itemFee),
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
