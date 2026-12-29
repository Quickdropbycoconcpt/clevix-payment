import { DataSource, EntityManager, IsNull, Not } from 'typeorm';
import AppDataSource from '../database/typeorm.data-source';
import { Billers } from '../../modules/Api/bills-payment/entity/billers.entity';
import { ProviderBillers } from '../../modules/Api/bills-payment/entity/provider-billers.entity';
import { BillsProvider } from '../../modules/Api/bills-payment/types/bills-provider';
import { PlatformFeeConfiguration } from '../../modules/fees-configuration/entity/platformFee_config.entity';
import { MerchantPricing } from '../../modules/fees-configuration/entity/merchant_pricing.entity';
import {
  BillCategory,
  FeeType,
  RequestEnvironment,
  TransactionSource,
} from '../../shared/enum';

type ProviderLink = {
  providerCode: string;
  itemCode?: string;
};

type CatalogBiller = {
  code: string;
  name: string;
  category: BillCategory;
  hasPlans?: boolean;
  requiresValidation?: boolean;
  requiresPhoneNumber?: boolean;
  minAmount?: string | null;
  maxAmount?: string | null;
  isActive?: boolean;
  links: Partial<
    Record<BillsProvider, Partial<Record<RequestEnvironment, ProviderLink[]>>>
  >;
};

type ProviderCost = {
  useFlatFee: boolean;
  providerFeeType: FeeType;
  providerPercentageFee: number;
  providerPercentageFeeCap: number;
  providerflatFee: number;
};

type MerchantPrice = {
  feeType: FeeType;
  useFlatFee: boolean;
  flatFee: number;
  percentageFee: number;
  percentageFeeCap: number;
};

const allEnvironments = (
  ...links: ProviderLink[]
): Record<RequestEnvironment, ProviderLink[]> => ({
  [RequestEnvironment.TEST]: links,
  [RequestEnvironment.LIVE]: links,
});

const withMonnifyLive = (
  biller: CatalogBiller,
  ...links: ProviderLink[]
): CatalogBiller => ({
  ...biller,
  links: {
    ...biller.links,
    [BillsProvider.MONNIFY]: { [RequestEnvironment.LIVE]: links },
  },
});

const monnifyLiveOnly = (
  biller: CatalogBiller,
  ...links: ProviderLink[]
): CatalogBiller => ({
  ...biller,
  links: { [BillsProvider.MONNIFY]: { [RequestEnvironment.LIVE]: links } },
});

const betting = (
  code: string,
  name: string,
  billerCode: string,
): CatalogBiller =>
  monnifyLiveOnly(
    {
      code,
      name,
      category: BillCategory.BETTING,
      requiresValidation: true,
      links: {},
    },
    { providerCode: `${billerCode}:BETTING` },
  );

const AIRTIME_LIMITS = { minAmount: '5000', maxAmount: '5000000' };
const ELECTRICITY_LIMITS = { minAmount: '100000', maxAmount: '50000000' };

const airtime = (
  code: string,
  name: string,
  ...links: ProviderLink[]
): CatalogBiller => ({
  code,
  name,
  category: BillCategory.AIRTIME,
  ...AIRTIME_LIMITS,
  links: { [BillsProvider.VFD]: allEnvironments(...links) },
});

const data = (
  code: string,
  name: string,
  ...links: ProviderLink[]
): CatalogBiller => ({
  code,
  name,
  category: BillCategory.DATA,
  hasPlans: true,
  links: { [BillsProvider.VFD]: allEnvironments(...links) },
});

const electricity = (
  code: string,
  name: string,
  ...links: ProviderLink[]
): CatalogBiller => ({
  code,
  name,
  category: BillCategory.ELECTRICITY,
  requiresValidation: true,
  ...ELECTRICITY_LIMITS,
  links: { [BillsProvider.VFD]: allEnvironments(...links) },
});

