import {
  BillCustomerValidationInput,
  BillCustomerValidationResult,
  BillPaymentInput,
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

  generateReference(): string;

  listBillers(environment: string): Promise<ProviderBiller[]>;

  listItems(
    environment: string,
    biller: ProviderBillerRef,
  ): Promise<ProviderBillItem[]>;

  validateCustomer(
    input: BillCustomerValidationInput,
  ): Promise<BillCustomerValidationResult>;

  submitPayment(input: BillPaymentInput): Promise<BillPaymentSubmission>;

  queryPaymentStatus(input: BillPaymentStatusQuery): Promise<BillPaymentStatus>;
}
