import { Injectable, Logger } from '@nestjs/common';
import { HttpService } from '@nestjs/axios';
import { firstValueFrom } from 'rxjs';
import { isAxiosError } from 'axios';
import {
  ChargePosInput,
  ChargePosResult,
} from 'src/modules/Api/collection/adapters/contracts/pos.adapter';
import {
  CreateCorporateStaticAccount,
  CreateIndividualStaticAccount,
  CreateVirtualAccountInput,
  SimulateInwardCreditInput,
} from 'src/modules/Api/collection/adapters/contracts/virtual-account.adapter';
import { CollectionProvider } from 'src/modules/Api/collection/adapters/contracts/collection-adapter.types';
import { RedisConfig } from 'src/infrastructure/redis/redis.config';
import { RequestEnvironment } from 'src/shared/enum';
import { MoneyValueConverter } from 'src/shared/converter';
import {
  axiosConfig,
  dobNormalize,
  providerError,
  providerResponseError,
  serviceConfigurationError,
} from 'src/shared/utils';
import * as crypto from 'node:crypto';
import { TransferQueJobData } from 'src/modules/Api/transfers/job/transfer-queue-job';
import {
  AccountValidation,
  TransactionQueryStatus,
  TransactionStatusQuery,
  TransferStatusResult,
} from 'src/modules/Api/transfers/types/transfer-provider';
import {
  base64Encoded,
  tripleDESEncrypt,
  tripleDESDecrypt,
  buildPosDataCode,
} from 'src/shared/encryption';
import {
  CardInitiationResponse,
  CardInput,
  CardOtpInput,
  CardOtpResponse,
} from 'src/modules/Api/collection/card/interface/card.interface';
import { ErrorCode } from 'src/shared/exceptions/error-codes';
import {
  VfdBillCustomerValidation,
  VfdBiller,
  VfdBillerCategory,
  VfdBillerItem,
  VfdBillerItemsQuery,
  VfdBillsResponse,
  VfdBillTransactionStatus,
  VfdPayBillInput,
} from './vfd-bills.types';

type VfdCreateVirtualAccountResponse = {
  accountNumber: string;
  reference: string;
  accountName: string;
  bankName: string;
};

type IndividualStaticAccountResult = {
  accountNumber: string;
  accountName?: string;
  firstName?: string;
  lastName?: string;
  middleName?: string;
  currentTier?: string;
  providerResponse?: unknown;
};

@Injectable()
export class VfdClient {
  constructor(private readonly httpService: HttpService) {}
  private readonly serviceName = VfdClient.name;
  private readonly logger = new Logger(VfdClient.name);
  private readonly AUTH_CACHE_KEY = 'vfd_access_token';
  private readonly INVALID_TOKEN_MESSAGE = 'invalid wallet token';
  private readonly TOKEN_CACHE_TTL_SECONDS = 3500;
  private readonly TOKEN_REFRESH_LOCK_TTL_MS = 30_000;
  private readonly TOKEN_REFRESH_WAIT_MS = 15_000;
  private readonly TOKEN_REFRESH_POLL_MS = 200;
  private readonly ACCOUNT_CREATION_TIMEOUT = 60000;
  private readonly VFD_PROVIDER_TIMEOUT_CODE = '06';
  private readonly VFD_FAILED_TRANSFER_CODES = ['98', '99', '02', '51'];
  private readonly VFD_PENDING_TRANSFER_CODES = [
    '01',
    '09',
    '25',
    '91',
    '94',
    '96',
    '97',
    '500',
  ];
  private readonly redis = new RedisConfig();

  async bvnLookup(input: { bvn: string; environment: string }): Promise<{
    firstName?: string;
    lastName?: string;
    middleName?: string;
    dateOfBirth?: string;
    phoneNumber?: string;
    raw: unknown;
  }> {
    try {
      const credentials = this.credentialPicker(input.environment);
      const response = await this.withTokenRetry(input.environment, (token) =>
        firstValueFrom(
          this.httpService.get(
            `${credentials.kycUrl}/client/bvn?bvn=${input.bvn}`,
            axiosConfig(input.environment, token),
          ),
        ),
      );

      return {
        firstName: response.data?.data?.firstname,
        lastName: response.data?.data?.lastname,
        middleName: response.data?.data?.middlename,
        dateOfBirth: response.data?.data?.dateOfBirth,
        phoneNumber: response.data?.data?.phoneNumber,
        raw: response.data,
      };
    } catch (error: any) {
      throw providerError(
        CollectionProvider.VFD,
        'bvnLookup',
        error,
        ErrorCode.KYC_VERIFICATION_FAILED,
      );
    }
  }