export const billsCatalog: CatalogBiller[] = [
  withMonnifyLive(
    airtime(
      'mtn-airtime',
      'MTN Airtime',
      { providerCode: 'MTN_NIGERIA2' },
      { providerCode: 'CS_MTN' },
    ),
    { providerCode: 'MTN:AIRTIME', itemCode: '13' },
  ),
  withMonnifyLive(
    airtime('airtel-airtime', 'Airtel Airtime', {
      providerCode: 'AIRTEL_NIGERIA',
    }),
    { providerCode: 'AIRTEL:AIRTIME', itemCode: '11' },
  ),
  withMonnifyLive(
    airtime(
      'glo-airtime',
      'Glo Airtime',
      { providerCode: 'glong' },
      { providerCode: 'GLO_VBANK' },
    ),
    { providerCode: 'GLO:AIRTIME', itemCode: '12' },
  ),
  withMonnifyLive(
    airtime('9mobile-airtime', '9mobile Airtime', {
      providerCode: '9MOBILE_NIGERIA',
    }),
    { providerCode: '9MOBILE:AIRTIME', itemCode: '14' },
  ),

  withMonnifyLive(
    data(
      'mtn-data',
      'MTN Data',
      { providerCode: 'MTN_NIGERIA_DATA' },
      { providerCode: 'MTN_NIGERIA2_DATA' },
    ),
    { providerCode: 'MTN:DATA_BUNDLE' },
  ),
  withMonnifyLive(
    data(
      'airtel-data',
      'Airtel Data',
      { providerCode: 'AIRTEL_VBANK_DATA' },
      { providerCode: 'AIRTEL_NIGERIA_DATA' },
    ),
    { providerCode: 'AIRTEL:DATA_BUNDLE' },
  ),
  withMonnifyLive(
    data('glo-data', 'Glo Data', { providerCode: 'GLO_VBANK_DATA' }),
    { providerCode: 'GLO:DATA_BUNDLE' },
  ),
  withMonnifyLive(
    data('9mobile-data', '9mobile Data', {
      providerCode: '9MOBILE_NIGERIA_DATA',
    }),
    { providerCode: '9MOBILE:DATA_BUNDLE' },
  ),

  {
    code: 'dstv',
    name: 'DStv',
    category: BillCategory.CABLE_TV,
    hasPlans: true,
    requiresValidation: true,
    links: {
      [BillsProvider.VFD]: allEnvironments(
        { providerCode: 'dstv' },
        { providerCode: 'DSTV_CORALPAY' },
      ),
      [BillsProvider.MONNIFY]: {
        [RequestEnvironment.LIVE]: [{ providerCode: 'biller-dstv:CABLE_TV' }],
      },
    },
  },
  {
    code: 'showmax',
    name: 'Showmax',
    category: BillCategory.CABLE_TV,
    hasPlans: true,
    requiresPhoneNumber: true,
    links: {
      [BillsProvider.VFD]: allEnvironments({ providerCode: 'dstvshowmax' }),
      [BillsProvider.MONNIFY]: {
        [RequestEnvironment.LIVE]: [
          { providerCode: 'biller-showmax:CABLE_TV' },
        ],
      },
    },
  },

  {
    code: 'jamb',
    name: 'JAMB',
    category: BillCategory.EDUCATION,
    hasPlans: true,
    requiresValidation: true,
    links: {
      [BillsProvider.VFD]: allEnvironments({ providerCode: 'JAMB_CORALPAY' }),
      [BillsProvider.MONNIFY]: {
        [RequestEnvironment.LIVE]: [{ providerCode: 'biller-jamb:EDUCATION' }],
      },
    },
  },

  withMonnifyLive(
    electricity(
      'ikedc-prepaid',
      'Ikeja Electric Prepaid',
      { providerCode: 'IKEDC', itemCode: 'IKEDC_PREPAID' },
      {
        providerCode: 'OFFLINE_PREPAID_IKEDC',
        itemCode: 'OFFLINE_PREPAID_IKEDC',
      },
    ),
    {
      providerCode: 'biller-ikedc-pre:ELECTRICITY',
      itemCode: 'product-ikedc-pre',
    },
  ),
  withMonnifyLive(
    electricity(
      'ikedc-postpaid',
      'Ikeja Electric Postpaid',
      { providerCode: 'IKEDC', itemCode: 'IKEDC_POSTPAID' },
      {
        providerCode: 'OFFLINE_POSTPAID_IKEDC',
        itemCode: 'OFFLINE_POSTPAID_IKEDC',
      },
    ),
    {
      providerCode: 'biller-ikedc-post:ELECTRICITY',
      itemCode: 'product-ikedc-post',
    },
  ),
  withMonnifyLive(
    electricity('ekedc-prepaid', 'Eko Electricity Prepaid', {
      providerCode: 'EKEDC',
      itemCode: 'EKEDC_PREPAID',
    }),
    {
      providerCode: 'biller-ekedc-pre:ELECTRICITY',
      itemCode: 'product-ekedc-pre',
    },
  ),
  withMonnifyLive(
    electricity('ekedc-postpaid', 'Eko Electricity Postpaid', {
      providerCode: 'EKEDC',
      itemCode: 'EKEDC_POSTPAID',
    }),
    {
      providerCode: 'biller-ekedc-post:ELECTRICITY',
      itemCode: 'product-ekedc-post',
    },
  ),
  withMonnifyLive(
    electricity('aedc-prepaid', 'Abuja Electricity Prepaid', {
      providerCode: 'AEDC',
      itemCode: 'AEDC_PREPAID',
    }),
    {
      providerCode: 'biller-aedc-pre:ELECTRICITY',
      itemCode: 'product-aedc-pre',
    },
  ),
  withMonnifyLive(
    electricity('aedc-postpaid', 'Abuja Electricity Postpaid', {
      providerCode: 'AEDC',
      itemCode: 'AEDC_POSTPAID',
    }),
    {
      providerCode: 'biller-aedc-post:ELECTRICITY',
      itemCode: 'product-aedc-post',
    },
  ),
  withMonnifyLive(
    electricity(
      'kaedco-prepaid',
      'Kaduna Electric Prepaid',
      { providerCode: 'KAEDCO', itemCode: 'KAEDCO_PREPAID' },
      { providerCode: 'AEDC', itemCode: 'KAEDCO_PREPAID' },
    ),
    {
      providerCode: 'biller-knedc-pre:ELECTRICITY',
      itemCode: 'product-knedc-pre',
    },
  ),
  withMonnifyLive(
    electricity(
      'kaedco-postpaid',
      'Kaduna Electric Postpaid',
      { providerCode: 'KAEDCO', itemCode: 'KAEDCO_POSTPAID' },
      { providerCode: 'AEDC', itemCode: 'KAEDCO_POSTPAID' },
    ),
    {
      providerCode: 'biller-knedc-post:ELECTRICITY',
      itemCode: 'product-knedc-post',
    },
  ),
  withMonnifyLive(
    electricity(
      'ibedc-prepaid',
      'Ibadan Electricity Prepaid',
      { providerCode: 'IBEDC', itemCode: 'IBEDC_PREPAID' },
      { providerCode: 'BEDC', itemCode: 'IBEDC_PREPAID' },
    ),
    {
      providerCode: 'biller-ibedc-pre:ELECTRICITY',
      itemCode: 'product-ibedc-pre',
    },
  ),
  withMonnifyLive(
    electricity(
      'ibedc-postpaid',
      'Ibadan Electricity Postpaid',
      { providerCode: 'IBEDC', itemCode: 'IBEDC_POSTPAID' },
      { providerCode: 'BEDC', itemCode: 'IBEDC_POSTPAID' },
    ),
    {
      providerCode: 'biller-ibedc-post:ELECTRICITY',
      itemCode: 'product-ibedc-post',
    },
  ),
  withMonnifyLive(
    electricity('eedc-prepaid', 'Enugu Electricity Prepaid', {
      providerCode: 'EEDC',
      itemCode: 'ENUGU_PREPAID',
    }),
    {
      providerCode: 'biller-eedc-pre:ELECTRICITY',
      itemCode: 'product-eedc-pre',
    },
  ),
  withMonnifyLive(
    electricity('eedc-postpaid', 'Enugu Electricity Postpaid', {
      providerCode: 'EEDC',
      itemCode: 'ENUGU_POSTPAID',
    }),
    {
      providerCode: 'biller-eedc-post:ELECTRICITY',
      itemCode: 'product-eedc-post',
    },
  ),
  withMonnifyLive(
    electricity('bedc-prepaid', 'Benin Electricity Prepaid', {
      providerCode: 'BEDC',
      itemCode: 'BEDC_PREPAID',
    }),
    { providerCode: 'bedc:ELECTRICITY', itemCode: 'bedc_prepaid' },
  ),
  withMonnifyLive(
    electricity('bedc-postpaid', 'Benin Electricity Postpaid', {
      providerCode: 'BEDC',
      itemCode: 'BEDC_POSTPAID',
    }),
    { providerCode: 'bedc:ELECTRICITY', itemCode: 'bedc_postpaid' },
  ),
  withMonnifyLive(
    electricity('jedc-prepaid', 'Jos Electricity Prepaid', {
      providerCode: 'JEDC',
      itemCode: 'JEDC_PREPAID',
    }),
    {
      providerCode: 'biller-jedc-pre:ELECTRICITY',
      itemCode: 'product-jedc-pre',
    },
  ),
  withMonnifyLive(
    electricity('jedc-postpaid', 'Jos Electricity Postpaid', {
      providerCode: 'JEDC',
      itemCode: 'JEDC_POSTPAID',
    }),
    {
      providerCode: 'biller-jedc-post:ELECTRICITY',
      itemCode: 'product-jedc-post',
    },
  ),
  withMonnifyLive(
    electricity('kedco-prepaid', 'Kano Electricity Prepaid', {
      providerCode: 'KEDCO',
      itemCode: 'KEDCO_PREPAID',
    }),
    {
      providerCode: 'biller-kedc-pre:ELECTRICITY',
      itemCode: 'product-kedc-pre',
    },
  ),
  electricity('kedco-postpaid', 'Kano Electricity Postpaid', {
    providerCode: 'KEDCO',
    itemCode: 'KEDCO_POSTPAID',
  }),
  withMonnifyLive(
    electricity('yedc-prepaid', 'Yola Electricity Prepaid', {
      providerCode: 'YEDC',
      itemCode: 'YEDC_PREPAID',
    }),
    {
      providerCode: 'biller-yola-pre:ELECTRICITY',
      itemCode: 'product-yola-pre',
    },
  ),
  withMonnifyLive(
    electricity('yedc-postpaid', 'Yola Electricity Postpaid', {
      providerCode: 'YEDC',
      itemCode: 'YEDC_POSTPAID',
    }),
    {
      providerCode: 'biller-yola-post:ELECTRICITY',
      itemCode: 'product-yola-post',
    },
  ),
  monnifyLiveOnly(
    electricity('phed-prepaid', 'Port Harcourt Electricity Prepaid'),
    {
      providerCode: 'biller-phedc-pre:ELECTRICITY',
      itemCode: 'product-phedc-pre',
    },
  ),
  monnifyLiveOnly(
    electricity('phed-postpaid', 'Port Harcourt Electricity Postpaid'),
    {
      providerCode: 'biller-phedc-post:ELECTRICITY',
      itemCode: 'product-phedc-post',
    },
  ),
  monnifyLiveOnly(electricity('aba-prepaid', 'Aba Electricity Prepaid'), {
    providerCode: 'biller-aba-pre:ELECTRICITY',
    itemCode: 'prd-aba-pre',
  }),
  monnifyLiveOnly(electricity('aba-postpaid', 'Aba Electricity Postpaid'), {
    providerCode: 'biller-aba-post:ELECTRICITY',
    itemCode: 'prd-aba-post',
  }),
  monnifyLiveOnly(
    {
      code: 'startimes',
      name: 'StarTimes',
      category: BillCategory.CABLE_TV,
      hasPlans: true,
      requiresValidation: true,
      links: {},
    },
    { providerCode: 'biller-startimes:CABLE_TV' },
  ),

  betting('bet9ja', 'Bet9ja', 'BET9JA'),
  betting('sportybet', 'SportyBet', 'biller-sporty-bet'),
  betting('betking', 'BetKing', 'biller-bet-king'),
  betting('1xbet', '1xBet', 'biller-1x-bet'),
  betting('nairabet', 'NairaBet', 'biller-nairabet'),
  betting('betway', 'BetWay', 'biller-bet-way'),
  betting('merrybet', 'MerryBet', 'biller-merry-bet'),
  betting('bangbet', 'BangBet', 'biller-bang-bet'),
  betting('betland', 'BetLand', 'biller-bet-land'),
  betting('naijabet', 'NaijaBet', 'biller-naija-bet'),
  betting('ilotbet', 'iLOTBet', 'biller-ilotbet'),
  betting('msport', 'MSport', 'biller-m-sport'),
  betting('betpawa', 'BetPawa', 'biller-betpawa'),
];

