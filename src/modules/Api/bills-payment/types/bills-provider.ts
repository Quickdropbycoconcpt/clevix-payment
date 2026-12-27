export enum BillsProvider {
  VFD = 'vfd',
  MONNIFY = 'monnify',
}

export enum BillPaymentStatusResult {
  SUCCESS = 'SUCCESS',
  PENDING = 'PENDING',
  FAILED = 'FAILED',
  NOT_FOUND = 'NOT_FOUND',
}

export type ProviderBillerRef = {
  code: string;
  attributes: Record<string, string>;
};

export type ProviderBiller = ProviderBillerRef & {
  name: string;
  category: string | null;
  convenienceFee: string | null;
};

export type ProviderBillItem = {
  code: string;
  name: string;
  amount: string | null;
  isAmountFixed: boolean;
  fee: string | null;
};

export type BillCustomerValidationInput = {
  environment: string;
  biller: ProviderBillerRef;
  itemCode: string;
  customerId: string;
};

export type BillCustomerValidationResult = {
  valid: boolean;
  customerName: string | null;
  providerStatus: string | null;
  message: string | null;
};

export type BillPaymentInput = {
  environment: string;
  biller: ProviderBillerRef;
  itemCode: string;
  customerId: string;
  amount: string;
  reference: string;
  phoneNumber?: string | null;
};

export type ProviderResponse = Record<string, unknown>;

export type BillPaymentRequirements = {
  requiresPhoneNumber: boolean;
};

export type BillPaymentSubmission = {
  accepted: boolean;
  providerStatus: string | null;
  providerResponse: ProviderResponse | null;
};

export type BillPaymentStatusQuery = {
  environment: string;
  reference: string;
};

export type BillPaymentStatus = {
  status: BillPaymentStatusResult;
  providerStatus?: string;
  token: string | null;
  amount: string | null;
  reference: string;
  providerResponse?: ProviderResponse | null;
};

export const BILL_NOT_FOUND_BEFORE_SUBMISSION_MESSAGE =
  'Bill payment not found at provider';

export const BILL_NOT_FOUND_AFTER_SUBMISSION_MESSAGE =
  'Bill payment not found at provider after submission';