  async ninLookup(input: { nin: string; environment: string }): Promise<{
    firstName?: string;
    lastName?: string;
    middleName?: string;
    address: string;
    dateOfBirth?: string;
    phoneNumber?: string;
    raw: unknown;
  }> {
    try {
      const credentials = this.credentialPicker(input.environment);
      const response = await this.withTokenRetry(input.environment, (token) =>
        firstValueFrom(
          this.httpService.post(
            `${credentials.kycUrl}/verify/nin`,
            { idNumber: input.nin },
            axiosConfig(input.environment, token),
          ),
        ),
      );

      return {
        firstName: response.data?.data?.firstName,
        lastName: response.data?.data?.lastName,
        middleName: response.data?.data?.middleName,
        address: response.data?.data?.address,
        dateOfBirth: response.data?.data?.dateOfBirth,
        phoneNumber: response.data?.data?.phoneNumber,
        raw: response.data,
      };
    } catch (error: any) {
      throw providerError(
        CollectionProvider.VFD,
        'ninLookup',
        error,
        ErrorCode.KYC_VERIFICATION_FAILED,
      );
    }
  }

  async createVirtualAccount(
    input: CreateVirtualAccountInput,
  ): Promise<VfdCreateVirtualAccountResponse> {
    const response = await this.vfdVirtualAccountGeneration(input);
    return {
      accountNumber: response.data?.accountNumber,
      accountName: input.accountName,
      reference: input.reference,
      bankName: 'VFD MFB',
    };
  }

  async createIndividualStaticAccount(input: CreateIndividualStaticAccount) {
    const response = await this.individualStaticAccountCreation(input);
    return {
      accountNumber: response.accountNumber,
      firstName: response.firstName,
      lastName: response.lastName,
      currentTier: response.currentTier,
      middleName: response.middleName,
      accountName: response.accountName,
      bankName: 'VFD MFB',
      providerResponse: response.providerResponse,
    };
  }

  async createBusinessStaticAccount(input: CreateCorporateStaticAccount) {
    const response = await this.BusinessStaticAccountCreation(input);
    return {
      accountNumber: response.accountNumber,
      accountName: response.accountName,
      bankName: 'VFD MFB',
    };
  }

  async simulateInWardVirtualCredit(body: SimulateInwardCreditInput) {
    try {
      const totalAmount = body.amount;
      const credentials = this.credentialPicker(body.environment);

      const response = await this.withTokenRetry(body.environment, (token) =>
        firstValueFrom(
          this.httpService.post(
            `${credentials.walletUrl}/credit`,

            {
              amount: totalAmount.toString(),
              accountNo: body.accountNumber,
              senderAccountNo: '5050104057',
              senderBank: '999070',
              senderNarration: body.narration ?? `Payment for pizza`,
            },
            axiosConfig(body.environment, token),
          ),
        ),
      );
      return response;
    } catch (error: any) {
      throw providerError(
        CollectionProvider.VFD,
        'simulateInwardCredit',
        error,
        ErrorCode.SERVICE_ERROR,
      );
    }
  }

  async chargePos(input: ChargePosInput): Promise<ChargePosResult> {
    try {
      const {
        pan,
        pin,
        currency,
        accountType,
        amount,
        cardExpiryDate,
        source,
        sequenceNumber,
        serialNumber,
        rrn,
        stan,
        iccData,
        track2Data,
      } = input;
      const credentials = this.credentialPicker(input.environment);

      const username = credentials.pos_auth_username;
      const password = credentials.pos_auth_password;
      const encodedbase64 = base64Encoded(`${username}:${password}`);
      const response = await firstValueFrom(
        this.httpService.post(
          `${credentials.lux_url}/resd/network-mgt`,

          {
            serialNumber,
            stan: input.stan,
            onlyAccountInfo: false,
          },
          {
            headers: {
              Authorization: `Basic ${encodedbase64}`,
            },
          },
        ),
      );
      const { sessionId, terminalId, businessName, businessAddress } =
        response.data.data;
      const payload = {
        pan,
        stan,
        rrn,
        amount,
        iccData,
        track2Data,
        postDataCode: buildPosDataCode(source),
        cardExpiryDate,
        acquiringInstitutionalCode: '53998359',
        sequenceNumber,
        pin,
        accountType,
        type: 'CARD',
        transactionCurrency: 'NAIRA',
        businessName,
        businessAddress,
        latitude: null,
        longitude: null,
      };

      const encrypted = tripleDESEncrypt(JSON.stringify(payload), sessionId);
      const cardCharge = await firstValueFrom(
        this.httpService.post(
          `${credentials.lux_url}/resd/transaction`,
          encrypted,
          {
            headers: {
              Authorization: `Basic ${encodedbase64}`,
              terminalId,
              sessionId,
              'Content-Type': 'text/plain',
              Accept: 'application/json',
            },
          },
        ),
      );
      const decryptedResponse = tripleDESDecrypt(
        cardCharge.data.data,
        sessionId,
      );
      const dv = JSON.parse(decryptedResponse);
      return {
        code: dv?.responseCode,
        status: dv?.description,
        amount: dv?.amount,
        currency,
      };
    } catch (error: any) {
      throw providerError(
        CollectionProvider.VFD,
        'chargePos',
        error,
        ErrorCode.PAYMENT_FAILED,
      );
    }
  }