export const catalogProviderCodes = (
  provider: string,
  environment: string,
): Set<string> =>
  new Set(
    billsCatalog
      .flatMap(
        (entry) =>
          entry.links[provider as BillsProvider]?.[
            environment as RequestEnvironment
          ] ?? [],
      )
      .map((link) => link.providerCode),
  );

const commission = (rate: number, capNaira = 0): ProviderCost => ({
  useFlatFee: false,
  providerFeeType: FeeType.DISCOUNT,
  providerPercentageFee: rate,
  providerPercentageFeeCap: capNaira,
  providerflatFee: 0,
});

const merchantDiscount = (rate: number, capNaira = 0): MerchantPrice => ({
  feeType: FeeType.DISCOUNT,
  useFlatFee: false,
  flatFee: 0,
  percentageFee: rate,
  percentageFeeCap: capNaira,
});

const prepaidAndPostpaid = <T>(disco: string, price: T): Record<string, T> => ({
  [`${disco}-prepaid`]: price,
  [`${disco}-postpaid`]: price,
});

export const billsProviderCosts: Partial<
  Record<BillsProvider, Record<string, ProviderCost>>
> = {
  [BillsProvider.VFD]: {
    'mtn-airtime': commission(0.018),
    'mtn-data': commission(0.018),
    'airtel-airtime': commission(0.02),
    'airtel-data': commission(0.02),
    'glo-airtime': commission(0.03),
    'glo-data': commission(0.03),
    '9mobile-airtime': commission(0.025),
    '9mobile-data': commission(0.025),

    dstv: commission(0.01),
    showmax: commission(0.01),

    jamb: commission(0.02),

    ...prepaidAndPostpaid('aedc', commission(0.01)),
    ...prepaidAndPostpaid('ekedc', commission(0.005)),
    ...prepaidAndPostpaid('eedc', commission(0.012)),
    ...prepaidAndPostpaid('ibedc', commission(0.0045)),
    ...prepaidAndPostpaid('ikedc', commission(0.005)),
    ...prepaidAndPostpaid('jedc', commission(0.0045)),
    ...prepaidAndPostpaid('kaedco', commission(0.006)),
    ...prepaidAndPostpaid('kedco', commission(0.006)),
    ...prepaidAndPostpaid('bedc', commission(0.01, 800)),
    ...prepaidAndPostpaid('yedc', commission(0.005, 800)),
  },
  [BillsProvider.MONNIFY]: {
    'mtn-airtime': commission(0.03),
    'mtn-data': commission(0.03),
    'airtel-airtime': commission(0.03),
    'airtel-data': commission(0.03),
    'glo-airtime': commission(0.05),
    'glo-data': commission(0.05),
    '9mobile-airtime': commission(0.045),
    '9mobile-data': commission(0.045),

    dstv: commission(0.01),
    startimes: commission(0.01),

    jamb: commission(0.015),

    ...prepaidAndPostpaid('aedc', commission(0.015)),
    ...prepaidAndPostpaid('ekedc', commission(0.01)),
    ...prepaidAndPostpaid('eedc', commission(0.01)),
    ...prepaidAndPostpaid('ibedc', commission(0.008)),
    ...prepaidAndPostpaid('ikedc', commission(0.008)),
    ...prepaidAndPostpaid('jedc', commission(0.01)),
    ...prepaidAndPostpaid('kaedco', commission(0.015)),
    ...prepaidAndPostpaid('kedco', commission(0.013)),
    ...prepaidAndPostpaid('bedc', commission(0.018)),
    ...prepaidAndPostpaid('yedc', commission(0.011)),
    ...prepaidAndPostpaid('phed', commission(0.008)),
    ...prepaidAndPostpaid('aba', commission(0.015)),

    bet9ja: commission(0.001),
    sportybet: commission(0.001),
    betking: commission(0.005),
    '1xbet': commission(0.002),
    nairabet: commission(0.001),
    betway: commission(0.002),
    merrybet: commission(0.001),
    bangbet: commission(0.002),
    betland: commission(0.001),
    naijabet: commission(0.001),
    ilotbet: commission(0.007),
    msport: commission(0.001),
    betpawa: commission(0.007),
  },
};

