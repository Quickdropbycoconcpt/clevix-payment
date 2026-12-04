import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  OnApplicationBootstrap,
} from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, In, IsNull, Not, Repository } from 'typeorm';
import { RedisConfig } from 'src/infrastructure/redis/redis.config';
import { ProviderService } from 'src/modules/Api/providers/service/providers.service';
import {
  BillCategory,
  ProviderServiceType,
  RequestEnvironment,
} from 'src/shared/enum';
import {
  providerResponseError,
  serviceConfigurationError,
} from 'src/shared/utils';
import { getBusinessScope, RequestScope } from 'src/shared/business-scope';
import { ErrorCode } from 'src/shared/exceptions/error-codes';
import { BillsAdapterFactory } from '../adapters/bills.adapter.factory';
import { ProviderBillers } from '../entity/provider-billers.entity';
import { Billers } from '../entity/billers.entity';
import { ProviderBiller, ProviderBillItem } from '../types/bills-provider';
import {
  applyBillsCatalog,
  describeBillsCatalogResult,
} from 'src/infrastructure/seeders/bills-catalog';
import { applyPlatformFees } from 'src/infrastructure/seeders/platform-fees';
import { insertMissingProviders } from 'src/infrastructure/seeders/providers';

export type BillerView = {
  code: string;
  name: string;
  category: BillCategory;
  hasPlans: boolean;
  requiresValidation: boolean;
  requiresPhoneNumber: boolean;
  minAmount: string | null;
  maxAmount: string | null;
};

export type BillPlanView = {
  planCode: string;
  name: string;
  amount: string | null;
  isAmountFixed: boolean;
};

export type BillCustomerValidationView = {
  valid: boolean;
  customerName: string | null;
};

export type ValidateBillCustomerInput = {
  billerCode: string;
  customerId: string;
  planCode?: string | null;
};

export type ResolvedBiller = {
  provider: string;
  environment: string;
  biller: Billers;
  providerBiller: ProviderBillers;
};

export type BillerSyncResult = {
  provider: string;
  environment: string;
  total: number;
  created: number;
  updated: number;
  deactivated: number;
};

export type BillerItemSyncResult = {
  provider: string;
  environment: string;
  billers: number;
  failed: number;
  created: number;
  updated: number;
  deactivated: number;
};

const PHONE_NUMBER_CATEGORIES = new Set<BillCategory>([
  BillCategory.AIRTIME,
  BillCategory.DATA,
]);
const NIGERIAN_MOBILE_NUMBER = /^(?:\+?234|0)([789][01]\d{8})$/;

const BILLER_SYNC_LOCK_KEY = 'lock:bills:biller-sync';
const BILLER_SYNC_LOCK_TTL_MS = 20 * 60_000;
const BILLER_ITEMS_SYNCED_KEY = 'bills:biller-items-synced';
const BILLER_ITEMS_SYNC_INTERVAL_SECONDS = 30 * 60;
const BILLER_ITEMS_SYNC_CONCURRENCY = 5;

@Injectable()
export class BillersService implements OnApplicationBootstrap {
  private readonly logger = new Logger(BillersService.name);
  private readonly redis = new RedisConfig();

  constructor(
    private readonly billsAdapterFactory: BillsAdapterFactory,
    private readonly providerService: ProviderService,
    @InjectRepository(ProviderBillers)
    private readonly providerBillerRepo: Repository<ProviderBillers>,
    private readonly dataSource: DataSource,
  ) {}

  onApplicationBootstrap() {
    void this.runCatalogJob(true);
  }

  async getCategories(scope: RequestScope): Promise<BillCategory[]> {
    const billers = await this.getAvailableBillers(scope);

    return [...new Set(billers.map((biller) => biller.category))];
  }

  async getBillers(
    scope: RequestScope,
    category?: BillCategory,
  ): Promise<BillerView[]> {
    const { environment } = getBusinessScope(scope);
    const provider = await this.getActiveProvider();
    const adapter = this.billsAdapterFactory.getBillsAdapter(provider);
    const providerBillers = await this.findAvailableProviderBillers(
      provider,
      environment,
      category,
    );

    return providerBillers.map((providerBiller) =>
      this.toBillerView(
        providerBiller.biller,
        adapter.paymentRequirements(
          this.providerBillerRef(providerBiller),
          providerBiller.providerItemCode,
        ).requiresPhoneNumber,
      ),
    );
  }

