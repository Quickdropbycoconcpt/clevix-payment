import { MigrationInterface, QueryRunner } from 'typeorm';

export class MerchantPricing1796367000000 implements MigrationInterface {
  name = 'MerchantPricing1796367000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await this.assertNoConflictingMerchantPrices(queryRunner);

    await queryRunner.query(
      `CREATE TYPE "public"."merchant_pricing_billcategory_enum" AS ENUM('AIRTIME', 'DATA', 'ELECTRICITY', 'CABLE_TV', 'INTERNET', 'BETTING', 'EDUCATION')`,
    );
    await queryRunner.query(
      `CREATE TYPE "public"."merchant_pricing_feetype_enum" AS ENUM('FEE', 'DISCOUNT')`,
    );
    await queryRunner.query(
      `CREATE TABLE "merchant_pricing" ("createdAt" TIMESTAMP NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP NOT NULL DEFAULT now(), "deletedAt" TIMESTAMP, "merchantPricingId" uuid NOT NULL DEFAULT uuid_generate_v4(), "feeSource" character varying NOT NULL, "billerId" uuid, "billCategory" "public"."merchant_pricing_billcategory_enum", "feeType" "public"."merchant_pricing_feetype_enum" NOT NULL DEFAULT 'FEE', "useFlatFee" boolean NOT NULL DEFAULT false, "flatFee" integer NOT NULL DEFAULT '0', "percentageFee" numeric NOT NULL DEFAULT '0', "percentageFeeCap" numeric NOT NULL DEFAULT '0', CONSTRAINT "PK_merchant_pricing" PRIMARY KEY ("merchantPricingId"))`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "IDX_merchant_pricing_category" ON "merchant_pricing" ("feeSource", "billCategory") WHERE "billerId" IS NULL AND "billCategory" IS NOT NULL`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "IDX_merchant_pricing_biller" ON "merchant_pricing" ("feeSource", "billerId") WHERE "billerId" IS NOT NULL`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "IDX_merchant_pricing_source" ON "merchant_pricing" ("feeSource") WHERE "billerId" IS NULL AND "billCategory" IS NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE "merchant_pricing" ADD CONSTRAINT "FK_merchant_pricing_biller" FOREIGN KEY ("billerId") REFERENCES "billers"("billerId") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `INSERT INTO "merchant_pricing" ("feeSource", "billerId", "billCategory", "feeType", "useFlatFee", "flatFee", "percentageFee", "percentageFeeCap")
       SELECT DISTINCT ON ("feeSource", "billerId", "billCategory")
         "feeSource",
         "billerId",
         "billCategory"::text::"public"."merchant_pricing_billcategory_enum",
         "platformFeeType"::text::"public"."merchant_pricing_feetype_enum",
         "useFlatFee",
         CASE WHEN "useFlatFee" THEN "platformflatFee" ELSE 0 END,
         CASE WHEN "useFlatFee" THEN 0 ELSE "platformPercentageFee" END,
         CASE WHEN "useFlatFee" THEN 0 ELSE "PlatformPercentageFeeCap" END
       FROM "platform_fee_configuration"
       ORDER BY "feeSource", "billerId", "billCategory", "provider"`,
    );