  async billerCategories(environment: string): Promise<VfdBillerCategory[]> {
    const body = await this.billsGet<VfdBillerCategory[]>(
      environment,
      '/billercategory',
      'billerCategories',
    );

    return body.data ?? [];
  }

  async billerList(
    environment: string,
    categoryName?: string,
  ): Promise<VfdBiller[]> {
    const query = new URLSearchParams();
    if (categoryName) query.append('categoryName', categoryName);

    const body = await this.billsGet<VfdBiller[]>(
      environment,
      `/billerlist?${query.toString()}`,
      'billerList',
    );

    return body.data ?? [];
  }

  async billerItems(
    environment: string,
    input: VfdBillerItemsQuery,
  ): Promise<VfdBillerItem[]> {
    const query = new URLSearchParams({
      billerId: input.billerId,
      divisionId: input.divisionId,
      productId: input.productId,
    });

    const body = await this.billsGet<{ paymentitems?: VfdBillerItem[] }>(
      environment,
      `/billerItems?${query.toString()}`,
      'billerItems',
    );

    return body.data?.paymentitems ?? [];
  }

  async validateBillCustomer(
    environment: string,
    input: VfdBillCustomerValidation,
  ): Promise<VfdBillsResponse<unknown>> {
    const query = new URLSearchParams({
      divisionId: input.divisionId,
      paymentItem: input.paymentItem,
      customerId: input.customerId,
      billerId: input.billerId,
    });

    return this.billsRequest<unknown>(
      environment,
      'get',
      `/customervalidate?${query.toString()}`,
      undefined,
      'validateBillCustomer',
      { returnErrorBody: true },
    );
  }

  async payBill(
    environment: string,
    input: VfdPayBillInput,
  ): Promise<VfdBillsResponse<{ reference?: string }>> {
    const payload = {
      customerId: input.customerId,
      amount: String(MoneyValueConverter.fromKoboToNaira(input.amount)),
      division: input.division,
      paymentItem: input.paymentItem,
      productId: input.productId,
      billerId: input.billerId,
      reference: input.reference,
      ...(input.phoneNumber ? { phoneNumber: input.phoneNumber } : {}),
    };

    return this.billsRequest<{ reference?: string }>(
      environment,
      'post',
      '/pay',
      payload,
      'payBill',
    );
  }

  async billTransactionStatus(
    environment: string,
    reference: string,
  ): Promise<VfdBillsResponse<VfdBillTransactionStatus>> {
    const query = new URLSearchParams({ transactionId: reference });

    return this.billsRequest<VfdBillTransactionStatus>(
      environment,
      'get',
      `/transactionStatus?${query.toString()}`,
      undefined,
      'billTransactionStatus',
      { returnErrorBody: true },
    );
  }

  private async billsGet<T>(
    environment: string,
    path: string,
    operation: string,
  ): Promise<VfdBillsResponse<T>> {
    const body = await this.billsRequest<T>(
      environment,
      'get',
      path,
      undefined,
      operation,
    );

    if (body.status !== '00') {
      throw providerResponseError(
        CollectionProvider.VFD,
        operation,
        body,
        ErrorCode.SERVICE_ERROR,
      );
    }

    return body;
  }

  private async billsRequest<T>(
    environment: string,
    method: 'get' | 'post',
    path: string,
    payload: unknown,
    operation: string,
    options: { returnErrorBody?: boolean } = {},
  ): Promise<VfdBillsResponse<T>> {
    const { billsUrl } = this.credentialPicker(environment);

    if (!billsUrl) {
      throw serviceConfigurationError(
        `VFD bills URL is not configured for ${environment}`,
      );
    }

    try {
      const response = await this.withTokenRetry(environment, (token) =>
        firstValueFrom(
          method === 'get'
            ? this.httpService.get<VfdBillsResponse<T>>(
                `${billsUrl}${path}`,
                axiosConfig(environment, token),
              )
            : this.httpService.post<VfdBillsResponse<T>>(
                `${billsUrl}${path}`,
                payload,
                axiosConfig(environment, token),
              ),
        ),
      );

      return response.data;
    } catch (error: unknown) {
      const errorBody = isAxiosError<VfdBillsResponse<T>>(error)
        ? error.response?.data
        : undefined;

      this.logBillsError(
        environment,
        operation,
        method,
        path,
        isAxiosError(error) ? error.response?.status : undefined,
        errorBody,
      );

      if (options.returnErrorBody && typeof errorBody?.status === 'string') {
        return errorBody;
      }

      throw providerError(
        CollectionProvider.VFD,
        operation,
        error,
        ErrorCode.SERVICE_ERROR,
      );
    }
  }

