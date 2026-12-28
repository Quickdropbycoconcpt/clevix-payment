export type MonnifyPage<T> = {
  content: T[];
  totalElements: number;
  size: number;
  number: number;
  empty: boolean;
  nextPage: number | null;
};

export type MonnifyCodeName = {
  code: string;
  name: string;
};

export type MonnifyBiller = MonnifyCodeName & {
  categories?: MonnifyCodeName[];
};

export type MonnifyBillerProduct = MonnifyCodeName & {
  category?: MonnifyCodeName | null;
  categories?: MonnifyCodeName[];
  biller?: MonnifyCodeName | MonnifyCodeName[] | null;
  minAmount: number | null;
  maxAmount: number | null;
  price: number | null;
  priceType: string;
  metadata?: Record<string, unknown>;
};

export type MonnifyBillCustomerValidation = {
  priceType?: string;
  customerName?: string;
  validationReference?: string;
  vendInstruction?: { requireValidationRef?: boolean };
};

export type MonnifyVendInput = {
  productCode: string;
  customerId: string;
  amount: number;
  reference: string;
  phoneNumber?: string;
  validationReference?: string;
};

export type MonnifyVendResult = {
  vendReference?: string;
  transactionReference?: string;
  vendStatus?: string;
  description?: string;
  vendAmount?: number;
  payableAmount?: number;
  commission?: number;
  customerId?: string;
  productCode?: string;
  productName?: string;
  billerCode?: string;
  billerName?: string;
  token?: string;
};
