import {
  BillCustomerValidationInput,
  BillCustomerValidationResult,
  BillPaymentInput,
  BillPaymentRequirements,
  BillPaymentStatus,
  BillPaymentStatusQuery,
  BillPaymentSubmission,
  BillsProvider,
  ProviderBiller,
  ProviderBillerRef,
  ProviderBillItem,
} from '../../types/bills-provider';

export interface BillsAdapter {
  readonly provider: BillsProvider;

  readonly itemCategories?: ReadonlySet<string>;

  generateReference(): string;

  listBillers(environment: string): Promise<ProviderBiller[]>;

  listItems(
    environment: string,
    biller: ProviderBillerRef,
  ): Promise<ProviderBillItem[]>;

  validateCustomer(
    input: BillCustomerValidationInput,
  ): Promise<BillCustomerValidationResult>;

  paymentRequirements(
    biller: ProviderBillerRef,
    itemCode?: string | null,
  ): BillPaymentRequirements;

  submitPayment(input: BillPaymentInput): Promise<BillPaymentSubmission>;

  queryPaymentStatus(input: BillPaymentStatusQuery): Promise<BillPaymentStatus>;
}
