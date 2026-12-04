export type VfdBillsResponse<T> = {
  status: string;
  message?: string;
  data?: T;
};

export type VfdBillerCategory = {
  category: string;
};

export type VfdBiller = {
  id: string;
  name: string;
  division: string;
  product: string;
  category: string;
  convenienceFee?: string;
};

export type VfdBillerItem = {
  id: string;
  billerid: string;
  amount: string;
  code: string;
  paymentitemname: string;
  productId: string;
  paymentitemid: string;
  currencySymbol: string;
  isAmountFixed: string;
  itemFee: string;
  itemCurrencySymbol: string;
  pictureId: string;
  paymentCode: string;
  sortOrder: string;
  billerType: string;
  payDirectitemCode: string;
  currencyCode: string;
  division: string;
  categoryid: string;
  createdDate: string;
};

export type VfdBillerItemsQuery = {
  billerId: string;
  divisionId: string;
  productId: string;
};

export type VfdBillCustomerValidation = {
  billerId: string;
  divisionId: string;
  paymentItem: string;
  customerId: string;
};

export type VfdPayBillInput = {
  customerId: string;
  amount: string;
  division: string;
  paymentItem: string;
  productId: string;
  billerId: string;
  reference: string;
  phoneNumber?: string;
};

export type VfdBillTransactionStatus = {
  transactionStatus?: string;
  amount?: string;
  token?: string;
};