  async getPlans(
    scope: RequestScope,
    billerCode: string,
  ): Promise<BillPlanView[]> {
    const { environment } = getBusinessScope(scope);
    const resolved = await this.resolveBiller(billerCode, environment);

    if (!resolved.biller.hasPlans) {
      throw new BadRequestException('This biller does not have plans');
    }

    const items = await this.billsAdapterFactory
      .getBillsAdapter(resolved.provider)
      .listItems(environment, this.providerBillerRef(resolved.providerBiller));

    return items.map((item) => ({
      planCode: item.code,
      name: item.name,
      amount: item.amount,
      isAmountFixed: item.isAmountFixed,
    }));
  }

  async validateCustomer(
    scope: RequestScope,
    input: ValidateBillCustomerInput,
  ): Promise<BillCustomerValidationView> {
    const { environment } = getBusinessScope(scope);
    const resolved = await this.resolveBiller(input.billerCode, environment);
    const customerId = this.normalizeCustomerId(
      resolved.biller,
      input.customerId,
    );
    const result = await this.billsAdapterFactory
      .getBillsAdapter(resolved.provider)
      .validateCustomer({
        environment,
        biller: this.providerBillerRef(resolved.providerBiller),
        itemCode: this.resolveItemCode(resolved, input.planCode),
        customerId,
      });

    return { valid: result.valid, customerName: result.customerName };
  }

  async resolveBiller(
    billerCode: string,
    environment: string,
  ): Promise<ResolvedBiller> {
    const code = billerCode?.trim().toLowerCase();

    if (!code) {
      throw new BadRequestException('billerCode is required');
    }

    const provider = await this.getActiveProvider();
    const providerBiller = await this.providerBillerRepo.findOne({
      where: {
        provider,
        environment,
        isActive: true,
        billerId: Not(IsNull()),
        biller: { code, isActive: true },
      },
      relations: { biller: true },
    });

    if (!providerBiller?.biller) {
      throw new NotFoundException('Biller not found');
    }

    return {
      provider,
      environment,
      biller: providerBiller.biller,
      providerBiller,
    };
  }

  resolveItemCode(resolved: ResolvedBiller, planCode?: string | null): string {
    const plan = planCode?.trim();

    if (resolved.biller.hasPlans) {
      if (!plan) {
        throw new BadRequestException('planCode is required for this biller');
      }

      return plan;
    }

    if (!resolved.providerBiller.providerItemCode) {
      throw serviceConfigurationError(
        `Biller ${resolved.biller.code} has no item configured for ${resolved.provider} ${resolved.environment}`,
      );
    }

    return resolved.providerBiller.providerItemCode;
  }

  normalizeCustomerId(biller: Billers, customerId?: string | null): string {
    const value = customerId?.replaceAll(/[\s-]/g, '') ?? '';

    if (!value) {
      throw new BadRequestException('customerId is required');
    }

    if (!PHONE_NUMBER_CATEGORIES.has(biller.category)) {
      return value;
    }

    const match = NIGERIAN_MOBILE_NUMBER.exec(value);

    if (!match) {
      throw new BadRequestException(
        'customerId must be a valid Nigerian phone number',
      );
    }

    return `0${match[1]}`;
  }

  providerBillerRef(providerBiller: ProviderBillers) {
    return {
      code: providerBiller.providerCode,
      attributes: providerBiller.attributes,
    };
  }

  private async getAvailableBillers(
    scope: RequestScope,
    category?: BillCategory,
  ): Promise<Billers[]> {
    const { environment } = getBusinessScope(scope);
    const provider = await this.getActiveProvider();
    const providerBillers = await this.findAvailableProviderBillers(
      provider,
      environment,
      category,
    );

    return providerBillers
      .map((providerBiller) => providerBiller.biller)
      .filter((biller): biller is Billers => !!biller);
  }

  private async findAvailableProviderBillers(
    provider: string,
    environment: string,
    category?: BillCategory,
  ): Promise<ProviderBillers[]> {
    const providerBillers = await this.providerBillerRepo.find({
      where: {
        provider,
        environment,
        isActive: true,
        billerId: Not(IsNull()),
        biller: { isActive: true, ...(category ? { category } : {}) },
      },
      relations: { biller: true },
      order: { biller: { category: 'ASC', name: 'ASC' } },
    });

    return providerBillers.filter((providerBiller) => !!providerBiller.biller);
  }

  private async getActiveProvider(): Promise<string> {
    let value: string | undefined;

    try {
      const provider = await this.providerService.getActiveProviderForService(
        ProviderServiceType.BILLS_PAYMENT,
      );
      value = provider.value;
    } catch {
      value = undefined;
    }

    if (!value) {
      throw serviceConfigurationError('No active bills payment provider');
    }

    return value.trim().toLowerCase();
  }