  private logBillsError(
    environment: string,
    operation: string,
    method: string,
    path: string,
    httpStatus: number | undefined,
    body: unknown,
  ) {
    this.logger.error(
      `VFD bills ${operation} ${environment} ${method.toUpperCase()} ${path} http=${httpStatus ?? 'none'} response=${JSON.stringify(body ?? null)}`,
    );
  }

  private credentialPicker(environment: string): {
    walletUrl: string;
    authUrl: string;
    consumerKey: string;
    lux_url: string;
    kycUrl: string;
    billsUrl: string;
    consumerSecret: string;
    pos_auth_username: string;
    pos_auth_password: string;
    card_url: string;
  } {
    const url =
      environment == RequestEnvironment.TEST
        ? process.env.VFD_DEV_WALLET_URL
        : process.env.VFD_LIVE_WALLET_URL;

    const lux_url =
      environment == RequestEnvironment.TEST
        ? process.env.VFD_LUX_DEV_BASE_URL
        : process.env.VFD_LUX_LIVE_BASE_URL;

    const card_url =
      environment == RequestEnvironment.TEST
        ? process.env.VFD_CARD_DEV_BASE_URL
        : process.env.VFD_CARD_LIVE_BASE_URL;

    const kycUrl =
      environment == RequestEnvironment.TEST
        ? process.env.VFD_DEV_KYC_URL
        : process.env.VFD_LIVE_KYC_URL;

    const billsUrl =
      environment == RequestEnvironment.TEST
        ? process.env.VFD_DEV_BILLS_URL
        : process.env.VFD_LIVE_BILLS_URL;

    const pos_auth_username =
      environment == RequestEnvironment.TEST
        ? process.env.VFD_LUX_DEV_USERNAME
        : process.env.VFD_LUX_LIVE_USERNAME;

    const pos_auth_password =
      environment == RequestEnvironment.TEST
        ? process.env.VFD_LUX_DEV_PASSWORD
        : process.env.VFD_LUX_LIVE_PASSWORD;

    const authUrl =
      environment == RequestEnvironment.TEST
        ? process.env.VFD_DEV_AUTH_URL
        : process.env.VFD_LIVE_AUTH_URL;

    const consumerKey =
      environment == RequestEnvironment.TEST
        ? process.env.VFD_DEV_CONSUMER_KEY
        : process.env.VFD_LIVE_CONSUMER_KEY;

    const consumerSecret =
      environment == RequestEnvironment.TEST
        ? process.env.VFD_DEV_CONSUMER_SECRET
        : process.env.VFD_LIVE_CONSUMER_SECRET;

    return {
      walletUrl: url,
      consumerKey,
      consumerSecret,
      authUrl,
      lux_url,
      kycUrl,
      billsUrl,
      pos_auth_password,
      pos_auth_username,
      card_url,
    };
  }

  private async vfdVirtualAccountGeneration(body: CreateVirtualAccountInput) {
    try {
      const totalAmount = MoneyValueConverter.fromKoboToNaira(body.amount);
      const credentials = this.credentialPicker(body.environment);

      const response = await this.withTokenRetry(body.environment, (token) =>
        firstValueFrom(
          this.httpService.post(
            `${credentials.walletUrl}/virtualaccount`,
            {
              amount: totalAmount.toString(),
              merchantName: body.accountName ?? 'CLEVIX CHECKOUT',
              merchantId: body.businessId,
              reference: body.reference,
              validityTime: `${body.validityTime ?? '2400'}`,
              amountValidation: body.amountValidation ?? 'A0',
            },
            axiosConfig(body.environment, token),
          ),
        ),
      );

      return response;
    } catch (error: any) {
      throw providerError(
        CollectionProvider.VFD,
        'createVirtualAccount',
        error,
        ErrorCode.ACCOUNT_CREATION_FAILED,
      );
    }
  }

  async initiateCardTransaction(
    body: CardInput,
  ): Promise<CardInitiationResponse> {
    try {
      const totalAmount = MoneyValueConverter.fromKoboToNaira(body.amount);
      const credentials = this.credentialPicker(body.environment);
      await this.logVfdCardEgressIp(body.environment, credentials.card_url);
      // return;
      const response = await this.withTokenRetry(body.environment, (token) =>
        firstValueFrom(
          this.httpService.post(
            `${credentials.card_url}/initiate/payment`,
            {
              amount: totalAmount,
              reference: `${body.reference}`,
              useExistingCard: false,
              cardNumber: body.cardNumber,
              cardPin: body.pin,
              cvv2: body.cvv2,
              expiryDate: body.expiryDate,
              narration: 'Payment for electronics',
              customerId: body.email,
            },
            axiosConfig(body.environment, token),
          ),
        ),
      );

      const responseData = response.data;
      const cardData = responseData?.data ?? {};
      const code = cardData?.code;

      this.logger.log(
        `VFD card initiation response reference=${body.reference} code=${code} cardData=${JSON.stringify(cardData)}`,
      );

      return {
        success: responseData?.success ?? false,
        code,
        reference: body.reference,
        message: responseData?.message ?? cardData?.narration,
        redirectUrl:
          cardData?.authType !== 'OTP' ? cardData?.redirectHtml : undefined,
        requiredOtp: cardData?.authType === 'OTP',
      };
    } catch (error: any) {
      throw providerError(
        CollectionProvider.VFD,
        'initiateCardTransaction',
        error,
        ErrorCode.PAYMENT_FAILED,
      );
    }
  }