export const billsMerchantPricing: Record<string, MerchantPrice> = {
  'mtn-airtime': merchantDiscount(0.018),
  'mtn-data': merchantDiscount(0.018),
  'airtel-airtime': merchantDiscount(0.02),
  'airtel-data': merchantDiscount(0.02),
  'glo-airtime': merchantDiscount(0.03),
  'glo-data': merchantDiscount(0.03),
  '9mobile-airtime': merchantDiscount(0.025),
  '9mobile-data': merchantDiscount(0.025),

  dstv: merchantDiscount(0.01),
  showmax: merchantDiscount(0.01),
  startimes: merchantDiscount(0.01),

  jamb: merchantDiscount(0.02),

  ...prepaidAndPostpaid('aedc', merchantDiscount(0.01)),
  ...prepaidAndPostpaid('ekedc', merchantDiscount(0.005)),
  ...prepaidAndPostpaid('eedc', merchantDiscount(0.012)),
  ...prepaidAndPostpaid('ibedc', merchantDiscount(0.0045)),
  ...prepaidAndPostpaid('ikedc', merchantDiscount(0.005)),
  ...prepaidAndPostpaid('jedc', merchantDiscount(0.0045)),
  ...prepaidAndPostpaid('kaedco', merchantDiscount(0.006)),
  ...prepaidAndPostpaid('kedco', merchantDiscount(0.006)),
  ...prepaidAndPostpaid('bedc', merchantDiscount(0.01, 800)),
  ...prepaidAndPostpaid('yedc', merchantDiscount(0.005, 800)),
  ...prepaidAndPostpaid('phed', merchantDiscount(0.008)),
  ...prepaidAndPostpaid('aba', merchantDiscount(0.015)),

  bet9ja: merchantDiscount(0.001),
  sportybet: merchantDiscount(0.001),
  betking: merchantDiscount(0.005),
  '1xbet': merchantDiscount(0.002),
  nairabet: merchantDiscount(0.001),
  betway: merchantDiscount(0.002),
  merrybet: merchantDiscount(0.001),
  bangbet: merchantDiscount(0.002),
  betland: merchantDiscount(0.001),
  naijabet: merchantDiscount(0.001),
  ilotbet: merchantDiscount(0.007),
  msport: merchantDiscount(0.001),
  betpawa: merchantDiscount(0.007),
};

