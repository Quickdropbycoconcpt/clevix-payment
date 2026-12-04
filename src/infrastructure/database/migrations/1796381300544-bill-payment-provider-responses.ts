import { MigrationInterface, QueryRunner } from 'typeorm';

export class BillPaymentProviderResponses1796381300544 implements MigrationInterface {
  name = 'BillPaymentProviderResponses1796381300544';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "bill_payments" DROP COLUMN "tokenDetails"`,
    );
    await queryRunner.query(
      `ALTER TABLE "bill_payments" ADD "submissionResponse" jsonb`,
    );
    await queryRunner.query(
      `ALTER TABLE "bill_payments" ADD "statusResponse" jsonb`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "bill_payments" DROP COLUMN "statusResponse"`,
    );
    await queryRunner.query(
      `ALTER TABLE "bill_payments" DROP COLUMN "submissionResponse"`,
    );
    await queryRunner.query(
      `ALTER TABLE "bill_payments" ADD "tokenDetails" jsonb`,
    );
  }
}