  private async logVfdCardEgressIp(environment: string, cardUrl: string) {
    const ipCheckConfig = axiosConfig(environment, '');
    delete ipCheckConfig.headers;

    try {
      const response = await firstValueFrom(
        this.httpService.get<{ ip?: string }>(
          'https://api.ipify.org?format=json',
          ipCheckConfig,
        ),
      );
      const cardHost = new URL(cardUrl).host;
      const proxyHost = this.getProxyHost(environment);

      this.logger.log(
        `VFD card request egress IP: ${response.data?.ip ?? 'unknown'}; targetHost=${cardHost}; proxyHost=${proxyHost ?? 'none'}`,
      );
    } catch (error: any) {
      this.logger.warn(
        `Unable to resolve VFD card request egress IP: ${error?.message ?? 'unknown error'}`,
      );
    }
  }

  private getProxyHost(environment: string): string | undefined {
    if (environment !== RequestEnvironment.LIVE) {
      return undefined;
    }

    const proxyUrl = process.env.QUOTAGUARDSTATIC_URL;
    if (!proxyUrl) {
      return 'not configured';
    }

    try {
      return new URL(proxyUrl).host;
    } catch {
      return 'invalid QUOTAGUARDSTATIC_URL';
    }
  }

  async validateCardotp(body: CardOtpInput): Promise<CardOtpResponse> {
    try {
      const credentials = this.credentialPicker(body.environment);

      const response = await this.withTokenRetry(body.environment, (token) =>
        firstValueFrom(
          this.httpService.post(
            `${credentials.card_url}/validate-otp`,
            {
              otp: body.otp?.trim(),
              reference: `${body.reference}`,
            },
            axiosConfig(body.environment, token),
          ),
        ),
      );

      const responseData = response.data;
      const cardData = responseData?.data ?? {};

      return {
        success: responseData?.success ?? false,
        code: cardData?.code,
        message: responseData?.message ?? cardData?.narration,
      };
    } catch (error: any) {
      throw providerError(
        CollectionProvider.VFD,
        'validateCardOtp',
        error,
        ErrorCode.PAYMENT_FAILED,
      );
    }
  }

  private isExistingClientResponse(
    data: any,
  ): data is { data: { accountNo: string } } {
    return (
      typeof data?.message === 'string' &&
      data.message.trim().toLowerCase() === 'client account exists' &&
      typeof data?.data?.accountNo === 'string' &&
      data.data.accountNo.trim() !== ''
    );
  }

  private async recoverExistingCorporateAccount(
    body: CreateCorporateStaticAccount,
    accountNo: string,
  ): Promise<{ accountNumber: string; accountName: string }> {
    const account = await this.recoverExistingStaticAccount(
      body.environment,
      accountNo,
      'createCorporateStaticAccount',
    );

    return {
      accountNumber: account.accountNumber,
      accountName: body.companyName,
    };
  }

  private async recoverExistingStaticAccount(
    environment: string,
    accountNo: string,
    operation = 'createIndividualStaticAccount',
  ): Promise<IndividualStaticAccountResult> {
    const account = await this.vfdsenderaccountEnquiry(environment, accountNo);

    if (!account?.accountNo) {
      throw providerResponseError(
        CollectionProvider.VFD,
        operation,
        { message: `Enquiry returned no account for ${accountNo}` },
        ErrorCode.ACCOUNT_CREATION_FAILED,
      );
    }

    this.logger.warn(
      `VFD ${operation} recovered existing account accountNo=${account.accountNo}`,
    );

    return { accountNumber: account.accountNo, accountName: account.client };
  }