export type BillsCatalogResult = {
  billersCreated: number;
  billersExisting: number;
  linksCreated: number;
  linksExisting: number;
  linksRemoved: number;
  skipped: string[];
  providerCostsCreated: number;
  providerCostsExisting: number;
  merchantCreated: number;
  merchantExisting: number;
};

type SeedCounts = BillsCatalogResult;

async function insertMissingBillers(
  manager: EntityManager,
  counts: SeedCounts,
): Promise<Map<string, Billers>> {
  const repo = manager.getRepository(Billers);
  const existing = await repo.find({ withDeleted: true });
  const existingCodes = new Set(existing.map((biller) => biller.code));
  const missing = billsCatalog
    .filter((entry) => !existingCodes.has(entry.code))
    .map((entry) =>
      repo.create({
        code: entry.code,
        name: entry.name,
        category: entry.category,
        hasPlans: entry.hasPlans ?? false,
        requiresValidation: entry.requiresValidation ?? false,
        requiresPhoneNumber: entry.requiresPhoneNumber ?? false,
        minAmount: entry.minAmount ?? null,
        maxAmount: entry.maxAmount ?? null,
        isActive: entry.isActive ?? true,
      }),
    );
  const created = missing.length > 0 ? await repo.save(missing) : [];

  counts.billersCreated = created.length;
  counts.billersExisting = billsCatalog.length - created.length;

  return new Map(
    [...existing, ...created]
      .filter((biller) => !biller.deletedAt)
      .map((biller) => [biller.code, biller]),
  );
}

