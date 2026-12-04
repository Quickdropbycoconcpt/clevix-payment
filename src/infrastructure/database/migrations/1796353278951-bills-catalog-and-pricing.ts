import { MigrationInterface, QueryRunner } from 'typeorm';

export class BillsCatalogAndPricing1796353278951 implements MigrationInterface {
  name = 'BillsCatalogAndPricing1796353278951';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TYPE "public"."billers_category_enum" AS ENUM('AIRTIME', 'DATA', 'ELECTRICITY', 'CABLE_TV', 'INTERNET', 'BETTING', 'EDUCATION')`,
    );
    await queryRunner.query(
      `CREATE TABLE "billers" ("createdAt" TIMESTAMP NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP NOT NULL DEFAULT now(), "deletedAt" TIMESTAMP, "billerId" uuid NOT NULL DEFAULT uuid_generate_v4(), "code" character varying NOT NULL, "name" character varying NOT NULL, "category" "public"."billers_category_enum" NOT NULL, "hasPlans" boolean NOT NULL DEFAULT false, "requiresValidation" boolean NOT NULL DEFAULT false, "requiresPhoneNumber" boolean NOT NULL DEFAULT false, "minAmount" bigint, "maxAmount" bigint, "isActive" boolean NOT NULL DEFAULT true, CONSTRAINT "PK_billers" PRIMARY KEY ("billerId"))`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "IDX_billers_code" ON "billers" ("code") `,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_billers_category" ON "billers" ("category") `,
    );

    await queryRunner.query(
      `CREATE TABLE "provider_billers" ("createdAt" TIMESTAMP NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP NOT NULL DEFAULT now(), "deletedAt" TIMESTAMP, "providerBillerId" uuid NOT NULL DEFAULT uuid_generate_v4(), "billerId" uuid, "provider" character varying NOT NULL, "environment" character varying NOT NULL, "providerCode" character varying NOT NULL, "providerItemCode" character varying, "name" character varying NOT NULL, "providerCategory" character varying, "attributes" jsonb NOT NULL DEFAULT '{}', "convenienceFee" bigint, "isActive" boolean NOT NULL DEFAULT true, CONSTRAINT "PK_provider_billers" PRIMARY KEY ("providerBillerId"))`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "IDX_provider_billers_provider_code" ON "provider_billers" ("provider", "environment", "providerCode") WHERE "providerItemCode" IS NULL`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "IDX_provider_billers_provider_code_item" ON "provider_billers" ("provider", "environment", "providerCode", "providerItemCode") WHERE "providerItemCode" IS NOT NULL`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "IDX_provider_billers_provider_biller" ON "provider_billers" ("provider", "environment", "billerId") WHERE "billerId" IS NOT NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE "provider_billers" ADD CONSTRAINT "FK_provider_billers_biller" FOREIGN KEY ("billerId") REFERENCES "billers"("billerId") ON DELETE SET NULL ON UPDATE NO ACTION`,
    );

    await queryRunner.query(
      `CREATE TYPE "public"."platform_fee_configuration_billcategory_enum" AS ENUM('AIRTIME', 'DATA', 'ELECTRICITY', 'CABLE_TV', 'INTERNET', 'BETTING', 'EDUCATION')`,
    );
    await queryRunner.query(
      `CREATE TYPE "public"."platform_fee_configuration_providerfeetype_enum" AS ENUM('FEE', 'DISCOUNT')`,
    );
    await queryRunner.query(
      `CREATE TYPE "public"."platform_fee_configuration_platformfeetype_enum" AS ENUM('FEE', 'DISCOUNT')`,
    );
    await queryRunner.query(
      `ALTER TABLE "platform_fee_configuration" ADD "billerId" uuid`,
    );
    await queryRunner.query(
      `ALTER TABLE "platform_fee_configuration" ADD "billCategory" "public"."platform_fee_configuration_billcategory_enum"`,
    );
    await queryRunner.query(
      `ALTER TABLE "platform_fee_configuration" ADD "providerFeeType" "public"."platform_fee_configuration_providerfeetype_enum" NOT NULL DEFAULT 'FEE'`,
    );
    await queryRunner.query(
      `ALTER TABLE "platform_fee_configuration" ADD "platformFeeType" "public"."platform_fee_configuration_platformfeetype_enum" NOT NULL DEFAULT 'FEE'`,
    );
    await queryRunner.query(
      `ALTER TABLE "platform_fee_configuration" ADD CONSTRAINT "FK_platform_fee_configuration_biller" FOREIGN KEY ("billerId") REFERENCES "billers"("billerId") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "IDX_platform_fee_bills_biller" ON "platform_fee_configuration" ("provider", "feeSource", "billerId") WHERE "billerId" IS NOT NULL`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "IDX_platform_fee_bills_category" ON "platform_fee_configuration" ("provider", "feeSource", "billCategory") WHERE "billerId" IS NULL AND "billCategory" IS NOT NULL`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DROP INDEX "public"."IDX_platform_fee_bills_category"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."IDX_platform_fee_bills_biller"`,
    );
    await queryRunner.query(
      `ALTER TABLE "platform_fee_configuration" DROP CONSTRAINT "FK_platform_fee_configuration_biller"`,
    );
    await queryRunner.query(
      `ALTER TABLE "platform_fee_configuration" DROP COLUMN "platformFeeType"`,
    );
    await queryRunner.query(
      `ALTER TABLE "platform_fee_configuration" DROP COLUMN "providerFeeType"`,
    );
    await queryRunner.query(
      `ALTER TABLE "platform_fee_configuration" DROP COLUMN "billCategory"`,
    );
    await queryRunner.query(
      `ALTER TABLE "platform_fee_configuration" DROP COLUMN "billerId"`,
    );
    await queryRunner.query(
      `DROP TYPE "public"."platform_fee_configuration_platformfeetype_enum"`,
    );
    await queryRunner.query(
      `DROP TYPE "public"."platform_fee_configuration_providerfeetype_enum"`,
    );
    await queryRunner.query(
      `DROP TYPE "public"."platform_fee_configuration_billcategory_enum"`,
    );
    await queryRunner.query(
      `ALTER TABLE "provider_billers" DROP CONSTRAINT "FK_provider_billers_biller"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."IDX_provider_billers_provider_biller"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."IDX_provider_billers_provider_code_item"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."IDX_provider_billers_provider_code"`,
    );
    await queryRunner.query(`DROP TABLE "provider_billers"`);
    await queryRunner.query(`DROP INDEX "public"."IDX_billers_category"`);
    await queryRunner.query(`DROP INDEX "public"."IDX_billers_code"`);
    await queryRunner.query(`DROP TABLE "billers"`);
    await queryRunner.query(`DROP TYPE "public"."billers_category_enum"`);
  }
}