  private async individualStaticAccountCreation(
    body: CreateIndividualStaticAccount,
  ): Promise<IndividualStaticAccountResult> {
    try {
      const queryParams = new URLSearchParams();
      const credentials = this.credentialPicker(body.environment);
      const { bvn, address, dob, nin } = body;
      if (bvn) queryParams.append('bvn', bvn);
      if (dob) queryParams.append('dateOfBirth', dobNormalize(dob));
      if (nin) queryParams.append('nin', nin);
      if (address) queryParams.append('address', address);
      const response = await this.withTokenRetry(body.environment, (token) =>
        firstValueFrom(
          this.httpService.post(
            `${credentials.walletUrl}/client/tiers/individual?${queryParams.toString()}`,
            {},
            axiosConfig(body.environment, token, this.ACCOUNT_CREATION_TIMEOUT),
          ),
        ),
      );
      if (this.isExistingClientResponse(response.data)) {
        return {
          ...(await this.recoverExistingStaticAccount(
            body.environment,
            response.data.data.accountNo,
          )),
          providerResponse: response.data,
        };
      }
      if (response.data.status != '00') {
        throw providerResponseError(
          CollectionProvider.VFD,
          'createIndividualStaticAccount',
          response.data,
          this.accountCreationErrorCode(response.data),
        );
      }
      return {
        firstName: response.data.data.firstname,
        lastName: response.data.data.lastname,
        middleName: response.data.data.middlename,
        currentTier: response.data.data.currentTier,
        accountNumber: response.data.data.accountNo,
        providerResponse: response.data,
      };
    } catch (error: any) {
      const errorData = isAxiosError(error) ? error.response?.data : undefined;
      if (this.isExistingClientResponse(errorData)) {
        return {
          ...(await this.recoverExistingStaticAccount(
            body.environment,
            errorData.data.accountNo,
          )),
          providerResponse: errorData,
        };
      }
      throw providerError(
        CollectionProvider.VFD,
        'createIndividualStaticAccount',
        error,
        this.accountCreationErrorCode(errorData),
      );
    }
  }

  private accountCreationErrorCode(body: unknown): ErrorCode {
    const status = (body as { status?: unknown } | undefined)?.status;

    return status === this.VFD_PROVIDER_TIMEOUT_CODE
      ? ErrorCode.SERVICE_UNAVAILABLE
      : ErrorCode.ACCOUNT_CREATION_FAILED;
  }

  private async BusinessStaticAccountCreation(
    body: CreateCorporateStaticAccount,
  ) {
    try {
      const credentials = this.credentialPicker(body.environment);
      const {
        bvn,
        address,
        businessType,
        nin,
        state,
        rcNumber,
        companyName,
        incorporationDate,
      } = body;
      const response = await this.withTokenRetry(body.environment, (token) =>
        firstValueFrom(
          this.httpService.post(
            `${credentials.walletUrl}/client/tiers/corporate`,
            {
              rcNumber,
              companyName,
              incorporationDate: incorporationDate,
              bvn,
              tin: '',
              nin,
              address,
              businessType,
              state,
            },
            axiosConfig(body.environment, token, this.ACCOUNT_CREATION_TIMEOUT),
          ),
        ),
      );

      if (this.isExistingClientResponse(response.data)) {
        return await this.recoverExistingCorporateAccount(
          body,
          response.data.data.accountNo,
        );
      }
      if (response.data.status != '00') {
        throw providerResponseError(
          CollectionProvider.VFD,
          'createCorporateStaticAccount',
          response.data,
          this.accountCreationErrorCode(response.data),
        );
      }
      return {
        accountName: response.data.data.accountName,
        accountNumber: response.data.data.accountNo,
      };
    } catch (error: any) {
      const errorData = isAxiosError(error) ? error.response?.data : undefined;
      if (this.isExistingClientResponse(errorData)) {
        return await this.recoverExistingCorporateAccount(
          body,
          errorData.data.accountNo,
        );
      }
      throw providerError(
        CollectionProvider.VFD,
        'createCorporateStaticAccount',
        error,
        this.accountCreationErrorCode(errorData),
      );
    }
  }

  async withTokenRetry<T>(
    environment: string,
    fn: (token: string) => Promise<T>,
  ): Promise<T> {
    const token = await this.getTokenFromCache(environment);
    let result: T;

    try {
      result = await fn(token);
    } catch (error: any) {
      if (!this.isTokenError(error?.response?.status, error?.response?.data)) {
        throw error;
      }

      return fn(await this.refreshToken(environment, token));
    }

    if (this.isTokenError(undefined, (result as { data?: unknown })?.data)) {
      return fn(await this.refreshToken(environment, token));
    }

    return result;
  }

  private isTokenError(httpStatus: number | undefined, body: unknown) {
    if (httpStatus === 401 || httpStatus === 403) {
      return true;
    }

    const message = (body as { message?: unknown } | undefined)?.message;

    return (
      typeof message === 'string' &&
      message.trim().toLowerCase() === this.INVALID_TOKEN_MESSAGE
    );
  }

  private async getTokenFromCache(environment: string): Promise<string> {
    const cachedToken = await this.redis.retrieveData(
      this.tokenCacheKey(environment),
    );

    return cachedToken ?? this.refreshToken(environment, null);
  }