  private toBillerView(
    biller: Billers,
    providerRequiresPhoneNumber: boolean,
  ): BillerView {
    return {
      code: biller.code,
      name: biller.name,
      category: biller.category,
      hasPlans: biller.hasPlans,
      requiresValidation: biller.requiresValidation,
      requiresPhoneNumber:
        biller.requiresPhoneNumber || providerRequiresPhoneNumber,
      minAmount: biller.minAmount,
      maxAmount: biller.maxAmount,
    };
  }

  @Cron('0 */3 * * * *')
  async syncActiveProviderBillersCron() {
    await this.runCatalogJob(false);
  }

  private async runCatalogJob(bootstrap: boolean) {
    this.logger.log(
      `Bills catalog job started trigger=${bootstrap ? 'startup' : 'cron'}`,
    );

    try {
      await this.redis.withLock(
        BILLER_SYNC_LOCK_KEY,
        BILLER_SYNC_LOCK_TTL_MS,
        async () => {
          if (bootstrap) {
            await this.ensureBillsSetup();
          }

          try {
            await this.syncActiveProviderBillers(
              bootstrap || (await this.itemSyncDue()),
            );
          } catch (error) {
            this.logger.error(
              'Failed to sync billers',
              error instanceof Error ? error.stack : String(error),
            );
          }

          await this.applyCatalog();
        },
      );
    } catch (error) {
      this.logger.error(
        'Failed to run bills catalog job',
        error instanceof Error ? error.stack : String(error),
      );
    }
  }

  private async ensureBillsSetup() {
    const result = await this.dataSource.transaction(async (manager) => ({
      providers: await insertMissingProviders(
        manager,
        ProviderServiceType.BILLS_PAYMENT,
      ),
      fees: await applyPlatformFees(manager),
    }));

    this.logger.log(
      `Bills setup: providers ${result.providers} created, merchant prices ${result.fees.merchantCreated} created, provider costs ${result.fees.providerCostsCreated} created`,
    );
  }

  private async applyCatalog() {
    const result = await this.dataSource.transaction((manager) =>
      applyBillsCatalog(manager),
    );

    this.logger.log(`Bills catalog: ${describeBillsCatalogResult(result)}`);
    result.skipped.forEach((reason) =>
      this.logger.debug(`Bills catalog skipped ${reason}`),
    );
  }

  private async itemSyncDue(): Promise<boolean> {
    return !(await this.redis.retrieveData(BILLER_ITEMS_SYNCED_KEY));
  }

  async syncActiveProviderBillers(
    withItems = false,
  ): Promise<BillerSyncResult[]> {
    const provider = await this.getActiveProvider();
    const environments = [RequestEnvironment.TEST, RequestEnvironment.LIVE];
    const results = await Promise.allSettled(
      environments.map(async (environment) => {
        const result = await this.syncProviderBillers(provider, environment);

        if (withItems) {
          await this.syncProviderBillerItems(provider, environment);
        }

        return result;
      }),
    );

    if (withItems) {
      await this.redis.storeData(
        BILLER_ITEMS_SYNCED_KEY,
        new Date().toISOString(),
        BILLER_ITEMS_SYNC_INTERVAL_SECONDS,
      );
    }

    return results.flatMap((result, index) => {
      if (result.status === 'fulfilled') {
        return [result.value];
      }

      this.logger.error(
        `Biller sync failed provider=${provider} environment=${environments[index]}: ${
          result.reason instanceof Error
            ? result.reason.message
            : JSON.stringify(result.reason)
        }`,
      );
      return [];
    });
  }

  async syncProviderBillers(
    providerValue: string,
    environment: string,
  ): Promise<BillerSyncResult> {
    const provider = providerValue.trim().toLowerCase();
    const adapter = this.billsAdapterFactory.getBillsAdapter(provider);
    const billersByCode = new Map<string, ProviderBiller>();

    (await adapter.listBillers(environment)).forEach((biller) =>
      billersByCode.set(biller.code, biller),
    );

    if (billersByCode.size === 0) {
      throw providerResponseError(
        provider,
        'billerSync',
        { message: `Provider returned no billers for ${environment}` },
        ErrorCode.SERVICE_ERROR,
      );
    }

    const counts = { created: 0, updated: 0, deactivated: 0 };
    const codes = [...billersByCode.keys()];

    await this.providerBillerRepo.manager.transaction(async (manager) => {
      const repo = manager.getRepository(ProviderBillers);
      const existing = await repo.find({
        where: { provider, environment },
        withDeleted: true,
      });
      const billerRowsByCode = new Map(
        existing
          .filter((row) => row.providerItemCode === null)
          .map((row) => [row.providerCode, row]),
      );
      const rows: ProviderBillers[] = [];

      for (const biller of billersByCode.values()) {
        const current = billerRowsByCode.get(biller.code);
        const row =
          current ??
          repo.create({
            provider,
            environment,
            providerCode: biller.code,
            providerItemCode: null,
          });

        row.name = biller.name;
        row.providerCategory = biller.category;
        row.attributes = biller.attributes;
        row.convenienceFee = biller.convenienceFee;
        row.isActive = true;
        row.deletedAt = null;
        rows.push(row);

        if (current) {
          counts.updated += 1;
        } else {
          counts.created += 1;
        }
      }

      existing
        .filter(
          (row) =>
            row.providerItemCode !== null &&
            billersByCode.has(row.providerCode),
        )
        .forEach((row) => {
          row.attributes = billersByCode.get(row.providerCode).attributes;
          rows.push(row);
        });

      await repo.save(rows);

      const deactivated = await repo.update(
        {
          provider,
          environment,
          providerCode: Not(In(codes)),
          isActive: true,
        },
        { isActive: false },
      );
      counts.deactivated = deactivated.affected ?? 0;
    });

    this.logger.log(
      `Synced billers provider=${provider} environment=${environment} total=${billersByCode.size} created=${counts.created} updated=${counts.updated} deactivated=${counts.deactivated}`,
    );

    return {
      provider,
      environment,
      total: billersByCode.size,
      ...counts,
    };
  }