type LinkOutcome = {
  status: 'created' | 'existing' | 'skipped';
  reason?: string;
};

function isUsableLink(biller: Billers, row: ProviderBillers): boolean {
  return (
    !row.deletedAt &&
    row.isActive &&
    (biller.hasPlans
      ? row.providerItemCode === null
      : row.providerItemCode !== null)
  );
}

async function findLinkTarget(
  manager: EntityManager,
  biller: Billers,
  provider: string,
  environment: string,
  link: ProviderLink,
): Promise<ProviderBillers | string> {
  const repo = manager.getRepository(ProviderBillers);
  const base = await repo.findOne({
    where: {
      provider,
      environment,
      providerCode: link.providerCode,
      providerItemCode: IsNull(),
      isActive: true,
    },
  });

  if (!base) {
    return `${link.providerCode} not synced`;
  }

  let target = base;

  if (!biller.hasPlans) {
    const items = await repo.find({
      where: {
        provider,
        environment,
        providerCode: link.providerCode,
        providerItemCode: link.itemCode ?? Not(IsNull()),
        isActive: true,
      },
    });

    if (items.length !== 1) {
      return link.itemCode
        ? `${link.providerCode} ${link.itemCode} not synced`
        : `${link.providerCode} has ${items.length} items, expected 1`;
    }

    target = items[0];
  }

  if (target.billerId) {
    return (
      `${link.providerCode} ${target.providerItemCode ?? ''}`.trim() +
      ' already linked to another biller'
    );
  }

  return target;
}