  private async refreshToken(
    environment: string,
    staleToken: string | null,
    deadline = Date.now() + this.TOKEN_REFRESH_WAIT_MS,
  ): Promise<string> {
    const cacheKey = this.tokenCacheKey(environment);
    const cachedToken = await this.redis.retrieveData(cacheKey);

    if (cachedToken && cachedToken !== staleToken) {
      return cachedToken;
    }

    const lockKey = `lock:${cacheKey}`;
    const lockToken = await this.redis.acquireLock(
      lockKey,
      this.TOKEN_REFRESH_LOCK_TTL_MS,
    );

    if (lockToken) {
      try {
        const currentToken = await this.redis.retrieveData(cacheKey);

        if (currentToken && currentToken !== staleToken) {
          return currentToken;
        }

        return await this.vfdAuth(environment);
      } finally {
        await this.redis.releaseLock(lockKey, lockToken).catch(() => undefined);
      }
    }

    if (Date.now() >= deadline) {
      throw providerResponseError(
        CollectionProvider.VFD,
        'auth',
        { message: 'Timed out waiting for token refresh' },
        ErrorCode.SERVICE_CONFIGURATION_ERROR,
      );
    }

    await new Promise((resolve) =>
      setTimeout(resolve, this.TOKEN_REFRESH_POLL_MS),
    );

    return this.refreshToken(environment, staleToken, deadline);
  }

  private tokenCacheKey(environment: string) {
    return `${this.AUTH_CACHE_KEY}_${environment}`;
  }

  private async vfdAuth(environment: string): Promise<string> {
    let accessToken: string | undefined;

    try {
      const credentials = this.credentialPicker(environment);
      const { authUrl, consumerKey, consumerSecret } = credentials;

      const response = await firstValueFrom(
        this.httpService.post<{ data?: { access_token?: string } }>(
          `${authUrl}/wallet2/token`,
          {
            consumerSecret,
            consumerKey,
            validityTime: '-1',
          },
          // axiosConfig(environment, ''),
        ),
      );

      accessToken = response?.data?.data?.access_token;
    } catch (error: any) {
      throw providerError(
        CollectionProvider.VFD,
        'auth',
        error,
        ErrorCode.SERVICE_CONFIGURATION_ERROR,
      );
    }

    if (!accessToken) {
      throw providerResponseError(
        CollectionProvider.VFD,
        'auth',
        { message: 'Token response had no access_token' },
        ErrorCode.SERVICE_CONFIGURATION_ERROR,
      );
    }

    await this.redis.storeData(
      this.tokenCacheKey(environment),
      accessToken,
      this.TOKEN_CACHE_TTL_SECONDS,
    );

    return accessToken;
  }

  async vfdBankList() {
    try {
      const credentials = this.credentialPicker('LIVE');
      const response = await this.withTokenRetry('LIVE', (token) =>
        firstValueFrom(
          this.httpService.get(`${credentials.walletUrl}/bank`, {
            headers: { AccessToken: token },
          }),
        ),
      );
      return response.data.data.bank;
    } catch (error: any) {
      throw providerError(
        CollectionProvider.VFD,
        'bankList',
        error,
        ErrorCode.SERVICE_ERROR,
      );
    }
  }

  async vfdTransfer(body: TransferQueJobData) {
    const response = await this.vfdsenderaccountEnquiry(
      body.environment,
      body.senderAccount,
    );
    const query: AccountValidation = {
      accountNumber: body.accountNumber,
      bankCode: body.bankCode,
    };
    const recieverDetails = await this.vfdAccountValidation(
      body.environment,
      query,
    );
    const { accountNo, client, clientId, accountId } = response;
    const accountConcat = `${accountNo}${body.accountNumber}`;
    const signature = crypto
      .createHash('sha512')
      .update(accountConcat)
      .digest('hex');
    const payload = {
      fromAccount: accountNo,
      fromClientId: clientId,
      fromClient: client,
      fromSavingsId: accountId,
      fromBvn: '',
      toClientId: recieverDetails.data.clientId,
      toClient: recieverDetails.data.name,
      toSavingsId: recieverDetails.data.account.id,
      toSession: recieverDetails.data.account.id,
      toBvn: recieverDetails.data.bvn,
      toAccount: body.accountNumber,
      toBank: body.bankCode,
      signature,
      amount: MoneyValueConverter.fromKoboToNaira(body.amount),
      remark: body.narration,
      transferType: body.bankCode == '999999' ? 'intra' : 'inter',
      reference: body.reference,
    };
    try {
      const credentials = this.credentialPicker(body.environment);
      const response = await this.withTokenRetry(body.environment, (token) =>
        firstValueFrom(
          this.httpService.post(
            `${credentials.walletUrl}/transfer`,
            payload,
            axiosConfig(body.environment, token),
          ),
        ),
      );
      return response.data;
    } catch (error: any) {
      throw providerError(
        CollectionProvider.VFD,
        'transfer',
        error,
        ErrorCode.TRANSFER_FAILED,
      );
    }
  }

  async vfdsenderaccountEnquiry(
    environment: string,
    senderAccountNo: string,
  ): Promise<{
    clientId: string;
    accountId: string;
    client: string;
    accountBalance: string;
    accountNo: string;
  }> {
    try {
      const credentials = this.credentialPicker(environment);
      const queryParams = new URLSearchParams();
      if (senderAccountNo) queryParams.append('accountNumber', senderAccountNo);
      const response = await this.withTokenRetry(environment, (token) =>
        firstValueFrom(
          this.httpService.get(
            `${credentials.walletUrl}/account/enquiry?${queryParams.toString()}`,
            axiosConfig(environment, token),
          ),
        ),
      );
      const { accountNo, client, clientId, accountId, accountBalance } =
        response.data.data;
      return { clientId, client, accountNo, accountId, accountBalance };
    } catch (error: any) {
      this.logger.error(
        JSON.stringify(error?.response?.data ?? { message: error?.message }),
      );
    }
  }

