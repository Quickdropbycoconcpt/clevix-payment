import { MigrationInterface, QueryRunner } from 'typeorm';

export class BillsPaymentWalletSource1796354516791 implements MigrationInterface {
  name = 'BillsPaymentWalletSource1796354516791';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TYPE "public"."wallet_transactions_source_enum" ADD VALUE 'BILLS_PAYMENT'`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TYPE "public"."wallet_transactions_source_enum_old" AS ENUM('COLLECTION', 'SETTLEMENT', 'PAYOUT', 'FEE', 'REVERSAL', 'ADJUSTMENT', 'INTERNAL_TRANSFER')`,
    );
    await queryRunner.query(
      `ALTER TABLE "wallet_transactions" ALTER COLUMN "source" TYPE "public"."wallet_transactions_source_enum_old" USING "source"::"text"::"public"."wallet_transactions_source_enum_old"`,
    );
    await queryRunner.query(
      `DROP TYPE "public"."wallet_transactions_source_enum"`,
    );
    await queryRunner.query(
      `ALTER TYPE "public"."wallet_transactions_source_enum_old" RENAME TO "wallet_transactions_source_enum"`,
    );
  }
}
