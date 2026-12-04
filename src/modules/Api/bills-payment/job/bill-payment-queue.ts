import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger } from '@nestjs/common';
import { Queue } from 'bullmq';
import { JobQueueList } from 'src/shared/enum';

export type BillPaymentJobData = {
  walletTransactionId: string;
  reference: string;
};

@Injectable()
export class BillPaymentQueue {
  private readonly logger = new Logger(BillPaymentQueue.name);

  constructor(
    @InjectQueue(JobQueueList.BILLS_PAYMENT_PROCESSOR)
    private readonly queue: Queue<BillPaymentJobData>,
  ) {}

  async add(input: BillPaymentJobData) {
    await this.queue.add(JobQueueList.BILLS_PAYMENT_PROCESSOR, input, {
      attempts: 1,
      removeOnComplete: { age: 24 * 3600, count: 1000 },
      removeOnFail: { age: 7 * 24 * 3600, count: 5000 },
      jobId: input.reference,
    });

    this.logger.log(`Queued bill payment reference=${input.reference}`);
  }

  async isQueued(reference: string): Promise<boolean> {
    const job = await this.queue.getJob(reference);

    if (!job) {
      return false;
    }

    const state = await job.getState();

    return [
      'waiting',
      'delayed',
      'active',
      'prioritized',
      'waiting-children',
    ].includes(state);
  }
}