  async vfdAccountValidation(environment: string, query: AccountValidation) {
    try {
      const credentials = this.credentialPicker(environment);
      const response = await this.withTokenRetry(environment, (token) =>
        firstValueFrom(
          this.httpService.get(
            `${credentials.walletUrl}/transfer/recipient?accountNo=${
              query.accountNumber
            }&bank=${query.bankCode}&transfer_type=${
              query.bankCode == '999999' ? 'intra' : 'inter'
            }`,

            axiosConfig(environment, token),
          ),
        ),
      );
      return response.data;
    } catch (error: any) {
      throw providerError(
        CollectionProvider.VFD,
        'accountValidation',
        error,
        error?.response?.status == 404
          ? ErrorCode.ACCOUNT_NOT_FOUND
          : ErrorCode.INVALID_ACCOUNT_NUMBER,
      );
    }
  }

  async transactionStatusQuery(
    input: TransactionStatusQuery,
  ): Promise<TransactionQueryStatus> {
    const { reference, environment } = input;

    try {
      const credentials = this.credentialPicker(environment);
      const response = await this.withTokenRetry(environment, (token) =>
        firstValueFrom(
          this.httpService.get(
            `${credentials.walletUrl}/transactions?reference=${encodeURIComponent(reference)}`,
            axiosConfig(environment, token),
          ),
        ),
      );

      return this.toTransactionQueryStatus(reference, response.data);
    } catch (error: any) {
      const errorData = isAxiosError(error) ? error.response?.data : undefined;

      if (errorData?.status) {
        return this.toTransactionQueryStatus(reference, errorData);
      }

      this.logger.error(
        `VFD transactionStatusQuery failed reference=${reference} response=${JSON.stringify(
          errorData ?? { message: error?.message },
        )}`,
      );

      return {
        status: TransferStatusResult.PENDING,
        sessionId: null,
        reference,
      };
    }
  }

  private toTransactionQueryStatus(
    reference: string,
    body: any,
  ): TransactionQueryStatus {
    const queryStatus = body?.status;

    if (queryStatus === '108') {
      return {
        status: TransferStatusResult.NOT_FOUND,
        providerStatus: queryStatus,
        sessionId: null,
        reference,
      };
    }

    if (queryStatus !== '00') {
      this.logger.error(
        `VFD transactionStatusQuery unexpected response reference=${reference} response=${JSON.stringify(body)}`,
      );

      return {
        status: TransferStatusResult.PENDING,
        sessionId: null,
        reference,
      };
    }

    const transactionStatus = body?.data?.transactionStatus;
    const status = this.toTransferStatusResult(transactionStatus);

    if (
      status === TransferStatusResult.PENDING &&
      transactionStatus &&
      !this.VFD_PENDING_TRANSFER_CODES.includes(transactionStatus)
    ) {
      this.logger.warn(
        `VFD transactionStatusQuery unrecognised transactionStatus=${transactionStatus} reference=${reference}`,
      );
    }

    return {
      status,
      providerStatus: transactionStatus,
      sessionId: body?.data?.sessionId || null,
      reference,
    };
  }

  private toTransferStatusResult(
    providerStatus?: string,
  ): TransferStatusResult {
    if (providerStatus === '00') {
      return TransferStatusResult.SUCCESS;
    }

    if (this.VFD_FAILED_TRANSFER_CODES.includes(providerStatus)) {
      return TransferStatusResult.FAILED;
    }

    return TransferStatusResult.PENDING;
  }

  async bvnImageMatch(input: {
    bvn: string;
    base64Image: string;
    environment: string;
  }): Promise<{
    match: boolean;
    confidence?: number;
    raw: unknown;
    bvn: string;
  }> {
    try {
      const credentials = this.credentialPicker(input.environment);
      const response = await this.withTokenRetry(input.environment, (token) =>
        firstValueFrom(
          this.httpService.post(
            `${credentials.kycUrl}/image/match`,
            {
              bvn: input.bvn,
              base64Image: input.base64Image,
            },
            axiosConfig(input.environment, token),
          ),
        ),
      );

      return {
        match: response.data?.data?.isMatch ?? false,
        confidence: response.data?.data?.similarityScore,
        bvn: response.data?.data?.bvn,
        raw: response.data,
      };
    } catch (error: any) {
      throw providerError(
        CollectionProvider.VFD,
        'bvnImageMatch',
        error,
        ErrorCode.KYC_VERIFICATION_FAILED,
      );
    }
  }
}