async function linkBiller(
  manager: EntityManager,
  biller: Billers,
  provider: string,
  environment: string,
  links: ProviderLink[],
  counts: SeedCounts,
): Promise<LinkOutcome> {
  const repo = manager.getRepository(ProviderBillers);
  const linked = await repo.findOne({
    where: { provider, environment, billerId: biller.billerId },
    withDeleted: true,
  });

  if (linked) {
    if (isUsableLink(biller, linked)) {
      return { status: 'existing' };
    }

    linked.billerId = null;
    await repo.save(linked);
    counts.linksRemoved += 1;
  }

  const reasons: string[] = [];

  for (const link of links) {
    const target = await findLinkTarget(
      manager,
      biller,
      provider,
      environment,
      link,
    );

    if (typeof target === 'string') {
      reasons.push(target);
      continue;
    }

    target.billerId = biller.billerId;
    await repo.save(target);

    return { status: 'created' };
  }

  return {
    status: 'skipped',
    reason: reasons.join('; ') || 'no provider mapping',
  };
}

async function linkProviderBillers(
  manager: EntityManager,
  billers: Map<string, Billers>,
  counts: SeedCounts,
): Promise<void> {
  for (const entry of billsCatalog) {
    const biller = billers.get(entry.code);

    if (!biller) {
      counts.skipped.push(`${entry.code}: biller deleted`);
      continue;
    }

    for (const [provider, environments] of Object.entries(entry.links)) {
      for (const [environment, links] of Object.entries(environments ?? {})) {
        const outcome = await linkBiller(
          manager,
          biller,
          provider,
          environment,
          links,
          counts,
        );

        if (outcome.status === 'created') {
          counts.linksCreated += 1;
        } else if (outcome.status === 'existing') {
          counts.linksExisting += 1;
        } else {
          counts.skipped.push(
            `${entry.code} ${provider} ${environment}: ${outcome.reason}`,
          );
        }
      }
    }
  }
}