  async syncProviderBillerItems(
    providerValue: string,
    environment: string,
  ): Promise<BillerItemSyncResult> {
    const provider = providerValue.trim().toLowerCase();
    const adapter = this.billsAdapterFactory.getBillsAdapter(provider);
    const billers = await this.providerBillerRepo.find({
      where: {
        provider,
        environment,
        providerItemCode: IsNull(),
        isActive: true,
      },
    });
    const itemsByBiller = new Map<string, ProviderBillItem[]>();
    let failed = 0;

    for (let i = 0; i < billers.length; i += BILLER_ITEMS_SYNC_CONCURRENCY) {
      const batch = billers.slice(i, i + BILLER_ITEMS_SYNC_CONCURRENCY);
      const results = await Promise.allSettled(
        batch.map((biller) =>
          adapter.listItems(environment, this.providerBillerRef(biller)),
        ),
      );

      results.forEach((result, index) => {
        const code = batch[index].providerCode;

        if (result.status === 'fulfilled') {
          itemsByBiller.set(code, result.value);
          return;
        }

        failed += 1;
        this.logger.warn(
          `Biller items sync failed provider=${provider} environment=${environment} biller=${code}: ${
            result.reason instanceof Error
              ? result.reason.message
              : JSON.stringify(result.reason)
          }`,
        );
      });
    }

    const counts = { created: 0, updated: 0, deactivated: 0 };

    await this.providerBillerRepo.manager.transaction(async (manager) => {
      const repo = manager.getRepository(ProviderBillers);
      const syncedCodes = [...itemsByBiller.keys()];

      if (syncedCodes.length === 0) {
        return;
      }

      const existing = await repo.find({
        where: {
          provider,
          environment,
          providerCode: In(syncedCodes),
          providerItemCode: Not(IsNull()),
        },
        withDeleted: true,
      });
      const existingByKey = new Map(
        existing.map((row) => [
          `${row.providerCode}:${row.providerItemCode}`,
          row,
        ]),
      );
      const returnedKeys = new Set<string>();
      const rows: ProviderBillers[] = [];

      for (const biller of billers) {
        const items = itemsByBiller.get(biller.providerCode);

        for (const item of items ?? []) {
          const key = `${biller.providerCode}:${item.code}`;

          if (returnedKeys.has(key)) {
            continue;
          }

          returnedKeys.add(key);
          const current = existingByKey.get(key);
          const row =
            current ??
            repo.create({
              provider,
              environment,
              providerCode: biller.providerCode,
              providerItemCode: item.code,
            });

          row.name = item.name;
          row.providerCategory = biller.providerCategory;
          row.attributes = biller.attributes;
          row.convenienceFee = biller.convenienceFee;
          row.isActive = true;
          row.deletedAt = null;
          rows.push(row);

          if (current) {
            counts.updated += 1;
          } else {
            counts.created += 1;
          }
        }
      }

      existing
        .filter(
          (row) =>
            row.isActive &&
            !returnedKeys.has(`${row.providerCode}:${row.providerItemCode}`),
        )
        .forEach((row) => {
          row.isActive = false;
          rows.push(row);
          counts.deactivated += 1;
        });

      await repo.save(rows, { chunk: 500 });
    });

    this.logger.log(
      `Synced biller items provider=${provider} environment=${environment} billers=${itemsByBiller.size} failed=${failed} created=${counts.created} updated=${counts.updated} deactivated=${counts.deactivated}`,
    );

    return {
      provider,
      environment,
      billers: itemsByBiller.size,
      failed,
      ...counts,
    };
  }
}