    await queryRunner.query(
      `ALTER TABLE "business_fee_configuration" ADD "feeSource" character varying`,
    );
    await queryRunner.query(
      `ALTER TABLE "business_fee_configuration" ADD "billerId" uuid`,
    );
    await queryRunner.query(
      `CREATE TYPE "public"."business_fee_configuration_billcategory_enum" AS ENUM('AIRTIME', 'DATA', 'ELECTRICITY', 'CABLE_TV', 'INTERNET', 'BETTING', 'EDUCATION')`,
    );
    await queryRunner.query(
      `ALTER TABLE "business_fee_configuration" ADD "billCategory" "public"."business_fee_configuration_billcategory_enum"`,
    );
    await queryRunner.query(
      `CREATE TYPE "public"."business_fee_configuration_feetype_enum" AS ENUM('FEE', 'DISCOUNT')`,
    );
    await queryRunner.query(
      `ALTER TABLE "business_fee_configuration" ADD "feeType" "public"."business_fee_configuration_feetype_enum" NOT NULL DEFAULT 'FEE'`,
    );
    await queryRunner.query(
      `UPDATE "business_fee_configuration" b
       SET "feeSource" = p."feeSource",
           "billerId" = p."billerId",
           "billCategory" = p."billCategory"::text::"public"."business_fee_configuration_billcategory_enum",
           "feeType" = p."platformFeeType"::text::"public"."business_fee_configuration_feetype_enum"
       FROM "platform_fee_configuration" p
       WHERE p."platformFeeId" = b."platformFeeId"`,
    );
    await this.assertNoConflictingBusinessOverrides(queryRunner);
    await queryRunner.query(
      `DELETE FROM "business_fee_configuration" b
       USING (
         SELECT "businessFeeId",
                row_number() OVER (
                  PARTITION BY "businessId", "feeSource", "billerId", "billCategory"
                  ORDER BY "businessFeeId"
                ) AS position
         FROM "business_fee_configuration"
       ) d
       WHERE d."businessFeeId" = b."businessFeeId" AND d.position > 1`,
    );
    await queryRunner.query(
      `ALTER TABLE "business_fee_configuration" ALTER COLUMN "feeSource" SET NOT NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE "business_fee_configuration" DROP CONSTRAINT "FK_23398b21aac00b0cb956744d104"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."IDX_6b33ba5b78af59608a0877f829"`,
    );
    await queryRunner.query(
      `ALTER TABLE "business_fee_configuration" DROP COLUMN "platformFeeId"`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "IDX_business_fee_category" ON "business_fee_configuration" ("businessId", "feeSource", "billCategory") WHERE "billerId" IS NULL AND "billCategory" IS NOT NULL`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "IDX_business_fee_biller" ON "business_fee_configuration" ("businessId", "feeSource", "billerId") WHERE "billerId" IS NOT NULL`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "IDX_business_fee_source" ON "business_fee_configuration" ("businessId", "feeSource") WHERE "billerId" IS NULL AND "billCategory" IS NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE "business_fee_configuration" ADD CONSTRAINT "FK_business_fee_configuration_biller" FOREIGN KEY ("billerId") REFERENCES "billers"("billerId") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );

    await queryRunner.query(
      `ALTER TABLE "platform_fee_configuration" DROP COLUMN "platformPercentageFee"`,
    );
    await queryRunner.query(
      `ALTER TABLE "platform_fee_configuration" DROP COLUMN "PlatformPercentageFeeCap"`,
    );
    await queryRunner.query(
      `ALTER TABLE "platform_fee_configuration" DROP COLUMN "platformflatFee"`,
    );
    await queryRunner.query(
      `ALTER TABLE "platform_fee_configuration" DROP COLUMN "platformFeeType"`,
    );
    await queryRunner.query(
      `DROP TYPE "public"."platform_fee_configuration_platformfeetype_enum"`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TYPE "public"."platform_fee_configuration_platformfeetype_enum" AS ENUM('FEE', 'DISCOUNT')`,
    );
    await queryRunner.query(
      `ALTER TABLE "platform_fee_configuration" ADD "platformFeeType" "public"."platform_fee_configuration_platformfeetype_enum" NOT NULL DEFAULT 'FEE'`,
    );
    await queryRunner.query(
      `ALTER TABLE "platform_fee_configuration" ADD "platformflatFee" integer NOT NULL DEFAULT '0'`,
    );
    await queryRunner.query(
      `ALTER TABLE "platform_fee_configuration" ADD "PlatformPercentageFeeCap" numeric NOT NULL DEFAULT '0'`,
    );
    await queryRunner.query(
      `ALTER TABLE "platform_fee_configuration" ADD "platformPercentageFee" numeric NOT NULL DEFAULT '0'`,
    );
    await queryRunner.query(
      `UPDATE "platform_fee_configuration" p
       SET "platformFeeType" = m."feeType"::text::"public"."platform_fee_configuration_platformfeetype_enum",
           "platformflatFee" = m."flatFee",
           "PlatformPercentageFeeCap" = m."percentageFeeCap",
           "platformPercentageFee" = m."percentageFee"
       FROM "merchant_pricing" m
       WHERE m."feeSource" = p."feeSource"
         AND m."billerId" IS NOT DISTINCT FROM p."billerId"
         AND m."billCategory"::text IS NOT DISTINCT FROM p."billCategory"::text`,
    );

    await queryRunner.query(
      `ALTER TABLE "business_fee_configuration" DROP CONSTRAINT "FK_business_fee_configuration_biller"`,
    );
    await queryRunner.query(`DROP INDEX "public"."IDX_business_fee_source"`);
    await queryRunner.query(`DROP INDEX "public"."IDX_business_fee_biller"`);
    await queryRunner.query(`DROP INDEX "public"."IDX_business_fee_category"`);
    await queryRunner.query(
      `ALTER TABLE "business_fee_configuration" ADD "platformFeeId" uuid`,
    );
    await queryRunner.query(
      `UPDATE "business_fee_configuration" b
       SET "platformFeeId" = (
         SELECT p."platformFeeId"
         FROM "platform_fee_configuration" p
         WHERE p."feeSource" = b."feeSource"
           AND p."billerId" IS NOT DISTINCT FROM b."billerId"
           AND p."billCategory"::text IS NOT DISTINCT FROM b."billCategory"::text
         ORDER BY p."provider"
         LIMIT 1
       )`,
    );
    await queryRunner.query(
      `DELETE FROM "business_fee_configuration" WHERE "platformFeeId" IS NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE "business_fee_configuration" ALTER COLUMN "platformFeeId" SET NOT NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE "business_fee_configuration" DROP COLUMN "feeType"`,
    );
    await queryRunner.query(
      `DROP TYPE "public"."business_fee_configuration_feetype_enum"`,
    );
    await queryRunner.query(
      `ALTER TABLE "business_fee_configuration" DROP COLUMN "billCategory"`,
    );
    await queryRunner.query(
      `DROP TYPE "public"."business_fee_configuration_billcategory_enum"`,
    );
    await queryRunner.query(
      `ALTER TABLE "business_fee_configuration" DROP COLUMN "billerId"`,
    );
    await queryRunner.query(
      `ALTER TABLE "business_fee_configuration" DROP COLUMN "feeSource"`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "IDX_6b33ba5b78af59608a0877f829" ON "business_fee_configuration" ("businessId", "platformFeeId")`,
    );
    await queryRunner.query(
      `ALTER TABLE "business_fee_configuration" ADD CONSTRAINT "FK_23398b21aac00b0cb956744d104" FOREIGN KEY ("platformFeeId") REFERENCES "platform_fee_configuration"("platformFeeId") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );

    await queryRunner.query(
      `ALTER TABLE "merchant_pricing" DROP CONSTRAINT "FK_merchant_pricing_biller"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."IDX_merchant_pricing_source"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."IDX_merchant_pricing_biller"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."IDX_merchant_pricing_category"`,
    );
    await queryRunner.query(`DROP TABLE "merchant_pricing"`);
    await queryRunner.query(
      `DROP TYPE "public"."merchant_pricing_feetype_enum"`,
    );
    await queryRunner.query(
      `DROP TYPE "public"."merchant_pricing_billcategory_enum"`,
    );
  }

  private async assertNoConflictingMerchantPrices(queryRunner: QueryRunner) {
    const conflicts = (await queryRunner.query(
      `SELECT "feeSource", COALESCE("billerId"::text, "billCategory"::text, 'default') AS scope
         FROM "platform_fee_configuration"
         GROUP BY "feeSource", "billerId", "billCategory"
         HAVING COUNT(DISTINCT (
           "platformFeeType",
           "useFlatFee",
           CASE WHEN "useFlatFee" THEN "platformflatFee" ELSE 0 END,
           CASE WHEN "useFlatFee" THEN 0 ELSE "platformPercentageFee" END,
           CASE WHEN "useFlatFee" THEN 0 ELSE "PlatformPercentageFeeCap" END
         )) > 1`,
    )) as { feeSource: string; scope: string }[];

    if (conflicts.length > 0) {
      throw new Error(
        `Providers have different merchant prices; align them before migrating: ${conflicts
          .map((row) => `${row.feeSource}/${row.scope}`)
          .join(', ')}`,
      );
    }
  }

  private async assertNoConflictingBusinessOverrides(queryRunner: QueryRunner) {
    const conflicts = (await queryRunner.query(
      `SELECT "businessId", "feeSource"
         FROM "business_fee_configuration"
         GROUP BY "businessId", "feeSource", "billerId", "billCategory"
         HAVING COUNT(DISTINCT (
           "feeType",
           "useFlatFee",
           CASE WHEN "useFlatFee" THEN "businessFeeFlat" ELSE 0 END,
           CASE WHEN "useFlatFee" THEN 0 ELSE "businessPercentageFee" END,
           CASE WHEN "useFlatFee" THEN 0 ELSE "businessPercentageFeeCap" END
         )) > 1`,
    )) as { businessId: string; feeSource: string }[];

    if (conflicts.length > 0) {
      throw new Error(
        `Businesses have different overrides per provider for the same channel; resolve before migrating: ${conflicts
          .map((row) => `${row.businessId}/${row.feeSource}`)
          .join(', ')}`,
      );
    }
  }
}