async function seedPricing(
  manager: EntityManager,
  billers: Map<string, Billers>,
  counts: SeedCounts,
): Promise<void> {
  const feeSource = TransactionSource.BILLS_PAYMENT;
  const providerRepo = manager.getRepository(PlatformFeeConfiguration);
  const merchantRepo = manager.getRepository(MerchantPricing);

  for (const [provider, costs] of Object.entries(billsProviderCosts)) {
    for (const entry of billsCatalog) {
      if (entry.links[provider as BillsProvider] && !costs?.[entry.code]) {
        counts.skipped.push(`${entry.code} ${provider}: no provider cost`);
      }
    }

    for (const [code, cost] of Object.entries(costs ?? {})) {
      const biller = billers.get(code);

      if (!biller) {
        counts.skipped.push(`${code} ${provider}: cost for unknown biller`);
        continue;
      }

      const existing = await providerRepo.findOne({
        where: { provider, feeSource, billerId: biller.billerId },
      });

      if (existing) {
        counts.providerCostsExisting += 1;
        continue;
      }

      await providerRepo.save(
        providerRepo.create({
          provider,
          feeSource,
          billerId: biller.billerId,
          billCategory: null,
          ...cost,
        }),
      );
      counts.providerCostsCreated += 1;
    }
  }

  for (const entry of billsCatalog) {
    if (!billsMerchantPricing[entry.code]) {
      counts.skipped.push(`${entry.code}: no merchant price`);
    }
  }

  for (const [code, price] of Object.entries(billsMerchantPricing)) {
    const biller = billers.get(code);

    if (!biller) {
      counts.skipped.push(`${code}: merchant price for unknown biller`);
      continue;
    }

    const existing = await merchantRepo.findOne({
      where: { feeSource, billerId: biller.billerId },
    });

    if (existing) {
      counts.merchantExisting += 1;
      continue;
    }

    await merchantRepo.save(
      merchantRepo.create({
        feeSource,
        billerId: biller.billerId,
        billCategory: null,
        ...price,
      }),
    );
    counts.merchantCreated += 1;
  }
}

export async function applyBillsCatalog(
  manager: EntityManager,
): Promise<BillsCatalogResult> {
  const counts: SeedCounts = {
    billersCreated: 0,
    billersExisting: 0,
    linksCreated: 0,
    linksExisting: 0,
    linksRemoved: 0,
    skipped: [],
    providerCostsCreated: 0,
    providerCostsExisting: 0,
    merchantCreated: 0,
    merchantExisting: 0,
  };
  const billers = await insertMissingBillers(manager, counts);

  await linkProviderBillers(manager, billers, counts);
  await seedPricing(manager, billers, counts);

  return counts;
}

export function describeBillsCatalogResult(result: BillsCatalogResult) {
  return `billers ${result.billersCreated} created / ${result.billersExisting} existing, links ${result.linksCreated} created / ${result.linksExisting} existing / ${result.linksRemoved} removed, ${result.skipped.length} skipped, provider costs ${result.providerCostsCreated} created / ${result.providerCostsExisting} existing, merchant prices ${result.merchantCreated} created / ${result.merchantExisting} existing`;
}

export async function seedBillsCatalog(
  dataSource: DataSource = AppDataSource,
): Promise<void> {
  const shouldDestroyDataSource = !dataSource.isInitialized;

  if (!dataSource.isInitialized) {
    await dataSource.initialize();
  }

  try {
    console.log('Seeding bills catalog...');

    const result = await dataSource.transaction((manager) =>
      applyBillsCatalog(manager),
    );

    result.skipped.forEach((reason) => console.log(`  - skipped ${reason}`));
    console.log(`Bills catalog seeded: ${describeBillsCatalogResult(result)}`);
  } finally {
    if (shouldDestroyDataSource) {
      await dataSource.destroy();
    }
  }
}

if (require.main === module) {
  seedBillsCatalog().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
