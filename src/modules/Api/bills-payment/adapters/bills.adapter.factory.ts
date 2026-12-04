import { Injectable } from '@nestjs/common';
import { BillsAdapter } from './contracts/bills.adapter';
import { BillsProvider } from '../types/bills-provider';
import { VfdBillsProvider } from 'src/infrastructure/payments/providers/vfd/vfd-adapter/vfd-bills-adapter';
import { serviceConfigurationError } from 'src/shared/utils';

@Injectable()
export class BillsAdapterFactory {
  private readonly billsAdapters = new Map<BillsProvider, BillsAdapter>();

  constructor(private readonly vfdBillsAdapter: VfdBillsProvider) {
    this.billsAdapters.set(BillsProvider.VFD, this.vfdBillsAdapter);
  }

  getBillsAdapter(provider: string): BillsAdapter {
    const normalizedProvider = this.normalizeProvider(provider);
    const adapter = this.billsAdapters.get(normalizedProvider);

    if (!adapter) {
      throw serviceConfigurationError(
        `${normalizedProvider} does not support bills payment`,
      );
    }

    return adapter;
  }

  private normalizeProvider(provider: string): BillsProvider {
    const normalizedProvider = provider.trim().toLowerCase();

    if (
      Object.values(BillsProvider).includes(normalizedProvider as BillsProvider)
    ) {
      return normalizedProvider as BillsProvider;
    }

    throw serviceConfigurationError(`Unsupported bills provider: ${provider}`);
  }
}
