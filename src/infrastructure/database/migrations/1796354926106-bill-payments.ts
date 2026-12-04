import { MigrationInterface, QueryRunner } from 'typeorm';

export class BillPayments1796354926106 implements MigrationInterface {
  name = 'BillPayments1796354926106';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TYPE "public"."bill_payments_environment_enum" AS ENUM('TEST', 'LIVE')`,
    );
    await queryRunner.query(
      `CREATE TABLE "bill_payments" ("businessId" uuid NOT NULL, "environment" "public"."bill_payments_environment_enum" NOT NULL, "createdAt" TIMESTAMP NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP NOT NULL DEFAULT now(), "deletedAt" TIMESTAMP, "billPaymentId" uuid NOT NULL DEFAULT uuid_generate_v4(), "walletTransactionId" uuid NOT NULL, "merchantReference" character varying NOT NULL, "reference" character varying NOT NULL, "billerId" uuid NOT NULL, "providerBillerId" uuid NOT NULL, "provider" character varying NOT NULL, "itemCode" character varying NOT NULL, "customerId" character varying NOT NULL, "phoneNumber" character varying, "customerName" character varying, "token" text, "tokenDetails" jsonb, "providerStatus" character varying, CONSTRAINT "REL_2face3d338a48acc20644c37b7" UNIQUE ("walletTransactionId"), CONSTRAINT "PK_bill_payments" PRIMARY KEY ("billPaymentId"))`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "IDX_bill_payments_wallet_transaction" ON "bill_payments"  ("walletTransactionId") `,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "IDX_bill_payments_reference" ON "bill_payments"  ("reference") `,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "IDX_bill_payments_merchant_reference" ON "bill_payments"  ("businessId", "environment", "merchantReference") `,
    );
    await queryRunner.query(
      `ALTER TABLE "wallet_transactions" ADD "providerCost" bigint`,
    );
    await queryRunner.query(
      `ALTER TABLE "bill_payments" ADD CONSTRAINT "FK_bill_payments_wallet_transaction" FOREIGN KEY ("walletTransactionId") REFERENCES "wallet_transactions"("walletTransactionId") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "bill_payments" ADD CONSTRAINT "FK_bill_payments_biller" FOREIGN KEY ("billerId") REFERENCES "billers"("billerId") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "bill_payments" ADD CONSTRAINT "FK_bill_payments_provider_biller" FOREIGN KEY ("providerBillerId") REFERENCES "provider_billers"("providerBillerId") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "bill_payments" DROP CONSTRAINT "FK_bill_payments_provider_biller"`,
    );
    await queryRunner.query(
      `ALTER TABLE "bill_payments" DROP CONSTRAINT "FK_bill_payments_biller"`,
    );
    await queryRunner.query(
      `ALTER TABLE "bill_payments" DROP CONSTRAINT "FK_bill_payments_wallet_transaction"`,
    );
    await queryRunner.query(
      `ALTER TABLE "wallet_transactions" DROP COLUMN "providerCost"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."IDX_bill_payments_merchant_reference"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."IDX_bill_payments_reference"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."IDX_bill_payments_wallet_transaction"`,
    );
    await queryRunner.query(`DROP TABLE "bill_payments"`);
    await queryRunner.query(
      `DROP TYPE "public"."bill_payments_environment_enum"`,
    );
  }
}
