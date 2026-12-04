import { DataSource, EntityManager, IsNull } from 'typeorm';
import AppDataSource from '../database/typeorm.data-source';
import { PlatformFeeConfiguration } from '../../modules/fees-configuration/entity/platformFee_config.entity';
import { CollectionProvider } from '../../modules/Api/collection/adapters/contracts/collection-adapter.types';
import { MerchantPricing } from '../../modules/fees-configuration/entity/merchant_pricing.entity';
import {
  CollectionChannel,
  FeeType,
  TransactionSource,
} from '../../shared/enum';

type MerchantPrice = {
  useFlatFee: boolean;
  flatFee: number;
  percentageFee: number;
  percentageFeeCap: number;
};

const TRANSFER_PRICE: MerchantPrice = {
  useFlatFee: true,
  flatFee: 15,
  percentageFee: 0,
  percentageFeeCap: 0,
};

const COLLECTION_PRICE: MerchantPrice = {
  useFlatFee: false,
  flatFee: 0,
  percentageFee: 0.015,
  percentageFeeCap: 2000,
};

export const merchantPriceBySource: Record<string, MerchantPrice> = {
  [TransactionSource.TRANSFER]: TRANSFER_PRICE,
  [CollectionChannel.VIRTUAL_ACCOUNT]: COLLECTION_PRICE,
  [CollectionChannel.POS]: COLLECTION_PRICE,
  [CollectionChannel.DEBIT_CARD]: COLLECTION_PRICE,
};

type ProviderCost = {
  useFlatFee: boolean;
  providerflatFee: number;
  providerPercentageFee: number;
  providerPercentageFeeCap: number;
};

const NO_COST: ProviderCost = {
  useFlatFee: false,
  providerflatFee: 0,
  providerPercentageFee: 0,
  providerPercentageFeeCap: 0,
};

const providerCosts: Record<
  string,
  { transfer: ProviderCost; collection: ProviderCost }
> = {
  [CollectionProvider.VFD]: {
    transfer: { ...NO_COST, useFlatFee: true, providerflatFee: 10 },
    collection: {
      ...NO_COST,
      providerPercentageFee: 0.003,
      providerPercentageFeeCap: 100,
    },
  },
  [CollectionProvider.MONNIFY]: {
    transfer: { ...NO_COST, useFlatFee: true, providerflatFee: 10 },
    collection: {
      ...NO_COST,
      providerPercentageFee: 0.015,
      providerPercentageFeeCap: 2000,
    },
  },
  [CollectionProvider.FCMB]: { transfer: NO_COST, collection: NO_COST },
};

const providers = Object.keys(providerCosts);
const feeSources = Object.keys(merchantPriceBySource);

const getProviderCost = (provider: string, feeSource: string): ProviderCost =>
  feeSource === String(TransactionSource.TRANSFER)
    ? providerCosts[provider].transfer
    : providerCosts[provider].collection;

async function seedMerchantPricing(manager: EntityManager): Promise<number> {
  const existing = await manager.find(MerchantPricing, {
    where: { billerId: IsNull(), billCategory: IsNull() },
  });
  const existingSources = new Set(existing.map((row) => row.feeSource));
  const missing = Object.entries(merchantPriceBySource)
    .filter(([feeSource]) => !existingSources.has(feeSource))
    .map(([feeSource, price]) =>
      manager.create(MerchantPricing, {
        feeSource,
        feeType: FeeType.FEE,
        ...price,
      }),
    );

  if (missing.length > 0) {
    await manager.save(missing);
  }

  return missing.length;
}

export type PlatformFeesResult = {
  merchantCreated: number;
  providerCostsCreated: number;
  providerCostsExisting: number;
};

export async function applyPlatformFees(
  manager: EntityManager,
): Promise<PlatformFeesResult> {
  const merchantCreated = await seedMerchantPricing(manager);
  const existing = await manager.find(PlatformFeeConfiguration, {
    where: { billerId: IsNull(), billCategory: IsNull() },
  });
  const existingKeys = new Set(
    existing.map((fee) => `${fee.provider}:${fee.feeSource}`),
  );
  const missing = providers.flatMap((provider) =>
    feeSources
      .filter((feeSource) => !existingKeys.has(`${provider}:${feeSource}`))
      .map((feeSource) =>
        manager.create(PlatformFeeConfiguration, {
          provider,
          feeSource,
          ...getProviderCost(provider, feeSource),
        }),
      ),
  );

  if (missing.length > 0) {
    await manager.save(missing);
  }

  return {
    merchantCreated,
    providerCostsCreated: missing.length,
    providerCostsExisting:
      providers.length * feeSources.length - missing.length,
  };
}

export async function seedPlatformFees(
  dataSource: DataSource = AppDataSource,
): Promise<void> {
  const shouldDestroyDataSource = !dataSource.isInitialized;

  if (!dataSource.isInitialized) {
    await dataSource.initialize();
  }

  try {
    console.log('Seeding platform fee configuration...');

    const result = await dataSource.transaction((manager) =>
      applyPlatformFees(manager),
    );

    console.log(
      `Fees seeded: ${result.merchantCreated} merchant prices created, provider costs ${result.providerCostsCreated} created / ${result.providerCostsExisting} already present`,
    );
  } finally {
    if (shouldDestroyDataSource) {
      await dataSource.destroy();
    }
  }
}

if (require.main === module) {
  seedPlatformFees().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
